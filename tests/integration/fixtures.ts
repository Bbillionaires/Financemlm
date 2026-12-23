import { expect } from "vitest";
import { finalizeUpload, initUpload } from "@/server/documents/service";
import { drainOutbox } from "@/server/outbox";
import { localStorage } from "@/server/storage";
import { pdf } from "../files";
import { db } from "@/lib/db";
import { createDemoClient, createDemoMember, createStaff } from "@/server/seed/demo";
import { startApplication, submitApplication } from "@/server/applications";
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
  const answers = o.productCode === "EQUIPMENT" ? { equipment: "Oven", condition: "New", monthlyRevenue: "1", monthsInBusiness: "3" } : MCA_ANSWERS;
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
