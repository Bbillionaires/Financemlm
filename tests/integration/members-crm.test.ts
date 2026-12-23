import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { sealReferral, chooseAttribution, resolveReferral, type AttributionSnapshot } from "@/server/attribution";
import { addMemberNote, getApplication, getMemberApplication, listMemberApplications, saveDraft, setApplicationStatus, startApplication, submitApplication } from "@/server/applications";
import { assertModeAllowed, decidePolicy, evaluateCompliance, proposePolicy, revokePolicy, signGate } from "@/server/compliance";
import { decideSponsorChange, downline, requestSponsorChange } from "@/server/members";
import { registerClient, registerMember } from "@/server/registration";
import { rateLimit } from "@/server/rate-limit";
import { client, code, MCA_ANSWERS, member, staff, submitted } from "./fixtures";

const reg = (email: string) => ({ firstName: "Robin", lastName: "Vale", state: "FL", email, password: "a-long-password-1" });

describe("registration and attribution", () => {
  it("carries a signed referral from the link through to the submitted application", async () => {
    const sponsor = await member({ plan: "AGENCY" });
    const m = await member({ plan: "BASIC", sponsorId: sponsor.member.id });
    await registerClient(reg("robin@t.test"), { ipHash: null, referralToken: sealReferral(m.member.publicSlug) });
    const c = await db.client.findFirstOrThrow({ where: { email: "robin@t.test" }, include: { user: true } });
    expect(c.user.emailVerified).toBe(false);
    const { loadActor } = await import("@/server/actor");
    const app = await submitted((await loadActor(c.userId))!, c.id);
    expect(app.attributedMemberId).toBe(m.member.id);
    const snap = app.attributionSnapshot as unknown as AttributionSnapshot;
    expect(snap.members.map((x) => [x.level, x.subscriptionTier])).toEqual([[0, "BASIC"], [1, "AGENCY"]]);
    // Frozen by the database, not only by the service.
    await expect(db.application.update({ where: { id: app.id }, data: { attributedMemberId: null } })).rejects.toThrow(/frozen/);
  });
  it("ignores forged and unsigned referral values", async () => {
    const m = await member();
    expect(await resolveReferral(m.member.publicSlug)).toBeNull();
    expect(await resolveReferral(`${sealReferral(m.member.publicSlug)}x`)).toBeNull();
  });
  it("does not reveal or alter an existing account", async () => {
    await registerClient(reg("dupe@t.test"), { ipHash: null });
    await expect(registerClient({ ...reg("dupe@t.test"), firstName: "Mallory" }, { ipHash: null })).resolves.toBeUndefined();
    expect(await db.client.count({ where: { email: "dupe@t.test" } })).toBe(1);
  });
  it("removes the login when a member profile cannot be created", async () => {
    await expect(registerMember({ displayName: "X", entityType: "INDIVIDUAL", publicSlug: "x-valid", sponsorNumber: "MEM-999999", email: "orphan@t.test", password: "a-long-password-1" }, { ipHash: null })).rejects.toThrow(/sponsor/);
    expect(await db.user.count({ where: { email: "orphan@t.test" } })).toBe(0);
  });
  it("lets the customer choose, but never credits a member for their own file", async () => {
    const m = await member(); const c = await client(m.member.id);
    await chooseAttribution(c.actor, c.client.id, null);
    expect((await submitted(c.actor, c.client.id)).attributedMemberId).toBeNull();
    await db.member.update({ where: { id: m.member.id }, data: { userId: m.actor.userId } });
    const selfClient = await db.client.create({ data: { userId: m.actor.userId, organizationId: m.member.organizationId, clientNumber: "CLI-SELF", firstName: "S", lastName: "S", email: "s@t.test" } });
    await expect(chooseAttribution({ ...m.actor, clientId: selfClient.id }, selfClient.id, m.member.publicSlug)).rejects.toThrow(/own referring/);
  });
});

describe("isolation", () => {
  it("keeps two members' customers apart and shows a member no private data", async () => {
    const [a, b] = [await member({ plan: "PROFESSIONAL" }), await member()];
    const [ca, cb] = [await client(a.member.id), await client(b.member.id)];
    const appA = await submitted(ca.actor, ca.client.id); const appB = await submitted(cb.actor, cb.client.id);
    expect((await listMemberApplications(a.actor, { page: 1 })).rows.map((r) => r.id)).toEqual([appA.id]);
    await expect(getMemberApplication(a.actor, appB.id)).rejects.toEqual(code("NOT_FOUND"));
    await expect(addMemberNote(a.actor, appB.id, "hi")).rejects.toEqual(code("NOT_FOUND"));
    await expect(getApplication(a.actor, appA.id)).rejects.toEqual(code("NOT_FOUND"));
    const text = JSON.stringify(await getMemberApplication(a.actor, appA.id), (_k, v) => (typeof v === "bigint" ? `${v}` : v));
    for (const secret of [ca.client.email, ca.client.lastName, "Inventory", "40000", "Test Co"]) expect(text).not.toContain(secret);
  });
  it("keeps customers apart", async () => {
    const [a, b] = [await client(), await client()];
    const app = await submitted(a.actor, a.client.id);
    await expect(getApplication(b.actor, app.id)).rejects.toEqual(code("NOT_FOUND"));
    await expect(startApplication(b.actor, { clientId: a.client.id, productCode: "MCA", state: "FL", amountCents: 1000000n, business: { legalName: "x", entityType: "LLC" } })).rejects.toEqual(code("FORBIDDEN"));
  });
  it("limits staff to their role", async () => {
    const c = await client(); const app = await submitted(c.actor, c.client.id);
    await expect(setApplicationStatus(await staff("SUPPORT"), app.id, "IN_REVIEW")).rejects.toEqual(code("FORBIDDEN"));
    await expect(getApplication(await staff("FINANCE"), app.id)).rejects.toEqual(code("NOT_FOUND"));
    const intake = await staff("INTAKE_REVIEWER");
    await setApplicationStatus(intake, app.id, "IN_REVIEW");
    await expect(setApplicationStatus(intake, app.id, "READY")).rejects.toEqual(code("CHECKLIST_INCOMPLETE"));
    await expect(setApplicationStatus(intake, app.id, "FUNDED")).rejects.toThrow(/workflow/);
  });
  it("gates advanced CRM by software plan", async () => {
    const m = await member({ plan: "BASIC" }); const c = await client(m.member.id); const app = await submitted(c.actor, c.client.id);
    await expect(addMemberNote(m.actor, app.id, "x")).rejects.toEqual(code("BLOCKED"));
  });
});

describe("applications", () => {
  it("saves drafts, enforces required answers and consent, and submits once", async () => {
    const c = await client();
    const app = await startApplication(c.actor, { clientId: c.client.id, productCode: "MCA", state: "FL", amountCents: 5_000_00n, business: { legalName: "A", entityType: "LLC" } });
    expect((await saveDraft(c.actor, app.id, { useOfFunds: "Payroll" })).ok).toBe(true);
    expect((await submitApplication(c.actor, app.id, { useOfFunds: "Payroll" }, { agreed: true, ipHash: null })).errors).toHaveProperty("monthlyRevenue");
    await expect(submitApplication(c.actor, app.id, MCA_ANSWERS, { agreed: false, ipHash: null })).rejects.toThrow(/consent/);
    const both = await Promise.allSettled([1, 2].map(() => submitApplication(c.actor, app.id, MCA_ANSWERS, { agreed: true, ipHash: null })));
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.consent.count({ where: { applicationId: app.id } })).toBe(1);
  });
  it("flags a similar open application", async () => {
    const c = await client(); await submitted(c.actor, c.client.id);
    expect((await submitted(c.actor, c.client.id)).duplicateFlag).toMatch(/^Similar open application APP-/);
  });
});

describe("compliance matrix", () => {
  it("denies by default", async () => {
    const c = await client();
    const start = (productCode: string, state: string) => startApplication(c.actor, { clientId: c.client.id, productCode, state, amountCents: 50_000_00n, business: { legalName: "A", entityType: "LLC" } });
    await expect(start("MCA", "GA")).rejects.toEqual(code("COMPLIANCE_BLOCKED"));
    await expect(start("HOME_PURCHASE", "FL")).rejects.toEqual(code("COMPLIANCE_BLOCKED"));
  });
  it("needs a second person, a named partner, and respects revocation", async () => {
    const p = await db.product.findUniqueOrThrow({ where: { code: "SBA" } });
    const [one, two] = [await staff("COMPLIANCE"), await staff("COMPLIANCE")];
    const input = { jurisdiction: "FL", productId: p.id, activity: "INTAKE" as const, source: "memo", reviewer: "Counsel", effectiveFrom: new Date(Date.now() - 1000) };
    const row = await proposePolicy(one, input);
    const allowed = async () => (await evaluateCompliance({ jurisdiction: "FL", productId: p.id, activity: "INTAKE" })).allowed;
    expect(await allowed()).toBe(false);
    await expect(decidePolicy(one, row.id, "APPROVED")).rejects.toEqual(code("FORBIDDEN"));
    await decidePolicy(two, row.id, "APPROVED");
    expect(await allowed()).toBe(true);
    await revokePolicy(two, row.id, "test");
    expect(await allowed()).toBe(false);
    await expect(proposePolicy(one, { ...input, activity: "PARTNER_SUBMISSION" })).rejects.toThrow(/partner/);
    const home = await db.product.findUniqueOrThrow({ where: { code: "HOME_PURCHASE" } });
    await expect(proposePolicy(one, { ...input, productId: home.id, activity: "MEMBER_COMPENSATION", compPlanVersionId: p.id })).rejects.toThrow(/prohibited/);
  });
  it("stays in sandbox, and gates need a superadmin with evidence", async () => {
    expect(await assertModeAllowed()).toBe("sandbox");
    await expect(signGate(await staff("COMPLIANCE"), "01_ENTITY", "x".repeat(30))).rejects.toEqual(code("FORBIDDEN"));
    await expect(signGate(await staff("SUPERADMIN"), "01_ENTITY", "ok")).rejects.toThrow(/evidence/);
  });
});

describe("sponsor tree", () => {
  it("prevents loops, needs two people, and applies prospectively", async () => {
    const a = await member(); const b = await member({ sponsorId: a.member.id }); const c = await member({ sponsorId: b.member.id });
    const [one, two] = [await staff("COMPLIANCE"), await staff("COMPLIANCE")];
    await expect(requestSponsorChange(one, a.member.id, c.member.memberNumber, "x")).rejects.toThrow(/loop/);
    await expect(requestSponsorChange(one, a.member.id, a.member.memberNumber, "x")).rejects.toThrow(/themself/);
    const cl = await client(c.member.id); const before = await submitted(cl.actor, cl.client.id);
    await requestSponsorChange(one, c.member.id, a.member.memberNumber, "Correction");
    const r = await db.sponsorChangeRequest.findFirstOrThrow({ where: { memberId: c.member.id } });
    await expect(decideSponsorChange(one, r.id, true)).rejects.toEqual(code("FORBIDDEN"));
    await decideSponsorChange(two, r.id, true);
    expect(await db.sponsorEdge.count({ where: { memberId: c.member.id } })).toBe(2);
    const snap = (await db.application.findUniqueOrThrow({ where: { id: before.id } })).attributionSnapshot as unknown as AttributionSnapshot;
    expect(snap.members[1]!.memberId).toBe(b.member.id);
    expect((await downline(a.actor)).filter((n) => n.level === 1).map((n) => n.id).sort()).toEqual([b.member.id, c.member.id].sort());
    await expect(db.sponsorEdge.create({ data: { memberId: a.member.id, sponsorId: a.member.id, reason: "x" } })).rejects.toThrow();
  });
});

describe("infrastructure guarantees", () => {
  it("makes audit rows append-only", async () => {
    const row = await db.auditEvent.findFirstOrThrow();
    await expect(db.auditEvent.delete({ where: { id: row.id } })).rejects.toThrow(/append-only/);
    await expect(db.auditEvent.update({ where: { id: row.id }, data: { action: "x" } })).rejects.toThrow(/append-only/);
  });
  it("rate limits by subject", async () => {
    for (let i = 0; i < 3; i++) await rateLimit("t", "1.2.3.4", 3, 600);
    await expect(rateLimit("t", "1.2.3.4", 3, 600)).rejects.toEqual(code("RATE_LIMITED"));
    await rateLimit("t", "5.6.7.8", 3, 600);
  });
});
