import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { ApplicationStatus } from "@/generated/prisma/enums";
import { db, nextNumber, serializable, type Tx } from "@/lib/db";
import { AppError, blocked, conflict, forbidden, notFound } from "@/lib/errors";
import { formatCents } from "@/lib/money";
import { audit, pageArgs } from "./audit";
import { can, canActForClient, requireMember, requirePermission, type Actor } from "./actor";
import { buildSnapshot, subscriptionTier } from "./attribution";
import { conditionMet, formDefinition, validateAnswers, type Answers, type Condition } from "./catalog/forms";
import { requireCompliance } from "./compliance";
import { notify } from "./notify";
import { kickOutbox } from "./outbox";

export const PROCESSING_CONSENT = {
  version: "2026-12",
  text: "I agree that my application and the documents I attach may be reviewed by marketplace staff to check completeness and suggest funding partners. Nothing is sent to a funding partner until I separately agree to that partner.",
};

const NEXT: Record<ApplicationStatus, ApplicationStatus[]> = {
  DRAFT: ["SUBMITTED", "WITHDRAWN"],
  SUBMITTED: ["IN_REVIEW", "DOCUMENTS_REQUESTED", "READY", "DECLINED", "WITHDRAWN"],
  IN_REVIEW: ["DOCUMENTS_REQUESTED", "READY", "DECLINED", "WITHDRAWN"],
  DOCUMENTS_REQUESTED: ["IN_REVIEW", "READY", "DECLINED", "WITHDRAWN"],
  READY: ["ROUTED", "DOCUMENTS_REQUESTED", "IN_REVIEW", "DECLINED", "WITHDRAWN"],
  ROUTED: ["APPROVED", "DOCUMENTS_REQUESTED", "READY", "DECLINED", "WITHDRAWN", "FUNDED"],
  APPROVED: ["FUNDED", "DOCUMENTS_REQUESTED", "DECLINED", "WITHDRAWN"],
  DECLINED: ["READY"],
  WITHDRAWN: [],
  FUNDED: [],
};
export const nextStatuses = (s: ApplicationStatus) => NEXT[s];
/** Statuses set by the submission workflow. Staff cannot select them by hand. */
export const WORKFLOW_ONLY: ApplicationStatus[] = ["SUBMITTED", "ROUTED", "APPROVED", "FUNDED"];

export async function transition(tx: Tx, actor: Actor | null, appId: string, to: ApplicationStatus, note?: string) {
  const app = await tx.application.findUniqueOrThrow({ where: { id: appId }, include: { client: { select: { userId: true } } } });
  if (app.status === to) return;
  if (!NEXT[app.status].includes(to)) throw conflict(`An application cannot move from ${app.status} to ${to}.`);
  await tx.application.update({ where: { id: appId }, data: { status: to } });
  await tx.applicationStatusEvent.create({ data: { applicationId: appId, from: app.status, to, note, actorUserId: actor?.userId } });
  await audit(tx, actor, "application.status", "Application", appId, { from: app.status, to });
  await notify(tx, {
    userId: app.client.userId, title: `Application ${app.applicationNumber} updated`, body: STATUS_COPY[to], href: `/client/applications/${appId}`,
    email: { template: "applicationUpdate", key: `app:${appId}:${app.status}:${to}:${Date.now()}`, vars: { number: app.applicationNumber } },
  });
}

export const STATUS_COPY: Record<ApplicationStatus, string> = {
  DRAFT: "Not submitted yet. You can finish it any time.",
  SUBMITTED: "We have your application and will review it.",
  IN_REVIEW: "A person is reviewing your application.",
  DOCUMENTS_REQUESTED: "We need more documents from you.",
  READY: "Your file is complete and ready for a funding partner.",
  ROUTED: "Your application is with a funding partner.",
  APPROVED: "A funding partner has made an offer. They will contact you with terms.",
  DECLINED: "This application was not approved.",
  WITHDRAWN: "This application was withdrawn.",
  FUNDED: "Your funding is complete.",
};

export type StartInput = {
  clientId: string; productCode: string; state: string; amountCents: bigint;
  business?: { id: string } | { legalName: string; entityType: string };
};

export async function startApplication(actor: Actor, input: StartInput) {
  if (!canActForClient(actor, input.clientId, "MANAGE")) throw forbidden();
  return serializable(async (tx) => {
    const product = await tx.product.findUnique({
      where: { code: input.productCode }, include: { versions: { where: { status: "PUBLISHED" }, orderBy: { version: "desc" }, take: 1 } },
    });
    const version = product?.versions[0];
    if (!product || !version) throw notFound("Product");
    await requireCompliance({ jurisdiction: input.state, productId: product.id, activity: "INTAKE" }, tx);
    if (input.amountCents < version.minAmountCents || input.amountCents > version.maxAmountCents) {
      throw new AppError(`Enter an amount between ${formatCents(version.minAmountCents, { whole: true })} and ${formatCents(version.maxAmountCents, { whole: true })}.`);
    }
    let businessId: string | null = null;
    if (product.purpose === "BUSINESS") {
      if (!input.business) throw new AppError("Tell us which business this is for.");
      if ("id" in input.business) {
        const b = await tx.clientBusiness.findFirst({ where: { id: input.business.id, clientId: input.clientId } });
        if (!b) throw notFound("Business");
        businessId = b.id;
      } else {
        businessId = (await tx.clientBusiness.create({ data: { ...input.business, clientId: input.clientId, state: input.state } })).id;
      }
    }
    const app = await tx.application.create({
      data: {
        applicationNumber: await nextNumber(tx, "application"), clientId: input.clientId, businessId, productVersionId: version.id,
        jurisdiction: input.state, amountCents: input.amountCents,
      },
    });
    await tx.applicationStatusEvent.create({ data: { applicationId: app.id, to: "DRAFT", actorUserId: actor.userId } });
    await audit(tx, actor, "application.started", "Application", app.id, { product: product.code, state: input.state });
    return app;
  });
}

async function ownDraft(tx: Tx, actor: Actor, id: string) {
  const app = await tx.application.findUnique({ where: { id }, include: { productVersion: { include: { formSchema: true, product: true } } } });
  if (!app || !canActForClient(actor, app.clientId, "MANAGE")) throw notFound("Application");
  if (app.status !== "DRAFT") throw conflict("This application was already submitted.");
  return app;
}

export async function saveDraft(actor: Actor, id: string, input: Record<string, unknown>) {
  const app = await ownDraft(db, actor, id);
  const result = validateAnswers(formDefinition.parse(app.productVersion.formSchema.definition), input, false);
  if (result.ok) await db.application.update({ where: { id, status: "DRAFT" }, data: { answers: result.answers } });
  return result;
}

export async function submitApplication(actor: Actor, id: string, input: Record<string, unknown>, consent: { agreed: boolean; ipHash: string | null }) {
  const draft = await ownDraft(db, actor, id);
  const result = validateAnswers(formDefinition.parse(draft.productVersion.formSchema.definition), input, true);
  if (!result.ok) return result;
  if (!consent.agreed) throw new AppError("Please agree to the review consent before submitting.");
  await serializable(async (tx) => {
    const app = await ownDraft(tx, actor, id);
    // Checked again here: an approval may have been revoked while the draft was open.
    await requireCompliance({ jurisdiction: app.jurisdiction, productId: app.productVersion.productId, activity: "INTAKE" }, tx);
    const similar = await tx.application.findFirst({
      where: { id: { not: id }, clientId: app.clientId, productVersion: { productId: app.productVersion.productId }, status: { notIn: ["DRAFT", "WITHDRAWN", "DECLINED", "FUNDED"] } },
      select: { applicationNumber: true },
    });
    const { memberId, snapshot } = await buildSnapshot(tx, app.clientId);
    await tx.consent.create({
      data: { clientId: app.clientId, applicationId: id, purpose: "APPLICATION_PROCESSING", text: PROCESSING_CONSENT.text, textVersion: PROCESSING_CONSENT.version, grantedByUserId: actor.userId, ipHash: consent.ipHash },
    });
    await tx.application.update({
      where: { id },
      data: { answers: result.answers, attributedMemberId: memberId, attributionSnapshot: snapshot, submittedAt: new Date(), duplicateFlag: similar ? `Similar open application ${similar.applicationNumber}` : null },
    });
    await transition(tx, actor, id, "SUBMITTED");
  });
  kickOutbox();
  return result;
}

export async function withdrawApplication(actor: Actor, id: string) {
  await serializable(async (tx) => {
    const app = await tx.application.findUnique({ where: { id }, include: { submissions: { select: { status: true } } } });
    if (!app || !canActForClient(actor, app.clientId, "MANAGE")) throw notFound("Application");
    if (app.submissions.some((s) => !["PREPARED", "DECLINED", "WITHDRAWN"].includes(s.status))) {
      throw blocked("This application is already with a funding partner. Send us a message and we will withdraw it with them.");
    }
    await transition(tx, actor, id, "WITHDRAWN", "Withdrawn by customer");
  });
}

export async function setApplicationStatus(actor: Actor, id: string, to: ApplicationStatus, note?: string) {
  requirePermission(actor, "applications.manage");
  if (WORKFLOW_ONLY.includes(to)) throw new AppError("That status is set by the submission workflow.");
  await serializable(async (tx) => {
    if (to === "READY") {
      const missing = (await checklist(tx, id)).filter((c) => c.required && !c.complete);
      if (missing.length) throw blocked(`Still missing: ${missing.map((m) => m.label).join(", ")}.`, "CHECKLIST_INCOMPLETE");
    }
    await transition(tx, actor, id, to, note);
  });
  kickOutbox();
}

export type ChecklistItem = { id: string; category: string; label: string; required: boolean; need: number; have: number; verified: number; complete: boolean };

/** Counts linked, scanned, unrejected documents against each requirement that applies to the answers given. */
export async function checklist(tx: Tx, applicationId: string, partnerId?: string): Promise<ChecklistItem[]> {
  const app = await tx.application.findUniqueOrThrow({
    where: { id: applicationId },
    include: {
      productVersion: { include: { requirements: { where: { OR: [{ partnerId: null }, ...(partnerId ? [{ partnerId }] : [])] }, orderBy: { sortOrder: "asc" } } } },
      documents: { include: { document: { include: { versions: { orderBy: { version: "desc" }, take: 1 } } } } },
    },
  });
  const usable = app.documents.map((d) => d.document).filter((d) => !d.deletedAt && ["RECEIVED", "NEEDS_REVIEW", "VERIFIED"].includes(d.versions[0]?.state ?? ""));
  return app.productVersion.requirements
    .filter((r) => conditionMet(r.condition as Condition | null, app.answers as Answers))
    .map((r) => {
      const docs = usable.filter((d) => d.category === r.category);
      return {
        id: r.id, category: r.category, label: r.label, required: r.required, need: r.minFiles, have: docs.length,
        verified: docs.filter((d) => d.versions[0]!.state === "VERIFIED").length, complete: docs.length >= r.minFiles,
      };
    });
}

const detailInclude = {
  client: true, business: true, productVersion: { include: { product: true, formSchema: true } },
  events: { orderBy: { createdAt: "asc" } }, messages: { orderBy: { createdAt: "asc" } },
  requests: { orderBy: { createdAt: "desc" }, include: { items: { include: { links: { include: { document: { include: { versions: { orderBy: { version: "desc" }, take: 1 } } } } } } } } },
  documents: { orderBy: { createdAt: "asc" }, include: { document: { include: { versions: { orderBy: { version: "desc" } } } } } },
} satisfies Prisma.ApplicationInclude;

/** For the customer, their representatives, or intake and compliance staff. */
export async function getApplication(actor: Actor, id: string) {
  const app = await db.application.findUnique({ where: { id }, include: detailInclude });
  if (!app || !(canActForClient(actor, app.clientId) || can(actor, "clients.read"))) throw notFound("Application");
  // Staff see only the documents their role covers. Support sees none.
  const own = canActForClient(actor, app.clientId);
  const visible = (d: { sensitivity: string }) => own || can(actor, d.sensitivity === "RESTRICTED" ? "documents.readRestricted" : "documents.read");
  return { ...app, documents: app.documents.filter((d) => visible(d.document)), checklist: await checklist(db, id) };
}

export async function listClientApplications(actor: Actor, clientId: string) {
  if (!canActForClient(actor, clientId)) throw forbidden();
  return db.application.findMany({
    where: { clientId }, orderBy: { updatedAt: "desc" },
    include: { productVersion: { select: { product: { select: { name: true } } } }, business: { select: { legalName: true } }, requests: { where: { status: "OPEN" }, select: { id: true } } },
  });
}

export async function postMessage(actor: Actor, applicationId: string, body: string) {
  const text = body.trim();
  if (!text || text.length > 4000) throw new AppError("Write a message of up to 4,000 characters.");
  await db.$transaction(async (tx) => {
    const app = await tx.application.findUnique({ where: { id: applicationId }, include: { client: true } });
    const own = app && canActForClient(actor, app.clientId);
    if (!app || !(own || can(actor, "applications.manage"))) throw notFound("Application");
    await tx.applicationMessage.create({ data: { applicationId, senderUserId: actor.userId, fromStaff: !own, body: text } });
    if (!own) {
      await notify(tx, {
        userId: app.client.userId, title: `New message about ${app.applicationNumber}`, body: "Open the application to read and reply.", href: `/client/applications/${app.id}`,
        email: { template: "applicationUpdate", key: `msg:${app.id}:${Date.now()}`, vars: { number: app.applicationNumber } },
      });
    }
  });
  kickOutbox();
}

// ───────── Member view ─────────

/**
 * The only shape in which a member ever sees a customer. An explicit list: no contact details, answers, document
 * names or files, partner names, partner accounts or partner terms.
 */
const memberSelect = {
  id: true, applicationNumber: true, status: true, jurisdiction: true, amountCents: true, submittedAt: true, updatedAt: true,
  client: { select: { firstName: true, lastName: true, clientNumber: true } },
  productVersion: { select: { product: { select: { name: true } } } },
  requests: { where: { status: "OPEN" }, select: { dueOn: true, items: { select: { label: true, minFiles: true, _count: { select: { links: true } } } } } },
} satisfies Prisma.ApplicationSelect;

export async function listMemberApplications(actor: Actor, q: { page: number; status?: string; search?: string }) {
  const memberId = requireMember(actor);
  const where: Prisma.ApplicationWhereInput = {
    attributedMemberId: memberId,
    ...(q.status ? { status: q.status as ApplicationStatus } : {}),
    ...(q.search ? { OR: [{ applicationNumber: { contains: q.search.toUpperCase() } }, { client: { lastName: { contains: q.search, mode: "insensitive" } } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    db.application.findMany({ where, select: memberSelect, orderBy: { updatedAt: "desc" }, ...pageArgs(q.page) }),
    db.application.count({ where }),
  ]);
  return { rows: rows.map(maskClient), total };
}

const maskClient = <T extends { client: { firstName: string; lastName: string; clientNumber: string } }>(r: T) => {
  const { client, ...rest } = r;
  return { ...rest, clientName: `${client.firstName} ${client.lastName.slice(0, 1)}.`, clientNumber: client.clientNumber };
};

export async function getMemberApplication(actor: Actor, id: string) {
  const memberId = requireMember(actor);
  const row = await db.application.findFirst({
    where: { id, attributedMemberId: memberId },
    select: { ...memberSelect, events: { select: { to: true, createdAt: true }, orderBy: { createdAt: "asc" } }, memberNotes: { where: { memberId }, orderBy: { createdAt: "desc" } } },
  });
  if (!row) throw notFound("Application");
  const list = (await checklist(db, id)).map(({ label, need, have, complete, required }) => ({ label, need, have, complete, required }));
  return { ...maskClient(row), checklist: list };
}

/** Advanced CRM: a paid software feature that has no effect on earnings. */
export async function hasFeature(memberId: string, feature: string): Promise<boolean> {
  const code = await subscriptionTier(db, memberId);
  const v = await db.membershipPlanVersion.findFirst({ where: { plan: { code }, status: { not: "RETIRED" } }, orderBy: { version: "desc" }, select: { features: true } });
  return Array.isArray(v?.features) && (v.features as string[]).includes(feature);
}

export async function addMemberNote(actor: Actor, applicationId: string, body: string, followUpAt?: Date) {
  const memberId = requireMember(actor);
  if (!(await hasFeature(memberId, "ADVANCED_CRM"))) throw blocked("Notes and follow-ups are part of the Professional and Agency software plans.");
  if (!body.trim() || body.length > 2000) throw new AppError("Write a note of up to 2,000 characters.");
  const own = await db.application.findFirst({ where: { id: applicationId, attributedMemberId: memberId }, select: { id: true } });
  if (!own) throw notFound("Application");
  await db.memberNote.create({ data: { memberId, applicationId, body: body.trim(), followUpAt } });
}

// ───────── Staff view ─────────

export async function listApplications(actor: Actor, q: { page: number; status?: string; search?: string; state?: string; product?: string; member?: string; from?: Date; to?: Date }) {
  requirePermission(actor, "clients.read");
  const where: Prisma.ApplicationWhereInput = {
    status: q.status ? (q.status as ApplicationStatus) : { not: "DRAFT" },
    ...(q.state ? { jurisdiction: q.state } : {}),
    ...(q.product ? { productVersion: { product: { code: q.product } } } : {}),
    ...(q.member ? { attributedMember: { memberNumber: q.member.toUpperCase() } } : {}),
    ...(q.from || q.to ? { submittedAt: { gte: q.from, lt: q.to } } : {}),
    ...(q.search ? { OR: [{ applicationNumber: { contains: q.search.toUpperCase() } }, { client: { lastName: { contains: q.search, mode: "insensitive" } } }, { business: { legalName: { contains: q.search, mode: "insensitive" } } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    db.application.findMany({
      where, ...pageArgs(q.page), orderBy: [{ submittedAt: "desc" }, { createdAt: "desc" }],
      include: { client: { select: { firstName: true, lastName: true, clientNumber: true } }, business: { select: { legalName: true } }, productVersion: { select: { product: { select: { name: true } } } }, attributedMember: { select: { memberNumber: true, displayName: true } } },
    }),
    db.application.count({ where }),
  ]);
  return { rows, total };
}
