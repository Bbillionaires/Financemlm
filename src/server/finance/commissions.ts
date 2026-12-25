import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { CommissionStatus, SubmissionStatus } from "@/generated/prisma/enums";
import { db, serializable, type Tx } from "@/lib/db";
import { AppError, blocked, conflict, notFound } from "@/lib/errors";
import { sum } from "@/lib/money";
import { subscriptionTier, type AttributionSnapshot } from "../attribution";
import { fundedVolume, thresholdsOf } from "../partners/ranks";
import { audit, pageArgs } from "../audit";
import { requireMember, requirePermission, type Actor } from "../actor";
import { evaluateCompliance } from "../compliance";
import { calculate, tierFor, type CalculationResult, type PlanTerms } from "../compensation/engine";
import { post, reverse } from "./journal";

const ESTIMATES: CommissionStatus[] = ["ESTIMATED", "AWAITING_FUNDING", "AWAITING_RECEIPT"];
export const UNPAID: CommissionStatus[] = ["COMPLIANCE_HOLD", "CLEARED", "APPROVED", "DISPUTED"];

type PlanVersion = Prisma.CompensationPlanVersionGetPayload<{ include: { rules: true; plan: true } }>;
export const termsOf = (v: PlanVersion): PlanTerms => ({
  overrideBasis: v.overrideBasis === "FUNDED_PRINCIPAL" ? "FUNDED_PRINCIPAL" : "COLLECTED_FEE", maxDepth: v.maxDepth, minRetentionBps: v.minRetentionBps, reserveBps: v.reserveBps, rules: v.rules,
});

const contextInclude = { product: true, application: { select: { id: true, jurisdiction: true, attributionSnapshot: true } } } satisfies Prisma.SubmissionInclude;
type SubmissionContext = Prisma.SubmissionGetPayload<{ include: typeof contextInclude }>;

/** Uses the terms frozen when the application was submitted, never today's plan or subscription. */
async function runEngine(tx: Tx, s: SubmissionContext, collectedCents: bigint, principalCents: bigint): Promise<{ result: CalculationResult; plan: PlanVersion } | { result: null; reason: "NO_MEMBER" | "NO_PLAN" }> {
  const snap = s.application.attributionSnapshot as unknown as AttributionSnapshot | null;
  if (!snap?.memberId) return { result: null, reason: "NO_MEMBER" };
  const plan = snap.compPlanVersionId ? await tx.compensationPlanVersion.findUnique({ where: { id: snap.compPlanVersionId }, include: { rules: true, plan: true } }) : null;
  if (!plan) return { result: null, reason: "NO_PLAN" };
  const result = calculate({
    plan: termsOf(plan), productId: s.productId, compensationAllowed: s.product.referralCompAllowed && !s.product.residentialMortgage, collectedCents, principalCents,
    participants: snap.members.map((m) => ({ memberId: m.memberId, level: m.level, tier: tierFor(plan.tierSource, plan.rules, s.productId, m) })),
  });
  return { result, plan };
}

/** What a member would earn on an application submitted today, and what the next level needs. */
export async function memberRate(actor: Actor) {
  const memberId = requireMember(actor);
  const plan = await db.compensationPlanVersion.findFirst({ where: { status: { in: ["SANDBOX_ACTIVE", "APPROVED"] } }, orderBy: { createdAt: "desc" }, include: { rules: true } });
  if (!plan) return null;
  const [volume, plan0] = await Promise.all([fundedVolume(db, memberId), subscriptionTier(db, memberId)]);
  const levels = thresholdsOf(plan), rank = levels.findLast((l) => volume >= BigInt(l.volumeCents))?.rank ?? "STARTER";
  const rate = (tier: string) => plan.rules.find((r) => r.kind === "DIRECT" && r.level === 0 && r.tier === tier && !r.productId)?.rateBps ?? 0;
  const tier = tierFor(plan.tierSource, plan.rules, "", { level: 0, subscriptionTier: plan0, productionRank: rank }), rateBps = rate(tier);
  const next = plan.tierSource === "SUBSCRIPTION" ? undefined : levels.find((l) => BigInt(l.volumeCents) > volume && rate(l.rank) > rateBps);
  return { rateBps, volume, fromResults: plan.tierSource !== "SUBSCRIPTION" && tier === rank, next: next && { rateBps: rate(next.rank), volumeCents: BigInt(next.volumeCents) } };
}

/** Informational rows shown before cash arrives. They have no journal entry and can never be approved. */
export async function refreshEstimates(tx: Tx, submissionId: string, status: SubmissionStatus, fundingId?: string) {
  const s = await tx.submission.findUniqueOrThrow({ where: { id: submissionId }, include: contextInclude });
  if (status === "DECLINED" || status === "WITHDRAWN") {
    await tx.commissionEntry.updateMany({ where: { submissionId, status: { in: ESTIMATES } }, data: { status: "REVERSED", statusReason: "Submission closed without funding" } });
    return;
  }
  const funding = fundingId ? await tx.funding.findUniqueOrThrow({ where: { id: fundingId } }) : null;
  const run = await runEngine(tx, s, funding?.expectedFeeCents ?? s.expectedFeeCents, funding?.fundedCents ?? s.requestedCents);
  if (!run.result?.ok) return;
  if (funding) await tx.commissionEntry.updateMany({ where: { submissionId, fundingId: null, status: { in: ESTIMATES } }, data: { status: "SUPERSEDED" } });
  const stage: CommissionStatus = funding ? "AWAITING_RECEIPT" : status === "APPROVED" ? "AWAITING_FUNDING" : "ESTIMATED";
  for (const l of run.result.lines) {
    if (l.amountCents === 0n) continue;
    const dedupeKey = `est:${funding?.id ?? submissionId}:${l.memberId}:${l.kind}:${l.level}`;
    await tx.commissionEntry.upsert({
      where: { dedupeKey }, update: { status: stage },
      create: { dedupeKey, memberId: l.memberId, submissionId, fundingId: funding?.id, kind: l.kind, level: l.level, basisCents: l.basisCents, rateBps: l.rateBps, amountCents: l.amountCents, status: stage, mode: s.mode, ruleSnapshot: snapshotOf(run.plan, l.tier, l.basis) },
    });
  }
}

const snapshotOf = (plan: PlanVersion, tier: string, basis: string): Prisma.InputJsonObject => ({ plan: plan.plan.code, planVersionId: plan.id, version: plan.version, label: plan.label, tier, basis });

const journalKey = (dedupeKey: string) => `commission:${dedupeKey}`;

/**
 * Brings posted commissions for a funding into line with the fee collected so far. Each receipt posts only the
 * difference, so split payments, partial refunds and reversals all converge on the same answer and a principal-based
 * override is never paid once per instalment.
 */
export async function accrue(tx: Tx, receiptId: string): Promise<{ posted: number; exception?: string }> {
  const receipt = await tx.revenueReceipt.findUniqueOrThrow({ where: { id: receiptId }, include: { funding: { include: { submission: { include: contextInclude } } } } });
  const funding = receipt.funding!;
  const s = funding.submission;
  const receipts = await tx.revenueReceipt.findMany({ where: { fundingId: funding.id, status: { in: ["CLEARED", "REVERSED"] } }, select: { amountCents: true } });
  const collected = sum(receipts.map((r) => r.amountCents));

  const raise = async (code: string, detail: Prisma.InputJsonObject) => {
    const open = await tx.calculationException.findFirst({ where: { receiptId, status: "OPEN" } });
    if (open) await tx.calculationException.update({ where: { id: open.id }, data: { code, detail } });
    else await tx.calculationException.create({ data: { receiptId, fundingId: funding.id, code, detail } });
    await audit(tx, null, "commission.exception", "RevenueReceipt", receiptId, { code });
    return { posted: 0, exception: code };
  };

  const run = await runEngine(tx, s, collected, funding.fundedCents);
  if (!run.result) return run.reason === "NO_MEMBER" ? { posted: 0 } : raise("NO_PLAN", { message: "No compensation plan was active when the application was submitted." });
  if (!run.result.ok) {
    const t = run.result.totals;
    return raise(run.result.code, {
      message: run.result.message, collected: String(t.collectedCents), limit: String(t.limitCents), obligations: String(t.obligationsCents),
      lines: run.result.lines.map((l) => ({ kind: l.kind, level: l.level, tier: l.tier, amount: String(l.amountCents) })),
    });
  }

  const existing = await tx.commissionEntry.findMany({ where: { fundingId: funding.id, receiptId: { not: null }, status: { notIn: ["REVERSED", "SUPERSEDED"] } } });
  const permitted = await evaluateCompliance({ jurisdiction: s.application.jurisdiction, productId: s.productId, activity: "MEMBER_COMPENSATION", compPlanVersionId: run.plan.id }, tx);
  let posted = 0;
  for (const l of run.result.lines) {
    const already = sum(existing.filter((e) => e.memberId === l.memberId && e.kind === l.kind && e.level === l.level).map((e) => e.amountCents));
    const delta = l.amountCents - already;
    if (delta === 0n) continue;
    const member = await tx.member.findUniqueOrThrow({ where: { id: l.memberId }, select: { status: true } });
    const hold = !permitted.allowed ? permitted.reason : !["ACTIVE", "LEFT"].includes(member.status) ? "Member is not active." : null;
    const dedupeKey = `${receiptId}:${l.memberId}:${l.kind}:${l.level}`;
    const entry = await tx.commissionEntry.create({
      data: {
        dedupeKey, memberId: l.memberId, submissionId: s.id, fundingId: funding.id, receiptId, kind: l.kind, level: l.level, basisCents: l.basisCents, rateBps: l.rateBps, amountCents: delta,
        status: hold ? "COMPLIANCE_HOLD" : "CLEARED", statusReason: hold, mode: s.mode, ruleSnapshot: snapshotOf(run.plan, l.tier, l.basis),
      },
    });
    await post(tx, { book: "TRANSACTION_COMMISSION", key: journalKey(dedupeKey), description: `${l.kind.toLowerCase()} commission`, refType: "CommissionEntry", refId: entry.id, mode: s.mode },
      { account: "COMMISSION_EXPENSE" }, { account: "COMMISSION_PAYABLE", memberId: l.memberId }, delta);
    posted++;
  }
  await tx.commissionEntry.updateMany({ where: { fundingId: funding.id, status: { in: ESTIMATES } }, data: { status: "SUPERSEDED" } });
  await tx.calculationException.updateMany({ where: { fundingId: funding.id, status: "OPEN" }, data: { status: "RESOLVED", resolution: "Covered by a later calculation", resolvedAt: new Date() } });
  return { posted };
}

/** Entries not yet in a payout are reversed outright. Paid ones stay, and accrue() posts the recovery as a negative entry. */
export async function reverseUnpaidEntries(tx: Tx, receiptId: string, reason: string) {
  const entries = await tx.commissionEntry.findMany({ where: { receiptId, status: { in: UNPAID }, payoutItemId: null } });
  for (const e of entries) {
    await tx.commissionEntry.update({ where: { id: e.id }, data: { status: "REVERSED", statusReason: reason } });
    await tx.dispute.updateMany({ where: { commissionEntryId: e.id, status: "OPEN" }, data: { status: "RESOLVED", resolution: reason, resolvedAt: new Date() } });
    await reverse(tx, journalKey(e.dedupeKey), `reversal:${journalKey(e.dedupeKey)}`, "Commission reversed");
  }
}

export async function approveCommissions(actor: Actor, ids: string[]) {
  requirePermission(actor, "finance.manage");
  if (!ids.length) throw new AppError("Select at least one commission.");
  return serializable(async (tx) => {
    const own = actor.memberId ? await tx.commissionEntry.count({ where: { id: { in: ids }, memberId: actor.memberId } }) : 0;
    if (own) throw blocked("Someone else must approve commissions that are payable to you.");
    const { count } = await tx.commissionEntry.updateMany({ where: { id: { in: ids }, status: "CLEARED" }, data: { status: "APPROVED", approvedBy: actor.userId, approvedAt: new Date() } });
    if (count !== ids.length) throw conflict("Some of these are no longer cleared. Refresh and try again.");
    for (const id of ids) await audit(tx, actor, "commission.approved", "CommissionEntry", id);
    return count;
  });
}

/** Rechecks the reason for the hold. There is deliberately no way to override it by hand. */
export async function recheckHold(actor: Actor, id: string) {
  requirePermission(actor, "finance.manage");
  await serializable(async (tx) => {
    const e = await tx.commissionEntry.findUnique({ where: { id }, include: { member: true, funding: { include: { submission: { include: contextInclude } } } } });
    if (!e?.funding || e.status !== "COMPLIANCE_HOLD") throw conflict("This commission is not on hold.");
    if (!["ACTIVE", "LEFT"].includes(e.member.status)) throw blocked("The member is not active.");
    const s = e.funding.submission;
    const planVersionId = (e.ruleSnapshot as { planVersionId: string }).planVersionId;
    const r = await evaluateCompliance({ jurisdiction: s.application.jurisdiction, productId: s.productId, activity: "MEMBER_COMPENSATION", compPlanVersionId: planVersionId }, tx);
    if (!r.allowed) throw blocked(r.reason, "COMPLIANCE_BLOCKED");
    await tx.commissionEntry.update({ where: { id }, data: { status: "CLEARED", statusReason: null } });
    await audit(tx, actor, "commission.hold_released", "CommissionEntry", id, { policyId: r.policyId });
  });
}

export async function resolveException(actor: Actor, id: string, action: "RETRY" | "NO_COMMISSION", note: string) {
  requirePermission(actor, "finance.manage");
  return serializable(async (tx) => {
    const x = await tx.calculationException.findUnique({ where: { id } });
    if (!x || x.status !== "OPEN") throw conflict("This exception is already resolved.");
    if (action === "RETRY") return accrue(tx, x.receiptId);
    if (note.trim().length < 10) throw new AppError("Explain why no commission is payable.");
    await tx.calculationException.update({ where: { id }, data: { status: "RESOLVED", resolution: note.trim(), resolvedBy: actor.userId, resolvedAt: new Date() } });
    await audit(tx, actor, "commission.exception_closed", "CalculationException", id, { note });
    return { posted: 0 };
  });
}

export async function openDispute(actor: Actor, entryId: string, reason: string) {
  const memberId = requireMember(actor);
  if (reason.trim().length < 10) throw new AppError("Tell us what looks wrong.");
  await serializable(async (tx) => {
    const e = await tx.commissionEntry.findFirst({ where: { id: entryId, memberId } });
    if (!e) throw notFound("Commission");
    if (!["CLEARED", "APPROVED", "COMPLIANCE_HOLD"].includes(e.status) || e.payoutItemId) throw conflict("This commission cannot be disputed here. Contact support instead.");
    await tx.dispute.create({ data: { memberId, commissionEntryId: entryId, priorStatus: e.status, reason: reason.trim() } });
    await tx.commissionEntry.update({ where: { id: entryId }, data: { status: "DISPUTED" } });
    await audit(tx, actor, "commission.disputed", "CommissionEntry", entryId);
  });
}

export async function resolveDispute(actor: Actor, id: string, resolution: string) {
  requirePermission(actor, "finance.manage");
  if (resolution.trim().length < 5) throw new AppError("Write a short resolution for the member.");
  await serializable(async (tx) => {
    const d = await tx.dispute.findUnique({ where: { id } });
    if (!d || d.status !== "OPEN") throw conflict("This dispute is already resolved.");
    await tx.dispute.update({ where: { id }, data: { status: "RESOLVED", resolution: resolution.trim(), resolvedBy: actor.userId, resolvedAt: new Date() } });
    await tx.commissionEntry.updateMany({ where: { id: d.commissionEntryId, status: "DISPUTED" }, data: { status: d.priorStatus } });
    await audit(tx, actor, "dispute.resolved", "Dispute", id);
  });
}

/** Partner names and submission details are internal, so the member sees only the application reference. */
export async function memberCommissions(actor: Actor, page: number) {
  const memberId = requireMember(actor);
  const where = { memberId, status: { not: "SUPERSEDED" as const } };
  const [rows, total, groups] = await Promise.all([
    db.commissionEntry.findMany({
      where, ...pageArgs(page), orderBy: { createdAt: "desc" },
      select: { id: true, kind: true, level: true, basisCents: true, rateBps: true, amountCents: true, status: true, statusReason: true, createdAt: true, payoutItemId: true, submissionId: true, disputes: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, resolution: true } } },
    }),
    db.commissionEntry.count({ where }),
    db.commissionEntry.groupBy({ by: ["status"], where, _sum: { amountCents: true } }),
  ]);
  const apps = await db.submission.findMany({ where: { id: { in: rows.map((r) => r.submissionId) } }, select: { id: true, application: { select: { applicationNumber: true, attributedMemberId: true } } } });
  const byId = new Map(apps.map((a) => [a.id, a.application]));
  return {
    total, totals: Object.fromEntries(groups.map((g) => [g.status, g._sum.amountCents ?? 0n])) as Partial<Record<CommissionStatus, bigint>>,
    // Overrides come from another member's customer, so that application number is withheld.
    rows: rows.map((r) => ({ ...r, reference: byId.get(r.submissionId)?.attributedMemberId === memberId ? byId.get(r.submissionId)!.applicationNumber : "Team referral" })),
  };
}

export async function listCommissions(actor: Actor, q: { page: number; status?: string; member?: string }) {
  requirePermission(actor, "finance.read");
  const where: Prisma.CommissionEntryWhereInput = {
    status: q.status ? (q.status as CommissionStatus) : { not: "SUPERSEDED" }, ...(q.member ? { member: { memberNumber: q.member.toUpperCase() } } : {}),
  };
  const [rows, total] = await Promise.all([
    db.commissionEntry.findMany({ where, ...pageArgs(q.page), orderBy: { createdAt: "desc" }, include: { member: { select: { memberNumber: true, displayName: true } }, funding: { select: { externalRef: true } } } }),
    db.commissionEntry.count({ where }),
  ]);
  return { rows, total };
}
