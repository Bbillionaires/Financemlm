"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { env } from "@/lib/env";
import { forbidden } from "@/lib/errors";
import { action, publicError, type Fields } from "@/server/action";
import type { Actor } from "@/server/actor";
import { postMessage, saveDraft, startApplication, submitApplication, withdrawApplication } from "@/server/applications";
import { chooseAttribution } from "@/server/attribution";
import { activeClient, CLIENT_COOKIE } from "@/server/client-context";
import { addRepresentative, removeRepresentative, requestData, updateClientProfile } from "@/server/clients";
import { deleteDocument, finalizeUpload, initUpload, linkDocument } from "@/server/documents/service";
import { decodeVin } from "@/server/integrations";
import { decideDestination, revokeConsent } from "@/server/partners/submissions";
import { rateLimit } from "@/server/rate-limit";
import { acceptAgreement } from "@/server/registration";
import { clientIpHash, currentActor } from "@/server/session";
import { closeTicket, markAllRead, openTicket, replyTicket } from "@/server/support";
import { z } from "zod";

const file = async (a: Actor) => { const id = await activeClient(a); if (!id) throw forbidden("Add a customer profile first."); return id; };

export const switchCustomer = action(async (_a, f) => {
  (await cookies()).set(CLIENT_COOKIE, f.id("clientId"), { httpOnly: true, sameSite: "lax", secure: env().APP_URL.startsWith("https://"), path: "/" });
  redirect("/client");
});
export const startApplicationAction = action(async (a, f) => {
  const existing = f.opt("businessId");
  const business = existing && existing !== "NEW" ? { id: f.id("businessId") } : f.opt("legalName") || existing === "NEW" ? { legalName: f.str("legalName", 160), entityType: f.str("entityType", 40) } : undefined;
  const app = await startApplication(a, { clientId: await file(a), productCode: f.str("productCode", 40), state: f.state(), amountCents: f.cents("amount"), business });
  redirect(`/client/applications/${app.id}`);
});
const answers = (f: Fields) => { const { id: _id, intent: _i, consent: _c, ...rest } = f.record(); return rest; };
export const saveOrSubmit = action(async (a, f) => {
  const id = f.id("id");
  if (f.opt("intent") === "submit") {
    const r = await submitApplication(a, id, answers(f), { agreed: f.bool("consent"), ipHash: await clientIpHash() });
    if (!r.ok) return { error: "Please check the highlighted answers.", fields: r.errors };
    redirect(`/client/applications/${id}?submitted=1`);
  }
  const r = await saveDraft(a, id, answers(f));
  return r.ok ? "Draft saved." : { error: "The draft was not saved. Please check the highlighted answers.", fields: r.errors };
});
export const withdraw = action(async (a, f) => { await withdrawApplication(a, f.id("id")); return "Application withdrawn."; });
export const sendMessage = action(async (a, f) => { await postMessage(a, f.id("id"), f.str("body")); return "Message sent."; });
export const answerDestination = action(async (a, f) => { const yes = f.oneOf("answer", ["yes", "no"]) === "yes"; await decideDestination(a, f.id("id"), yes, await clientIpHash()); return yes ? "Thank you. We will prepare your file for this partner." : "Understood. Your file will not go to this partner."; });
export const withdrawConsent = action(async (a, f) => { await revokeConsent(a, f.id("id")); return "Permission withdrawn."; });
export const reuseDocument = action(async (a, f) => { await linkDocument(a, f.id("documentId"), f.id("applicationId"), { agreed: f.bool("agree"), ipHash: await clientIpHash() }, f.optId("requestItemId")); return "Document added to the application."; });
export const removeDocument = action(async (a, f) => { await deleteDocument(a, f.id("id")); return "Document deleted."; });
export const saveProfile = action(async (a, f) => {
  await updateClientProfile(a, await file(a), { firstName: f.str("firstName", 60), lastName: f.str("lastName", 60), phone: f.opt("phone", 30), city: f.opt("city", 80), state: f.state(), contactPreference: f.oneOf("contactPreference", ["EMAIL", "PHONE"]) });
});
export const setReferrer = action(async (a, f) => { const none = f.opt("none"); await chooseAttribution(a, await file(a), none ? null : f.str("member", 60)); return none ? "No member will be credited for new applications." : "Referring member updated for new applications."; });
export const addHelper = action(async (a, f) => { await addRepresentative(a, f.email(), f.oneOf("scope", ["VIEW", "MANAGE"])); return "Access given."; });
export const removeHelper = action(async (a, f) => { await removeRepresentative(a, f.id("id")); return "Access removed."; });
export const askForData = action(async (a, f) => { await requestData(a, f.oneOf("kind", ["EXPORT", "DELETION"])); return "Request received."; });
export const accept = action(async (a, f) => { if (!f.bool("agree")) return { error: "Tick the box to accept." }; await acceptAgreement(a, f.id("id"), await clientIpHash()); return "Accepted."; });

export const newTicket = action(async (a, f) => { const t = await openTicket(a, f.str("subject", 160), f.str("body")); redirect(`/support/${t.id}`); });
export const answerTicket = action(async (a, f) => { await replyTicket(a, f.id("id"), f.str("body")); return "Reply sent."; });
export const finishTicket = action(async (a, f) => { await closeTicket(a, f.id("id")); return "Ticket closed."; });
export const readAll = action(async (a) => { await markAllRead(a); return "All notices marked as read."; });

// ───────── Called directly by the upload and vehicle components ─────────

const uploadInput = z.object({
  clientId: z.uuid(), category: z.string().max(40), fileName: z.string().min(1).max(255), size: z.number().int(), title: z.string().max(160).optional(), documentId: z.uuid().optional(), applicationId: z.uuid().optional(), requestItemId: z.uuid().optional(),
}).strict();
export async function beginUpload(input: z.input<typeof uploadInput>) {
  try {
    const a = await currentActor();
    await rateLimit("upload", a.userId, 200, 600);
    const r = await initUpload(a, uploadInput.parse(input));
    return { versionId: r.versionId, upload: r.upload };
  } catch (e) { return { error: publicError(e).error }; }
}
export async function endUpload(versionId: string) {
  try {
    const r = await finalizeUpload(await currentActor(), z.uuid().parse(versionId));
    return r.state === "REJECTED" ? { error: "reason" in r && r.reason ? String(r.reason) : "This file was refused." } : { state: r.state };
  } catch (e) { return { error: publicError(e).error }; }
}
export async function lookUpVin(vin: string) {
  try { return { vehicle: await decodeVin(await currentActor(), z.string().max(40).parse(vin)) }; } catch (e) { return { error: publicError(e).error }; }
}
