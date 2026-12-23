import "server-only";
import type { StaffRole } from "@/generated/prisma/enums";
import { db, serializable } from "@/lib/db";
import { AppError, conflict, forbidden, notFound } from "@/lib/errors";
import { requirePermission, type Actor } from "./actor";
import { audit } from "./audit";

export const STAFF_ROLES: Record<StaffRole, string> = { SUPERADMIN: "Superadmin", FINANCE: "Finance", INTAKE_REVIEWER: "Intake reviewer", COMPLIANCE: "Compliance", SUPPORT: "Support" };

export async function listStaff(actor: Actor) {
  requirePermission(actor, "roles.manage");
  return db.user.findMany({ where: { roles: { some: { revokedAt: null } } }, orderBy: { name: "asc" }, select: { id: true, name: true, email: true, twoFactorEnabled: true, roles: { where: { revokedAt: null } } } });
}
/** The person must already have a confirmed account, so staff access never travels by email. */
export async function grantRole(actor: Actor, email: string, role: StaffRole) {
  requirePermission(actor, "roles.manage");
  if (!(role in STAFF_ROLES)) throw new AppError("Unknown role.");
  await serializable(async (tx) => {
    const u = await tx.user.findUnique({ where: { email: email.trim().toLowerCase() }, include: { roles: { where: { revokedAt: null, role } } } });
    if (!u?.emailVerified) throw notFound("A confirmed account with that email");
    if (u.id === actor.userId) throw forbidden("Someone else must change your roles.");
    if (u.roles.length) throw conflict("They already have this role.");
    await tx.roleAssignment.create({ data: { userId: u.id, role, grantedBy: actor.userId } });
    await audit(tx, actor, "role.granted", "User", u.id, { role });
  });
}
export async function revokeRole(actor: Actor, assignmentId: string) {
  requirePermission(actor, "roles.manage");
  await serializable(async (tx) => {
    const r = await tx.roleAssignment.findUnique({ where: { id: assignmentId } });
    if (!r || r.revokedAt) throw notFound("Role");
    if (r.userId === actor.userId) throw forbidden("Someone else must change your roles.");
    await tx.roleAssignment.update({ where: { id: assignmentId }, data: { revokedAt: new Date() } });
    await tx.session.deleteMany({ where: { userId: r.userId } });
    await audit(tx, actor, "role.revoked", "User", r.userId, { role: r.role });
  });
}
