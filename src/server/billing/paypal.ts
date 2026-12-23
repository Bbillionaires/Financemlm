import "server-only";
import type { SubscriptionStatus } from "@/generated/prisma/enums";
import { env } from "@/lib/env";
import { parseCents } from "@/lib/money";
import { call, dollars } from "./http";
import type { BillingAdapter, BillingEvent } from "./types";

/** Checked against PayPal's published Subscriptions v1 OpenAPI schema and webhook guide, December 2026. */
const base = () => (env().PAYPAL_ENV === "production" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com");

let token: { value: string; expires: number } | undefined;
async function accessToken() {
  if (token && token.expires > Date.now()) return token.value;
  const basic = Buffer.from(`${env().PAYPAL_CLIENT_ID}:${env().PAYPAL_CLIENT_SECRET}`).toString("base64");
  const r = await call<{ access_token: string; expires_in: number }>("PayPal token", `${base()}/v1/oauth2/token`, { method: "POST", headers: { authorization: `Basic ${basic}`, "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=client_credentials" });
  token = { value: r.access_token, expires: Date.now() + (r.expires_in - 60) * 1000 };
  return token.value;
}
async function api<T>(method: string, path: string, body?: object | string, requestId?: string) {
  return call<T>(`PayPal ${method} ${path.split("/").slice(0, 4).join("/")}`, `${base()}${path}`, {
    method, headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json", ...(requestId ? { "paypal-request-id": requestId } : {}) }, body: typeof body === "string" ? body : body && JSON.stringify(body),
  });
}

const STATUS: Record<string, SubscriptionStatus> = { APPROVAL_PENDING: "PENDING", APPROVED: "PENDING", ACTIVE: "ACTIVE", SUSPENDED: "SUSPENDED", CANCELLED: "CANCELED", EXPIRED: "EXPIRED" };
type Link = { rel: string; href: string };
type PayPalSubscription = { id: string; status: string; billing_info?: { next_billing_time?: string; failed_payments_count?: number; last_payment?: { amount: { value: string }; time: string } } };
const context = (u: { returnUrl: string; cancelUrl: string }) => ({ return_url: u.returnUrl, cancel_url: u.cancelUrl, shipping_preference: "NO_SHIPPING", user_action: "SUBSCRIBE_NOW" });
const amountOf = (v?: { total?: string; value?: string }) => { const c = parseCents(v?.total ?? v?.value ?? ""); if (c === null) return 0n; return c < 0n ? -c : c; };

export const paypalAdapter: BillingAdapter = {
  provider: "PAYPAL",
  get environment() { return env().PAYPAL_ENV; },
  configured: () => Boolean(env().PAYPAL_CLIENT_ID && env().PAYPAL_CLIENT_SECRET && env().PAYPAL_WEBHOOK_ID),

  async createPlan(p) {
    const product = await api<{ id: string }>("POST", "/v1/catalogs/products", { name: `${p.name} software membership`, type: "SERVICE" }, `product-${p.id}`);
    const plan = await api<{ id: string }>("POST", "/v1/billing/plans", {
      product_id: product.id, name: `${p.name} monthly`, billing_cycles: [{ frequency: { interval_unit: "MONTH", interval_count: 1 }, tenure_type: "REGULAR", sequence: 1, total_cycles: 0, pricing_scheme: { fixed_price: { value: dollars(p.priceCents), currency_code: "USD" } } }],
      payment_preferences: { auto_bill_outstanding: true, payment_failure_threshold: 2 },
    }, `plan-${p.id}`);
    return plan.id;
  },
  async createCheckout(i) {
    const s = await api<PayPalSubscription & { links: Link[] }>("POST", "/v1/billing/subscriptions", { plan_id: i.planRef, custom_id: i.subscriptionId, application_context: context(i) }, i.subscriptionId);
    const url = s.links.find((l) => l.rel === "approve")?.href;
    if (!url) throw new Error("PayPal returned no approval link");
    return { url, checkoutRef: s.id, externalId: s.id };
  },
  async retrieve(id) {
    const s = await api<PayPalSubscription>("GET", `/v1/billing/subscriptions/${encodeURIComponent(id)}`);
    const status = STATUS[s.status] ?? "PENDING";
    const next = s.billing_info?.next_billing_time ? new Date(s.billing_info.next_billing_time) : null;
    // ACTIVE only means the buyer approved. Wait until a payment has been taken.
    const paid = Boolean(s.billing_info?.last_payment);
    const failing = (s.billing_info?.failed_payments_count ?? 0) > 0;
    return { status: status === "ACTIVE" ? (!paid ? "PENDING" : failing ? "PAST_DUE" : "ACTIVE") : status, periodEnd: next, cancelAtPeriodEnd: false };
  },
  async cancel(id) { await api("POST", `/v1/billing/subscriptions/${encodeURIComponent(id)}/cancel`, { reason: "Canceled by member" }); },
  async changePlan(id, planRef, urls) {
    const r = await api<{ links?: Link[] }>("POST", `/v1/billing/subscriptions/${encodeURIComponent(id)}/revise`, { plan_id: planRef, application_context: context(urls) });
    return { approvalUrl: r.links?.find((l) => l.rel === "approve")?.href };
  },
  async refund(saleId, amountCents, key) { await api("POST", `/v1/payments/sale/${encodeURIComponent(saleId)}/refund`, { amount: { total: dollars(amountCents), currency: "USD" } }, key); },

  async verifyWebhook(raw, headers) {
    const h = (n: string) => headers.get(n);
    const id = h("paypal-transmission-id"), time = h("paypal-transmission-time"), sig = h("paypal-transmission-sig"), cert = h("paypal-cert-url"), algo = h("paypal-auth-algo");
    if (!id || !time || !sig || !cert || !algo || !env().PAYPAL_WEBHOOK_ID) return null;
    const e = JSON.parse(raw) as { id: string; event_type: string; create_time: string; resource: Record<string, unknown> };
    // PayPal checks the exact bytes it sent, so the event is spliced in untouched instead of being re-serialized.
    const fields = JSON.stringify({ auth_algo: algo, cert_url: cert, transmission_id: id, transmission_sig: sig, transmission_time: time, webhook_id: env().PAYPAL_WEBHOOK_ID });
    const r = await api<{ verification_status: string }>("POST", "/v1/notifications/verify-webhook-signature", `${fields.slice(0, -1)},"webhook_event":${raw}}`);
    if (r.verification_status !== "SUCCESS") return null;

    const out: BillingEvent = { eventId: e.id, type: e.event_type, occurredAt: new Date(e.create_time) };
    const res = e.resource as { id: string; billing_agreement_id?: string; sale_id?: string; amount?: { total?: string; value?: string } };
    if (e.event_type.startsWith("BILLING.SUBSCRIPTION.")) {
      out.externalId = res.id;
      if (e.event_type.endsWith("PAYMENT.FAILED")) out.paymentFailed = true;
    } else if (e.event_type === "PAYMENT.SALE.COMPLETED") {
      out.externalId = res.billing_agreement_id;
      out.transaction = { externalId: res.id, kind: "PAYMENT", amountCents: amountOf(res.amount) };
    } else if (e.event_type === "PAYMENT.SALE.REFUNDED" || e.event_type === "PAYMENT.SALE.REVERSED") {
      const reversed = e.event_type.endsWith("REVERSED");
      out.transaction = { externalId: res.id, kind: reversed ? "CHARGEBACK" : "REFUND", amountCents: amountOf(res.amount), relatedId: res.sale_id ?? (reversed ? res.id : undefined) };
    }
    return out;
  },
};
export const resetPayPalToken = () => { token = undefined; };
export async function probePayPal() { resetPayPalToken(); await accessToken(); }
