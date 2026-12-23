import "server-only";
import { strToU8, zipSync } from "fflate";
import type { Prisma } from "@/generated/prisma/client";
import type { SubmissionStatus } from "@/generated/prisma/enums";
import { db, isUniqueViolation, nextNumber, serializable, type Tx } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError, blocked, conflict, forbidden, notFound } from "@/lib/errors";
import { bpsOf, formatCents } from "@/lib/money";
import { checklist, transition } from "../applications";
import { audit, pageArgs } from "../audit";
import { can, canActForClient, requirePermission, type Actor } from "../actor";
import { assertModeAllowed, evaluateCompliance, requireCompliance } from "../compliance";
import { canSeeDocument, USABLE } from "../documents/service";
import { refreshEstimates } from "../finance/commissions";
import { notify } from "../notify";
import { enqueue, kickOutbox } from "../outbox";
import { storage } from "../storage";
import { adapterFor } from "./adapters";
import { refreshProductionRank } from "./ranks";

const NEXT: Record<SubmissionStatus, SubmissionStatus[]> = {
  PREPARED: ["SUBMITTED", "WITHDRAWN"],
  SUBMITTED: ["ACCEPTED", "PENDING", "DOCUMENTS_REQUESTED", "APPROVED", "DECLINED", "WITHDRAWN"],
  ACCEPTED: ["PENDING", "DOCUMENTS_REQUESTED", "APPROVED", "DECLINED", "WITHDRAWN"],
  PENDING: ["DOCUMENTS_REQUESTED", "APPROVED", "DECLINED", "WITHDRAWN"],
  DOCUMENTS_REQUESTED: ["PENDING", "APPROVED", "DECLINED", "WITHDRAWN"],
  APPROVED: ["DOCUMENTS_REQUESTED", "FUNDED", "DECLINED", "WITHDRAWN"],
  DECLINED: [], WITHDRAWN: [], FUNDED: ["COMMISSION_PAID"], COMMISSION_PAID: [],
};
export const nextSubmissionStatuses = (s: SubmissionStatus) => NEXT[s].filter((x) => !["SUBMITTED", "FUNDED", "COMMISSION_PAID"].includes(x));
const CLOSED: SubmissionStatus[] = ["DECLINED", "WITHDRAWN"];

export const partnerConsentText = (partner: { name: string; customerDisclosure: string }) => `I agree that my application and its documents may be shared with ${partner.name}. ${partner.customerDisclosure}`;

type AppContext = Prisma.ApplicationGetPayload<{ include: { productVersion: { include: { product: true } }; business: true; client: true } }>;
const appInclude = { productVersion: { include: { product: true } }, business: true, client: true } satisfies Prisma.ApplicationInclude;

/** Every reason a destination cannot be used right now. Empty means it can. */
async function blockers(tx: Tx, app: AppContext, partnerId: string): Promise<{ reasons: string[]; account: { id: string } | null; feeBps: number }> {
  const partner = await tx.partner.findUniqueOrThrow({ where: { id: partnerId }, include: { accounts: true, products: { where: { productId: app.productVersion.productId } } } });
  const mode = env().APP_MODE;
  const reasons: string[] = [];
  const allowedStatus = mode === "live" ? ["APPROVED"] : ["ONBOARDING", "APPROVED"];
  if (!allowedStatus.includes(partner.status)) reasons.push(`Partner is ${partner.status.toLowerCase()}`);
  const account = partner.accounts.find((a) => a.status === "APPROVED" && a.mode === mode) ?? null;
  if (!account) reasons.push(`No approved ${mode} account`);
  if (mode === "live" && account && !account.termsReference) reasons.push("Account has no terms reference");
  const pp = partner.products[0];
  if (!pp?.enabled) reasons.push("Product is not enabled for this partner");
  else {
    if (!pp.states.includes(app.jurisdiction)) reasons.push(`Does not cover ${app.jurisdiction}`);
    if (app.amountCents < pp.minAmountCents || app.amountCents > pp.maxAmountCents) reasons.push(`Amount is outside ${formatCents(pp.minAmountCents, { whole: true })} to ${formatCents(pp.maxAmountCents, { whole: true })}`);
  }
  const c = await evaluateCompliance({ jurisdiction: app.jurisdiction, productId: app.productVersion.productId, activity: "PARTNER_SUBMISSION", partnerId }, tx);
  if (!c.allowed) reasons.push(c.reason);
  reasons.push(...adapterFor(partner.adapter).validateEligibility({ amountCents: app.amountCents, answers: app.answers as Record<string, unknown> }));
  return { reasons, account, feeBps: pp?.expectedFeeBps ?? 0 };
}

/** Lenders already reached through another open submission, or a network that will not say which lenders it uses. */
async function overlap(tx: Tx, app: AppContext, partnerId: string): Promise<string | null> {
  const others = await tx.submission.findMany({ where: { applicationId: app.id, status: { notIn: CLOSED } }, select: { partnerId: true, submissionNumber: true, underlyingLender: true } });
  if (!others.length) return null;
  const lendersOf = async (id: string) => (await tx.partnerProduct.findUnique({ where: { partnerId_productId: { partnerId: id, productId: app.productVersion.productId } }, select: { underlyingLenders: true } }))?.underlyingLenders ?? [];
  const mine = await lendersOf(partnerId);
  const notes: string[] = [];
  for (const o of others) {
    const theirs = [...(await lendersOf(o.partnerId)), ...(o.underlyingLender ? [o.underlyingLender] : [])];
    const shared = mine.filter((l) => theirs.includes(l));
    if (shared.length) notes.push(`${o.submissionNumber} may reach the same lender: ${shared.join(", ")}`);
    else if (!mine.length || !theirs.length) notes.push(`${o.submissionNumber}: lender overlap is unknown`);
  }
  return notes.length ? notes.join("; ") : null;
}

export async function destinationsFor(actor: Actor, applicationId: string) {
  requirePermission(actor, "submissions.manage");
  const app = await db.application.findUnique({ where: { id: applicationId }, include: appInclude });
  if (!app) throw notFound("Application");
  const partners = await db.partner.findMany({ where: { status: { not: "DISABLED" } }, orderBy: { name: "asc" }, include: { proposals: { where: { applicationId, status: { in: ["PENDING", "CONSENTED"] } } } } });
  return Promise.all(partners.map(async (p) => ({
    id: p.id, name: p.name, adapter: p.adapter, proposal: p.proposals[0]?.status ?? null, reasons: (await blockers(db, app, p.id)).reasons, overlap: await overlap(db, app, p.id),
  })));
}

/** Step 1: ask the customer about one named destination. There is no bulk version of this on purpose. */
export async function proposeDestination(actor: Actor, applicationId: string, partnerId: string) {
  requirePermission(actor, "submissions.manage");
  await serializable(async (tx) => {
    const app = await tx.application.findUnique({ where: { id: applicationId }, include: appInclude });
    if (!app) throw notFound("Application");
    if (!["READY", "ROUTED", "APPROVED"].includes(app.status)) throw conflict("Mark the application ready before choosing a destination.");
    const b = await blockers(tx, app, partnerId);
    if (b.reasons.length) throw blocked(`${b.reasons.join(". ")}.`, "DESTINATION_BLOCKED");
    if (await tx.submission.findFirst({ where: { applicationId, partnerAccountId: b.account!.id, status: { notIn: CLOSED } } })) throw conflict("This application is already open with that partner.");
    if (await tx.destinationProposal.findFirst({ where: { applicationId, partnerId, status: { in: ["PENDING", "CONSENTED"] } } })) throw conflict("The customer has already been asked about this partner.");
    const p = await tx.destinationProposal.create({ data: { applicationId, partnerId, partnerAccountId: b.account!.id, proposedBy: actor.userId } });
    await audit(tx, actor, "destination.proposed", "Application", applicationId, { partnerId, proposal: p.id });
    await notify(tx, { userId: app.client.userId, title: "Your permission is needed", body: `We found a possible funding partner for ${app.applicationNumber}. Review it and decide whether to share your file.`, href: `/client/applications/${app.id}`, email: { template: "applicationUpdate", key: `proposal:${p.id}`, vars: { number: app.applicationNumber } } });
  });
  kickOutbox();
}

/** Step 2: the customer decides, for this destination only. */
export async function decideDestination(actor: Actor, proposalId: string, agree: boolean, ipHash: string | null) {
  await serializable(async (tx) => {
    const p = await tx.destinationProposal.findUnique({ where: { id: proposalId }, include: { application: true, partner: true } });
    if (!p || !canActForClient(actor, p.application.clientId, "MANAGE")) throw notFound("Request");
    if (p.status !== "PENDING") throw conflict("You have already answered this.");
    const consent = agree ? await tx.consent.create({
      data: { clientId: p.application.clientId, applicationId: p.applicationId, partnerId: p.partnerId, purpose: "PARTNER_SHARING", text: partnerConsentText(p.partner), textVersion: "2026-12", grantedByUserId: actor.userId, ipHash },
    }) : null;
    await tx.destinationProposal.update({ where: { id: proposalId }, data: { status: agree ? "CONSENTED" : "DECLINED", consentId: consent?.id, decidedAt: new Date() } });
    await audit(tx, actor, agree ? "consent.partner_granted" : "consent.partner_declined", "Application", p.applicationId, { partnerId: p.partnerId });
  });
}

export async function revokeConsent(actor: Actor, consentId: string) {
  await serializable(async (tx) => {
    const c = await tx.consent.findUnique({ where: { id: consentId } });
    if (!c || !canActForClient(actor, c.clientId, "MANAGE")) throw notFound("Consent");
    if (c.revokedAt) throw conflict("This consent was already withdrawn.");
    await tx.consent.update({ where: { id: consentId }, data: { revokedAt: new Date() } });
    await tx.destinationProposal.updateMany({ where: { consentId, status: "CONSENTED" }, data: { status: "DECLINED" } });
    await audit(tx, actor, "consent.revoked", "Consent", consentId);
  });
}

/** Step 3: freeze what would be sent. Later uploads never change an existing package. */
export async function prepareSubmission(actor: Actor, proposalId: string, acknowledgeOverlap: boolean) {
  requirePermission(actor, "submissions.manage");
  try {
    return await serializable(async (tx) => {
      const p = await tx.destinationProposal.findUnique({ where: { id: proposalId }, include: { partner: true, consent: true } });
      if (!p) throw notFound("Request");
      if (p.status !== "CONSENTED" || !p.consent || p.consent.revokedAt) throw blocked("The customer has not agreed to this partner.", "NO_CONSENT");
      const mode = await assertModeAllowed(tx);
      const app = await tx.application.findUniqueOrThrow({ where: { id: p.applicationId }, include: { ...appInclude, documents: { include: { document: { include: { versions: { orderBy: { version: "desc" }, take: 1 } } } } } } });
      const b = await blockers(tx, app, p.partnerId);
      if (b.reasons.length || !b.account) throw blocked(`${b.reasons.join(". ")}.`, "DESTINATION_BLOCKED");
      const missing = (await checklist(tx, app.id, p.partnerId)).filter((c) => c.required && !c.complete);
      if (missing.length) throw blocked(`Still missing: ${missing.map((m) => m.label).join(", ")}.`, "CHECKLIST_INCOMPLETE");
      const flag = await overlap(tx, app, p.partnerId);
      if (flag && !acknowledgeOverlap) throw blocked(`Possible duplicate lender exposure. ${flag}. Confirm that you have reviewed this to continue.`, "OVERLAP_REVIEW");

      const versions = app.documents.filter((d) => !d.document.deletedAt && USABLE.includes(d.document.versions[0]?.state ?? "REJECTED")).map((d) => ({ category: d.document.category, v: d.document.versions[0]! }));
      const adapter = adapterFor(p.partner.adapter);
      const files = versions.map(({ category, v }) => ({ category, fileName: v.originalName, version: v.version, sha256: v.sha256! }));
      const manifest = adapter.prepareSubmission({
        applicationNumber: app.applicationNumber, product: app.productVersion.product.code, state: app.jurisdiction, amountCents: String(app.amountCents),
        applicant: { firstName: app.client.firstName, lastName: app.client.lastName, email: app.client.email, phone: app.client.phone },
        business: app.business ? { legalName: app.business.legalName, entityType: app.business.entityType, state: app.business.state } : null,
        answers: app.answers, documents: files, consent: { id: p.consent.id, grantedAt: p.consent.grantedAt.toISOString(), textVersion: p.consent.textVersion }, preparedAt: new Date().toISOString(),
      });
      const s = await tx.submission.create({
        data: {
          submissionNumber: await nextNumber(tx, "submission"), applicationId: app.id, partnerId: p.partnerId, partnerAccountId: b.account.id, productId: app.productVersion.productId, consentId: p.consent.id, mode,
          idempotencyKey: `submission:${p.id}`, overlapFlag: flag, requestedCents: app.amountCents, expectedFeeCents: bpsOf(app.amountCents, b.feeBps), manifest: manifest as Prisma.InputJsonObject, preparedBy: actor.userId,
          documents: { create: versions.map(({ category, v }) => ({ documentVersionId: v.id, category, fileName: v.originalName, sha256: v.sha256! })) },
        },
      });
      await tx.submissionStatusEvent.create({ data: { submissionId: s.id, to: "PREPARED", actorUserId: actor.userId } });
      await tx.destinationProposal.update({ where: { id: p.id }, data: { status: "USED" } });
      await audit(tx, actor, "submission.prepared", "Submission", s.id, { partnerId: p.partnerId, documents: versions.length, overlap: flag });
      return s;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("This application is already open with that partner.");
    throw e;
  }
}

async function assertStillAllowed(tx: Tx, submissionId: string) {
  const s = await tx.submission.findUniqueOrThrow({ where: { id: submissionId }, include: { partner: true, partnerAccount: true, application: { include: appInclude } } });
  const consent = await tx.consent.findUniqueOrThrow({ where: { id: s.consentId } });
  if (consent.revokedAt) throw blocked("The customer has withdrawn consent for this partner.", "NO_CONSENT");
  await assertModeAllowed(tx);
  await requireCompliance({ jurisdiction: s.application.jurisdiction, productId: s.productId, activity: "PARTNER_SUBMISSION", partnerId: s.partnerId }, tx);
  const { reasons } = await blockers(tx, s.application, s.partnerId);
  if (reasons.length) throw blocked(`${reasons.join(". ")}.`, "DESTINATION_BLOCKED");
  return s;
}

async function markSubmitted(tx: Tx, actor: Actor | null, submissionId: string, externalRef: string) {
  const s = await tx.submission.update({ where: { id: submissionId }, data: { status: "SUBMITTED", externalRef, submittedAt: new Date() } });
  await tx.submissionStatusEvent.create({ data: { submissionId, from: "PREPARED", to: "SUBMITTED", actorUserId: actor?.userId } });
  await audit(tx, actor, "submission.submitted", "Submission", submissionId);
  const app = await tx.application.findUniqueOrThrow({ where: { id: s.applicationId } });
  if (app.status === "READY") await transition(tx, actor, app.id, "ROUTED");
  await refreshEstimates(tx, submissionId, "SUBMITTED");
}

/** Step 4, manual partners: the package was entered in the authorized portal and this is the portal's reference. */
export async function recordManualSubmission(actor: Actor, submissionId: string, externalRef: string) {
  requirePermission(actor, "submissions.manage");
  const ref = externalRef.trim();
  if (!ref || ref.length > 80) throw new AppError("Enter the reference from the partner's portal.");
  try {
    await serializable(async (tx) => {
      const s = await tx.submission.findUnique({ where: { id: submissionId }, include: { partner: true } });
      if (!s) throw notFound("Submission");
      if (adapterFor(s.partner.adapter).capabilities.apiSubmit) throw conflict("This partner receives submissions through its integration.");
      if (s.status !== "PREPARED") throw conflict("This submission was already sent.");
      await assertStillAllowed(tx, submissionId);
      await markSubmitted(tx, actor, submissionId, ref);
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("That reference is already used by another submission to this partner.");
    throw e;
  }
  kickOutbox();
}

/** Step 4, API partners: queued so that a crash or timeout is retried with the same idempotency key. */
export async function sendSubmission(actor: Actor, submissionId: string) {
  requirePermission(actor, "submissions.manage");
  await serializable(async (tx) => {
    const s = await tx.submission.findUnique({ where: { id: submissionId }, include: { partner: true } });
    if (!s) throw notFound("Submission");
    if (!adapterFor(s.partner.adapter).capabilities.apiSubmit) throw conflict("This partner takes manual submissions. Record the portal reference instead.");
    if (s.status !== "PREPARED") throw conflict("This submission was already sent.");
    await assertStillAllowed(tx, submissionId);
    await enqueue(tx, "partner.submit", s.idempotencyKey, { submissionId });
    await audit(tx, actor, "submission.queued", "Submission", submissionId);
  });
  kickOutbox();
}

/** Outbox job for sendSubmission. Permission is checked again at the moment of sending. */
export async function transmit(submissionId: string) {
  const s = await db.submission.findUnique({ where: { id: submissionId }, include: { partner: true, partnerAccount: true } });
  if (!s || s.status !== "PREPARED") return;
  await assertStillAllowed(db, submissionId);
  const adapter = adapterFor(s.partner.adapter);
  if (!adapter.submit) throw new Error("adapter cannot submit");
  const credential = s.partnerAccount.credentialRef ? (process.env[s.partnerAccount.credentialRef] ?? null) : null;
  const { externalRef } = await adapter.submit({ payload: s.manifest as never, idempotencyKey: s.idempotencyKey, credential });
  await serializable(async (tx) => {
    const now = await tx.submission.findUniqueOrThrow({ where: { id: submissionId }, select: { status: true } });
    if (now.status === "PREPARED") await markSubmitted(tx, null, submissionId, externalRef);
  });
}

async function applyStatus(tx: Tx, actor: Actor | null, submissionId: string, to: SubmissionStatus, note?: string, underlyingLender?: string) {
  const s = await tx.submission.findUniqueOrThrow({ where: { id: submissionId } });
  if (s.status === to) return;
  if (!nextSubmissionStatuses(s.status).includes(to)) throw conflict(`A submission cannot move from ${s.status} to ${to}.`);
  await tx.submission.update({ where: { id: submissionId }, data: { status: to, ...(underlyingLender ? { underlyingLender } : {}) } });
  await tx.submissionStatusEvent.create({ data: { submissionId, from: s.status, to, note, actorUserId: actor?.userId } });
  await audit(tx, actor, "submission.status", "Submission", submissionId, { from: s.status, to });
  await refreshEstimates(tx, submissionId, to);

  const app = await tx.application.findUniqueOrThrow({ where: { id: s.applicationId } });
  if (to === "APPROVED" && ["ROUTED", "DOCUMENTS_REQUESTED"].includes(app.status)) {
    if (app.status === "DOCUMENTS_REQUESTED") { await transition(tx, actor, app.id, "READY"); await transition(tx, actor, app.id, "ROUTED"); }
    await transition(tx, actor, app.id, "APPROVED");
  }
  if (CLOSED.includes(to)) {
    const open = await tx.submission.count({ where: { applicationId: app.id, status: { notIn: CLOSED } } });
    // One partner's decision does not end the application: staff can try another destination.
    if (!open && app.status === "ROUTED") await transition(tx, actor, app.id, "READY", "Available for another funding partner");
  }
}

export async function updateSubmissionStatus(actor: Actor, submissionId: string, to: SubmissionStatus, o: { note?: string; underlyingLender?: string } = {}) {
  requirePermission(actor, "submissions.manage");
  await serializable((tx) => applyStatus(tx, actor, submissionId, to, o.note, o.underlyingLender));
  kickOutbox();
}

/** Returns false for a bad signature. Replays are accepted and ignored. */
export async function receivePartnerWebhook(partnerCode: string, raw: string, signature: string | null): Promise<boolean> {
  const partner = await db.partner.findUnique({ where: { code: partnerCode.toUpperCase() } });
  const update = partner && partner.status !== "DISABLED" ? adapterFor(partner.adapter).receiveWebhook?.(raw, signature) : null;
  if (!partner || !update) return false;
  await serializable(async (tx) => {
    const { count } = await tx.partnerEvent.createMany({ data: [{ partnerId: partner.id, externalEventId: update.eventId, type: update.status }], skipDuplicates: true });
    if (!count) return;
    const s = await tx.submission.findUnique({ where: { partnerId_externalRef: { partnerId: partner.id, externalRef: update.externalRef } } });
    if (!s) throw notFound("Submission");
    if (nextSubmissionStatuses(s.status).includes(update.status)) await applyStatus(tx, null, s.id, update.status, update.note);
  });
  kickOutbox();
  return true;
}

export type FundingInput = { externalRef: string; fundedCents: bigint; expectedFeeCents: bigint; fundedOn: Date; isRenewal: boolean };

export async function recordFunding(actor: Actor, submissionId: string, input: FundingInput) {
  requirePermission(actor, "submissions.manage");
  const ref = input.externalRef.trim();
  if (!ref) throw new AppError("Enter the partner's funding reference.");
  if (input.fundedCents <= 0n || input.expectedFeeCents < 0n || input.expectedFeeCents > input.fundedCents) throw new AppError("Check the funded amount and expected fee.");
  if (input.fundedOn > new Date()) throw new AppError("The funding date is in the future.");
  await serializable(async (tx) => {
    await assertModeAllowed(tx);
    const s = await tx.submission.findUnique({ where: { id: submissionId }, include: { fundings: true, application: true } });
    if (!s) throw notFound("Submission");
    if (await tx.funding.findFirst({ where: { externalRef: ref, submission: { partnerId: s.partnerId } } })) throw conflict("This funding reference is already recorded.", "DUPLICATE_FUNDING");
    if (input.isRenewal) {
      if (!s.fundings.length) throw conflict("Record the first funding before a renewal.");
    } else {
      if (s.fundings.length) throw conflict("This submission is already funded. Record further advances as renewals.", "DUPLICATE_FUNDING");
      if (s.status !== "APPROVED") throw conflict("Only an approved submission can be funded.");
      const other = await tx.funding.findFirst({ where: { submission: { applicationId: s.applicationId } } });
      if (other) throw conflict("This application was already funded by another submission.", "DUPLICATE_FUNDING");
    }
    const f = await tx.funding.create({ data: { submissionId, externalRef: ref, fundedCents: input.fundedCents, expectedFeeCents: input.expectedFeeCents, fundedOn: input.fundedOn, isRenewal: input.isRenewal, recordedBy: actor.userId } });
    if (!input.isRenewal) {
      await tx.submission.update({ where: { id: submissionId }, data: { status: "FUNDED" } });
      await tx.submissionStatusEvent.create({ data: { submissionId, from: s.status, to: "FUNDED", actorUserId: actor.userId } });
      if (s.application.status !== "FUNDED") await transition(tx, actor, s.applicationId, "FUNDED");
    }
    await audit(tx, actor, "funding.recorded", "Submission", submissionId, { funding: f.id, renewal: input.isRenewal });
    await refreshEstimates(tx, submissionId, "FUNDED", f.id);
    if (s.application.attributedMemberId) await refreshProductionRank(tx, s.application.attributedMemberId);
  });
  kickOutbox();
}

/** Built on demand for a signed-in reviewer and never stored or emailed. */
export async function exportPackage(actor: Actor, submissionId: string): Promise<{ name: string; data: Uint8Array }> {
  requirePermission(actor, "submissions.manage");
  const s = await db.submission.findUnique({ where: { id: submissionId }, include: { partner: true, application: true, documents: { include: { documentVersion: { include: { document: true } } } } } });
  if (!s) throw notFound("Submission");
  await assertStillAllowed(db, submissionId);
  if (s.documents.some((d) => !canSeeDocument(actor, d.documentVersion.document))) throw forbidden("This package contains restricted files that you cannot open.");
  const files: Record<string, Uint8Array> = {};
  for (const [i, d] of s.documents.entries()) {
    if (d.documentVersion.purgedAt) throw blocked("A file in this package has been purged.");
    files[`documents/${String(i + 1).padStart(2, "0")}_${d.category}_${d.fileName.replace(/[^\w.\-]/g, "_")}`] = await storage().read(d.documentVersion.storageKey);
  }
  files["manifest.json"] = strToU8(JSON.stringify({ submission: s.submissionNumber, destination: s.partner.name, mode: s.mode, exportedAt: new Date().toISOString(), exportedBy: actor.name, notice: "Confidential. For the named destination only. Delete after entry.", package: s.manifest }, null, 2));
  await audit(db, actor, "submission.package_exported", "Submission", submissionId, { files: s.documents.length });
  return { name: `${s.submissionNumber}.zip`, data: zipSync(files, { level: 0 }) };
}

export async function getSubmission(actor: Actor, id: string) {
  requirePermission(actor, "submissions.read");
  const s = await db.submission.findUnique({
    where: { id },
    include: { partner: true, partnerAccount: true, product: true, documents: true, events: { orderBy: { createdAt: "asc" } }, fundings: { orderBy: { fundedOn: "asc" }, include: { receipts: true } }, application: { include: { attributedMember: { select: { memberNumber: true, displayName: true } }, client: { select: { firstName: true, lastName: true } } } } },
  });
  if (!s) throw notFound("Submission");
  return s;
}

export async function listSubmissions(actor: Actor, q: { page: number; status?: string; partner?: string; applicationId?: string }) {
  requirePermission(actor, "submissions.read");
  const where: Prisma.SubmissionWhereInput = { ...(q.status ? { status: q.status as SubmissionStatus } : {}), ...(q.partner ? { partner: { code: q.partner } } : {}), ...(q.applicationId ? { applicationId: q.applicationId } : {}) };
  const [rows, total] = await Promise.all([
    db.submission.findMany({ where, ...pageArgs(q.page), orderBy: { createdAt: "desc" }, include: { partner: { select: { name: true } }, product: { select: { name: true } }, application: { select: { id: true, applicationNumber: true } }, fundings: { select: { fundedCents: true } } } }),
    db.submission.count({ where }),
  ]);
  return { rows, total };
}

export const canManageSubmissions = (a: Actor) => can(a, "submissions.manage");
