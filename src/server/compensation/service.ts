import "server-only";
import { db, serializable } from "@/lib/db";
import { AppError, blocked, conflict, forbidden, notFound } from "@/lib/errors";
import { audit } from "../audit";
import { requirePermission, type Actor } from "../actor";
import { termsOf } from "../finance/commissions";
import { thresholdsOf, type Threshold } from "../partners/ranks";
import { calculate, simulateSubscriptionReferral } from "./engine";

export async function listPlanVersions(actor: Actor) {
  requirePermission(actor, "finance.read");
  return db.compensationPlanVersion.findMany({ include: { plan: true, rules: { orderBy: [{ kind: "asc" }, { level: "asc" }, { rateBps: "asc" }] } }, orderBy: [{ plan: { code: "asc" } }, { version: "asc" }] });
}

/** The rates of the plan in use, for the public membership page. Null unless members can earn by results and by package. */
export async function publicRates() {
  const v = await db.compensationPlanVersion.findFirst({ where: { status: { in: ["SANDBOX_ACTIVE", "APPROVED"] } }, orderBy: { createdAt: "desc" }, include: { rules: true } });
  if (v?.tierSource !== "COMBINED") return null;
  const rate = (kind: string, tier: string, level: number) => v.rules.find((r) => r.kind === kind && r.tier === tier && r.level === level && !r.productId)?.rateBps ?? 0;
  return {
    approved: v.status === "APPROVED", keepBps: v.minRetentionBps, startBps: rate("DIRECT", "FREE", 0),
    levels: thresholdsOf(v).slice(1).map((l) => ({ volumeCents: BigInt(l.volumeCents), rateBps: rate("DIRECT", l.rank, 0) })),
    direct: (code: string) => rate("DIRECT", code, 0), sponsor: (code: string) => rate("OVERRIDE", code, 1),
  };
}

/** Writes nothing. Results are illustrations, not offers or approvals. */
export async function simulate(actor: Actor, input: { planVersionId: string; productCode: string; principalCents: bigint; collectedCents: bigint; tiers: string[]; recruits: number }) {
  requirePermission(actor, "finance.read");
  const [plan, product] = await Promise.all([
    db.compensationPlanVersion.findUnique({ where: { id: input.planVersionId }, include: { plan: true, rules: true } }), db.product.findUnique({ where: { code: input.productCode } }),
  ]);
  if (!plan || !product) throw notFound("Plan or product");
  const tiers = input.tiers.filter(Boolean);
  if (!tiers.length) throw new AppError("Choose the direct member's tier.");
  const result = calculate({
    plan: termsOf(plan), productId: product.id, compensationAllowed: product.referralCompAllowed && !product.residentialMortgage, collectedCents: input.collectedCents, principalCents: input.principalCents,
    participants: tiers.map((tier, level) => ({ memberId: level === 0 ? "direct" : `sponsor-${level}`, level, tier })),
  });
  return { plan, product, result, subscriptionScenarioCents: tiers[1] ? simulateSubscriptionReferral(plan.rules, tiers[1], input.recruits) : 0n };
}

export type VersionInput = { label: string; overrideBasis: "COLLECTED_FEE" | "FUNDED_PRINCIPAL"; maxDepth: number; minRetentionBps: number; reserveBps: number; rates: { kind: string; tier: string; level: number; rateBps: number; capCents: bigint | null }[]; thresholds?: Threshold[] };

/** Versions are never edited after creation, so any past calculation can be explained. */
export async function createVersion(actor: Actor, fromId: string, input: VersionInput) {
  requirePermission(actor, "compensation.manage");
  if (input.maxDepth < 0 || input.maxDepth > 5) throw new AppError("Depth must be between 0 and 5 sponsor levels.");
  if (input.minRetentionBps + input.reserveBps > 10_000) throw new AppError("Retention and reserve cannot exceed 100%.");
  if (!input.label.trim()) throw new AppError("Give this version a name.");
  return serializable(async (tx) => {
    const from = await tx.compensationPlanVersion.findUnique({ where: { id: fromId }, include: { rules: true } });
    if (!from) throw notFound("Plan version");
    // Only the amounts can change. The lowest level always starts at zero, so everyone has one.
    const thresholds = thresholdsOf(from).map((t, i) => (i === 0 ? t : (input.thresholds?.find((x) => x.rank === t.rank) ?? t)));
    if (thresholds.some((t, i) => i > 0 && t.volumeCents <= thresholds[i - 1]!.volumeCents)) throw new AppError("Each level must need more funding than the one before it.");
    const last = await tx.compensationPlanVersion.aggregate({ where: { planId: from.planId }, _max: { version: true } });
    const rateOf = (r: (typeof from.rules)[number]) => input.rates.find((x) => x.kind === r.kind && x.tier === r.tier && x.level === r.level);
    const kept = from.rules.map((r) => ({ kind: r.kind, tier: r.tier, level: r.level, productId: r.productId, fixedCents: r.fixedCents, rateBps: rateOf(r)?.rateBps ?? r.rateBps, capCents: rateOf(r) ? rateOf(r)!.capCents : r.capCents }));
    const added = input.rates.filter((x) => !from.rules.some((r) => r.kind === x.kind && r.tier === x.tier && r.level === x.level)).map((x) => ({ ...x, productId: null, fixedCents: 0n }));
    const v = await tx.compensationPlanVersion.create({
      data: {
        planId: from.planId, version: (last._max.version ?? 0) + 1, label: input.label.trim(), tierSource: from.tierSource, overrideBasis: input.overrideBasis, maxDepth: input.maxDepth,
        minRetentionBps: input.minRetentionBps, reserveBps: input.reserveBps, rankThresholds: thresholds, rules: { create: [...kept, ...added] },
      },
    });
    await audit(tx, actor, "compensation.version_created", "CompensationPlanVersion", v.id, { version: v.version });
    return v;
  });
}

/** Used for new sandbox applications from now on. Submitted applications keep the version they were frozen with. */
export async function activateInSandbox(actor: Actor, id: string) {
  requirePermission(actor, "compensation.manage");
  await serializable(async (tx) => {
    const v = await tx.compensationPlanVersion.findUnique({ where: { id } });
    if (!v || v.status !== "DRAFT") throw conflict("Only a draft can be activated.");
    if (await tx.compensationPlanVersion.count({ where: { status: "APPROVED" } })) throw blocked("A counsel-approved plan is active.");
    await tx.compensationPlanVersion.updateMany({ where: { status: "SANDBOX_ACTIVE" }, data: { status: "RETIRED" } });
    await tx.compensationPlanVersion.update({ where: { id }, data: { status: "SANDBOX_ACTIVE" } });
    await audit(tx, actor, "compensation.sandbox_activated", "CompensationPlanVersion", id);
  });
}

/** What counsel's written approval must address before the approval step makes sense. */
export const productionCautions = (v: { tierSource: string }) =>
  v.tierSource === "COMBINED" ? ["Members can pay for a higher rate. Counsel's written approval must cover that, for named states and products"] : [];

/** Reasons a version can never be a production plan, whoever signs it. */
export function productionObjections(v: { tierSource: string; rules: { kind: string }[] }): string[] {
  return [
    ...(v.tierSource === "SUBSCRIPTION" ? ["Earning tiers depend on a paid subscription"] : []),
    ...(v.rules.some((r) => r.kind === "SUBSCRIPTION_REFERRAL") ? ["It pays for recruiting subscribers"] : []),
  ];
}

export async function approveForProduction(actor: Actor, id: string, approvalRef: string) {
  if (!actor.roles.includes("SUPERADMIN")) throw forbidden("Only a superadmin can approve a production plan.");
  if (approvalRef.trim().length < 15) throw new AppError("Reference counsel's written approval of this exact version.");
  await serializable(async (tx) => {
    const v = await tx.compensationPlanVersion.findUnique({ where: { id }, include: { rules: true } });
    if (!v || !["DRAFT", "SANDBOX_ACTIVE"].includes(v.status)) throw conflict("This version cannot be approved.");
    const objections = productionObjections(v);
    if (objections.length) throw blocked(`This plan cannot be used in production: ${objections.join("; ")}.`);
    if (!(await tx.launchGate.findFirst({ where: { code: "03_COMPENSATION", signedAt: { not: null } } }))) throw blocked("The compensation launch gate is not signed.", "LAUNCH_GATE");
    await tx.compensationPlanVersion.updateMany({ where: { status: { in: ["APPROVED", "SANDBOX_ACTIVE"] } }, data: { status: "RETIRED" } });
    await tx.compensationPlanVersion.update({ where: { id }, data: { status: "APPROVED", approvalRef, approvedBy: actor.userId } });
    await audit(tx, actor, "compensation.production_approved", "CompensationPlanVersion", id, { approvalRef });
  });
}
