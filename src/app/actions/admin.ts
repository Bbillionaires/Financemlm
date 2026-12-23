"use server";
import { redirect } from "next/navigation";
import { AppError } from "@/lib/errors";
import { formatCents } from "@/lib/money";
import { action, FieldError, type Fields } from "@/server/action";
import { setApplicationStatus, WORKFLOW_ONLY, postMessage } from "@/server/applications";
import { refundPayment, setProviderStatus, simulateDemoEvent } from "@/server/billing/service";
import { updateBrand } from "@/server/brand";
import { draftPlanVersion, draftProductVersion, FEATURES, publishPlanVersion, publishProductVersion, type RequirementInput } from "@/server/catalog/admin";
import { closeDataRequest, setLegalHold } from "@/server/clients";
import { ACTIVITIES, decidePolicy, proposePolicy, reopenGate, revokePolicy, signGate } from "@/server/compliance";
import { activateInSandbox, approveForProduction, createVersion } from "@/server/compensation/service";
import { draftAgreement, draftMaterial, publishAgreement, setMaterialStatus } from "@/server/content";
import { cancelRequest, requestDocuments } from "@/server/documents/requests";
import { reviewDocument } from "@/server/documents/service";
import { approveCommissions, recheckHold, resolveDispute, resolveException } from "@/server/finance/commissions";
import { approveBatch, cancelBatch, confirmBatchPaid, createBatch, verifyPayee } from "@/server/finance/payouts";
import { clearReceipt, commitStatement, discardStatement, matchReceipt, previewStatement, reverseReceipt } from "@/server/finance/receipts";
import { checkIntegration, removeSuppression, retryJob, toggleIntegration } from "@/server/integrations";
import { decideSponsorChange, requestSponsorChange, setMemberStatus } from "@/server/members";
import { saveAccount, savePartnerProduct, setPartnerStatus, updatePartner } from "@/server/partners/admin";
import { prepareSubmission, proposeDestination, recordFunding, recordManualSubmission, sendSubmission, updateSubmissionStatus } from "@/server/partners/submissions";
import { grantRole, revokeRole, STAFF_ROLES } from "@/server/roles";
import { setRule } from "@/server/rules";
import { broadcast } from "@/server/support";
import { ApplicationStatus, SubmissionStatus } from "@/generated/prisma/enums";
import type { StaffRole } from "@/generated/prisma/enums";

// ───────── Intake ─────────

export const moveApplication = action(async (a, f) => { const to = f.oneOf("to", Object.values(ApplicationStatus)); if (WORKFLOW_ONLY.includes(to)) throw new AppError("This status is set by the workflow itself."); await setApplicationStatus(a, f.id("id"), to, f.opt("note", 1000)); return "Status updated."; });
export const staffMessage = action(async (a, f) => { await postMessage(a, f.id("id"), f.str("body")); return "Message sent."; });
export const askDocuments = action(async (a, f) => {
  const categories = f.all("category"), labels = f.all("label"), counts = f.all("minFiles");
  const items = categories.flatMap((category, i) => (category ? [{ category, label: labels[i] ?? "", minFiles: Number(counts[i] ?? 1) }] : []));
  await requestDocuments(a, { clientId: f.id("clientId"), applicationId: f.optId("applicationId"), items, instructions: f.opt("instructions", 2000), dueOn: f.optDate("dueOn") });
  return "Request sent to the customer.";
});
export const stopRequest = action(async (a, f) => { await cancelRequest(a, f.id("id")); return "Request canceled."; });
export const review = action(async (a, f) => { const d = f.oneOf("decision", ["VERIFIED", "REJECTED", "EXPIRED"]); await reviewDocument(a, f.id("id"), d, f.opt("note", 500)); return d === "VERIFIED" ? "Marked as verified." : "Marked, and the customer can see why."; });
export const propose = action(async (a, f) => { await proposeDestination(a, f.id("applicationId"), f.id("partnerId")); return "The customer has been asked."; });
export const prepare = action(async (a, f) => { const s = await prepareSubmission(a, f.id("id"), f.bool("ack")); redirect(`/admin/submissions/${s.id}`); });

// ───────── Submissions ─────────

export const recordManual = action(async (a, f) => { await recordManualSubmission(a, f.id("id"), f.str("externalRef", 80)); return "Submission recorded."; });
export const send = action(async (a, f) => { await sendSubmission(a, f.id("id")); return "Sending in the background."; });
export const moveSubmission = action(async (a, f) => { const to = f.oneOf("to", Object.values(SubmissionStatus)); await updateSubmissionStatus(a, f.id("id"), to, { note: f.opt("note", 1000), underlyingLender: f.opt("underlyingLender", 120) }); return "Status updated."; });
export const addFunding = action(async (a, f) => { await recordFunding(a, f.id("id"), { externalRef: f.str("externalRef", 80), fundedCents: f.cents("funded"), expectedFeeCents: f.cents("fee"), fundedOn: f.date("fundedOn"), isRenewal: f.bool("isRenewal") }); return "Funding recorded."; });

// ───────── Money ─────────

export const uploadStatement = action(async (a, f) => {
  const file = f.file("file");
  if (file.size > 2 * 1024 * 1024) throw new FieldError("file", "Statement files can be up to 2 MB.");
  const imp = await previewStatement(a, { partnerId: f.id("partnerId"), statementRef: f.str("statementRef", 80), fileName: file.name, data: Buffer.from(await file.arrayBuffer()) });
  redirect(`/admin/reconcile/${imp.id}`);
});
export const commitImport = action(async (a, f) => { await commitStatement(a, f.id("id")); return "Lines recorded. Clear each one when the money is in the bank."; });
export const discardImport = action(async (a, f) => { await discardStatement(a, f.id("id")); redirect("/admin/reconcile"); });
export const match = action(async (a, f) => { await matchReceipt(a, f.id("id"), f.str("fundingRef", 80)); return "Matched."; });
export const clear = action(async (a, f) => { const r = await clearReceipt(a, f.id("id")); return r.exception ? `Cleared. Commissions were blocked: ${r.exception}` : `Cleared. ${r.posted} commission ${r.posted === 1 ? "entry" : "entries"} posted.`; });
export const reverse = action(async (a, f) => { await reverseReceipt(a, f.id("id"), f.str("reason", 500)); return "Receipt reversed."; });
export const approveEntries = action(async (a, f) => { const n = await approveCommissions(a, f.all("ids")); return `${n} approved.`; });
export const releaseHold = action(async (a, f) => { await recheckHold(a, f.id("id")); return "The reason for the hold is gone, so it was released."; });
export const settleException = action(async (a, f) => { const r = await resolveException(a, f.id("id"), f.oneOf("answer", ["RETRY", "NO_COMMISSION"]), f.opt("note", 1000) ?? ""); return "exception" in r && r.exception ? { error: `Still blocked: ${r.exception}` } : "Resolved."; });
export const settleDispute = action(async (a, f) => { await resolveDispute(a, f.id("id"), f.str("resolution", 1000)); return "Dispute resolved."; });
export const newBatch = action(async (a) => { const b = await createBatch(a); return `${b.batchNumber} created for ${formatCents(b.totalCents)}.`; });
export const signBatch = action(async (a, f) => { await approveBatch(a, f.id("id")); return "Approval recorded."; });
export const paidBatch = action(async (a, f) => { await confirmBatchPaid(a, f.id("id"), f.str("bankConfirmation", 120)); return "Marked as paid."; });
export const dropBatch = action(async (a, f) => { await cancelBatch(a, f.id("id"), f.str("reason", 500)); return "Batch canceled. Its commissions can be paid in a later batch."; });
export const checkPayee = action(async (a, f) => { await verifyPayee(a, f.id("memberId"), { taxFormStatus: f.oneOf("taxFormStatus", ["NOT_RECEIVED", "RECEIVED", "VERIFIED"]), bankPayeeRef: f.opt("bankPayeeRef", 80) ?? "", accountLast4: f.opt("accountLast4", 4) }); return "Payee updated."; });

const RATE = /^rate:(DIRECT|OVERRIDE):([A-Z_]+):(\d)$/;
export const newPlanVersion = action(async (a, f) => {
  const rates = Object.keys(f.record()).flatMap((k) => { const m = RATE.exec(k); return m && f.opt(k) ? [{ kind: m[1]!, tier: m[2]!, level: Number(m[3]), rateBps: f.bps(k), capCents: f.optCents(`cap:${m[1]}:${m[2]}:${m[3]}`) }] : []; });
  const thresholds = Object.keys(f.record()).flatMap((k) => { const m = /^threshold:([A-Z_]+)$/.exec(k); return m ? [{ rank: m[1]!, volumeCents: Number(f.cents(k)) }] : []; });
  const v = await createVersion(a, f.id("fromId"), { label: f.str("label", 120), overrideBasis: f.oneOf("overrideBasis", ["COLLECTED_FEE", "FUNDED_PRINCIPAL"]), maxDepth: f.int("maxDepth", 0, 5), minRetentionBps: f.bps("minRetention"), reserveBps: f.bps("reserve"), rates, thresholds });
  return `Version ${v.version} saved as a draft.`;
});
export const useInSandbox = action(async (a, f) => { await activateInSandbox(a, f.id("id")); return "This version now applies to new sandbox applications."; });
export const approvePlan = action(async (a, f) => { await approveForProduction(a, f.id("id"), f.str("approvalRef", 400)); return "Approved for production."; });

export const refund = action(async (a, f) => { await refundPayment(a, f.id("id"), f.cents("amount"), f.str("reason", 500)); return "Refund requested. It shows here once the processor confirms it."; });
export const processorStatus = action(async (a, f) => { await setProviderStatus(a, f.id("id"), f.oneOf("status", ["ACTIVE", "DISABLED", "SUSPENDED"]), f.str("reason", 500)); return "Processor updated."; });
export const demoEvent = action(async (a, f) => { await simulateDemoEvent(a, f.id("id"), f.oneOf("kind", ["RENEW", "FAIL", "CHARGEBACK", "END"])); return "Demo event processed."; });
export const newPackageVersion = action(async (a, f) => { await draftPlanVersion(a, f.id("planId"), { priceCents: f.cents("price"), features: f.all("features").filter((x) => x in FEATURES) }); return "Draft saved."; });
export const publishPackage = action(async (a, f) => { await publishPlanVersion(a, f.id("id")); return "Published. Current subscribers keep their price."; });

// ───────── Setup ─────────

export const memberStatus = action(async (a, f) => { await setMemberStatus(a, f.id("id"), f.oneOf("status", ["ACTIVE", "SUSPENDED"]), f.str("reason", 500)); return "Member updated."; });
export const askSponsorChange = action(async (a, f) => { await requestSponsorChange(a, f.id("id"), f.str("sponsorNumber", 20), f.str("reason", 500)); return "Waiting for a second person to decide."; });
export const settleSponsorChange = action(async (a, f) => { const yes = f.oneOf("answer", ["yes", "no"]) === "yes"; await decideSponsorChange(a, f.id("id"), yes); return yes ? "Sponsor changed from now on." : "Request rejected."; });
export const partnerStatus = action(async (a, f) => { await setPartnerStatus(a, f.id("id"), f.oneOf("status", ["CANDIDATE", "ONBOARDING", "APPROVED", "DISABLED"]), f.str("evidence", 500)); return "Partner updated."; });
export const savePartner = action(async (a, f) => { await updatePartner(a, f.id("id"), { adapter: f.oneOf("adapter", ["manual", "mock", "stub"]), subAffiliatesAllowed: f.bool("subAffiliatesAllowed"), customerDisclosure: f.str("customerDisclosure", 2000), internalNotes: f.opt("internalNotes") }); });
export const savePartnerAccount = action(async (a, f) => { await saveAccount(a, f.id("partnerId"), { id: f.optId("id"), label: f.str("label", 120), holderName: f.str("holderName", 160), externalId: f.opt("externalId", 80), credentialRef: f.opt("credentialRef", 80), status: f.oneOf("status", ["PENDING", "APPROVED", "DISABLED"]), termsReference: f.opt("termsReference", 400) }); });
export const savePartnerTerms = action(async (a, f) => {
  const list = (s?: string) => [...new Set((s ?? "").split(",").map((x) => x.trim()).filter(Boolean))];
  await savePartnerProduct(a, f.id("partnerId"), f.id("productId"), { enabled: f.bool("enabled"), states: list(f.opt("states")?.toUpperCase()), minAmountCents: f.cents("min"), maxAmountCents: f.cents("max"), expectedFeeBps: f.bps("fee"), underlyingLenders: list(f.opt("lenders")) });
});
const requirements = (f: Fields): RequirementInput[] => {
  const v = f.json("requirements");
  if (!Array.isArray(v) || !v.every((r): r is RequirementInput => r && typeof r === "object" && typeof r.category === "string" && typeof r.label === "string" && typeof r.required === "boolean" && typeof r.minFiles === "number" && (r.condition == null || (typeof r.condition === "object" && typeof r.condition.field === "string" && ["string", "boolean"].includes(typeof r.condition.equals))))) throw new FieldError("requirements", "Each item needs category, label, required and minFiles.");
  return v.map((r) => ({ category: r.category, label: r.label, required: r.required, minFiles: r.minFiles, condition: r.condition ? { field: r.condition.field, equals: r.condition.equals } : null }));
};
export const newProductVersion = action(async (a, f) => { await draftProductVersion(a, f.id("productId"), { minAmountCents: f.cents("min"), maxAmountCents: f.cents("max"), disclosure: f.str("disclosure", 4000), form: f.json("form"), requirements: requirements(f) }); return "Draft saved. Publish it when it is ready."; });
export const publishProduct = action(async (a, f) => { await publishProductVersion(a, f.id("id")); return "Published for new applications."; });

export const newPolicy = action(async (a, f) => {
  await proposePolicy(a, { jurisdiction: f.state("jurisdiction"), productId: f.id("productId"), activity: f.oneOf("activity", ACTIVITIES), partnerId: f.optId("partnerId"), compPlanVersionId: f.optId("compPlanVersionId"), requiredLicense: f.opt("requiredLicense", 300), source: f.str("source", 600), reviewer: f.str("reviewer", 160), conditions: f.opt("conditions", 1000), effectiveFrom: f.date("effectiveFrom"), effectiveTo: f.optDate("effectiveTo") });
  return "Proposed. A different person must decide.";
});
export const settlePolicy = action(async (a, f) => { await decidePolicy(a, f.id("id"), f.oneOf("answer", ["APPROVED", "REJECTED"])); return "Decision recorded."; });
export const stopPolicy = action(async (a, f) => { await revokePolicy(a, f.id("id"), f.str("reason", 500)); return "Approval revoked. It stops applying now."; });
export const gateSign = action(async (a, f) => { await signGate(a, f.str("code", 40), f.str("evidence", 2000)); return "Gate signed."; });
export const gateReopen = action(async (a, f) => { await reopenGate(a, f.str("code", 40), f.str("reason", 500)); return "Gate reopened."; });

export const newAgreement = action(async (a, f) => { await draftAgreement(a, f.str("code", 40), f.str("title", 160), f.str("body", 60_000)); return "Draft saved."; });
export const releaseAgreement = action(async (a, f) => { await publishAgreement(a, f.id("id")); return "Published. Everyone it applies to will be asked to accept it."; });
export const newMaterial = action(async (a, f) => { await draftMaterial(a, { title: f.str("title", 160), channel: f.str("channel", 40), body: f.str("body") }); return "Draft saved."; });
export const materialStatus = action(async (a, f) => { await setMaterialStatus(a, f.id("id"), f.oneOf("status", ["PUBLISHED", "RETIRED"])); return "Material updated."; });
export const announce = action(async (a, f) => { const n = await broadcast(a, f.oneOf("audience", ["MEMBERS", "CLIENTS", "STAFF"]), f.str("title", 120), f.str("body", 1000)); return `Notice posted to ${n} ${n === 1 ? "person" : "people"}.`; });

export const finishDataRequest = action(async (a, f) => { await closeDataRequest(a, f.id("id"), f.oneOf("outcome", ["COMPLETED", "DENIED"]), f.str("notes", 1000)); return "Request closed."; });
export const legalHold = action(async (a, f) => { await setLegalHold(a, f.id("id"), f.oneOf("hold", ["on", "off"]) === "on", f.str("reason", 500)); return "Legal hold updated."; });

export const probe = action(async (a, f) => ((await checkIntegration(a, f.str("code", 40))) ? "It is working." : { error: "The check failed. The reason is shown in the list." }));
export const toggle = action(async (a, f) => { await toggleIntegration(a, f.str("code", 40), f.oneOf("enabled", ["on", "off"]) === "on"); });
export const retry = action(async (a, f) => { await retryJob(a, f.id("id")); return "The job will run again shortly."; });
export const unsuppress = action(async (a, f) => { await removeSuppression(a, f.email("address")); return "We can email this address again."; });
export const saveRule = action(async (a, f) => { await setRule(a, f.str("key", 60), f.int("value", 0, 100_000_000), f.bool("confirmed")); });
export const saveBrand = action(async (a, f) => { await updateBrand(a, { brandName: f.str("brandName", 80), legalEntity: f.str("legalEntity", 160), tagline: f.str("tagline", 200), supportEmail: f.email("supportEmail"), supportPhone: f.opt("supportPhone", 30) ?? null, addressLine: f.opt("addressLine", 240) ?? null, primaryColor: f.str("primaryColor", 7), accentColor: f.str("accentColor", 7), isPlaceholder: f.bool("isPlaceholder") }); });
export const giveRole = action(async (a, f) => { await grantRole(a, f.email(), f.oneOf("role", Object.keys(STAFF_ROLES) as StaffRole[])); return "Role given."; });
export const takeRole = action(async (a, f) => { await revokeRole(a, f.id("id")); return "Role removed and sessions ended."; });
