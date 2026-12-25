import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db, serializable, type Tx } from "@/lib/db";
import { AppError, conflict, forbidden, notFound } from "@/lib/errors";
import { audit, pageArgs } from "./audit";
import { requireMember, requirePermission, type Actor } from "./actor";

export const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const RESERVED = new Set(["admin", "api", "login", "support", "help", "www", "account", "member", "client", "apply", "official", "staff"]);

export function assertSlug(slug: string) {
  if (!SLUG.test(slug) || slug.includes("--")) throw new AppError("Use 3 to 40 lowercase letters, numbers and single hyphens.");
  if (RESERVED.has(slug)) throw new AppError("That address is reserved. Please choose another.");
}

/** Only an active member has a public site, and only brand-approved fields are returned. */
export async function getStorefront(slug: string) {
  return db.member.findFirst({
    where: { publicSlug: slug, status: "ACTIVE" },
    select: { id: true, publicSlug: true, memberNumber: true, displayName: true, contactEmail: true, contactPhone: true, bio: true },
  });
}

export type AncestryStep = { memberId: string; level: number };

/** Sponsors in force at `at`, nearest first. Bounded and cycle-safe even if data were corrupt. */
export async function ancestryAt(tx: Tx, memberId: string, at: Date, maxDepth = 10): Promise<AncestryStep[]> {
  const out: AncestryStep[] = [];
  const seen = new Set([memberId]);
  let current = memberId;
  for (let level = 1; level <= maxDepth; level++) {
    const edge = await tx.sponsorEdge.findFirst({
      where: { memberId: current, effectiveFrom: { lte: at }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }] },
      orderBy: { effectiveFrom: "desc" }, select: { sponsorId: true },
    });
    if (!edge || seen.has(edge.sponsorId)) break;
    seen.add(edge.sponsorId);
    out.push({ memberId: edge.sponsorId, level });
    current = edge.sponsorId;
  }
  return out;
}

export async function assertNoCycle(tx: Tx, memberId: string, sponsorId: string) {
  if (memberId === sponsorId) throw new AppError("A member cannot sponsor themself.");
  const up = await ancestryAt(tx, sponsorId, new Date(), 1000);
  if (up.some((s) => s.memberId === memberId)) throw conflict("That change would create a loop in the sponsor tree.");
}

export async function updateProfile(actor: Actor, input: { displayName: string; contactEmail: string; contactPhone?: string; bio?: string; publicSlug: string }) {
  const id = requireMember(actor);
  assertSlug(input.publicSlug);
  if (input.bio && /guarantee|risk.?free|100% approv|get rich|passive income/i.test(input.bio)) {
    throw new AppError("Your introduction cannot promise approvals or earnings. Please reword it.");
  }
  await db.$transaction(async (tx) => {
    const taken = await tx.member.findFirst({ where: { publicSlug: input.publicSlug, id: { not: id } }, select: { id: true } });
    if (taken) throw conflict("That web address is taken.");
    await tx.member.update({ where: { id }, data: { ...input, contactPhone: input.contactPhone || null, bio: input.bio || null } });
    await audit(tx, actor, "member.profile_updated", "Member", id);
  });
}

/** Direct and indirect recruits, names and counts only. No customer information crosses members. */
export async function downline(actor: Actor, depth = 3) {
  const root = requireMember(actor);
  type Node = { id: string; sponsorId: string; level: number; memberNumber: string; displayName: string; status: string; joined: Date };
  return db.$queryRaw<Node[]>`
    WITH RECURSIVE tree AS (
      SELECT e."memberId", e."sponsorId", 1 AS level, ARRAY[${root}::uuid, e."memberId"] AS path FROM "SponsorEdge" e
        WHERE e."sponsorId" = ${root}::uuid AND e."effectiveTo" IS NULL
      UNION ALL
      SELECT e."memberId", e."sponsorId", t.level + 1, t.path || e."memberId" FROM "SponsorEdge" e JOIN tree t ON e."sponsorId" = t."memberId"
        WHERE e."effectiveTo" IS NULL AND t.level < ${depth} AND NOT e."memberId" = ANY(t.path))
    SELECT m."id", t."sponsorId", t.level, m."memberNumber", m."displayName", m."status"::text, m."createdAt" AS joined
    FROM tree t JOIN "Member" m ON m."id" = t."memberId" ORDER BY t.level, m."memberNumber" LIMIT 500`;
}

export async function listMembers(actor: Actor, q: { page: number; search?: string; status?: string }) {
  requirePermission(actor, "members.read");
  const where: Prisma.MemberWhereInput = {
    ...(q.status ? { status: q.status as "ACTIVE" } : {}),
    ...(q.search ? { OR: [{ displayName: { contains: q.search, mode: "insensitive" } }, { memberNumber: { contains: q.search.toUpperCase() } }, { publicSlug: { contains: q.search.toLowerCase() } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    db.member.findMany({
      where, ...pageArgs(q.page), orderBy: { memberNumber: "asc" },
      include: {
        sponsorEdges: { where: { effectiveTo: null }, include: { sponsor: { select: { memberNumber: true, displayName: true } } } },
        subscriptions: { where: { status: { in: ["ACTIVE", "PAST_DUE", "TRIAL"] } }, include: { planVersion: { include: { plan: true } } }, take: 1 },
        payee: { select: { taxFormStatus: true, verifiedAt: true } }, _count: { select: { applications: true, recruitEdges: { where: { effectiveTo: null } } } },
      },
    }),
    db.member.count({ where }),
  ]);
  return { rows, total };
}

export async function setMemberStatus(actor: Actor, memberId: string, status: "ACTIVE" | "SUSPENDED", reason: string) {
  requirePermission(actor, "members.manage");
  await db.$transaction(async (tx) => {
    const m = await tx.member.findUnique({ where: { id: memberId } });
    if (!m) throw notFound("Member");
    if (m.userId === actor.userId) throw forbidden("You cannot change your own membership status.");
    if (m.status === "LEFT" && status === "SUSPENDED") throw conflict("This member already left.");
    await tx.member.update({ where: { id: memberId }, data: { status, leftAt: null } });
    await audit(tx, actor, "member.status_changed", "Member", memberId, { from: m.status, to: status, reason });
  });
}

/** PENDING becomes ACTIVE when the current agreement and training are accepted. No payment is involved. */
export async function activateIfReady(tx: Tx, userId: string) {
  const member = await tx.member.findUnique({ where: { userId } });
  if (member?.status !== "PENDING") return;
  const need = await tx.agreement.findMany({ where: { status: "PUBLISHED", code: { in: ["MEMBER_AGREEMENT", "COMPLIANCE_TRAINING"] } }, select: { id: true } });
  const have = await tx.agreementAcceptance.count({ where: { userId, agreementId: { in: need.map((n) => n.id) } } });
  if (need.length === 2 && have === 2) {
    await tx.member.update({ where: { id: member.id }, data: { status: "ACTIVE" } });
    await audit(tx, null, "member.activated", "Member", member.id);
  }
}

export async function requestSponsorChange(actor: Actor, memberId: string, sponsorNumber: string, reason: string) {
  requirePermission(actor, "members.manage");
  const sponsor = await db.member.findUnique({ where: { memberNumber: sponsorNumber.trim().toUpperCase() } });
  if (!sponsor) throw notFound("Sponsor");
  await db.$transaction(async (tx) => {
    await assertNoCycle(tx, memberId, sponsor.id);
    const r = await tx.sponsorChangeRequest.create({ data: { memberId, newSponsorId: sponsor.id, reason, requestedBy: actor.userId } });
    await audit(tx, actor, "sponsor_change.requested", "Member", memberId, { request: r.id, newSponsor: sponsor.memberNumber });
  });
}

/** Prospective only: closes the current edge now and opens a new one. Past applications keep their frozen ancestry. */
export async function decideSponsorChange(actor: Actor, requestId: string, approve: boolean) {
  requirePermission(actor, "members.manage");
  await serializable(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sponsor-tree'))`;
    const r = await tx.sponsorChangeRequest.findUnique({ where: { id: requestId } });
    if (!r || r.status !== "PENDING") throw conflict("This request was already decided.");
    if (r.requestedBy === actor.userId) throw forbidden("A different person must decide a request you made.");
    if (approve) {
      await assertNoCycle(tx, r.memberId, r.newSponsorId);
      const now = new Date();
      await tx.sponsorEdge.updateMany({ where: { memberId: r.memberId, effectiveTo: null }, data: { effectiveTo: now } });
      await tx.sponsorEdge.create({ data: { memberId: r.memberId, sponsorId: r.newSponsorId, effectiveFrom: now, reason: r.reason, approvedBy: actor.userId } });
    }
    await tx.sponsorChangeRequest.update({ where: { id: requestId }, data: { status: approve ? "APPROVED" : "REJECTED", decidedBy: actor.userId, decidedAt: new Date() } });
    await audit(tx, actor, approve ? "sponsor_change.approved" : "sponsor_change.rejected", "Member", r.memberId, { request: requestId });
  });
}
