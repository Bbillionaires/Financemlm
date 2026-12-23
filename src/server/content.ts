import "server-only";
import { db, serializable } from "@/lib/db";
import { AppError, conflict, notFound } from "@/lib/errors";
import { requireMember, requirePermission, type Actor } from "./actor";
import { hasFeature } from "./applications";
import { audit } from "./audit";

export const AGREEMENT_CODES = ["TERMS", "PRIVACY", "MEMBER_AGREEMENT", "COMPLIANCE_TRAINING"] as const;

export const currentAgreement = (code: string) => db.agreement.findFirst({ where: { code, status: "PUBLISHED" }, orderBy: { version: "desc" } });
export async function outstandingAgreements(actor: Actor) {
  const codes = actor.memberId ? [...AGREEMENT_CODES] : ["TERMS", "PRIVACY"];
  return db.agreement.findMany({ where: { code: { in: codes }, status: "PUBLISHED", acceptances: { none: { userId: actor.userId } } }, orderBy: { code: "asc" } });
}
export const myAcceptances = (actor: Actor) => db.agreementAcceptance.findMany({ where: { userId: actor.userId }, include: { agreement: { select: { title: true, version: true, code: true, status: true } } }, orderBy: { acceptedAt: "desc" } });

export async function listAgreements(actor: Actor) {
  requirePermission(actor, "content.manage");
  return db.agreement.findMany({ orderBy: [{ code: "asc" }, { version: "desc" }], include: { _count: { select: { acceptances: true } } } });
}
export async function draftAgreement(actor: Actor, code: string, title: string, body: string) {
  requirePermission(actor, "content.manage");
  if (!(AGREEMENT_CODES as readonly string[]).includes(code)) throw new AppError("Unknown agreement.");
  if (title.trim().length < 3 || body.trim().length < 40) throw new AppError("Add a title and the full text.");
  await db.$transaction(async (tx) => {
    const last = await tx.agreement.aggregate({ where: { code }, _max: { version: true } });
    const a = await tx.agreement.create({ data: { code, version: (last._max.version ?? 0) + 1, title: title.trim(), body: body.trim() } });
    await audit(tx, actor, "agreement.drafted", "Agreement", a.id, { code, version: a.version });
  });
}
/** Everyone is asked to accept the new version. Earlier acceptances stay on record. */
export async function publishAgreement(actor: Actor, id: string) {
  requirePermission(actor, "content.manage");
  await serializable(async (tx) => {
    const a = await tx.agreement.findUnique({ where: { id } });
    if (a?.status !== "DRAFT") throw conflict("Only a draft can be published.");
    await tx.agreement.updateMany({ where: { code: a.code, status: "PUBLISHED" }, data: { status: "RETIRED" } });
    await tx.agreement.update({ where: { id }, data: { status: "PUBLISHED" } });
    await audit(tx, actor, "agreement.published", "Agreement", id, { code: a.code, version: a.version });
  });
}

const CLAIMS = /guarantee|risk.?free|instant approval|100% approv|get rich|passive income|earn \$|we lend|our loans/i;

export async function memberMaterials(actor: Actor) {
  if (!(await hasFeature(requireMember(actor), "MARKETING"))) return null;
  return db.marketingMaterial.findMany({ where: { status: "PUBLISHED" }, orderBy: { createdAt: "desc" } });
}
export async function listMaterials(actor: Actor) {
  requirePermission(actor, "content.manage");
  return db.marketingMaterial.findMany({ orderBy: { createdAt: "desc" } });
}
export async function draftMaterial(actor: Actor, input: { title: string; channel: string; body: string }) {
  requirePermission(actor, "content.manage");
  if (input.title.trim().length < 3 || input.body.trim().length < 20) throw new AppError("Add a title and the text.");
  if (CLAIMS.test(input.body)) throw new AppError("This text makes an approval, lender or earnings claim. Please reword it.");
  const m = await db.marketingMaterial.create({ data: input });
  await audit(db, actor, "material.drafted", "MarketingMaterial", m.id);
}
export async function setMaterialStatus(actor: Actor, id: string, status: "PUBLISHED" | "RETIRED") {
  requirePermission(actor, "content.manage");
  if (!(await db.marketingMaterial.findUnique({ where: { id } }))) throw notFound("Material");
  await db.marketingMaterial.update({ where: { id }, data: { status, approvedBy: status === "PUBLISHED" ? actor.userId : undefined } });
  await audit(db, actor, `material.${status.toLowerCase()}`, "MarketingMaterial", id);
}
