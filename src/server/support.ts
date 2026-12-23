import "server-only";
import { db, nextNumber, type Tx } from "@/lib/db";
import { AppError, conflict, notFound } from "@/lib/errors";
import { can, isStaff, requirePermission, type Actor } from "./actor";
import { audit, pageArgs } from "./audit";
import { notify } from "./notify";
import { kickOutbox } from "./outbox";

const clean = (s: string, max: number, what: string) => {
  const t = s.trim();
  if (t.length < 3 || t.length > max) throw new AppError(`Write a ${what} of 3 to ${max.toLocaleString("en-US")} characters.`);
  return t;
};

export async function openTicket(actor: Actor, subject: string, body: string) {
  const s = clean(subject, 160, "subject"), b = clean(body, 4000, "message");
  return db.$transaction(async (tx) => {
    const t = await tx.supportTicket.create({ data: { ticketNumber: await nextNumber(tx, "ticket"), openedBy: actor.userId, subject: s, messages: { create: { authorId: actor.userId, fromStaff: false, body: b } } } });
    await audit(tx, actor, "support.opened", "SupportTicket", t.id);
    return t;
  });
}

async function reachable(tx: Tx, actor: Actor, id: string) {
  const t = await tx.supportTicket.findUnique({ where: { id }, include: { messages: { orderBy: { createdAt: "asc" } } } });
  if (!t || !(t.openedBy === actor.userId || can(actor, "support.manage"))) throw notFound("Ticket");
  return t;
}
export async function getTicket(actor: Actor, id: string) {
  const t = await reachable(db, actor, id);
  const users = await db.user.findMany({ where: { id: { in: [t.openedBy, ...t.messages.map((m) => m.authorId)] } }, select: { id: true, name: true } });
  const names = new Map(users.map((u) => [u.id, u.name]));
  return { ...t, openedByName: names.get(t.openedBy) ?? "Former user", messages: t.messages.map((m) => ({ ...m, author: m.fromStaff ? "Support" : (names.get(m.authorId) ?? "Former user") })) };
}

export async function replyTicket(actor: Actor, id: string, body: string) {
  const b = clean(body, 4000, "message");
  await db.$transaction(async (tx) => {
    const t = await reachable(tx, actor, id);
    if (t.status === "CLOSED") throw conflict("This ticket is closed. Open a new one if you still need help.");
    const fromStaff = t.openedBy !== actor.userId;
    await tx.supportMessage.create({ data: { ticketId: id, authorId: actor.userId, fromStaff, body: b } });
    await tx.supportTicket.update({ where: { id }, data: { status: fromStaff ? "WAITING" : "OPEN" } });
    if (fromStaff) await notify(tx, { userId: t.openedBy, title: `Reply on ${t.ticketNumber}`, body: "Support has replied to your request.", href: `/support/${id}`, email: { template: "support", key: `ticket:${id}:${t.messages.length}`, vars: { number: t.ticketNumber } } });
  });
  kickOutbox();
}
export async function closeTicket(actor: Actor, id: string) {
  await db.$transaction(async (tx) => {
    const t = await reachable(tx, actor, id);
    if (t.status === "CLOSED") throw conflict("This ticket is already closed.");
    await tx.supportTicket.update({ where: { id }, data: { status: "CLOSED" } });
    await audit(tx, actor, "support.closed", "SupportTicket", id);
  });
}
export const myTickets = (actor: Actor) => db.supportTicket.findMany({ where: { openedBy: actor.userId }, orderBy: { updatedAt: "desc" }, take: 50 });
export async function listTickets(actor: Actor, q: { page: number; status?: string }) {
  requirePermission(actor, "support.manage");
  const where = q.status ? { status: q.status } : {};
  const [rows, total] = await Promise.all([db.supportTicket.findMany({ where, ...pageArgs(q.page), orderBy: { updatedAt: "desc" } }), db.supportTicket.count({ where })]);
  return { rows, total };
}

// ───────── Notifications ─────────

export async function myNotifications(actor: Actor, page: number) {
  const where = { userId: actor.userId };
  const [rows, total] = await Promise.all([db.notification.findMany({ where, ...pageArgs(page), orderBy: { createdAt: "desc" } }), db.notification.count({ where })]);
  return { rows, total };
}
export const unreadCount = (actor: Actor) => db.notification.count({ where: { userId: actor.userId, readAt: null } });
export const markAllRead = (actor: Actor) => db.notification.updateMany({ where: { userId: actor.userId, readAt: null }, data: { readAt: new Date() } });

/** Staff notice to one group. It appears in the portal only; nothing is emailed or texted. */
export async function broadcast(actor: Actor, audience: "MEMBERS" | "CLIENTS" | "STAFF", title: string, body: string) {
  requirePermission(actor, "content.manage");
  if (!isStaff(actor)) return 0;
  const t = clean(title, 120, "title"), b = clean(body, 1000, "message");
  return db.$transaction(async (tx) => {
    const ids = audience === "MEMBERS" ? (await tx.member.findMany({ where: { status: "ACTIVE" }, select: { userId: true } })).map((m) => m.userId)
      : audience === "CLIENTS" ? (await tx.client.findMany({ select: { userId: true } })).map((c) => c.userId)
      : [...new Set((await tx.roleAssignment.findMany({ where: { revokedAt: null }, select: { userId: true } })).map((r) => r.userId))];
    const { count } = await tx.notification.createMany({ data: ids.map((userId) => ({ userId, title: t, body: b })) });
    await audit(tx, actor, "notification.broadcast", "Notification", null, { audience, count });
    return count;
  });
}
