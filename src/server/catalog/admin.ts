import "server-only";
import { db, serializable } from "@/lib/db";
import { AppError, conflict, notFound } from "@/lib/errors";
import { env } from "@/lib/env";
import { requirePermission, type Actor } from "../actor";
import { audit } from "../audit";
import { openStates } from "../compliance";
import { isCategory } from "./defaults";
import { formDefinition } from "./forms";

/** The public list. States come from current approvals, so nothing is offered where intake is not allowed. */
export async function publicCatalog() {
  const products = await db.product.findMany({ where: { versions: { some: { status: "PUBLISHED" } } }, orderBy: { sortOrder: "asc" }, include: { versions: { where: { status: "PUBLISHED" }, orderBy: { version: "desc" }, take: 1, include: { requirements: { where: { partnerId: null }, orderBy: { sortOrder: "asc" } } } } } });
  return Promise.all(products.map(async (p) => ({ ...p, version: p.versions[0]!, states: await openStates(p.id) })));
}
export async function publicProduct(code: string) { return (await publicCatalog()).find((p) => p.code === code) ?? null; }

export async function listProducts(actor: Actor) {
  requirePermission(actor, "products.manage");
  return db.product.findMany({ orderBy: { sortOrder: "asc" }, include: { versions: { orderBy: { version: "desc" }, include: { _count: { select: { applications: true, requirements: true } } } } } });
}
export async function getProduct(actor: Actor, id: string) {
  requirePermission(actor, "products.manage");
  const p = await db.product.findUnique({ where: { id }, include: { versions: { orderBy: { version: "desc" }, include: { formSchema: true, requirements: { orderBy: { sortOrder: "asc" } }, _count: { select: { applications: true } } } } } });
  if (!p) throw notFound("Product");
  return p;
}

export type RequirementInput = { category: string; label: string; required: boolean; minFiles: number; condition?: { field: string; equals: string | boolean } | null };

/** Drafts a new version. Applications already started stay on the version they began with. */
export async function draftProductVersion(actor: Actor, productId: string, input: { minAmountCents: bigint; maxAmountCents: bigint; disclosure: string; form: unknown; requirements: RequirementInput[] }) {
  requirePermission(actor, "products.manage");
  if (input.minAmountCents < 0n || input.maxAmountCents < input.minAmountCents) throw new AppError("Check the amount range.");
  if (input.disclosure.trim().length < 20) throw new AppError("Write the disclosure customers see.");
  const form = formDefinition.safeParse(input.form);
  if (!form.success) throw new AppError(`Form: ${form.error.issues[0]?.message ?? "not valid"}`);
  const names = new Set(form.data.map((f) => f.name));
  for (const r of input.requirements) {
    if (!isCategory(r.category) || !r.label.trim() || !Number.isInteger(r.minFiles) || r.minFiles < 1 || r.minFiles > 24) throw new AppError("Each checklist item needs a known type, a name and 1 to 24 files.");
    if (r.condition && !names.has(r.condition.field)) throw new AppError(`Checklist condition refers to an unknown field: ${r.condition.field}`);
  }
  return serializable(async (tx) => {
    const product = await tx.product.findUnique({ where: { id: productId }, include: { versions: { orderBy: { version: "desc" }, take: 1, include: { requirements: { where: { partnerId: { not: null } } } } } } });
    if (!product) throw notFound("Product");
    const last = await tx.formSchema.aggregate({ where: { code: product.code }, _max: { version: true } });
    const schema = await tx.formSchema.create({ data: { code: product.code, version: (last._max.version ?? 0) + 1, definition: form.data } });
    const partnerReqs = (product.versions[0]?.requirements ?? []).map((r) => ({ partnerId: r.partnerId, category: r.category, label: r.label, required: r.required, minFiles: r.minFiles, condition: r.condition ?? undefined, sortOrder: r.sortOrder }));
    const v = await tx.productVersion.create({
      data: {
        productId, version: (product.versions[0]?.version ?? 0) + 1, formSchemaId: schema.id, minAmountCents: input.minAmountCents, maxAmountCents: input.maxAmountCents, disclosure: input.disclosure.trim(),
        requirements: { create: [...input.requirements.map((r, i) => ({ category: r.category, label: r.label.trim(), required: r.required, minFiles: r.minFiles, condition: r.condition ?? undefined, sortOrder: i })), ...partnerReqs] },
      },
    });
    await audit(tx, actor, "product.version_drafted", "ProductVersion", v.id, { product: product.code, version: v.version });
    return v;
  });
}
export async function publishProductVersion(actor: Actor, versionId: string) {
  requirePermission(actor, "products.manage");
  await serializable(async (tx) => {
    const v = await tx.productVersion.findUnique({ where: { id: versionId } });
    if (v?.status !== "DRAFT") throw conflict("Only a draft can be published.");
    await tx.productVersion.updateMany({ where: { productId: v.productId, status: "PUBLISHED" }, data: { status: "RETIRED" } });
    await tx.productVersion.update({ where: { id: versionId }, data: { status: "PUBLISHED" } });
    await audit(tx, actor, "product.version_published", "ProductVersion", versionId);
  });
}

// ───────── Membership packages ─────────

export const FEATURES = { WEBSITE: "Personal referral page and QR code", STANDARD_CRM: "Referral list and status", MARKETING: "Approved marketing library", ADVANCED_CRM: "Notes and follow-up dates", TEAM_ANALYTICS: "Team activity summary" } as const;
export async function listPlans(actor: Actor) {
  requirePermission(actor, "billing.manage");
  return db.membershipPlan.findMany({ orderBy: { sortOrder: "asc" }, include: { versions: { orderBy: { version: "desc" }, include: { _count: { select: { subscriptions: true } } } } } });
}
export async function draftPlanVersion(actor: Actor, planId: string, input: { priceCents: bigint; features: string[] }) {
  requirePermission(actor, "billing.manage");
  if (input.priceCents < 0n || input.priceCents > 1_000_00n) throw new AppError("Enter a monthly price between $0 and $1,000.");
  if (input.features.some((f) => !(f in FEATURES))) throw new AppError("Unknown feature.");
  await db.$transaction(async (tx) => {
    const plan = await tx.membershipPlan.findUnique({ where: { id: planId }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
    if (!plan) throw notFound("Plan");
    if (plan.code === "FREE" && input.priceCents !== 0n) throw new AppError("The free plan must stay free.");
    const v = await tx.membershipPlanVersion.create({ data: { planId, version: (plan.versions[0]?.version ?? 0) + 1, priceCents: input.priceCents, features: input.features } });
    await audit(tx, actor, "membership.version_drafted", "MembershipPlanVersion", v.id, { plan: plan.code, version: v.version });
  });
}
/** Existing subscribers keep the price they agreed to. */
export async function publishPlanVersion(actor: Actor, versionId: string) {
  requirePermission(actor, "billing.manage");
  await serializable(async (tx) => {
    const v = await tx.membershipPlanVersion.findUnique({ where: { id: versionId } });
    if (v?.status !== "DRAFT") throw conflict("Only a draft can be published.");
    await tx.membershipPlanVersion.updateMany({ where: { planId: v.planId, status: "PUBLISHED" }, data: { status: "RETIRED" } });
    await tx.membershipPlanVersion.update({ where: { id: versionId }, data: { status: "PUBLISHED" } });
    await audit(tx, actor, "membership.version_published", "MembershipPlanVersion", versionId, { mode: env().APP_MODE });
  });
}
