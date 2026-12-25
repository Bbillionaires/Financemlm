import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { openToken, sealToken } from "@/lib/crypto";
import { db, serializable, type Tx } from "@/lib/db";
import { AppError, forbidden, notFound } from "@/lib/errors";
import { refreshProductionRank } from "./partners/ranks";
import { audit } from "./audit";
import { canActForClient, type Actor } from "./actor";
import { ancestryAt } from "./members";
import { rule } from "./rules";

export const REF_COOKIE = "ref";
const MAX_TTL = 365 * 86_400;

export const sealReferral = (slug: string) => sealToken("referral", { s: slug, t: Date.now() }, MAX_TTL);

/** Resolves the signed cookie to an active member. Nothing the browser sends directly is trusted. */
export async function resolveReferral(token: string | undefined | null, tx: Tx = db) {
  const data = openToken<{ s: string; t: number }>("referral", token);
  if (!data) return null;
  const windowMs = (await rule("attributionWindowDays", tx)) * 86_400_000;
  if (Date.now() - data.t > windowMs) return null;
  const member = await tx.member.findFirst({ where: { publicSlug: data.s, status: "ACTIVE" }, select: { id: true, userId: true, displayName: true, memberNumber: true } });
  return member ? { member, capturedAt: new Date(data.t) } : null;
}

export async function openAttribution(tx: Tx, clientId: string, memberId: string | null, source: string, capturedAt = new Date()) {
  await tx.clientAttribution.updateMany({ where: { clientId, endedAt: null }, data: { endedAt: new Date() } });
  const days = await rule("attributionLifetimeDays", tx);
  return tx.clientAttribution.create({
    data: { clientId, memberId, source, capturedAt, expiresAt: memberId ? new Date(Date.now() + days * 86_400_000) : null },
  });
}

/** The customer decides who, if anyone, is credited. Applies to future applications only. */
export async function chooseAttribution(actor: Actor, clientId: string, slugOrNumber: string | null) {
  if (!canActForClient(actor, clientId, "MANAGE")) throw forbidden();
  await serializable(async (tx) => {
    let memberId: string | null = null;
    if (slugOrNumber) {
      const key = slugOrNumber.trim();
      const m = await tx.member.findFirst({ where: { status: "ACTIVE", OR: [{ publicSlug: key.toLowerCase() }, { memberNumber: key.toUpperCase() }] } });
      if (!m) throw notFound("Member");
      const client = await tx.client.findUniqueOrThrow({ where: { id: clientId } });
      if (m.userId === client.userId) throw new AppError("You cannot be your own referring member.");
      memberId = m.id;
    }
    await openAttribution(tx, clientId, memberId, memberId ? "CUSTOMER_CHOICE" : "NONE");
    await audit(tx, actor, "attribution.customer_choice", "Client", clientId, { memberId });
  });
}

export type AttributionSnapshot = {
  version: 1; memberId: string | null; source: string; capturedAt: string | null; compPlanVersionId: string | null;
  members: { memberId: string; level: number; memberNumber: string; subscriptionTier: string; productionRank: string }[];
};

/** Tier from a paid or trial subscription in good standing, otherwise FREE. A canceled plan lasts until its paid period ends. */
export async function subscriptionTier(tx: Tx, memberId: string): Promise<string> {
  const s = await tx.subscription.findFirst({
    where: { memberId, OR: [{ status: { in: ["ACTIVE", "TRIAL"] } }, { status: "PAST_DUE", gracePeriodEndsAt: { gt: new Date() } }, { status: "CANCELED", currentPeriodEnd: { gt: new Date() } }] },
    orderBy: { planVersion: { plan: { sortOrder: "desc" } } }, select: { planVersion: { select: { plan: { select: { code: true } } } } },
  });
  return s?.planVersion.plan.code ?? "FREE";
}

/** Freezes member, sponsors, tiers and compensation plan version for the life of the application. */
export async function buildSnapshot(tx: Tx, clientId: string): Promise<{ memberId: string | null; snapshot: Prisma.InputJsonObject }> {
  const now = new Date();
  const plan = await tx.compensationPlanVersion.findFirst({ where: { status: { in: ["SANDBOX_ACTIVE", "APPROVED"] } }, orderBy: { createdAt: "desc" }, select: { id: true } });
  const open = await tx.clientAttribution.findFirst({ where: { clientId, endedAt: null }, include: { member: true, client: { select: { userId: true } } } });
  const eligible = open?.member && open.member.status === "ACTIVE" && open.member.userId !== open.client.userId && (!open.expiresAt || open.expiresAt > now);
  const snapshot: AttributionSnapshot = {
    version: 1, memberId: eligible ? open.memberId : null, source: eligible ? open.source : "NONE",
    capturedAt: eligible ? open.capturedAt.toISOString() : null, compPlanVersionId: plan?.id ?? null, members: [],
  };
  if (eligible) {
    const chain = [{ memberId: open.memberId!, level: 0 }, ...(await ancestryAt(tx, open.memberId!, now))];
    for (const step of chain) {
      const m = await tx.member.findUniqueOrThrow({ where: { id: step.memberId } });
      // A sponsor who left earns nothing on later applications. Nobody moves up a level to take the place.
      if (m.status === "LEFT") continue;
      snapshot.members.push({ ...step, memberNumber: m.memberNumber, productionRank: (await refreshProductionRank(tx, m.id)) ?? m.productionRank, subscriptionTier: await subscriptionTier(tx, m.id) });
    }
  }
  return { memberId: snapshot.memberId, snapshot: snapshot as unknown as Prisma.InputJsonObject };
}
