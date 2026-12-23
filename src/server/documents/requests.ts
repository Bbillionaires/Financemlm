import "server-only";
import { randomToken, sha256 } from "@/lib/crypto";
import { db, serializable } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError, conflict, notFound } from "@/lib/errors";
import { transition } from "../applications";
import { audit } from "../audit";
import { canActForClient, requirePermission, type Actor } from "../actor";
import { isCategory } from "../catalog/defaults";
import { notify } from "../notify";
import { enqueue, kickOutbox } from "../outbox";
import { rule } from "../rules";

export type RequestItemInput = { category: string; label: string; minFiles: number };

const linkFor = (token: string) => `${env().APP_URL}/r/${token}`;

/**
 * The emailed link only locates the request. The customer still signs in, so a forwarded email exposes nothing.
 * Only a hash of the token is stored.
 */
export async function requestDocuments(actor: Actor, input: { clientId: string; applicationId?: string; items: RequestItemInput[]; instructions?: string; dueOn?: Date }) {
  requirePermission(actor, "applications.manage");
  if (!input.items.length) throw new AppError("Add at least one document to request.");
  for (const i of input.items) {
    if (!isCategory(i.category) || !i.label.trim() || i.minFiles < 1 || i.minFiles > 24) throw new AppError("Check the requested items: each needs a type, a name and 1 to 24 files.");
  }
  const token = randomToken();
  const days = await rule("documentRequestLinkDays");
  const request = await serializable(async (tx) => {
    const client = await tx.client.findUnique({ where: { id: input.clientId } });
    if (!client) throw notFound("Customer");
    if (input.applicationId) {
      const app = await tx.application.findFirst({ where: { id: input.applicationId, clientId: client.id } });
      if (!app) throw notFound("Application");
      if (["DRAFT", "DECLINED", "WITHDRAWN", "FUNDED"].includes(app.status)) throw conflict("Documents can only be requested for an open application.");
    }
    const r = await tx.documentRequest.create({
      data: {
        clientId: client.id, applicationId: input.applicationId, requestedBy: actor.userId, instructions: input.instructions?.trim() || null, dueOn: input.dueOn,
        tokenHash: sha256(token), tokenExpiresAt: new Date(Date.now() + days * 86_400_000), items: { create: input.items.map((i) => ({ ...i, label: i.label.trim() })) },
      },
    });
    await audit(tx, actor, "document_request.created", "DocumentRequest", r.id, { items: input.items.length });
    await notify(tx, { userId: client.userId, title: "Documents requested", body: "We need a few more documents from you.", href: `/client/requests/${r.id}`, email: { template: "documentRequest", key: `request:${r.id}`, url: linkFor(token) } });
    if (input.applicationId) await transition(tx, actor, input.applicationId, "DOCUMENTS_REQUESTED");
    await enqueue(tx, "request.remind", `remind:${r.id}:0`, { requestId: r.id }, new Date(Date.now() + (await rule("documentReminderDays", tx)) * 86_400_000));
    return r;
  });
  kickOutbox();
  return { request, token };
}

export async function resolveRequestToken(token: string): Promise<string | null> {
  const r = await db.documentRequest.findUnique({ where: { tokenHash: sha256(token) }, select: { id: true, tokenExpiresAt: true } });
  return r && r.tokenExpiresAt > new Date() ? r.id : null;
}

export async function getRequest(actor: Actor, id: string) {
  const r = await db.documentRequest.findUnique({
    where: { id },
    include: { application: { select: { id: true, applicationNumber: true } }, items: { include: { links: { include: { document: { include: { versions: { orderBy: { version: "desc" }, take: 1 } } } } } } } },
  });
  if (!r || !canActForClient(actor, r.clientId)) throw notFound("Document request");
  return r;
}

export async function listRequests(actor: Actor, clientId: string) {
  if (!canActForClient(actor, clientId)) throw notFound("Customer");
  return db.documentRequest.findMany({
    where: { clientId }, orderBy: { createdAt: "desc" },
    include: { application: { select: { applicationNumber: true } }, items: { include: { links: { include: { document: { include: { versions: { orderBy: { version: "desc" }, take: 1 } } } } } } } },
  });
}

export async function cancelRequest(actor: Actor, id: string) {
  requirePermission(actor, "applications.manage");
  await db.$transaction(async (tx) => {
    const { count } = await tx.documentRequest.updateMany({ where: { id, status: "OPEN" }, data: { status: "CANCELED", closedAt: new Date() } });
    if (!count) throw conflict("This request is already closed.");
    await audit(tx, actor, "document_request.canceled", "DocumentRequest", id);
  });
}

/** Outbox job. Stops once the request closes, passes its link expiry, or has been reminded five times. */
export async function remind(requestId: string) {
  await db.$transaction(async (tx) => {
    const r = await tx.documentRequest.findUnique({ where: { id: requestId }, include: { client: true } });
    if (!r || r.status !== "OPEN" || r.tokenExpiresAt < new Date()) return;
    const n = await tx.outboxJob.count({ where: { idempotencyKey: { startsWith: `remind:${requestId}:` } } });
    await notify(tx, { userId: r.client.userId, title: "Documents still needed", body: "Some requested documents are still outstanding.", href: `/client/requests/${r.id}`, email: { template: "documentReminder", key: `remind:${requestId}:${n}` } });
    await tx.documentRequest.update({ where: { id: r.id }, data: { lastReminderAt: new Date() } });
    if (n < 5) await enqueue(tx, "request.remind", `remind:${requestId}:${n}`, { requestId }, new Date(Date.now() + (await rule("documentReminderDays", tx)) * 86_400_000));
  });
}
