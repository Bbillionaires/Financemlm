import "server-only";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError, blocked, notFound } from "@/lib/errors";
import { audit } from "../audit";
import { requirePermission, type Actor } from "../actor";

/** Account identifiers and internal notes are for partner managers only. */
export async function listPartners(actor: Actor) {
  requirePermission(actor, "submissions.read");
  return db.partner.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { submissions: true, accounts: true } }, products: { where: { enabled: true }, select: { id: true } } } });
}

export async function getPartner(actor: Actor, id: string) {
  requirePermission(actor, "partners.manage");
  const p = await db.partner.findUnique({ where: { id }, include: { accounts: true, products: { include: { product: true } } } });
  if (!p) throw notFound("Partner");
  return p;
}

export async function setPartnerStatus(actor: Actor, id: string, status: "CANDIDATE" | "ONBOARDING" | "APPROVED" | "DISABLED", evidence: string) {
  requirePermission(actor, "partners.manage");
  if (status === "APPROVED" && evidence.trim().length < 15) throw new AppError("Name the signed agreement that approves this partner.");
  await db.$transaction(async (tx) => {
    const before = await tx.partner.findUniqueOrThrow({ where: { id } });
    if (before.adapter === "stub" && ["ONBOARDING", "APPROVED"].includes(status)) throw blocked("Choose a manual or integrated process for this partner first.");
    await tx.partner.update({ where: { id }, data: { status } });
    await audit(tx, actor, "partner.status_changed", "Partner", id, { from: before.status, to: status, evidence });
  });
}

export async function updatePartner(actor: Actor, id: string, input: { adapter: "manual" | "mock" | "stub"; subAffiliatesAllowed: boolean; customerDisclosure: string; internalNotes?: string }) {
  requirePermission(actor, "partners.manage");
  if (input.customerDisclosure.trim().length < 20) throw new AppError("Write the disclosure customers see before they consent.");
  if (input.adapter === "mock" && env().APP_MODE === "live") throw blocked("The mock adapter cannot be used in live mode.");
  await db.$transaction(async (tx) => { await tx.partner.update({ where: { id }, data: input }); await audit(tx, actor, "partner.updated", "Partner", id, { adapter: input.adapter }); });
}

export async function saveAccount(actor: Actor, partnerId: string, input: { id?: string; label: string; holderName: string; externalId?: string; credentialRef?: string; status: "PENDING" | "APPROVED" | "DISABLED"; termsReference?: string }) {
  requirePermission(actor, "partners.manage");
  // Only the *name* of a secret is accepted, which also catches someone pasting the secret itself.
  if (input.credentialRef && !/^PARTNER_[A-Z0-9_]{2,60}$/.test(input.credentialRef)) throw new AppError("Enter the name of an environment secret such as PARTNER_DAC_KEY, never the secret itself.");
  if (input.status === "APPROVED" && !input.termsReference?.trim()) throw new AppError("Name the terms or authorization that approve this account.");
  await db.$transaction(async (tx) => {
    const { id, ...data } = input;
    if (id && !(await tx.partnerAccount.findFirst({ where: { id, partnerId } }))) throw notFound("Account");
    const row = id ? await tx.partnerAccount.update({ where: { id }, data }) : await tx.partnerAccount.create({ data: { ...data, partnerId, mode: env().APP_MODE } });
    await audit(tx, actor, id ? "partner_account.updated" : "partner_account.created", "PartnerAccount", row.id, { status: input.status });
  });
}

export async function savePartnerProduct(actor: Actor, partnerId: string, productId: string, input: { enabled: boolean; states: string[]; minAmountCents: bigint; maxAmountCents: bigint; expectedFeeBps: number; underlyingLenders: string[] }) {
  requirePermission(actor, "partners.manage");
  if (input.states.some((s) => !/^[A-Z]{2}$/.test(s))) throw new AppError("Use two-letter state codes.");
  if (input.minAmountCents < 0n || input.maxAmountCents < input.minAmountCents) throw new AppError("Check the amount range.");
  await db.$transaction(async (tx) => {
    const row = await tx.partnerProduct.upsert({ where: { partnerId_productId: { partnerId, productId } }, create: { partnerId, productId, ...input }, update: input });
    await audit(tx, actor, "partner_product.saved", "PartnerProduct", row.id, { enabled: input.enabled, states: input.states });
  });
}
