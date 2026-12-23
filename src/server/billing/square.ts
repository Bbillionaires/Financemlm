import "server-only";
import { createHmac } from "node:crypto";
import type { SubscriptionStatus } from "@/generated/prisma/enums";
import { safeEqual } from "@/lib/crypto";
import { env } from "@/lib/env";
import { call } from "./http";
import type { BillingAdapter, BillingEvent } from "./types";

/** Checked against the Square Node SDK 47.0.0 and the subscription checkout guide, December 2026. */
const VERSION = "2026-12-16";
const base = () => (env().SQUARE_ENV === "production" ? "https://connect.squareup.com" : "https://connect.squareupsandbox.com");
const webhookUrl = () => `${env().APP_URL}/api/webhooks/square`;

const api = <T>(method: string, path: string, body?: object) =>
  call<T>(`Square ${method} ${path.split("/").slice(0, 3).join("/")}`, `${base()}${path}`, {
    method, headers: { authorization: `Bearer ${env().SQUARE_ACCESS_TOKEN}`, "content-type": "application/json", "square-version": VERSION }, body: body && JSON.stringify(body),
  });

const STATUS: Record<string, SubscriptionStatus> = { PENDING: "PENDING", ACTIVE: "ACTIVE", CANCELED: "CANCELED", DEACTIVATED: "SUSPENDED", PAUSED: "SUSPENDED", COMPLETED: "EXPIRED" };
type SquareSubscription = { id: string; status: string; plan_variation_id: string; charged_through_date?: string; canceled_date?: string };
type Money = { amount: number; currency: string };
type SquareEvent = {
  event_id: string; type: string; created_at: string;
  data?: { object?: {
    subscription?: SquareSubscription;
    payment?: { order_id?: string; customer_id?: string; status?: string };
    invoice?: { order_id?: string; subscription_id?: string; payment_requests?: { total_completed_amount_money?: Money; computed_amount_money?: Money }[] };
    refund?: { id: string; order_id?: string; status?: string; amount_money: Money };
    dispute?: { id: string; state?: string; amount_money: Money; disputed_payment?: { payment_id?: string } };
  } };
};
/** Hosted checkout does not name the subscription it creates, so these are resolved in enrich(). */
type Pending = BillingEvent & { lookup?: { customerId?: string; orderId?: string; paymentId?: string } };

const isoDay = (d: string) => new Date(`${d}T23:59:59Z`);

export const squareAdapter: BillingAdapter = {
  provider: "SQUARE",
  get environment() { return env().SQUARE_ENV; },
  configured: () => Boolean(env().SQUARE_ACCESS_TOKEN && env().SQUARE_LOCATION_ID && env().SQUARE_WEBHOOK_SIGNATURE_KEY),

  async createPlan(p) {
    type Obj = { catalog_object: { id: string } };
    const plan = await api<Obj>("POST", "/v2/catalog/object", { idempotency_key: `plan-${p.id}`, object: { type: "SUBSCRIPTION_PLAN", id: "#plan", present_at_all_locations: true, subscription_plan_data: { name: p.name } } });
    const variation = await api<Obj>("POST", "/v2/catalog/object", {
      idempotency_key: `variation-${p.id}`,
      object: { type: "SUBSCRIPTION_PLAN_VARIATION", id: "#variation", subscription_plan_variation_data: { name: `${p.name} monthly`, subscription_plan_id: plan.catalog_object.id, phases: [{ cadence: "MONTHLY", pricing: { type: "STATIC", price_money: { amount: Number(p.priceCents), currency: "USD" } } }] } },
    });
    return variation.catalog_object.id;
  },
  async createCheckout(i) {
    const r = await api<{ payment_link: { url: string; order_id: string } }>("POST", "/v2/online-checkout/payment-links", {
      idempotency_key: i.subscriptionId, description: "Billed monthly",
      quick_pay: { location_id: env().SQUARE_LOCATION_ID, name: i.plan.name, price_money: { amount: Number(i.plan.priceCents), currency: "USD" } },
      checkout_options: { subscription_plan_id: i.planRef, redirect_url: i.returnUrl },
    });
    return { url: r.payment_link.url, checkoutRef: r.payment_link.order_id };
  },
  async retrieve(id) {
    const { subscription: s } = await api<{ subscription: SquareSubscription }>("GET", `/v2/subscriptions/${encodeURIComponent(id)}`);
    const status = STATUS[s.status] ?? "PENDING";
    // ACTIVE without a charged-through date has not been paid for yet.
    return { status: status === "ACTIVE" && !s.charged_through_date ? "PENDING" : status, periodEnd: s.charged_through_date ? isoDay(s.charged_through_date) : null, cancelAtPeriodEnd: Boolean(s.canceled_date) && s.status === "ACTIVE" };
  },
  async cancel(id) { await api("POST", `/v2/subscriptions/${encodeURIComponent(id)}/cancel`, {}); },
  async changePlan(id, planRef) { await api("POST", `/v2/subscriptions/${encodeURIComponent(id)}/swap-plan`, { new_plan_variation_id: planRef }); return {}; },
  /** Our transaction id is the Square order id, because invoices and refunds both carry it. */
  async refund(orderId, amountCents, key) {
    const { order } = await api<{ order: { tenders?: { payment_id?: string }[] } }>("GET", `/v2/orders/${encodeURIComponent(orderId)}`);
    const paymentId = order.tenders?.find((t) => t.payment_id)?.payment_id;
    if (!paymentId) throw new Error("Square order has no payment to refund");
    await api("POST", "/v2/refunds", { idempotency_key: key.slice(0, 45), payment_id: paymentId, amount_money: { amount: Number(amountCents), currency: "USD" } });
  },

  async verifyWebhook(raw, headers) {
    const key = env().SQUARE_WEBHOOK_SIGNATURE_KEY, given = headers.get("x-square-hmacsha256-signature");
    if (!key || !given || !safeEqual(createHmac("sha256", key).update(webhookUrl() + raw).digest("base64"), given)) return null;
    const e = JSON.parse(raw) as SquareEvent, o = e.data?.object ?? {};
    const out: Pending = { eventId: e.event_id, type: e.type, occurredAt: new Date(e.created_at) };
    if (o.subscription) out.externalId = o.subscription.id;
    else if (o.invoice) {
      out.externalId = o.invoice.subscription_id;
      const paid = o.invoice.payment_requests?.[0];
      if (e.type === "invoice.payment_made" && o.invoice.order_id && paid) out.transaction = { externalId: o.invoice.order_id, kind: "PAYMENT", amountCents: BigInt(paid.total_completed_amount_money?.amount ?? paid.computed_amount_money?.amount ?? 0) };
      if (e.type === "invoice.scheduled_charge_failed") out.paymentFailed = true;
    } else if (o.payment?.status === "COMPLETED" && o.payment.order_id) {
      out.checkoutRef = o.payment.order_id;
      out.lookup = { customerId: o.payment.customer_id };
    } else if (o.refund?.status === "COMPLETED") {
      out.transaction = { externalId: o.refund.id, kind: "REFUND", amountCents: BigInt(o.refund.amount_money.amount) };
      out.lookup = { orderId: o.refund.order_id };
    } else if (e.type === "dispute.created" && o.dispute) {
      out.transaction = { externalId: o.dispute.id, kind: "CHARGEBACK", amountCents: BigInt(o.dispute.amount_money.amount) };
      out.lookup = { paymentId: o.dispute.disputed_payment?.payment_id };
    }
    return out;
  },
  async enrich(event) {
    const { lookup, ...e } = event as Pending;
    if (lookup?.customerId && e.checkoutRef) {
      const r = await api<{ subscriptions?: (SquareSubscription & { created_at?: string })[] }>("POST", "/v2/subscriptions/search", { query: { filter: { customer_ids: [lookup.customerId], location_ids: [env().SQUARE_LOCATION_ID] } } });
      // Newest first. A repeat customer can have older, finished subscriptions.
      const newest = (r.subscriptions ?? []).filter((s) => ["ACTIVE", "PENDING"].includes(s.status)).sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""))[0];
      if (newest) e.externalId = newest.id;
    }
    if (e.transaction && lookup?.orderId) e.transaction.relatedId = lookup.orderId;
    if (e.transaction && lookup?.paymentId) e.transaction.relatedId = (await api<{ payment: { order_id?: string } }>("GET", `/v2/payments/${encodeURIComponent(lookup.paymentId)}`)).payment.order_id;
    return e;
  },
};
export async function probeSquare() { await api("GET", `/v2/locations/${encodeURIComponent(env().SQUARE_LOCATION_ID ?? "main")}`); }
