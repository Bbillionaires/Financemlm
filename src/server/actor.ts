import "server-only";
import type { StaffRole } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { forbidden } from "@/lib/errors";

export type Actor = {
  userId: string;
  name: string;
  email: string;
  roles: StaffRole[];
  memberId: string | null;
  clientId: string | null;
  representedClientIds: { clientId: string; scope: string }[];
};

const PERMISSIONS = {
  "clients.read": ["INTAKE_REVIEWER", "COMPLIANCE", "SUPPORT"],
  "documents.read": ["INTAKE_REVIEWER", "COMPLIANCE"],
  "documents.readRestricted": ["COMPLIANCE"],
  "documents.review": ["INTAKE_REVIEWER"],
  "applications.manage": ["INTAKE_REVIEWER"],
  "submissions.manage": ["INTAKE_REVIEWER"],
  "submissions.read": ["INTAKE_REVIEWER", "FINANCE", "COMPLIANCE"],
  "partners.manage": ["COMPLIANCE"],
  "products.manage": ["COMPLIANCE"],
  "compliance.propose": ["COMPLIANCE", "INTAKE_REVIEWER"],
  "compliance.decide": ["COMPLIANCE"],
  "finance.read": ["FINANCE", "COMPLIANCE"],
  "finance.manage": ["FINANCE"],
  "payouts.approve": ["FINANCE"],
  "compensation.manage": ["FINANCE"],
  "members.read": ["SUPPORT", "COMPLIANCE", "FINANCE"],
  "members.manage": ["COMPLIANCE"],
  "billing.manage": ["FINANCE"],
  "support.manage": ["SUPPORT", "COMPLIANCE"],
  "content.manage": ["COMPLIANCE"],
  "integrations.manage": [],
  "settings.manage": [],
  "roles.manage": [],
  "audit.read": ["COMPLIANCE"],
  "reports.read": ["FINANCE", "COMPLIANCE"],
} satisfies Record<string, StaffRole[]>;

export type Permission = keyof typeof PERMISSIONS;

export const isStaff = (a: Actor) => a.roles.length > 0;
export const can = (a: Actor, p: Permission) =>
  a.roles.includes("SUPERADMIN") || a.roles.some((r) => (PERMISSIONS[p] as StaffRole[]).includes(r));

export function requirePermission(a: Actor, p: Permission): void {
  if (!can(a, p)) throw forbidden();
}
export function requireMember(a: Actor): string {
  if (!a.memberId) throw forbidden("This area is for members.");
  return a.memberId;
}
export function requireClient(a: Actor): string {
  if (!a.clientId) throw forbidden("This area is for customers.");
  return a.clientId;
}
/** The customer themself, or an active representative with sufficient scope. */
export function canActForClient(a: Actor, clientId: string, need: "VIEW" | "MANAGE" = "VIEW"): boolean {
  if (a.clientId === clientId) return true;
  return a.representedClientIds.some((r) => r.clientId === clientId && (need === "VIEW" || r.scope === "MANAGE"));
}

export async function loadActor(userId: string): Promise<Actor | null> {
  const u = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true, name: true, email: true,
      roles: { where: { revokedAt: null }, select: { role: true } },
      member: { select: { id: true } },
      client: { select: { id: true } },
      representatives: { where: { revokedAt: null }, select: { clientId: true, scope: true } },
    },
  });
  if (!u) return null;
  return {
    userId: u.id, name: u.name, email: u.email,
    roles: u.roles.map((r) => r.role),
    memberId: u.member?.id ?? null,
    clientId: u.client?.id ?? null,
    representedClientIds: u.representatives,
  };
}
