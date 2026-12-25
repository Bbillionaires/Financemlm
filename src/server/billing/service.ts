import "server-only";
import type { BillingProvider, SubscriptionStatus } from "@/generated/prisma/enums";
import { sha256 } from "@/lib/crypto";
import { db, serializable, type Tx } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError, blocked, conflict, notFound } from "@/lib/errors";
import { formatCents, sum } from "@/lib/money";
import { audit, pageArgs } from "../audit";
import { requireMember, requirePermission, type Actor } from "../actor";
import { assertModeAllowed } from "../compliance";
import { post } from "../finance/journal";
import { notify } from "../notify";
import { kickOutbox } from "../outbox";
import { rule } from "../rules";
import { demoAdapter, demoWebhook } from "./demo";
import { paypalAdapter } from "./paypal";
import { squareAdapter } from "./square";
import type { BillingAdapter, BillingEvent, RemoteState } from "./types";

const ADAPTERS: Record<BillingProvider, BillingAdapter> = { DEMO: demoAdapter, SQUARE: squareAdapter, PAYPAL: paypalAdapter };
/** Ended for good. A returning member gets a new subscription; an old one is never revived. */
const TERMINAL: SubscriptionStatus[] = ["CANCELED", "EXPIRED", "REFUNDED", "CHARGEBACK"];
const RUNNING: SubscriptionStatus[] = ["TRIAL", "ACTIVE", "PAST_DUE", "SUSPENDED"];

/** No fallback to another processor: if this one is suspended or not approved, billing through it stops. */
async function usableAccount(tx: Tx, provider: BillingProvider) {
  const adapter = ADAPTERS[provider];
  const account = await tx.paymentProviderAccount.findUnique({ where: { provider_environment: { provider, environment: adapter.environment } } });
  if (!account || account.status !== "ACTIVE") throw blocked("This payment method is not available right now.", "PROVIDER_UNAVAILABLE");
  if (!adapter.configured()) throw blocked("This payment method is not configured.", "PROVIDER_UNAVAILABLE");
  if (adapter.environment === "production") {
    if ((await assertModeAllowed(tx)) !== "live" || !account.approvalRef) throw blocked("This processor has not approved live payments for this business.", "PROVIDER_UNAVAILABLE");
  }
  return { adapter, account };
}

export async function availableProviders() {
  const rows = await db.paymentProviderAccount.findMany({ where: { status: "ACTIVE" } });
  return rows.filter((r) => ADAPTERS[r.provider].environment === r.environment && ADAPTERS[r.provider].configured()).map((r) => r.provider);
}

/** Draft prices can be demonstrated in sandbox. Live sales need a published version. */
export async function purchasablePlans() {
  const plans = await db.membershipPlan.findMany({ where: { code: { not: "FREE" } }, orderBy: { sortOrder: "asc" }, include: { versions: { where: { status: { in: env().APP_MODE === "sandbox" ? ["PUBLISHED", "DRAFT"] : ["PUBLISHED"] } }, orderBy: [{ status: "desc" }, { version: "desc" }], take: 1 } } });
  return plans.flatMap((p) => (p.versions[0] ? [{ code: p.code, name: p.name, version: p.versions[0], features: p.versions[0].features as string[], provisional: p.versions[0].status === "DRAFT" }] : []));
}

export const recurringTerms = (name: string, priceCents: bigint) =>
  `I agree to pay ${formatCents(priceCents)} each month for the ${name} software plan until I cancel. I can cancel at any time from my billing page and keep access until the end of the paid month. This buys software tools. It also sets a commission rate, as the member agreement explains. It does not promise that I will earn anything.`;

async function planRef(adapter: BillingAdapter, plan: { id: string; name: string; priceCents: bigint }) {
  const where = { planVersionId_provider_environment: { planVersionId: plan.id, provider: adapter.provider, environment: adapter.environment } };
  const existing = await db.providerPlanRef.findUnique({ where });
  if (existing) return existing.externalId;
  const externalId = await adapter.createPlan(plan);
  return (await db.providerPlanRef.upsert({ where, update: {}, create: { planVersionId: plan.id, provider: adapter.provider, environment: adapter.environment, externalId } })).externalId;
}

const returnUrls = () => ({ returnUrl: `${env().APP_URL}/member/billing?checkout=returned`, cancelUrl: `${env().APP_URL}/member/billing?checkout=canceled` });

/** Creates a PENDING subscription and a hosted checkout. Nothing is unlocked until the provider confirms payment to us. */
export async function startCheckout(actor: Actor, planCode: string, provider: BillingProvider, agreed: boolean): Promise<string> {
  const memberId = requireMember(actor);
  if (!agreed) throw new AppError("Please agree to the recurring payment terms.");
  const plan = (await purchasablePlans()).find((p) => p.code === planCode);
  if (!plan) throw notFound("Plan");
  if (await db.member.count({ where: { id: memberId, status: "LEFT" } })) throw conflict("Your membership has ended. Contact support to come back.");
  const { adapter, account } = await usableAccount(db, provider);
  const sub = await serializable(async (tx) => {
    const running = await tx.subscription.findFirst({ where: { memberId, status: { in: RUNNING }, cancelAtPeriodEnd: false } });
    if (running) throw conflict("You already have a subscription. Change or cancel it instead.");
    const s = await tx.subscription.create({ data: { memberId, planVersionId: plan.version.id, providerAccountId: account.id, provider, consentText: recurringTerms(plan.name, plan.version.priceCents), consentAt: new Date() } });
    await audit(tx, actor, "subscription.checkout_started", "Subscription", s.id, { plan: planCode, provider });
    return s;
  });
  const planInput = { id: plan.version.id, name: plan.name, priceCents: plan.version.priceCents };
  const checkout = await adapter.createCheckout({ subscriptionId: sub.id, plan: planInput, planRef: await planRef(adapter, planInput), ...returnUrls() });
  await db.subscription.update({ where: { id: sub.id }, data: { checkoutRef: checkout.checkoutRef, externalId: checkout.externalId } });
  return checkout.url;
}

/** Subscriptions that would charge again. */
export const runningSubscriptions = (memberId: string) => db.subscription.findMany({ where: { memberId, status: { in: RUNNING }, cancelAtPeriodEnd: false }, select: { id: true } });

export async function cancelSubscription(actor: Actor, subscriptionId: string) {
  const memberId = requireMember(actor);
  const s = await db.subscription.findFirst({ where: { id: subscriptionId, memberId } });
  if (!s) throw notFound("Subscription");
  if (!RUNNING.includes(s.status) || s.cancelAtPeriodEnd) throw conflict("This subscription is already canceled.");
  // Cancelling stays possible when the processor account is suspended, so this does not use usableAccount().
  if (s.externalId) await ADAPTERS[s.provider].cancel(s.externalId);
  await db.$transaction(async (tx) => {
    await tx.subscription.update({ where: { id: s.id }, data: { cancelAtPeriodEnd: true, canceledAt: new Date() } });
    await audit(tx, actor, "subscription.cancel_requested", "Subscription", s.id);
    await notify(tx, { userId: actor.userId, title: "Subscription canceled", body: "It will not renew. Commissions you have already earned are not affected.", href: "/member/billing", email: { template: "billing", key: `cancel:${s.id}` } });
  });
  kickOutbox();
}

/** Takes effect once confirmed. The provider decides how the current month is prorated. */
export async function changePlan(actor: Actor, subscriptionId: string, planCode: string, agreed: boolean): Promise<string | null> {
  const memberId = requireMember(actor);
  if (!agreed) throw new AppError("Please agree to the recurring payment terms.");
  const s = await db.subscription.findFirst({ where: { id: subscriptionId, memberId } });
  if (!s?.externalId || s.status !== "ACTIVE" || s.cancelAtPeriodEnd) throw conflict("Only an active subscription can be changed.");
  const plan = (await purchasablePlans()).find((p) => p.code === planCode);
  if (!plan || plan.version.id === s.planVersionId) throw new AppError("Choose a different plan.");
  const { adapter } = await usableAccount(db, s.provider);
  const { approvalUrl } = await adapter.changePlan(s.externalId, await planRef(adapter, { id: plan.version.id, name: plan.name, priceCents: plan.version.priceCents }), returnUrls());
  await db.$transaction(async (tx) => {
    await tx.subscription.update({ where: { id: s.id }, data: { planVersionId: plan.version.id, consentText: recurringTerms(plan.name, plan.version.priceCents), consentAt: new Date(), ...(approvalUrl ? { status: "PENDING" as const } : {}) } });
    await audit(tx, actor, "subscription.plan_changed", "Subscription", s.id, { plan: planCode });
  });
  return approvalUrl ?? null;
}

export type WebhookOutcome = "PROCESSED" | "DUPLICATE" | "IGNORED" | "INVALID_SIGNATURE" | "RETRY";

/** Safe to call any number of times with the same event, in any order. */
export async function handleWebhook(provider: BillingProvider, raw: string, headers: Headers): Promise<WebhookOutcome> {
  const adapter = ADAPTERS[provider];
  let event = await adapter.verifyWebhook(raw, headers);
  if (!event) return "INVALID_SIGNATURE";
  const where = { provider_externalEventId: { provider, externalEventId: event.eventId } };
  await db.paymentEvent.createMany({ data: [{ provider, externalEventId: event.eventId, type: event.type, payloadHash: sha256(raw), occurredAt: event.occurredAt, summary: { externalId: event.externalId ?? null, transaction: event.transaction?.kind ?? null } }], skipDuplicates: true });
  const stored = await db.paymentEvent.findUniqueOrThrow({ where });
  if (["PROCESSED", "IGNORED"].includes(stored.status)) return "DUPLICATE";

  const finish = (status: string, error?: string) => db.paymentEvent.update({ where, data: { status, error: error?.slice(0, 200) ?? null, processedAt: new Date() } });
  try {
    if (adapter.enrich) event = await adapter.enrich(event);
    if (!event.externalId && !event.checkoutRef && !event.transaction) { await finish("IGNORED"); return "IGNORED"; }
    const subscriptionId = await locate(provider, event);
    if (!subscriptionId) {
      // Orders that are not ours, or a subscription event that overtook its checkout. Ask the provider to send it again.
      await finish("FAILED", "No matching subscription yet");
      return "RETRY";
    }
    const externalId = event.externalId ?? (await db.subscription.findUniqueOrThrow({ where: { id: subscriptionId } })).externalId;
    if (!externalId) {
      // Paid, but the provider has not created the subscription yet. Later events name only that subscription, so the link must be made here.
      await finish("FAILED", "Paid, waiting for the subscription");
      return "RETRY";
    }
    const state = event.state ?? (provider !== "DEMO" ? await adapter.retrieve(externalId) : null);
    const e = event;
    await serializable(async (tx) => {
      await applyEvent(tx, subscriptionId, e, state, externalId);
      await tx.paymentEvent.update({ where, data: { status: "PROCESSED", error: null, processedAt: new Date() } });
    });
    kickOutbox();
    return "PROCESSED";
  } catch (err) {
    await finish("FAILED", err instanceof Error ? err.message : "error");
    return "RETRY";
  }
}

async function locate(provider: BillingProvider, e: BillingEvent): Promise<string | null> {
  const or = [...(e.externalId ? [{ externalId: e.externalId }] : []), ...(e.checkoutRef ? [{ checkoutRef: e.checkoutRef }] : [])];
  if (or.length) {
    const s = await db.subscription.findFirst({ where: { provider, OR: or }, select: { id: true } });
    if (s) return s.id;
  }
  if (!e.transaction?.relatedId) return null;
  return (await db.billingTransaction.findFirst({ where: { provider, externalId: e.transaction.relatedId, kind: "PAYMENT" }, select: { subscriptionId: true } }))?.subscriptionId ?? null;
}

async function applyEvent(tx: Tx, id: string, e: BillingEvent, state: RemoteState | null, externalId: string | null) {
  const s = await tx.subscription.findUniqueOrThrow({ where: { id }, include: { member: true, providerAccount: true } });
  const t = e.transaction;
  if (t && t.kind !== "FAILED") {
    const created = await tx.billingTransaction.createMany({ data: [{ subscriptionId: id, provider: s.provider, externalId: t.externalId, kind: t.kind, amountCents: t.amountCents, occurredAt: e.occurredAt }], skipDuplicates: true });
    if (created.count) {
      const row = await tx.billingTransaction.findUniqueOrThrow({ where: { provider_externalId_kind: { provider: s.provider, externalId: t.externalId, kind: t.kind } } });
      await post(tx, { book: "SUBSCRIPTION", key: `billing:${row.id}`, description: `Subscription ${t.kind.toLowerCase()}`, refType: "BillingTransaction", refId: row.id, mode: s.providerAccount.environment === "production" ? "live" : "sandbox" }, { account: "CASH" }, { account: "SUBSCRIPTION_REVENUE" }, t.kind === "PAYMENT" ? t.amountCents : -t.amountCents);
    }
  }

  let status = state?.status ?? s.status;
  if (e.paymentFailed && ["ACTIVE", "PENDING"].includes(status) && s.status !== "PENDING") status = "PAST_DUE";
  if (t?.kind === "CHARGEBACK") status = "CHARGEBACK";
  if (t?.kind === "REFUND") {
    const all = await tx.billingTransaction.findMany({ where: { subscriptionId: id } });
    const of = (k: string) => sum(all.filter((x) => x.kind === k).map((x) => x.amountCents));
    if (of("REFUND") >= of("PAYMENT")) status = "REFUNDED";
  }
  const stale = s.lastEventAt !== null && e.occurredAt < s.lastEventAt;
  const frozen = TERMINAL.includes(s.status) && !["REFUNDED", "CHARGEBACK"].includes(status);
  if (stale || frozen) {
    if (externalId && !s.externalId) await tx.subscription.update({ where: { id }, data: { externalId } });
    return;
  }
  await tx.subscription.update({
    where: { id },
    data: {
      externalId: s.externalId ?? externalId, status, lastEventAt: e.occurredAt, currentPeriodEnd: state?.periodEnd ?? s.currentPeriodEnd, cancelAtPeriodEnd: s.cancelAtPeriodEnd || (state?.cancelAtPeriodEnd ?? false),
      gracePeriodEndsAt: status === "PAST_DUE" ? (s.gracePeriodEndsAt ?? new Date(e.occurredAt.getTime() + (await rule("billingGraceDays", tx)) * 86_400_000)) : null,
    },
  });
  if (status === s.status) return;
  // An upgrade bought during a cancelled plan's last month replaces it.
  if (status === "ACTIVE") await tx.subscription.updateMany({ where: { memberId: s.memberId, id: { not: id }, cancelAtPeriodEnd: true, status: { in: RUNNING } }, data: { status: "CANCELED" } });
  await audit(tx, null, "subscription.status", "Subscription", id, { from: s.status, to: status, event: e.type });
  await notify(tx, { userId: s.member.userId, title: "Membership billing update", body: `Your subscription is now ${status.toLowerCase().replaceAll("_", " ")}.`, href: "/member/billing", email: { template: "billing", key: `billing:${id}:${e.eventId}` } });
}

/** Worker sweep for missed webhooks and periods that ended. */
export async function reconcileSubscriptions(now = new Date()) {
  await db.subscription.updateMany({ where: { cancelAtPeriodEnd: true, status: { in: RUNNING }, currentPeriodEnd: { lt: now } }, data: { status: "CANCELED" } });
  const due = await db.subscription.findMany({ where: { provider: { not: "DEMO" }, externalId: { not: null }, status: { in: [...RUNNING, "PENDING"] }, OR: [{ currentPeriodEnd: { lt: now } }, { status: { in: ["PENDING", "PAST_DUE"] } }], updatedAt: { lt: new Date(now.getTime() - 6 * 3_600_000) } }, take: 100 });
  for (const s of due) {
    const adapter = ADAPTERS[s.provider];
    if (!adapter.configured()) continue;
    try {
      const state = await adapter.retrieve(s.externalId!);
      await serializable((tx) => applyEvent(tx, s.id, { eventId: `reconcile:${s.id}:${now.getTime()}`, type: "reconcile", occurredAt: now, externalId: s.externalId! }, state, s.externalId));
    } catch { /* tried again on the next sweep */ }
  }
}

export async function memberBilling(actor: Actor) {
  return db.subscription.findMany({ where: { memberId: requireMember(actor) }, orderBy: { createdAt: "desc" }, include: { planVersion: { include: { plan: true } }, transactions: { orderBy: { occurredAt: "desc" } } }, take: 20 });
}

// ───────── Staff ─────────

export async function listSubscriptions(actor: Actor, q: { page: number; status?: string }) {
  requirePermission(actor, "billing.manage");
  const where = q.status ? { status: q.status as SubscriptionStatus } : {};
  const [rows, total] = await Promise.all([
    db.subscription.findMany({ where, ...pageArgs(q.page), orderBy: { createdAt: "desc" }, include: { member: { select: { memberNumber: true, displayName: true } }, planVersion: { include: { plan: true } }, transactions: { orderBy: { occurredAt: "desc" } } } }), db.subscription.count({ where }),
  ]);
  return { rows, total };
}

export async function refundPayment(actor: Actor, transactionId: string, amountCents: bigint, reason: string) {
  requirePermission(actor, "billing.manage");
  if (reason.trim().length < 5) throw new AppError("Give the reason for the refund.");
  const t = await db.billingTransaction.findUnique({ where: { id: transactionId }, include: { subscription: { include: { transactions: true } } } });
  if (!t || t.kind !== "PAYMENT") throw notFound("Payment");
  const net = sum(t.subscription.transactions.map((x) => (x.kind === "PAYMENT" ? x.amountCents : -x.amountCents)));
  if (amountCents <= 0n || amountCents > t.amountCents || amountCents > net) throw new AppError("The refund is more than was paid.");
  await audit(db, actor, "billing.refund_requested", "BillingTransaction", transactionId, { amount: String(amountCents), reason });
  // The amount already refunded is in the key: a double click is harmless, a second deliberate refund still works.
  const key = `rf-${sha256(`${t.id}:${net}:${amountCents}`).slice(0, 40)}`;
  await ADAPTERS[t.provider].refund(t.externalId, amountCents, key);
  // Recorded when the provider's webhook confirms it. The demo provider confirms straight away.
  if (t.provider === "DEMO") await emitDemo({ type: "refund", externalId: t.subscription.externalId!, transaction: { externalId: key, kind: "REFUND", amountCents, relatedId: t.externalId } });
}

export async function setProviderStatus(actor: Actor, id: string, status: "ACTIVE" | "DISABLED" | "SUSPENDED", reason: string) {
  requirePermission(actor, "billing.manage");
  if (reason.trim().length < 5) throw new AppError("Give a reason.");
  await db.$transaction(async (tx) => {
    const a = await tx.paymentProviderAccount.update({ where: { id }, data: { status, statusReason: reason.trim() } });
    await audit(tx, actor, "billing.provider_status", "PaymentProviderAccount", id, { status, provider: a.provider });
    if (status === "SUSPENDED") {
      const admins = await tx.roleAssignment.findMany({ where: { role: "SUPERADMIN", revokedAt: null } });
      for (const r of admins) await notify(tx, { userId: r.userId, title: `${a.provider} is suspended`, body: "New checkouts through it have stopped. Payments are not moved to another processor.", href: "/admin/billing" });
    }
  });
}

// ───────── Demo processor ─────────

const emitDemo = async (e: Parameters<typeof demoWebhook>[0]) => { const { raw, headers } = demoWebhook(e); return handleWebhook("DEMO", raw, headers); };
const month = () => new Date(Date.now() + 30 * 86_400_000);

/** Stands in for the member approving on a processor's own page. */
export async function completeDemoCheckout(actor: Actor, subscriptionId: string, approve: boolean) {
  const memberId = requireMember(actor);
  const s = await db.subscription.findFirst({ where: { id: subscriptionId, memberId, provider: "DEMO", status: "PENDING" }, include: { planVersion: true } });
  if (!s) throw notFound("Checkout");
  await usableAccount(db, "DEMO");
  const externalId = `demo_sub_${s.id}`;
  if (!approve) return emitDemo({ type: "checkout.declined", externalId, checkoutRef: s.checkoutRef!, state: { status: "EXPIRED", periodEnd: null, cancelAtPeriodEnd: false } });
  return emitDemo({ type: "payment", externalId, checkoutRef: s.checkoutRef!, state: { status: "ACTIVE", periodEnd: month(), cancelAtPeriodEnd: false }, transaction: { externalId: `demo_pay_${s.id}_1`, kind: "PAYMENT", amountCents: s.planVersion.priceCents } });
}

export async function simulateDemoEvent(actor: Actor, subscriptionId: string, kind: "RENEW" | "FAIL" | "CHARGEBACK" | "END") {
  requirePermission(actor, "billing.manage");
  const s = await db.subscription.findFirst({ where: { id: subscriptionId, provider: "DEMO" }, include: { planVersion: true, transactions: true } });
  if (!s?.externalId) throw notFound("Demo subscription");
  const n = s.transactions.length + 1;
  const events = {
    RENEW: { type: "payment", state: { status: "ACTIVE" as const, periodEnd: month(), cancelAtPeriodEnd: false }, transaction: { externalId: `demo_pay_${s.id}_${n}`, kind: "PAYMENT" as const, amountCents: s.planVersion.priceCents } },
    FAIL: { type: "payment.failed", state: { status: "PAST_DUE" as const, periodEnd: s.currentPeriodEnd, cancelAtPeriodEnd: false } },
    CHARGEBACK: { type: "chargeback", transaction: { externalId: `demo_cb_${s.id}_${n}`, kind: "CHARGEBACK" as const, amountCents: s.planVersion.priceCents } },
    END: { type: "subscription.ended", state: { status: "CANCELED" as const, periodEnd: new Date(), cancelAtPeriodEnd: false } },
  };
  if (kind === "RENEW" && s.cancelAtPeriodEnd) throw conflict("A canceled subscription does not renew.");
  await emitDemo({ externalId: s.externalId, ...events[kind] });
}
