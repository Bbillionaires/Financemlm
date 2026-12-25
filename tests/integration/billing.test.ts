import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { hasFeature } from "@/server/applications";
import { subscriptionTier } from "@/server/attribution";
import { demoWebhook } from "@/server/billing/demo";
import { resetPayPalToken } from "@/server/billing/paypal";
import { cancelSubscription, changePlan, completeDemoCheckout, handleWebhook, reconcileSubscriptions, refundPayment, setProviderStatus, simulateDemoEvent, startCheckout } from "@/server/billing/service";
import { code, member, staff } from "./fixtures";

const tier = (id: string) => subscriptionTier(db, id);
const sub = (memberId: string) => db.subscription.findFirstOrThrow({ where: { memberId }, orderBy: { createdAt: "desc" }, include: { transactions: true } });
const revenue = async () => { const r = await db.journalLine.aggregate({ where: { account: "SUBSCRIPTION_REVENUE" }, _sum: { creditCents: true, debitCents: true } }); return (r._sum.creditCents ?? 0n) - (r._sum.debitCents ?? 0n); };
const send = (e: Parameters<typeof demoWebhook>[0]) => { const w = demoWebhook(e); return handleWebhook("DEMO", w.raw, w.headers); };
async function paid(plan = "PROFESSIONAL") { const m = await member(); await startCheckout(m.actor, plan, "DEMO", true); await completeDemoCheckout(m.actor, (await sub(m.member.id)).id, true); return m; }

afterEach(() => { vi.unstubAllGlobals(); });

describe("subscriptions (demo processor)", () => {
  it("unlocks only after a verified server-side payment", async () => {
    const m = await member();
    await expect(startCheckout(m.actor, "BASIC", "DEMO", false)).rejects.toThrow(/agree/);
    expect(await startCheckout(m.actor, "PROFESSIONAL", "DEMO", true)).toMatch(/^\/demo-checkout\//);
    const s = await sub(m.member.id);
    expect([s.status, await tier(m.member.id), await hasFeature(m.member.id, "ADVANCED_CRM")]).toEqual(["PENDING", "FREE", false]);
    const forged = demoWebhook({ type: "payment", checkoutRef: s.checkoutRef!, state: { status: "ACTIVE", periodEnd: null, cancelAtPeriodEnd: false } });
    expect(await handleWebhook("DEMO", `${forged.raw} `, forged.headers)).toBe("INVALID_SIGNATURE");
    expect(await tier(m.member.id)).toBe("FREE");
    await expect(completeDemoCheckout((await member()).actor, s.id, true)).rejects.toEqual(code("NOT_FOUND"));
    await completeDemoCheckout(m.actor, s.id, true);
    expect([await tier(m.member.id), await hasFeature(m.member.id, "ADVANCED_CRM")]).toEqual(["PROFESSIONAL", true]);
    await expect(startCheckout(m.actor, "AGENCY", "DEMO", true)).rejects.toEqual(code("CONFLICT"));
  });
  it("records a replayed payment once and ignores late events", async () => {
    const m = await paid(); const s = await sub(m.member.id); const before = await revenue();
    const w = demoWebhook({ type: "payment", externalId: s.externalId!, state: { status: "ACTIVE", periodEnd: null, cancelAtPeriodEnd: false }, transaction: { externalId: "renewal-1", kind: "PAYMENT", amountCents: 5999n } });
    const out = await Promise.all(Array.from({ length: 5 }, () => handleWebhook("DEMO", w.raw, w.headers)));
    expect(out).toContain("PROCESSED");
    expect(await handleWebhook("DEMO", w.raw, w.headers)).toBe("DUPLICATE");
    // The same payment under a new event id is still one payment.
    await send({ type: "payment", externalId: s.externalId!, transaction: { externalId: "renewal-1", kind: "PAYMENT", amountCents: 5999n } });
    expect((await revenue()) - before).toBe(5999n);
    await send({ type: "old", externalId: s.externalId!, occurredAt: new Date(Date.now() - 3_600_000), state: { status: "PAST_DUE", periodEnd: null, cancelAtPeriodEnd: false } });
    expect((await sub(m.member.id)).status).toBe("ACTIVE");
  });
  it("cancels at period end, never renews, and leaves earned commission rows alone", async () => {
    const m = await paid(); const s = await sub(m.member.id); const finance = await staff("FINANCE");
    await cancelSubscription(m.actor, s.id);
    expect(await tier(m.member.id)).toBe("PROFESSIONAL");
    await expect(simulateDemoEvent(finance, s.id, "RENEW")).rejects.toThrow(/does not renew/);
    await reconcileSubscriptions(new Date(Date.now() + 40 * 86_400_000));
    expect((await sub(m.member.id)).status).toBe("CANCELED");
    await db.subscription.update({ where: { id: s.id }, data: { currentPeriodEnd: new Date(Date.now() - 1000) } });
    expect(await tier(m.member.id)).toBe("FREE");
    await send({ type: "x", externalId: s.externalId!, state: { status: "ACTIVE", periodEnd: null, cancelAtPeriodEnd: false } });
    expect((await sub(m.member.id)).status).toBe("CANCELED");
  });
  it("handles a failed renewal with a grace period, then recovery", async () => {
    const m = await paid(); const s = await sub(m.member.id); const finance = await staff("FINANCE");
    await simulateDemoEvent(finance, s.id, "FAIL");
    expect([(await sub(m.member.id)).status, await tier(m.member.id)]).toEqual(["PAST_DUE", "PROFESSIONAL"]);
    await db.subscription.update({ where: { id: s.id }, data: { gracePeriodEndsAt: new Date(Date.now() - 1) } });
    expect(await tier(m.member.id)).toBe("FREE");
    await simulateDemoEvent(finance, s.id, "RENEW");
    expect(await tier(m.member.id)).toBe("PROFESSIONAL");
  });
  it("refunds partly and fully, and stops on chargeback", async () => {
    const m = await paid(); const finance = await staff("FINANCE"); const before = await revenue();
    const pay = (await sub(m.member.id)).transactions[0]!;
    await expect(refundPayment(m.actor, pay.id, 1n, "because")).rejects.toEqual(code("FORBIDDEN"));
    await expect(refundPayment(finance, pay.id, 6000n, "too much")).rejects.toThrow(/more than/);
    await refundPayment(finance, pay.id, 1000n, "Goodwill");
    expect((await sub(m.member.id)).status).toBe("ACTIVE");
    await refundPayment(finance, pay.id, 4999n, "Full refund");
    expect([(await sub(m.member.id)).status, await tier(m.member.id)]).toEqual(["REFUNDED", "FREE"]);
    expect((await revenue()) - before).toBe(-5999n);
    const c = await paid(); await simulateDemoEvent(finance, (await sub(c.member.id)).id, "CHARGEBACK");
    expect(await tier(c.member.id)).toBe("FREE");
  });
  it("changes plan and stops, without rerouting, when a processor is suspended", async () => {
    const m = await paid("BASIC"); const s = await sub(m.member.id);
    await changePlan(m.actor, s.id, "AGENCY", true);
    expect(await tier(m.member.id)).toBe("AGENCY");
    const admin = await staff("SUPERADMIN"); const acc = await db.paymentProviderAccount.findFirstOrThrow({ where: { provider: "DEMO" } });
    await setProviderStatus(admin, acc.id, "SUSPENDED", "Test suspension");
    await expect(startCheckout((await member()).actor, "BASIC", "DEMO", true)).rejects.toEqual(code("PROVIDER_UNAVAILABLE"));
    expect(await db.notification.count({ where: { userId: admin.userId, title: { contains: "suspended" } } })).toBe(1);
    await cancelSubscription(m.actor, s.id);
    await setProviderStatus(admin, acc.id, "ACTIVE", "Test finished");
    await expect(startCheckout((await member()).actor, "BASIC", "SQUARE", true)).rejects.toEqual(code("PROVIDER_UNAVAILABLE"));
  });
});

type Call = { method: string; path: string; body: string };
function stubApi(routes: Record<string, (body: string) => unknown>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const u = new URL(url); const c = { method: init.method ?? "GET", path: u.pathname, body: String(init.body ?? "") };
    calls.push(c);
    const r = routes[`${c.method} ${c.path}`];
    return r ? Response.json(r(c.body)) : new Response("missing", { status: 404 });
  });
  return calls;
}
const enable = async (provider: "SQUARE" | "PAYPAL", vars: object) => { Object.assign(env(), vars); await db.paymentProviderAccount.update({ where: { provider_environment: { provider, environment: "sandbox" } }, data: { status: "ACTIVE" } }); };

describe("Square adapter against recorded shapes (no network)", () => {
  it("creates a hosted checkout, links the subscription, and confirms state with Square", async () => {
    await enable("SQUARE", { SQUARE_ACCESS_TOKEN: "t", SQUARE_LOCATION_ID: "L", SQUARE_WEBHOOK_SIGNATURE_KEY: "k" });
    let remote = { id: "SQ1", status: "PENDING", plan_variation_id: "V1" } as Record<string, unknown>;
    let created = false;
    const calls = stubApi({
      "POST /v2/catalog/object": (b) => ({ catalog_object: { id: b.includes("VARIATION") ? "V1" : "P1" } }),
      "POST /v2/online-checkout/payment-links": () => ({ payment_link: { url: "https://sandbox.square.link/u/x", order_id: "ORD1" } }),
      "POST /v2/subscriptions/search": () => ({ subscriptions: [...(created ? [{ ...remote, created_at: "2026-12-02" }] : []), { id: "OLD", status: "CANCELED", created_at: "2026-12-09" }] }),
      "GET /v2/subscriptions/SQ1": () => ({ subscription: remote }), "POST /v2/subscriptions/SQ1/cancel": () => ({}),
      "GET /v2/orders/ORD-INV": () => ({ order: { tenders: [{ payment_id: "PAY9" }] } }), "POST /v2/refunds": () => ({}),
    });
    const m = await member();
    expect(await startCheckout(m.actor, "BASIC", "SQUARE", true)).toBe("https://sandbox.square.link/u/x");
    const link = JSON.parse(calls.find((c) => c.path.endsWith("payment-links"))!.body);
    expect(link).toMatchObject({ checkout_options: { subscription_plan_id: "V1" }, quick_pay: { price_money: { amount: 2999, currency: "USD" } } });

    const hook = (type: string, object: object, id: string, key = "k") => {
      const raw = JSON.stringify({ event_id: id, type, created_at: new Date().toISOString(), data: { object } });
      return handleWebhook("SQUARE", raw, new Headers({ "x-square-hmacsha256-signature": createHmac("sha256", key).update(`${env().APP_URL}/api/webhooks/square${raw}`).digest("base64") }));
    };
    const payment = { payment: { order_id: "ORD1", customer_id: "C1", status: "COMPLETED" } };
    expect(await hook("payment.updated", payment, "e0", "wrong")).toBe("INVALID_SIGNATURE");
    // Overtakes the checkout: provider is asked to resend.
    expect(await hook("subscription.created", { subscription: remote }, "e1")).toBe("RETRY");
    // The payment can arrive before Square has created the subscription. It must be sent again, not dropped.
    expect(await hook("payment.updated", payment, "e2")).toBe("RETRY");
    created = true;
    expect(await hook("payment.updated", payment, "e2")).toBe("PROCESSED");
    expect([(await sub(m.member.id)).externalId, await tier(m.member.id)]).toEqual(["SQ1", "FREE"]);
    remote = { ...remote, status: "ACTIVE", charged_through_date: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) };
    expect(await hook("subscription.created", { subscription: remote }, "e1")).toBe("PROCESSED");
    expect(await tier(m.member.id)).toBe("BASIC");
    const invoice = { invoice: { order_id: "ORD-INV", subscription_id: "SQ1", payment_requests: [{ total_completed_amount_money: { amount: 2999, currency: "USD" } }] } };
    await hook("invoice.payment_made", invoice, "e3"); await hook("invoice.payment_made", invoice, "e4");
    expect((await sub(m.member.id)).transactions).toMatchObject([{ externalId: "ORD-INV", amountCents: 2999n }]);
    await hook("invoice.scheduled_charge_failed", invoice, "e5");
    expect((await sub(m.member.id)).status).toBe("PAST_DUE");
    await refundPayment(await staff("FINANCE"), (await sub(m.member.id)).transactions[0]!.id, 500n, "Goodwill");
    expect(JSON.parse(calls.find((c) => c.path === "/v2/refunds")!.body)).toMatchObject({ payment_id: "PAY9", amount_money: { amount: 500 } });
    expect((await sub(m.member.id)).transactions).toHaveLength(1);
    await hook("refund.updated", { refund: { id: "R1", order_id: "ORD-INV", status: "COMPLETED", amount_money: { amount: 500, currency: "USD" } } }, "e6");
    expect((await sub(m.member.id)).transactions).toHaveLength(2);
  });
});

describe("PayPal adapter against published schemas (no network)", () => {
  it("verifies the exact bytes, waits for payment, and records sales and refunds", async () => {
    resetPayPalToken();
    await enable("PAYPAL", { PAYPAL_CLIENT_ID: "a", PAYPAL_CLIENT_SECRET: "b", PAYPAL_WEBHOOK_ID: "WH" });
    let remote: Record<string, unknown> = { id: "I-1", status: "ACTIVE", billing_info: { failed_payments_count: 0 } }; let verdict = "SUCCESS";
    const calls = stubApi({
      "POST /v1/oauth2/token": () => ({ access_token: "tok", expires_in: 3600 }), "POST /v1/catalogs/products": () => ({ id: "PROD" }), "POST /v1/billing/plans": () => ({ id: "P-1" }),
      "POST /v1/billing/subscriptions": () => ({ id: "I-1", status: "APPROVAL_PENDING", links: [{ rel: "approve", href: "https://www.sandbox.paypal.com/approve" }] }),
      "GET /v1/billing/subscriptions/I-1": () => remote, "POST /v1/notifications/verify-webhook-signature": () => ({ verification_status: verdict }),
      "POST /v1/billing/subscriptions/I-1/revise": () => ({ links: [{ rel: "approve", href: "https://www.sandbox.paypal.com/revise" }] }),
    });
    const m = await member();
    expect(await startCheckout(m.actor, "AGENCY", "PAYPAL", true)).toBe("https://www.sandbox.paypal.com/approve");
    const headers = new Headers(Object.fromEntries(["transmission-id", "transmission-time", "transmission-sig", "cert-url", "auth-algo"].map((h) => [`paypal-${h}`, "v"])));
    const hook = (id: string, event_type: string, resource: object) => handleWebhook("PAYPAL", `{ "id" : "${id}","event_type":"${event_type}", "create_time":"${new Date().toISOString()}","resource":${JSON.stringify(resource)} }`, headers);
    expect(await handleWebhook("PAYPAL", "{}", new Headers())).toBe("INVALID_SIGNATURE");
    verdict = "FAILURE"; expect(await hook("w0", "BILLING.SUBSCRIPTION.ACTIVATED", { id: "I-1" })).toBe("INVALID_SIGNATURE"); verdict = "SUCCESS";
    await hook("w1", "BILLING.SUBSCRIPTION.ACTIVATED", { id: "I-1" });
    expect(calls.findLast((c) => c.path.endsWith("signature"))!.body).toContain('"webhook_event":{ "id" : "w1",');
    expect(await tier(m.member.id)).toBe("FREE");
    remote = { ...remote, billing_info: { failed_payments_count: 0, last_payment: { amount: { value: "99.99" }, time: "x" }, next_billing_time: new Date(Date.now() + 30 * 86_400_000).toISOString() } };
    await hook("w2", "PAYMENT.SALE.COMPLETED", { id: "S-1", billing_agreement_id: "I-1", amount: { total: "99.99", currency: "USD" } });
    expect(await tier(m.member.id)).toBe("AGENCY");
    await hook("w3", "PAYMENT.SALE.REFUNDED", { id: "RF-1", sale_id: "S-1", amount: { total: "-10.00" } });
    expect((await sub(m.member.id)).transactions.map((t) => [t.kind, t.amountCents]).sort()).toEqual([["PAYMENT", 9999n], ["REFUND", 1000n]]);
    expect(await changePlan(m.actor, (await sub(m.member.id)).id, "BASIC", true)).toMatch(/revise/);
  });
});
