import "server-only";
import { db, isUniqueViolation, nextNumber, serializable, type Tx } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError, conflict } from "@/lib/errors";
import { audit } from "./audit";
import { auth } from "./auth";
import { openAttribution, resolveReferral } from "./attribution";
import type { Actor } from "./actor";
import { activateIfReady, assertSlug } from "./members";

export type RequestContext = { ipHash: string | null; referralToken?: string | null };

const operatorId = async (tx: Tx) => {
  const org = await tx.organization.findUnique({ where: { slug: "operator" }, select: { id: true } });
  if (!org) throw new Error("operator organization missing: run the seed");
  return org.id;
};

async function acceptPublished(tx: Tx, userId: string, codes: string[], ipHash: string | null) {
  const rows = await tx.agreement.findMany({ where: { code: { in: codes }, status: "PUBLISHED" }, select: { id: true } });
  await tx.agreementAcceptance.createMany({ data: rows.map((r) => ({ agreementId: r.id, userId, ipHash })), skipDuplicates: true });
}

/**
 * Creates the login, or returns null when the address is already registered. Callers show the same
 * "check your email" result either way, so the form cannot be used to discover who has an account.
 */
async function createLogin(name: string, email: string, password: string): Promise<string | null> {
  const existing = await db.user.findUnique({ where: { email: email.toLowerCase() }, select: { id: true } });
  if (existing) return null;
  const res = await auth().api.signUpEmail({ body: { name, email, password, callbackURL: `${env().APP_URL}/dashboard` } });
  return res.user.id;
}

/** If the profile cannot be created, the login is removed so that the person can simply try again. */
async function withLogin(name: string, email: string, password: string, fn: (tx: Tx, userId: string) => Promise<void>) {
  const userId = await createLogin(name, email, password);
  if (!userId) return;
  try {
    await serializable((tx) => fn(tx, userId));
  } catch (e) {
    await db.user.delete({ where: { id: userId } }).catch(() => undefined);
    if (isUniqueViolation(e)) throw conflict("That web address is taken. Please choose another.");
    throw e;
  }
}

export type ClientInput = { firstName: string; lastName: string; phone?: string; state: string; city?: string };

export async function createClientProfile(tx: Tx, userId: string, email: string, input: ClientInput, ctx: RequestContext) {
  const phone = input.phone?.replace(/\D/g, "") || null;
  const duplicate = await tx.client.findFirst({
    where: { userId: { not: userId }, firstName: { equals: input.firstName, mode: "insensitive" }, lastName: { equals: input.lastName, mode: "insensitive" }, ...(phone ? { phone } : { state: input.state }) },
    select: { id: true },
  });
  const client = await tx.client.create({
    data: { ...input, phone, email: email.toLowerCase(), userId, organizationId: await operatorId(tx), clientNumber: await nextNumber(tx, "client"), possibleDuplicateOf: duplicate?.id },
  });
  await acceptPublished(tx, userId, ["TERMS", "PRIVACY"], ctx.ipHash);
  const ref = await resolveReferral(ctx.referralToken, tx);
  // A member's own purchases never credit themself.
  if (ref && ref.member.userId !== userId) await openAttribution(tx, client.id, ref.member.id, "REFERRAL_LINK", ref.capturedAt);
  await audit(tx, null, "client.registered", "Client", client.id, { attributed: Boolean(ref && ref.member.userId !== userId), possibleDuplicate: Boolean(duplicate) });
  return client;
}

export async function registerClient(input: ClientInput & { email: string; password: string }, ctx: RequestContext) {
  const { email, password, ...profile } = input;
  await withLogin(`${input.firstName} ${input.lastName}`, email, password, async (tx, userId) => {
    await createClientProfile(tx, userId, email, profile, ctx);
  });
}

/** Lets someone who already has a login (for example a member) open a customer profile. */
export async function addClientProfile(actor: Actor, input: ClientInput, ctx: RequestContext) {
  if (actor.clientId) throw conflict("You already have a customer profile.");
  return serializable((tx) => createClientProfile(tx, actor.userId, actor.email, input, ctx));
}

export type MemberInput = { displayName: string; contactPhone?: string; entityType: "INDIVIDUAL" | "BUSINESS"; businessName?: string; publicSlug: string; sponsorNumber?: string };

async function createMember(tx: Tx, userId: string, email: string, input: MemberInput, ctx: RequestContext) {
  // An explicit sponsor number wins; otherwise the referral link that brought them here.
  let sponsorId: string | null = null;
  if (input.sponsorNumber) {
    const s = await tx.member.findFirst({ where: { memberNumber: input.sponsorNumber.trim().toUpperCase(), status: "ACTIVE" }, select: { id: true } });
    if (!s) throw new AppError("We could not find an active member with that sponsor number.");
    sponsorId = s.id;
  } else {
    sponsorId = (await resolveReferral(ctx.referralToken, tx))?.member.id ?? null;
  }
  const member = await tx.member.create({
    data: {
      userId, organizationId: await operatorId(tx), memberNumber: await nextNumber(tx, "member"), publicSlug: input.publicSlug, displayName: input.displayName,
      contactEmail: email.toLowerCase(), contactPhone: input.contactPhone || null, entityType: input.entityType, businessName: input.businessName || null,
    },
  });
  if (sponsorId) await tx.sponsorEdge.create({ data: { memberId: member.id, sponsorId, reason: "Registration" } });
  await acceptPublished(tx, userId, ["TERMS", "PRIVACY", "MEMBER_AGREEMENT"], ctx.ipHash);
  await audit(tx, null, "member.registered", "Member", member.id, { sponsored: Boolean(sponsorId) });
  return member;
}

export async function registerMember(input: MemberInput & { email: string; password: string }, ctx: RequestContext) {
  assertSlug(input.publicSlug);
  if (await db.member.findUnique({ where: { publicSlug: input.publicSlug }, select: { id: true } })) throw conflict("That web address is taken. Please choose another.");
  const { email, password, ...profile } = input;
  await withLogin(input.displayName, email, password, async (tx, userId) => { await createMember(tx, userId, email, profile, ctx); });
}

export async function acceptAgreement(actor: Actor, agreementId: string, ipHash: string | null) {
  await db.$transaction(async (tx) => {
    const a = await tx.agreement.findFirst({ where: { id: agreementId, status: "PUBLISHED" } });
    if (!a) throw new AppError("This version is no longer current. Refresh the page.");
    await tx.agreementAcceptance.createMany({ data: [{ agreementId, userId: actor.userId, ipHash }], skipDuplicates: true });
    await audit(tx, actor, "agreement.accepted", "Agreement", agreementId, { code: a.code, version: a.version });
    await activateIfReady(tx, actor.userId);
  });
}
