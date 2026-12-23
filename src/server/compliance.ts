import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db, type Tx } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError, blocked, conflict, forbidden } from "@/lib/errors";
import { audit } from "./audit";
import { requirePermission, type Actor } from "./actor";

export const ACTIVITIES = ["INTAKE", "PARTNER_SUBMISSION", "MEMBER_COMPENSATION"] as const;
export type Activity = (typeof ACTIVITIES)[number];

export type ComplianceQuery = {
  jurisdiction: string; productId: string; activity: Activity;
  partnerId?: string; compPlanVersionId?: string; at?: Date;
};
export type ComplianceResult = { allowed: true; policyId: string; conditions: string | null } | { allowed: false; reason: string };

/**
 * Default deny. A row that names a partner or compensation plan only covers that one; a query that involves a partner
 * needs a row naming that partner, so a general approval never silently extends to a new destination.
 */
export async function evaluateCompliance(q: ComplianceQuery, tx: Tx = db): Promise<ComplianceResult> {
  const at = q.at ?? new Date();
  const row = await tx.jurisdictionPolicy.findFirst({
    where: {
      jurisdiction: q.jurisdiction, productId: q.productId, activity: q.activity, mode: env().APP_MODE, decision: "APPROVED", revokedAt: null,
      effectiveFrom: { lte: at }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
      partnerId: q.partnerId ?? null, compPlanVersionId: q.compPlanVersionId ?? null,
    },
    orderBy: { decidedAt: "desc" },
  });
  if (row) return { allowed: true, policyId: row.id, conditions: row.conditions };
  return { allowed: false, reason: `No current ${env().APP_MODE} approval for ${q.activity.toLowerCase().replaceAll("_", " ")} in ${q.jurisdiction}.` };
}

export async function requireCompliance(q: ComplianceQuery, tx: Tx = db) {
  const r = await evaluateCompliance(q, tx);
  if (!r.allowed) throw blocked(r.reason, "COMPLIANCE_BLOCKED");
  return r;
}

export async function openGates(tx: Tx = db) {
  return tx.launchGate.findMany({ where: { signedAt: null }, orderBy: { code: "asc" } });
}

/** Live mode needs APP_MODE=live *and* every launch gate signed. Called before anything with real-world effect. */
export async function assertModeAllowed(tx: Tx = db): Promise<"sandbox" | "live"> {
  if (env().APP_MODE === "sandbox") return "sandbox";
  const [open, total] = await Promise.all([openGates(tx), tx.launchGate.count()]);
  if (total === 0 || open.length) throw blocked(`Live activity is blocked. ${open.length || "All"} launch gates are not signed.`, "LAUNCH_GATE");
  return "live";
}

/** States where a product can currently be applied for. */
export async function openStates(productId: string): Promise<string[]> {
  const now = new Date();
  const rows = await db.jurisdictionPolicy.findMany({
    where: { productId, activity: "INTAKE", mode: env().APP_MODE, decision: "APPROVED", revokedAt: null, partnerId: null, effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }] },
    select: { jurisdiction: true }, distinct: ["jurisdiction"], orderBy: { jurisdiction: "asc" },
  });
  return rows.map((r) => r.jurisdiction);
}

export type PolicyInput = {
  jurisdiction: string; productId: string; activity: Activity; partnerId?: string; compPlanVersionId?: string;
  requiredLicense?: string; source: string; reviewer: string; conditions?: string; effectiveFrom: Date; effectiveTo?: Date;
};

export async function proposePolicy(actor: Actor, input: PolicyInput) {
  requirePermission(actor, "compliance.propose");
  if (!/^[A-Z]{2}$/.test(input.jurisdiction)) throw new AppError("Use a two-letter state code.");
  if (input.effectiveTo && input.effectiveTo <= input.effectiveFrom) throw new AppError("The end date must be after the start date.");
  if (input.activity === "PARTNER_SUBMISSION" && !input.partnerId) throw new AppError("Submission approvals must name the partner.");
  if (input.activity === "MEMBER_COMPENSATION" && !input.compPlanVersionId) throw new AppError("Compensation approvals must name the compensation plan version.");
  const product = await db.product.findUniqueOrThrow({ where: { id: input.productId } });
  if (input.activity === "MEMBER_COMPENSATION" && !product.referralCompAllowed) throw blocked(`Referral compensation is prohibited for ${product.name}.`);
  return db.$transaction(async (tx) => {
    const row = await tx.jurisdictionPolicy.create({ data: { ...input, mode: env().APP_MODE, proposedBy: actor.userId } });
    await audit(tx, actor, "compliance.proposed", "JurisdictionPolicy", row.id, { jurisdiction: row.jurisdiction, activity: row.activity, product: product.code });
    return row;
  });
}

export async function decidePolicy(actor: Actor, id: string, decision: "APPROVED" | "REJECTED") {
  requirePermission(actor, "compliance.decide");
  await db.$transaction(async (tx) => {
    const row = await tx.jurisdictionPolicy.findUniqueOrThrow({ where: { id } });
    if (row.decision !== "PROPOSED") throw conflict("This proposal was already decided.");
    if (row.proposedBy === actor.userId) throw forbidden("A different person must approve a proposal you made.");
    await tx.jurisdictionPolicy.update({ where: { id }, data: { decision, decidedBy: actor.userId, decidedAt: new Date() } });
    await audit(tx, actor, `compliance.${decision.toLowerCase()}`, "JurisdictionPolicy", id);
  });
}

export async function revokePolicy(actor: Actor, id: string, reason: string) {
  requirePermission(actor, "compliance.decide");
  await db.$transaction(async (tx) => {
    const { count } = await tx.jurisdictionPolicy.updateMany({ where: { id, decision: "APPROVED", revokedAt: null }, data: { revokedAt: new Date(), revokedReason: reason } });
    if (!count) throw conflict("Only a current approval can be revoked.");
    await audit(tx, actor, "compliance.revoked", "JurisdictionPolicy", id, { reason });
  });
}

export async function listPolicies(actor: Actor, q: { state?: string; activity?: string }) {
  requirePermission(actor, "compliance.propose");
  const where: Prisma.JurisdictionPolicyWhereInput = { ...(q.state ? { jurisdiction: q.state } : {}), ...(q.activity ? { activity: q.activity } : {}) };
  return db.jurisdictionPolicy.findMany({ where, include: { product: { select: { name: true } }, partner: { select: { name: true } } }, orderBy: [{ createdAt: "desc" }], take: 200 });
}

export async function signGate(actor: Actor, code: string, evidence: string) {
  if (!actor.roles.includes("SUPERADMIN")) throw forbidden("Only a superadmin can sign launch gates.");
  if (evidence.trim().length < 20) throw new AppError("Describe the evidence: document name, date, and who issued it.");
  await db.$transaction(async (tx) => {
    const { count } = await tx.launchGate.updateMany({ where: { code, signedAt: null }, data: { evidence, signedBy: actor.userId, signedName: actor.name, signedAt: new Date() } });
    if (!count) throw conflict("This gate is already signed.");
    await audit(tx, actor, "launch_gate.signed", "LaunchGate", code);
  });
}

export async function reopenGate(actor: Actor, code: string, reason: string) {
  requirePermission(actor, "compliance.decide");
  await db.$transaction(async (tx) => {
    await tx.launchGate.update({ where: { code }, data: { signedAt: null, signedBy: null, signedName: null } });
    await audit(tx, actor, "launch_gate.reopened", "LaunchGate", code, { reason });
  });
}
