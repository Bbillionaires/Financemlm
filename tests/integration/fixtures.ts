import { expect } from "vitest";
import { finalizeUpload, initUpload } from "@/server/documents/service";
import { decideDestination, prepareSubmission, proposeDestination, recordFunding, recordManualSubmission, updateSubmissionStatus } from "@/server/partners/submissions";
import { drainOutbox } from "@/server/outbox";
import { localStorage } from "@/server/storage";
import { pdf } from "../files";
import { db } from "@/lib/db";
import { createDemoClient, createDemoMember, createStaff } from "@/server/seed/demo";
import { setApplicationStatus, startApplication, submitApplication } from "@/server/applications";
import type { Actor } from "@/server/actor";

let n = 0;
const uniq = () => `${process.pid}-${++n}`;

export const member = (o: { plan?: string; sponsorId?: string; name?: string } = {}) => {
  const id = uniq();
  return createDemoMember({ name: o.name ?? `Member ${id}`, email: `m${id}@t.test`, password: "", slug: `m-${id}`, plan: o.plan, sponsorId: o.sponsorId });
};
export const client = (memberId?: string) => { const id = uniq(); return createDemoClient({ first: "Casey", last: `Client${id}`, email: `c${id}@t.test`, password: "", memberId }); };
export const staff = (role: Parameters<typeof createStaff>[3]) => createStaff(`${role} ${uniq()}`, `s${uniq()}@t.test`, "", role);

export const MCA_ANSWERS = { useOfFunds: "Inventory", monthlyRevenue: "40000", monthsInBusiness: "30" };

export async function submitted(actor: Actor, clientId: string, o: { amountCents?: bigint; productCode?: string } = {}) {
  const app = await startApplication(actor, { clientId, productCode: o.productCode ?? "MCA", state: "FL", amountCents: o.amountCents ?? 100_000_00n, business: { legalName: "Test Co LLC", entityType: "LLC" } });
  const answers = o.productCode === "EQUIPMENT" ? { equipment: "Oven", condition: "New", monthlyRevenue: "1", monthsInBusiness: "36" } : MCA_ANSWERS;
  const r = await submitApplication(actor, app.id, answers, { agreed: true, ipHash: null });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return db.application.findUniqueOrThrow({ where: { id: app.id } });
}
export const code = (c: string) => expect.objectContaining({ code: c });

export async function upload(actor: Actor, clientId: string, o: { category?: string; name?: string; data?: Buffer; applicationId?: string; requestItemId?: string; documentId?: string; drain?: boolean } = {}) {
  const data = o.data ?? pdf(uniq());
  const { drain, data: _d, name, ...rest } = o;
  const init = await initUpload(actor, { clientId, category: "BANK_STATEMENT", fileName: name ?? "statement.pdf", size: data.length, ...rest });
  const v = await db.documentVersion.findUniqueOrThrow({ where: { id: init.versionId } });
  await localStorage().write(v.storageKey, data);
  const result = await finalizeUpload(actor, init.versionId);
  if (drain !== false) await drainOutbox(100);
  return { ...init, result };
}
export const versionState = async (id: string) => (await db.documentVersion.findUniqueOrThrow({ where: { id } })).state;

export async function ready(o: { memberId?: string; amountCents?: bigint } = {}) {
  const c = await client(o.memberId);
  const intake = await staff("INTAKE_REVIEWER");
  const app = await submitted(c.actor, c.client.id, { productCode: "EQUIPMENT", amountCents: o.amountCents });
  await upload(c.actor, c.client.id, { applicationId: app.id, category: "INVOICE", drain: false });
  for (let i = 0; i < 3; i++) await upload(c.actor, c.client.id, { applicationId: app.id, drain: false });
  await drainOutbox(200);
  await setApplicationStatus(intake, app.id, "READY");
  return { ...c, app, intake };
}

export async function prepared(ctx: Awaited<ReturnType<typeof ready>>, partnerCode = "DAC", ack = false) {
  const partner = await db.partner.findUniqueOrThrow({ where: { code: partnerCode } });
  await proposeDestination(ctx.intake, ctx.app.id, partner.id);
  const p = await db.destinationProposal.findFirstOrThrow({ where: { applicationId: ctx.app.id, partnerId: partner.id, status: "PENDING" } });
  await decideDestination(ctx.actor, p.id, true, null);
  return prepareSubmission(ctx.intake, p.id, ack);
}

/** Runs an application all the way to a funded submission. */
export async function funded(o: { memberId?: string; principal?: bigint; fee?: bigint } = {}) {
  const principal = o.principal ?? 100_000_00n;
  const ctx = await ready({ memberId: o.memberId, amountCents: principal });
  const s = await prepared(ctx);
  await recordManualSubmission(ctx.intake, s.id, `DAC-${uniq()}`);
  await updateSubmissionStatus(ctx.intake, s.id, "APPROVED");
  const ref = `F-${uniq()}`;
  await recordFunding(ctx.intake, s.id, { externalRef: ref, fundedCents: principal, expectedFeeCents: o.fee ?? 10_000_00n, fundedOn: new Date("2026-12-01"), isRenewal: false });
  const funding = await db.funding.findFirstOrThrow({ where: { submissionId: s.id } });
  return { ...ctx, submission: s, funding, ref };
}
