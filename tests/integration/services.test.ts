import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseTable } from "@/lib/tabular";
import { loadActor, type Actor } from "@/server/actor";
import { getApplication } from "@/server/applications";
import { listAudit } from "@/server/audit";
import { draftPlanVersion, draftProductVersion, getProduct, publicCatalog, publishPlanVersion, publishProductVersion } from "@/server/catalog/admin";
import { addRepresentative, closeDataRequest, exportOwnData, getClientProfile, removeRepresentative, requestData, setLegalHold } from "@/server/clients";
import { draftAgreement, draftMaterial, memberMaterials, outstandingAgreements, publishAgreement, setMaterialStatus } from "@/server/content";
import { clearReceipt, commitStatement, previewStatement } from "@/server/finance/receipts";
import { drainOutbox } from "@/server/outbox";
import { exportReport, memberStatement, overview } from "@/server/reports";
import { grantRole, listStaff, resetTwoStep, revokeRole } from "@/server/roles";
import { closeTicket, getTicket, listTickets, openTicket, replyTicket } from "@/server/support";
import { client, code, funded, member, staff, submitted, upload } from "./fixtures";

const text = (d: Uint8Array | string) => Buffer.from(d as Uint8Array).toString("utf8");

describe("staff document visibility", () => {
  it("shows support no document names, and restricted ones only to roles that may read them", async () => {
    const c = await client();
    const app = await submitted(c.actor, c.client.id);
    await upload(c.actor, c.client.id, { applicationId: app.id, category: "LEGAL_CASE", name: "complaint.pdf" });
    await upload(c.actor, c.client.id, { applicationId: app.id });
    const seen = async (a: Actor) => (await getApplication(a, app.id)).documents.length;
    expect(await seen(c.actor)).toBe(2);
    expect(await seen(await staff("SUPPORT"))).toBe(0);
    expect(await seen(await staff("INTAKE_REVIEWER"))).toBe(1);
    expect(await seen(await staff("COMPLIANCE"))).toBe(2);
  });
});

describe("support", () => {
  it("keeps tickets between the person and support", async () => {
    const c = await client(), other = await client(), agent = await staff("SUPPORT"), finance = await staff("FINANCE");
    const t = await openTicket(c.actor, "Cannot upload", "The button does nothing.");
    await expect(getTicket(other.actor, t.id)).rejects.toEqual(code("NOT_FOUND"));
    await expect(getTicket(finance, t.id)).rejects.toEqual(code("NOT_FOUND"));
    await expect(listTickets(c.actor, { page: 1 })).rejects.toEqual(code("FORBIDDEN"));
    await replyTicket(agent, t.id, "Please try another browser.");
    expect(await getTicket(c.actor, t.id)).toMatchObject({ status: "WAITING", messages: [{ fromStaff: false }, { fromStaff: true, author: "Support" }] });
    await drainOutbox(50);
    const mail = await db.emailMessage.findFirstOrThrow({ where: { toAddress: c.client.email, template: "support" } });
    expect(mail.body).not.toContain("another browser");
    await closeTicket(c.actor, t.id);
    await expect(replyTicket(c.actor, t.id, "Still broken")).rejects.toEqual(code("CONFLICT"));
  });
});

describe("roles", () => {
  it("lets only a superadmin change someone else's role, and ends that person's sessions", async () => {
    const admin = await staff("SUPERADMIN"), finance = await staff("FINANCE"), c = await client();
    await expect(grantRole(finance, c.client.email, "SUPPORT")).rejects.toEqual(code("FORBIDDEN"));
    const me = await db.user.findUniqueOrThrow({ where: { id: admin.userId } });
    await expect(grantRole(admin, me.email, "FINANCE")).rejects.toEqual(code("FORBIDDEN"));
    await expect(grantRole(admin, "nobody@t.test", "FINANCE")).rejects.toEqual(code("NOT_FOUND"));
    await grantRole(admin, c.client.email.toUpperCase(), "SUPPORT");
    expect((await loadActor(c.client.userId))!.roles).toEqual(["SUPPORT"]);
    await db.session.create({ data: { id: crypto.randomUUID(), userId: c.client.userId, token: crypto.randomUUID(), expiresAt: new Date(Date.now() + 1e6) } });
    const role = (await listStaff(admin)).find((u) => u.id === c.client.userId)!.roles[0]!;
    await revokeRole(admin, role.id);
    expect((await loadActor(c.client.userId))!.roles).toEqual([]);
    expect(await db.session.count({ where: { userId: c.client.userId } })).toBe(0);
  });
  it("resets two-step sign-in for one person only, signs them out and records it", async () => {
    const lost = await client(), other = await client();
    for (const x of [lost, other]) {
      await db.user.update({ where: { id: x.client.userId }, data: { twoFactorEnabled: true, twoFactors: { create: { secret: "s", backupCodes: "b" } } } });
      await db.session.create({ data: { id: crypto.randomUUID(), userId: x.client.userId, token: crypto.randomUUID(), expiresAt: new Date(Date.now() + 1e6) } });
    }
    await resetTwoStep(lost.client.email.toUpperCase());
    const state = (id: string) => db.user.findUniqueOrThrow({ where: { id }, select: { twoFactorEnabled: true, _count: { select: { twoFactors: true, sessions: true } } } });
    expect(await state(lost.client.userId)).toEqual({ twoFactorEnabled: false, _count: { twoFactors: 0, sessions: 0 } });
    expect(await state(other.client.userId)).toEqual({ twoFactorEnabled: true, _count: { twoFactors: 1, sessions: 1 } });
    expect(await db.auditEvent.count({ where: { action: "account.two_factor_reset", targetId: lost.client.userId } })).toBe(1);
    await expect(resetTwoStep("nobody@t.test")).rejects.toEqual(code("NOT_FOUND"));
  });
});

describe("catalog", () => {
  it("publishes new product versions without touching applications in progress", async () => {
    const admin = await staff("SUPERADMIN"), c = await client(), app = await submitted(c.actor, c.client.id);
    const id = (await db.product.findUniqueOrThrow({ where: { code: "MCA" } })).id;
    const v1 = (await getProduct(admin, id)).versions[0]!;
    const base = { minAmountCents: 1_000_00n, maxAmountCents: 2_000_00n, disclosure: "This is a disclosure that is long enough to be accepted.", requirements: [{ category: "BANK_STATEMENT", label: "Statements", required: true, minFiles: 2 }] };
    const field = (label: string, name = "extra") => [{ name, label, type: "text", required: true }];
    await expect(draftProductVersion(c.actor, id, { ...base, form: field("Question") })).rejects.toEqual(code("FORBIDDEN"));
    await expect(draftProductVersion(admin, id, { ...base, form: field("Social Security number", "ssn") })).rejects.toThrow();
    await draftProductVersion(admin, id, { ...base, form: field("Question") });
    const draft = (await getProduct(admin, id)).versions[0]!;
    expect((await publicCatalog()).find((p) => p.code === "MCA")!.version.maxAmountCents).not.toBe(2_000_00n);
    await publishProductVersion(admin, draft.id);
    expect((await publicCatalog()).find((p) => p.code === "MCA")!.version.maxAmountCents).toBe(2_000_00n);
    expect((await db.application.findUniqueOrThrow({ where: { id: app.id } })).productVersionId).toBe(v1.id);
    expect((await db.productVersion.findUniqueOrThrow({ where: { id: v1.id } })).status).toBe("RETIRED");
    // Restore the seeded version for the other tests in this file.
    await db.productVersion.update({ where: { id: draft.id }, data: { status: "RETIRED" } });
    await db.productVersion.update({ where: { id: v1.id }, data: { status: "PUBLISHED" } });
  });
  it("versions packages and refuses unknown features", async () => {
    const admin = await staff("SUPERADMIN"), plan = await db.membershipPlan.findUniqueOrThrow({ where: { code: "BASIC" } });
    await expect(draftPlanVersion(admin, plan.id, { priceCents: 100n, features: ["HIGHER_COMMISSION"] })).rejects.toThrow();
    await draftPlanVersion(admin, plan.id, { priceCents: 3500n, features: ["WEBSITE"] });
    const v = await db.membershipPlanVersion.findFirstOrThrow({ where: { planId: plan.id }, orderBy: { version: "desc" } });
    expect(v).toMatchObject({ version: 2, status: "DRAFT", priceCents: 3500n });
    await publishPlanVersion(admin, v.id);
    expect((await db.membershipPlanVersion.findUniqueOrThrow({ where: { id: v.id } })).status).toBe("PUBLISHED");
  });
});

describe("content", () => {
  it("asks everyone to accept a newly published agreement and keeps the old acceptance", async () => {
    const boss = await staff("COMPLIANCE"), m = await member();
    expect(await outstandingAgreements(m.actor)).toHaveLength(0);
    await draftAgreement(boss, "PRIVACY", "Privacy notice", "A new privacy notice that is long enough to be accepted here.");
    const a = await db.agreement.findFirstOrThrow({ where: { code: "PRIVACY", status: "DRAFT" } });
    await publishAgreement(boss, a.id);
    expect((await outstandingAgreements(m.actor)).map((x) => x.id)).toEqual([a.id]);
    expect(await db.agreementAcceptance.count({ where: { userId: m.actor.userId, agreement: { code: "PRIVACY" } } })).toBe(1);
  });
  it("refuses earnings and approval claims, and gates the library by software plan", async () => {
    const boss = await staff("COMPLIANCE"), paid = await member({ plan: "PROFESSIONAL" }), free = await member();
    await expect(draftMaterial(boss, { title: "Promo", channel: "Email", body: "Guaranteed approval for every business today!" })).rejects.toThrow(/claim/);
    await draftMaterial(boss, { title: "Intro", channel: "Email", body: "I can introduce you to a funding referral service." });
    const x = await db.marketingMaterial.findFirstOrThrow({ where: { title: "Intro" } });
    expect((await memberMaterials(paid.actor))!.map((r) => r.id)).not.toContain(x.id);
    await setMaterialStatus(boss, x.id, "PUBLISHED");
    expect((await memberMaterials(paid.actor))!.map((r) => r.id)).toContain(x.id);
    expect(await memberMaterials(free.actor)).toBeNull();
  });
});

describe("customer privacy", () => {
  it("shares access only by the customer's choice, never with members or staff", async () => {
    const c = await client(), helper = await client(), m = await member();
    await expect(addRepresentative(c.actor, "unknown@t.test", "VIEW")).rejects.toThrow(/account first/);
    await expect(addRepresentative(c.actor, m.member.contactEmail!, "VIEW")).rejects.toEqual(code("BLOCKED"));
    await addRepresentative(c.actor, helper.client.email, "VIEW");
    const h = (await loadActor(helper.client.userId))!;
    const p = await getClientProfile(h, c.client.id);
    await expect(upload(h, c.client.id)).rejects.toThrow();
    await removeRepresentative(c.actor, p.representatives[0]!.id);
    await expect(getClientProfile((await loadActor(helper.client.userId))!, c.client.id)).rejects.toEqual(code("NOT_FOUND"));
  });
  it("exports only the customer's own data", async () => {
    const c = await client(), other = await client();
    await submitted(c.actor, c.client.id); await submitted(other.actor, other.client.id);
    const out = await exportOwnData(c.actor);
    expect(out).toContain(c.client.email);
    expect(out).not.toContain(other.client.email);
    expect(out).not.toContain("storageKey");
  });
  it("erases a customer on request, but not under legal hold or with open applications", async () => {
    const boss = await staff("COMPLIANCE"), c = await client();
    const app = await submitted(c.actor, c.client.id);
    const up = await upload(c.actor, c.client.id, { applicationId: app.id });
    await openTicket(c.actor, "My phone number", "Call me at the usual place.");
    await requestData(c.actor, "DELETION");
    await expect(requestData(c.actor, "DELETION")).rejects.toEqual(code("CONFLICT"));
    const r = await db.dataRequest.findFirstOrThrow({ where: { clientId: c.client.id } });
    await expect(closeDataRequest(boss, r.id, "COMPLETED", "Verified")).rejects.toThrow(/open applications/);
    await db.application.update({ where: { id: app.id }, data: { status: "WITHDRAWN" } });
    await setLegalHold(boss, c.client.id, true, "Litigation");
    await expect(closeDataRequest(boss, r.id, "COMPLETED", "Verified")).rejects.toThrow(/legal hold/);
    await setLegalHold(boss, c.client.id, false, "Case closed");
    await closeDataRequest(boss, r.id, "COMPLETED", "Verified");
    await drainOutbox(50);
    expect(await db.client.findUniqueOrThrow({ where: { id: c.client.id } })).toMatchObject({ firstName: "Deleted", phone: null, city: null });
    expect((await db.documentVersion.findUniqueOrThrow({ where: { id: up.versionId } })).purgedAt).not.toBeNull();
    expect((await db.application.findUniqueOrThrow({ where: { id: app.id } })).answers).toEqual({});
    expect(await db.supportMessage.count({ where: { ticket: { openedBy: c.client.userId }, body: { not: "Deleted" } } })).toBe(0);
    expect(await db.consent.count({ where: { clientId: c.client.id } })).toBeGreaterThan(0);
  });
});

describe("reports", () => {
  it("adds up to the ledger, filters, and hides personal details by default", async () => {
    const m = await member({ plan: "PROFESSIONAL" }), finance = await staff("FINANCE"), f = await funded({ memberId: m.member.id });
    const no = m.member.memberNumber;
    const before = (await overview(finance, { member: no })).money!;
    expect(before).toMatchObject({ funded: 100_000_00n, expected: 10_000_00n, received: 0n, outstanding: 10_000_00n, commission: 0n });
    const csv = `line_ref,funding_ref,type,amount,received_on\nR-1,${f.ref},receipt,10000.00,2026-12-05\n`;
    const imp = await previewStatement(finance, { partnerId: f.submission.partnerId, statementRef: `S-${f.ref}`, fileName: "s.csv", data: Buffer.from(csv) });
    await commitStatement(finance, imp.id);
    await clearReceipt(finance, (await db.revenueReceipt.findFirstOrThrow({ where: { fundingId: f.funding.id } })).id);
    const after = (await overview(finance, { member: no })).money!;
    const owed = (await db.commissionEntry.aggregate({ where: { fundingId: f.funding.id, receiptId: { not: null } }, _sum: { amountCents: true } }))._sum.amountCents!;
    expect(owed).toBeGreaterThan(0n);
    expect(after).toMatchObject({ received: 10_000_00n, outstanding: 0n, commission: owed, retained: 10_000_00n - owed });
    expect((await overview(finance, { member: no, state: "GA" })).submissions).toBe(0);
    expect((await overview(finance, { member: no, received: "yes" })).submissions).toBe(1);

    const pipeline = text((await exportReport(finance, "pipeline", "csv", { member: no })).data);
    expect(pipeline).toContain("10000.00");
    for (const secret of [f.client.email, f.client.lastName]) expect(pipeline).not.toContain(secret);
    const xlsx = await exportReport(finance, "pipeline", "xlsx", { member: no });
    expect(parseTable(Buffer.from(xlsx.data as Uint8Array), "p.xlsx").rows.length).toBeGreaterThan(0);
    const statement = text((await memberStatement(m.actor, "csv")).data);
    expect(statement).not.toContain("David Allen");
    expect(statement).not.toContain(f.client.lastName);
  });
  it("needs a role and a reason for personal details, and records the export", async () => {
    const admin = await staff("SUPERADMIN"), finance = await staff("FINANCE"), support = await staff("SUPPORT"), m = await member(), c = await client();
    await submitted(c.actor, c.client.id);
    await expect(exportReport(m.actor, "pipeline", "csv", {})).rejects.toEqual(code("FORBIDDEN"));
    await expect(exportReport(support, "journal", "csv", {})).rejects.toEqual(code("FORBIDDEN"));
    await expect(exportReport(finance, "applications", "csv", {}, { reason: "I would like to call them" })).rejects.toEqual(code("FORBIDDEN"));
    await expect(exportReport(admin, "applications", "csv", {}, { reason: "why" })).rejects.toThrow(/Explain/);
    expect(text((await exportReport(admin, "applications", "csv", {})).data)).not.toContain(c.client.email);
    expect(text((await exportReport(admin, "applications", "csv", {}, { reason: "Regulator request 42" })).data)).toContain(c.client.email);
    const log = await listAudit(admin, { page: 1, action: "report.exported" });
    expect(log.rows[0]!.detail).toMatchObject({ personalDetails: true, reason: "Regulator request 42" });
    await expect(overview(m.actor, {})).rejects.toEqual(code("FORBIDDEN"));
    expect((await overview(support, {})).money).toBeNull();
  });
});
