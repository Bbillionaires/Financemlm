import "server-only";
import { db, type Tx } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { isStaff, requirePermission, type Actor } from "./actor";

/** `detail` must hold identifiers and state names only: never answers, document contents or personal data. */
export async function audit(
  tx: Tx, actor: Actor | null, action: string, targetType: string, targetId: string | null, detail: Prisma.InputJsonObject = {},
) {
  await tx.auditEvent.create({
    data: {
      actorUserId: actor?.userId ?? null,
      actorKind: !actor ? "SYSTEM" : isStaff(actor) ? "STAFF" : actor.memberId ? "MEMBER" : "CLIENT",
      action, targetType, targetId, detail,
    },
  });
}

export const PAGE_SIZE = 25;
export const pageArgs = (page: number) => ({ take: PAGE_SIZE, skip: (Math.max(1, page) - 1) * PAGE_SIZE });

export async function listAudit(actor: Actor, q: { page: number; action?: string; target?: string }) {
  requirePermission(actor, "audit.read");
  const where: Prisma.AuditEventWhereInput = {
    ...(q.action ? { action: { contains: q.action, mode: "insensitive" } } : {}),
    ...(q.target ? { OR: [{ targetId: q.target }, { targetType: { equals: q.target, mode: "insensitive" } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    db.auditEvent.findMany({ where, orderBy: { createdAt: "desc" }, ...pageArgs(q.page) }),
    db.auditEvent.count({ where }),
  ]);
  const users = await db.user.findMany({
    where: { id: { in: rows.flatMap((r) => (r.actorUserId ? [r.actorUserId] : [])) } }, select: { id: true, name: true },
  });
  const names = new Map(users.map((u) => [u.id, u.name]));
  return { rows: rows.map((r) => ({ ...r, actorName: r.actorUserId ? (names.get(r.actorUserId) ?? "Unknown") : "System" })), total };
}
