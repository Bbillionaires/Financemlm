import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { DocumentState, Sensitivity } from "@/generated/prisma/enums";
import { sha256 } from "@/lib/crypto";
import { db, serializable, type Tx } from "@/lib/db";
import { AppError, blocked, conflict, forbidden, notFound } from "@/lib/errors";
import { audit, pageArgs } from "../audit";
import { can, canActForClient, requirePermission, type Actor } from "../actor";
import { DOCUMENT_CATEGORIES, isCategory } from "../catalog/defaults";
import { notify } from "../notify";
import { enqueue, kickOutbox } from "../outbox";
import { rule } from "../rules";
import { newStorageKey, storage } from "../storage";
import { inspect, mimeForName } from "./inspect";
import { scan } from "./scanner";

/** Files a person may open. Everything else, quarantined files included, has no download path. */
const OPENABLE: DocumentState[] = ["RECEIVED", "NEEDS_REVIEW", "VERIFIED", "REJECTED", "EXPIRED", "SUPERSEDED"];
export const USABLE: DocumentState[] = ["RECEIVED", "NEEDS_REVIEW", "VERIFIED"];

export function canSeeDocument(actor: Actor, doc: { clientId: string; sensitivity: Sensitivity }) {
  if (canActForClient(actor, doc.clientId)) return true;
  return can(actor, doc.sensitivity === "RESTRICTED" ? "documents.readRestricted" : "documents.read");
}

export type InitUpload = {
  clientId: string; category: string; fileName: string; size: number; title?: string;
  documentId?: string; applicationId?: string; requestItemId?: string; periodStart?: Date; periodEnd?: Date;
};

export async function initUpload(actor: Actor, input: InitUpload) {
  if (!canActForClient(actor, input.clientId, "MANAGE")) throw forbidden();
  if (!isCategory(input.category)) throw new AppError("Choose a document type.");
  const mime = mimeForName(input.fileName);
  if (!mime) throw new AppError("Upload a PDF, JPG, PNG, DOCX, XLSX or CSV file.", "UNSUPPORTED_TYPE");
  const maxMb = await rule("maxUploadMb");
  if (!Number.isInteger(input.size) || input.size <= 0) throw new AppError("The file is empty.");
  if (input.size > maxMb * 1024 * 1024) throw new AppError(`Files can be up to ${maxMb} MB.`, "TOO_LARGE");
  const category = input.category;
  const sensitivity = DOCUMENT_CATEGORIES[category].sensitivity;
  const key = newStorageKey(sensitivity);

  const version = await serializable(async (tx) => {
    let applicationId = input.applicationId;
    if (input.requestItemId) {
      const item = await tx.documentRequestItem.findUnique({ where: { id: input.requestItemId }, include: { request: true } });
      if (!item || item.request.clientId !== input.clientId || item.request.status !== "OPEN") throw notFound("Document request");
      if (item.category !== category) throw new AppError("That file type does not match the request.");
      applicationId = item.request.applicationId ?? undefined;
    }
    if (applicationId) await requireOpenApplication(tx, applicationId, input.clientId);

    let documentId = input.documentId;
    let number = 1;
    if (documentId) {
      const doc = await tx.clientDocument.findFirst({ where: { id: documentId, clientId: input.clientId, deletedAt: null }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
      if (!doc) throw notFound("Document");
      if (doc.category !== category) throw new AppError("A new version must be the same document type.");
      number = (doc.versions[0]?.version ?? 0) + 1;
    } else {
      const doc = await tx.clientDocument.create({
        data: { clientId: input.clientId, category, sensitivity, title: (input.title || input.fileName).slice(0, 160), periodStart: input.periodStart, periodEnd: input.periodEnd },
      });
      documentId = doc.id;
    }
    if (applicationId) {
      await tx.applicationDocument.upsert({
        where: { applicationId_documentId: { applicationId, documentId } },
        create: { applicationId, documentId, requestItemId: input.requestItemId, linkedBy: actor.userId }, update: { requestItemId: input.requestItemId },
      });
    }
    return tx.documentVersion.create({
      data: { documentId, version: number, storageKey: key, originalName: input.fileName.slice(0, 200), declaredMime: mime, sizeBytes: input.size, uploadedBy: actor.userId },
    });
  });
  return { versionId: version.id, documentId: version.documentId, upload: await storage().uploadTicket(key, input.size, mime) };
}

async function requireOpenApplication(tx: Tx, applicationId: string, clientId: string) {
  const app = await tx.application.findFirst({ where: { id: applicationId, clientId } });
  if (!app) throw notFound("Application");
  if (["DECLINED", "WITHDRAWN", "FUNDED"].includes(app.status)) throw conflict("This application is closed.");
  return app;
}

/** The browser reports that the bytes are in place. Everything it claimed is checked again from storage. */
export async function finalizeUpload(actor: Actor, versionId: string) {
  const v = await db.documentVersion.findUnique({ where: { id: versionId }, include: { document: true } });
  if (!v || !canActForClient(actor, v.document.clientId, "MANAGE")) throw notFound("Upload");
  if (v.state !== "UPLOADING") return { state: v.state };
  const size = await storage().size(v.storageKey);
  if (size === null) throw conflict("The upload has not arrived yet. Please try again.", "NOT_UPLOADED");
  if (size !== v.sizeBytes) return fail(actor, versionId, "The uploaded file is not the size that was announced.");
  const data = await storage().read(v.storageKey);
  const verdict = inspect(data, v.originalName);
  if (!verdict.ok) return fail(actor, versionId, verdict.reason);

  await db.$transaction(async (tx) => {
    const { count } = await tx.documentVersion.updateMany({ where: { id: versionId, state: "UPLOADING" }, data: { state: "QUARANTINED", detectedMime: verdict.mime, sha256: sha256(data) } });
    if (!count) return;
    await enqueue(tx, "document.scan", `scan:${versionId}`, { versionId });
    await audit(tx, actor, "document.uploaded", "DocumentVersion", versionId, { category: v.document.category });
  });
  kickOutbox();
  return { state: "QUARANTINED" as DocumentState };
}

async function fail(actor: Actor | null, versionId: string, reason: string) {
  await db.$transaction(async (tx) => {
    const v = await tx.documentVersion.update({ where: { id: versionId }, data: { state: "REJECTED", reviewNote: reason, purgedAt: new Date() } });
    await enqueue(tx, "storage.delete", `purge:${v.storageKey}`, { key: v.storageKey });
    await audit(tx, actor, "document.refused", "DocumentVersion", versionId, { reason });
  });
  kickOutbox();
  return { state: "REJECTED" as DocumentState, reason };
}

/** Outbox job. A scanner error throws, so the file stays quarantined and the job is retried. */
export async function runScan(versionId: string) {
  const v = await db.documentVersion.findUnique({ where: { id: versionId }, include: { document: { include: { client: { select: { userId: true } }, links: true } } } });
  if (!v || v.state !== "QUARANTINED") return;
  const data = await storage().read(v.storageKey);
  if (sha256(data) !== v.sha256) { await fail(null, versionId, "The file changed after it was uploaded."); return; }
  const result = await scan(data);
  await db.documentVersion.update({ where: { id: versionId }, data: { scanResult: result.clean ? "CLEAN" : "INFECTED", scanner: result.scanner, scannedAt: new Date() } });
  if (!result.clean) {
    await fail(null, versionId, "This file failed our security scan. Please upload a clean copy.");
    await notify(db, { userId: v.document.client.userId, title: "A file could not be accepted", body: "One of your uploads failed our security scan. Please upload a clean copy.", href: "/client/documents" });
    return;
  }
  await serializable(async (tx) => {
    const { count } = await tx.documentVersion.updateMany({ where: { id: versionId, state: "QUARANTINED" }, data: { state: v.document.links.length ? "NEEDS_REVIEW" : "RECEIVED" } });
    if (!count) return;
    await tx.documentVersion.updateMany({ where: { documentId: v.documentId, version: { lt: v.version }, state: { in: USABLE } }, data: { state: "SUPERSEDED" } });
    await audit(tx, null, "document.scanned_clean", "DocumentVersion", versionId, { scanner: result.scanner });
    for (const link of v.document.links) if (link.requestItemId) await completeRequestIfDone(tx, link.requestItemId);
  });
}

/** Reuse: one stored file linked to another application of the same customer, with their consent. No copy is made. */
export async function linkDocument(actor: Actor, documentId: string, applicationId: string, consent: { agreed: boolean; ipHash: string | null }, requestItemId?: string) {
  if (!consent.agreed) throw new AppError("Please confirm that this document may be used for the application.");
  await serializable(async (tx) => {
    const doc = await tx.clientDocument.findFirst({ where: { id: documentId, deletedAt: null }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
    if (!doc || !canActForClient(actor, doc.clientId, "MANAGE")) throw notFound("Document");
    await requireOpenApplication(tx, applicationId, doc.clientId);
    if (!USABLE.includes(doc.versions[0]?.state ?? "REJECTED")) throw blocked("This document is not ready to be used.");
    if (doc.expiresOn && doc.expiresOn < new Date()) throw blocked("This document has expired. Upload a current one.");
    if (requestItemId) {
      const item = await tx.documentRequestItem.findFirst({ where: { id: requestItemId, category: doc.category, request: { applicationId, status: "OPEN" } } });
      if (!item) throw notFound("Document request");
    }
    await tx.applicationDocument.upsert({ where: { applicationId_documentId: { applicationId, documentId } }, create: { applicationId, documentId, requestItemId, linkedBy: actor.userId }, update: { requestItemId } });
    await tx.documentVersion.updateMany({ where: { id: doc.versions[0]!.id, state: "RECEIVED" }, data: { state: "NEEDS_REVIEW" } });
    await tx.consent.create({
      data: { clientId: doc.clientId, applicationId, purpose: "DOCUMENT_REUSE", text: "I agree that this document from my vault may be used for this application.", textVersion: "2026-12", grantedByUserId: actor.userId, ipHash: consent.ipHash },
    });
    await audit(tx, actor, "document.linked", "ClientDocument", documentId, { applicationId });
    if (requestItemId) await completeRequestIfDone(tx, requestItemId);
  });
}

export async function completeRequestIfDone(tx: Tx, itemId: string) {
  const item = await tx.documentRequestItem.findUniqueOrThrow({ where: { id: itemId }, select: { requestId: true } });
  const request = await tx.documentRequest.findUniqueOrThrow({
    where: { id: item.requestId }, include: { items: { include: { links: { include: { document: { include: { versions: { orderBy: { version: "desc" }, take: 1 } } } } } } } },
  });
  const done = request.items.every((i) => i.links.filter((l) => !l.document.deletedAt && USABLE.includes(l.document.versions[0]!.state)).length >= i.minFiles);
  if (!done || request.status !== "OPEN") return;
  await tx.documentRequest.update({ where: { id: request.id }, data: { status: "COMPLETED", closedAt: new Date() } });
  await audit(tx, null, "document_request.completed", "DocumentRequest", request.id);
}

/** Authorizes, logs, then returns a link that lives for one minute. */
export async function openDocument(actor: Actor, versionId: string, inline: boolean) {
  const v = await db.documentVersion.findUnique({ where: { id: versionId }, include: { document: true } });
  if (!v || !canSeeDocument(actor, v.document)) throw notFound("Document");
  if (v.purgedAt || v.document.deletedAt || !OPENABLE.includes(v.state) || v.scanResult !== "CLEAN") throw blocked("This file is not available.", "NOT_AVAILABLE");
  const canInline = inline && ["application/pdf", "image/jpeg", "image/png"].includes(v.detectedMime ?? "");
  await audit(db, actor, canInline ? "document.viewed" : "document.downloaded", "DocumentVersion", versionId, { category: v.document.category });
  return storage().downloadUrl(v.storageKey, { fileName: v.originalName, mime: v.detectedMime ?? "application/octet-stream", inline: canInline });
}

export async function reviewDocument(actor: Actor, versionId: string, decision: "VERIFIED" | "REJECTED" | "EXPIRED", note?: string) {
  requirePermission(actor, "documents.review");
  if (decision !== "VERIFIED" && !note?.trim()) throw new AppError("Tell the customer what is wrong so they can fix it.");
  await db.$transaction(async (tx) => {
    const v = await tx.documentVersion.findUnique({ where: { id: versionId }, include: { document: { include: { client: true } } } });
    if (!v || !canSeeDocument(actor, v.document)) throw notFound("Document");
    if (!USABLE.includes(v.state)) throw conflict("This version cannot be reviewed.");
    await tx.documentVersion.update({ where: { id: versionId }, data: { state: decision, reviewedBy: actor.userId, reviewedAt: new Date(), reviewNote: note?.trim() || null } });
    await audit(tx, actor, `document.${decision.toLowerCase()}`, "DocumentVersion", versionId);
    if (decision !== "VERIFIED") await notify(tx, { userId: v.document.client.userId, title: "A document needs to be replaced", body: "Open your documents to see why and upload a new copy.", href: "/client/documents" });
  });
}

export async function listVault(actor: Actor, clientId: string) {
  if (!(canActForClient(actor, clientId) || can(actor, "documents.read"))) throw forbidden();
  const docs = await db.clientDocument.findMany({
    where: { clientId, deletedAt: null }, orderBy: { createdAt: "desc" },
    include: { versions: { orderBy: { version: "desc" } }, links: { include: { application: { select: { id: true, applicationNumber: true } } } } },
  });
  return docs.filter((d) => canSeeDocument(actor, d));
}

/** Removes a file from the vault. Versions already sent to a partner, or on legal hold, are kept until retention allows. */
export async function deleteDocument(actor: Actor, documentId: string) {
  await serializable(async (tx) => {
    const doc = await tx.clientDocument.findUnique({ where: { id: documentId }, include: { client: true, versions: { include: { _count: { select: { snapshots: true } } } } } });
    if (!doc || doc.deletedAt || !canActForClient(actor, doc.clientId, "MANAGE")) throw notFound("Document");
    if (doc.legalHold || doc.client.legalHold) throw blocked("This document must be kept for now. Contact support for details.");
    await tx.clientDocument.update({ where: { id: documentId }, data: { deletedAt: new Date() } });
    for (const v of doc.versions) if (!v.purgedAt && v._count.snapshots === 0) await purgeVersion(tx, v);
    await audit(tx, actor, "document.deleted", "ClientDocument", documentId, { retained: doc.versions.filter((v) => v._count.snapshots > 0).length });
  });
  kickOutbox();
}

async function purgeVersion(tx: Tx, v: { id: string; storageKey: string }) {
  await tx.documentVersion.update({ where: { id: v.id }, data: { purgedAt: new Date() } });
  await enqueue(tx, "storage.delete", `purge:${v.storageKey}`, { key: v.storageKey });
}

/** Worker housekeeping: abandoned uploads, expired documents, and files past retention. */
export async function runRetention(now = new Date()) {
  const abandoned = await db.documentVersion.findMany({ where: { state: "UPLOADING", purgedAt: null, createdAt: { lt: new Date(now.getTime() - 86_400_000) } }, take: 200 });
  for (const v of abandoned) await db.$transaction(async (tx) => { await tx.documentVersion.update({ where: { id: v.id }, data: { state: "REJECTED", reviewNote: "Upload was not completed." } }); await purgeVersion(tx, v); });
  await db.documentVersion.updateMany({ where: { state: { in: USABLE }, document: { expiresOn: { lt: now } } }, data: { state: "EXPIRED" } });
  const cutoff = new Date(now.getTime() - (await rule("documentRetentionDays")) * 86_400_000);
  const old = await db.documentVersion.findMany({ where: { purgedAt: null, document: { deletedAt: { lt: cutoff }, legalHold: false, client: { legalHold: false } } }, take: 200 });
  for (const v of old) await db.$transaction(async (tx) => { await purgeVersion(tx, v); await audit(tx, null, "document.purged", "DocumentVersion", v.id); });
}

export async function reviewQueue(actor: Actor, page: number) {
  requirePermission(actor, "documents.review");
  const where: Prisma.DocumentVersionWhereInput = {
    state: { in: ["NEEDS_REVIEW", "QUARANTINED"] }, document: { deletedAt: null, ...(can(actor, "documents.readRestricted") ? {} : { sensitivity: { not: "RESTRICTED" } }) },
  };
  const [rows, total] = await Promise.all([
    db.documentVersion.findMany({ where, ...pageArgs(page), orderBy: { createdAt: "asc" }, include: { document: { include: { client: { select: { id: true, firstName: true, lastName: true, clientNumber: true } }, links: { include: { application: { select: { id: true, applicationNumber: true } } } } } } } }),
    db.documentVersion.count({ where }),
  ]);
  return { rows, total };
}

