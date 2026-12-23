import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db, serializable } from "@/lib/db";
import { AppError, blocked, conflict, forbidden, notFound } from "@/lib/errors";
import { can, canActForClient, requireClient, requirePermission, type Actor } from "./actor";
import { audit, pageArgs } from "./audit";
import { storage } from "./storage";
import { enqueue, kickOutbox } from "./outbox";

export async function getClientProfile(actor: Actor, clientId: string) {
  if (!(canActForClient(actor, clientId) || can(actor, "clients.read"))) throw notFound("Customer");
  return db.client.findUniqueOrThrow({
    where: { id: clientId },
    include: {
      businesses: { orderBy: { createdAt: "asc" } }, consents: { orderBy: { grantedAt: "desc" }, include: { partner: { select: { name: true } }, application: { select: { applicationNumber: true } } } },
      attributions: { orderBy: { createdAt: "desc" }, include: { member: { select: { displayName: true, memberNumber: true, publicSlug: true } } } },
      representatives: { where: { revokedAt: null }, include: { user: { select: { name: true, email: true } } } }, dataRequests: { orderBy: { createdAt: "desc" } },
    },
  });
}
export async function updateClientProfile(actor: Actor, clientId: string, input: { firstName: string; lastName: string; phone?: string; city?: string; state: string; contactPreference: "EMAIL" | "PHONE" }) {
  if (!canActForClient(actor, clientId, "MANAGE")) throw forbidden();
  await db.$transaction(async (tx) => {
    await tx.client.update({ where: { id: clientId }, data: { ...input, phone: input.phone?.replace(/\D/g, "") || null, city: input.city || null } });
    await audit(tx, actor, "client.profile_updated", "Client", clientId);
  });
}

/** Only the customer can share access, and only with someone who already has a confirmed account. */
export async function addRepresentative(actor: Actor, email: string, scope: "VIEW" | "MANAGE") {
  const clientId = requireClient(actor);
  await serializable(async (tx) => {
    const u = await tx.user.findUnique({ where: { email: email.trim().toLowerCase() }, include: { member: true, roles: { where: { revokedAt: null } } } });
    if (!u?.emailVerified) throw new AppError("They need to create and confirm an account first. Then add them here.");
    if (u.id === actor.userId) throw new AppError("You already have full access.");
    if (u.member || u.roles.length) throw blocked("Members and staff cannot be given access to a customer file.");
    await tx.clientRepresentative.upsert({ where: { clientId_userId: { clientId, userId: u.id } }, create: { clientId, userId: u.id, scope }, update: { scope, revokedAt: null } });
    await audit(tx, actor, "representative.added", "Client", clientId, { userId: u.id, scope });
  });
}
export async function removeRepresentative(actor: Actor, id: string) {
  const clientId = requireClient(actor);
  const { count } = await db.clientRepresentative.updateMany({ where: { id, clientId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (!count) throw notFound("Representative");
  await audit(db, actor, "representative.removed", "Client", clientId);
}

// ───────── Privacy requests ─────────

export async function requestData(actor: Actor, kind: "EXPORT" | "DELETION") {
  const clientId = requireClient(actor);
  await serializable(async (tx) => {
    if (await tx.dataRequest.count({ where: { clientId, kind, status: "OPEN" } })) throw conflict("You already have an open request.");
    const r = await tx.dataRequest.create({ data: { clientId, kind } });
    await audit(tx, actor, "privacy.requested", "DataRequest", r.id, { kind });
  });
}
/** Everything the customer gave us, for the customer only. Files are listed and downloaded one at a time from the vault. */
export async function exportOwnData(actor: Actor) {
  const id = requireClient(actor);
  const c = await db.client.findUniqueOrThrow({
    where: { id },
    include: {
      businesses: true, consents: { select: { purpose: true, text: true, grantedAt: true, revokedAt: true } },
      applications: { select: { applicationNumber: true, status: true, jurisdiction: true, amountCents: true, answers: true, submittedAt: true, messages: { select: { body: true, fromStaff: true, createdAt: true } } } },
      documents: { where: { deletedAt: null }, select: { title: true, category: true, createdAt: true, versions: { select: { originalName: true, state: true, sizeBytes: true } } } },
    },
  });
  await audit(db, actor, "privacy.exported", "Client", id);
  const { organizationId: _o, possibleDuplicateOf: _d, legalHold: _l, ...rest } = c;
  return JSON.stringify(rest, (_k, v) => (typeof v === "bigint" ? Number(v) / 100 : v), 2);
}
export async function listDataRequests(actor: Actor, page: number) {
  requirePermission(actor, "members.manage");
  const [rows, total] = await Promise.all([db.dataRequest.findMany({ ...pageArgs(page), orderBy: [{ status: "desc" }, { createdAt: "desc" }], include: { client: { select: { id: true, clientNumber: true, firstName: true, lastName: true, legalHold: true } } } }), db.dataRequest.count()]);
  return { rows, total };
}
/**
 * Completing a deletion erases contact details, answers, messages and files. Records that must be kept
 * (consents, submission history, money) stay, without anything that identifies the person beyond their number.
 */
export async function closeDataRequest(actor: Actor, id: string, outcome: "COMPLETED" | "DENIED", notes: string) {
  requirePermission(actor, "members.manage");
  if (notes.trim().length < 5) throw new AppError("Add a short note for the record.");
  await serializable(async (tx) => {
    const r = await tx.dataRequest.findUnique({ where: { id }, include: { client: { include: { applications: true, documents: { include: { versions: true } } } } } });
    if (!r || r.status !== "OPEN") throw conflict("This request is already closed.");
    if (outcome === "COMPLETED" && r.kind === "DELETION") {
      const c = r.client;
      if (c.legalHold || c.documents.some((d) => d.legalHold)) throw blocked("This customer is on legal hold.");
      const open = c.applications.filter((a) => !["DRAFT", "DECLINED", "WITHDRAWN", "FUNDED"].includes(a.status));
      if (open.length) throw blocked("Close the customer's open applications first.");
      const gone = `deleted-${c.clientNumber.toLowerCase()}@invalid.example`;
      for (const v of c.documents.flatMap((d) => d.versions)) {
        if (v.purgedAt) continue;
        await tx.documentVersion.update({ where: { id: v.id }, data: { purgedAt: new Date(), originalName: "deleted", extraction: undefined } });
        await enqueue(tx, "storage.delete", `purge:${v.storageKey}`, { key: v.storageKey });
      }
      await tx.clientDocument.updateMany({ where: { clientId: c.id }, data: { deletedAt: new Date(), title: "Deleted" } });
      await tx.application.updateMany({ where: { clientId: c.id }, data: { answers: {} } });
      await tx.applicationMessage.deleteMany({ where: { application: { clientId: c.id } } });
      await tx.clientBusiness.updateMany({ where: { clientId: c.id }, data: { legalName: "Deleted", industry: null } });
      await tx.client.update({ where: { id: c.id }, data: { firstName: "Deleted", lastName: "Customer", email: gone, phone: null, city: null } });
      await tx.emailMessage.deleteMany({ where: { toAddress: c.email } });
      await tx.notification.deleteMany({ where: { userId: c.userId } });
      await tx.supportMessage.updateMany({ where: { ticket: { openedBy: c.userId } }, data: { body: "Deleted" } });
      await tx.supportTicket.updateMany({ where: { openedBy: c.userId }, data: { subject: "Deleted" } });
      await tx.session.deleteMany({ where: { userId: c.userId } });
      await tx.account.deleteMany({ where: { userId: c.userId } });
      await tx.user.update({ where: { id: c.userId }, data: { name: "Deleted customer", email: gone } });
    }
    await tx.dataRequest.update({ where: { id }, data: { status: outcome, notes: notes.trim(), handledBy: actor.userId, closedAt: new Date() } });
    await audit(tx, actor, `privacy.${outcome.toLowerCase()}`, "DataRequest", id, { kind: r.kind });
  });
  kickOutbox();
}
export async function setLegalHold(actor: Actor, clientId: string, hold: boolean, reason: string) {
  requirePermission(actor, "members.manage");
  if (reason.trim().length < 5) throw new AppError("Give a reason.");
  await db.client.update({ where: { id: clientId }, data: { legalHold: hold } });
  await audit(db, actor, hold ? "client.hold_placed" : "client.hold_released", "Client", clientId, { reason });
}

// ───────── Staff ─────────

export async function listClients(actor: Actor, q: { page: number; search?: string }) {
  requirePermission(actor, "clients.read");
  const s = q.search;
  const where: Prisma.ClientWhereInput = s ? { OR: [{ lastName: { contains: s, mode: "insensitive" } }, { firstName: { contains: s, mode: "insensitive" } }, { clientNumber: { contains: s.toUpperCase() } }, { email: { equals: s.toLowerCase() } }] } : {};
  const [rows, total] = await Promise.all([
    db.client.findMany({ where, ...pageArgs(q.page), orderBy: { createdAt: "desc" }, include: { _count: { select: { applications: true, documents: true } }, documentRequests: { where: { status: "OPEN" }, select: { id: true } }, attributions: { where: { endedAt: null }, include: { member: { select: { memberNumber: true } } } } } }), db.client.count({ where }),
  ]);
  return { rows, total };
}
/** Used by the health page. Writes, reads back and removes one small object. */
export async function probeStorage() {
  const { newStorageKey } = await import("./storage");
  const key = newStorageKey("STANDARD"), s = storage(), body = Buffer.from("probe");
  const t = await s.uploadTicket(key, body.length, "text/csv");
  if (t.url.startsWith("/")) await (await import("./storage")).localStorage().write(key, body);
  else { const r = await fetch(t.url, { method: "PUT", headers: t.headers, body, signal: AbortSignal.timeout(10_000) }); if (!r.ok) throw new Error(`upload returned HTTP ${r.status}`); }
  const back = await s.read(key);
  await s.remove(key);
  if (!back.equals(body)) throw new Error("read back different bytes");
}
