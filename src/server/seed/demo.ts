import "server-only";
import type { StaffRole } from "@/generated/prisma/enums";
import { db, nextNumber } from "@/lib/db";
import { env } from "@/lib/env";
import { auth } from "../auth";
import { acceptAgreement } from "../registration";
import { loadActor } from "../actor";

/** An empty password creates a user who cannot sign in, which is all most tests need. */
export async function createVerifiedUser(name: string, email: string, password: string) {
  if (!password) return (await db.user.create({ data: { name, email, emailVerified: true } })).id;
  const res = await auth().api.signUpEmail({ body: { name, email, password } });
  await db.user.update({ where: { id: res.user.id }, data: { emailVerified: true } });
  // Demo addresses do not exist, so nothing should be queued for them.
  await db.outboxJob.deleteMany({ where: { kind: "email.send", payload: { path: ["to"], equals: email } } });
  return res.user.id;
}

export async function createDemoMember(o: { name: string; email: string; password: string; slug: string; sponsorId?: string; plan?: string }) {
  const userId = await createVerifiedUser(o.name, o.email, o.password);
  const org = await db.organization.findUniqueOrThrow({ where: { slug: "operator" } });
  const member = await db.member.create({ data: { userId, organizationId: org.id, memberNumber: await nextNumber(db, "member"), publicSlug: o.slug, displayName: o.name, contactEmail: o.email } });
  if (o.sponsorId) await db.sponsorEdge.create({ data: { memberId: member.id, sponsorId: o.sponsorId, reason: "Demo seed" } });
  const actor = (await loadActor(userId))!;
  for (const a of await db.agreement.findMany({ where: { status: "PUBLISHED" } })) await acceptAgreement(actor, a.id, null);
  if (o.plan) {
    const version = await db.membershipPlanVersion.findFirstOrThrow({ where: { plan: { code: o.plan } }, orderBy: { version: "desc" } });
    const account = await db.paymentProviderAccount.findFirstOrThrow({ where: { provider: "DEMO" } });
    await db.subscription.create({
      data: { memberId: member.id, planVersionId: version.id, providerAccountId: account.id, provider: "DEMO", status: "ACTIVE", externalId: `demo_seed_${member.memberNumber}`, consentText: "Demo seed", consentAt: new Date(), currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000), lastEventAt: new Date() },
    });
  }
  return { member, actor: (await loadActor(userId))! };
}

export async function createDemoClient(o: { first: string; last: string; email: string; password: string; memberId?: string }) {
  const userId = await createVerifiedUser(`${o.first} ${o.last}`, o.email, o.password);
  const org = await db.organization.findUniqueOrThrow({ where: { slug: "operator" } });
  const client = await db.client.create({ data: { userId, organizationId: org.id, clientNumber: await nextNumber(db, "client"), firstName: o.first, lastName: o.last, email: o.email, state: "FL", city: "Tampa" } });
  if (o.memberId) await db.clientAttribution.create({ data: { clientId: client.id, memberId: o.memberId, source: "REFERRAL_LINK", capturedAt: new Date(), expiresAt: new Date(Date.now() + 365 * 86_400_000) } });
  const actor = (await loadActor(userId))!;
  for (const a of await db.agreement.findMany({ where: { status: "PUBLISHED", code: { in: ["TERMS", "PRIVACY"] } } })) await acceptAgreement(actor, a.id, null);
  return { client, actor };
}

export async function createStaff(name: string, email: string, password: string, role: StaffRole) {
  const userId = await createVerifiedUser(name, email, password);
  await db.roleAssignment.create({ data: { userId, role } });
  return (await loadActor(userId))!;
}

/** Sandbox approvals so that the Florida commercial pilot can be demonstrated. Clearly labelled as not legal review. */
export async function openSandboxPilot() {
  if (env().APP_MODE !== "sandbox") throw new Error("demo approvals are only for sandbox mode");
  const products = await db.product.findMany({ where: { code: { in: ["MCA", "BUSINESS_LOC", "EQUIPMENT", "INVOICE_FACTORING"] } } });
  const plan = await db.compensationPlanVersion.findFirstOrThrow({ where: { status: "SANDBOX_ACTIVE" } });
  const partners = await db.partner.findMany({ where: { code: { in: ["DAC", "SANDBOX"] } } });
  const base = { jurisdiction: "FL", mode: "sandbox", decision: "APPROVED", source: "Sandbox demonstration. Not legal advice or a licensing opinion.", reviewer: "Demo data", effectiveFrom: new Date(Date.now() - 86_400_000), decidedAt: new Date() };

  await db.partner.updateMany({ where: { code: { in: ["DAC", "SANDBOX"] }, status: "CANDIDATE" }, data: { status: "ONBOARDING" } });
  for (const partner of partners) {
    if (!(await db.partnerAccount.count({ where: { partnerId: partner.id } }))) {
      await db.partnerAccount.create({ data: { partnerId: partner.id, label: `${partner.name} sandbox account`, holderName: partner.code === "DAC" ? "Marketplace owner" : "Demonstration", mode: "sandbox", status: "APPROVED", termsReference: "Sandbox demonstration only. No partner authorization on file." } });
    }
  }
  for (const product of products) {
    const has = (activity: string, partnerId: string | null) => db.jurisdictionPolicy.count({ where: { productId: product.id, activity, partnerId, mode: "sandbox", jurisdiction: "FL" } });
    if (!(await has("INTAKE", null))) await db.jurisdictionPolicy.create({ data: { ...base, productId: product.id, activity: "INTAKE" } });
    if (!(await has("MEMBER_COMPENSATION", null))) await db.jurisdictionPolicy.create({ data: { ...base, productId: product.id, activity: "MEMBER_COMPENSATION", compPlanVersionId: plan.id } });
    for (const partner of partners) {
      if (!(await has("PARTNER_SUBMISSION", partner.id))) await db.jurisdictionPolicy.create({ data: { ...base, productId: product.id, activity: "PARTNER_SUBMISSION", partnerId: partner.id } });
      await db.partnerProduct.upsert({
        where: { partnerId_productId: { partnerId: partner.id, productId: product.id } }, update: {},
        create: { partnerId: partner.id, productId: product.id, enabled: true, states: ["FL"], minAmountCents: 5_000_00n, maxAmountCents: 500_000_00n, expectedFeeBps: 1000, underlyingLenders: partner.code === "DAC" ? ["Example Lender A", "Example Lender B"] : ["Example Lender B"] },
      });
    }
  }
}

export async function seedDemo(password: string) {
  if (env().APP_ENV === "production") throw new Error("demo data is never loaded in production");
  await openSandboxPilot();
  if (await db.user.findUnique({ where: { email: "admin@demo.test" } })) return;
  await createStaff("Avery Admin", "admin@demo.test", password, "SUPERADMIN");
  await createStaff("Finley Finance", "finance@demo.test", password, "FINANCE");
  await createStaff("Indra Intake", "intake@demo.test", password, "INTAKE_REVIEWER");
  await createStaff("Casey Compliance", "compliance@demo.test", password, "COMPLIANCE");
  await createStaff("Sam Support", "support@demo.test", password, "SUPPORT");
  const agency = await createDemoMember({ name: "Alex Rivera", email: "agency@demo.test", password, slug: "alex-rivera", plan: "AGENCY" });
  const pro = await createDemoMember({ name: "Priya Shah", email: "pro@demo.test", password, slug: "priya-shah", plan: "PROFESSIONAL", sponsorId: agency.member.id });
  await createDemoMember({ name: "Ben Okafor", email: "basic@demo.test", password, slug: "ben-okafor", plan: "BASIC", sponsorId: pro.member.id });
  await createDemoMember({ name: "Dana Lee", email: "free@demo.test", password, slug: "dana-lee", sponsorId: agency.member.id });
  await createDemoClient({ first: "Jordan", last: "Castillo", email: "client@demo.test", password, memberId: pro.member.id });
}
