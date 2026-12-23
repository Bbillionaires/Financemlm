import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { getMemberApplication } from "@/server/applications";
import { drainOutbox } from "@/server/outbox";
import { signMockWebhook } from "@/server/partners/adapters";
import { getPartner, listPartners, saveAccount, setPartnerStatus } from "@/server/partners/admin";
import { decideDestination, destinationsFor, exportPackage, getSubmission, prepareSubmission, proposeDestination, receivePartnerWebhook, recordFunding, recordManualSubmission, revokeConsent, sendSubmission, updateSubmissionStatus } from "@/server/partners/submissions";
import { code, funded, member, prepared, ready, staff, upload } from "./fixtures";

const partnerId = async (c: string) => (await db.partner.findUniqueOrThrow({ where: { code: c } })).id;

describe("destinations and consent", () => {
  it("needs the customer's own consent for each destination", async () => {
    const ctx = await ready();
    const dac = await partnerId("DAC");
    await proposeDestination(ctx.intake, ctx.app.id, dac);
    const p = await db.destinationProposal.findFirstOrThrow({ where: { applicationId: ctx.app.id } });
    await expect(prepareSubmission(ctx.intake, p.id, false)).rejects.toEqual(code("NO_CONSENT"));
    await expect(decideDestination((await ready()).actor, p.id, true, null)).rejects.toEqual(code("NOT_FOUND"));
    await decideDestination(ctx.actor, p.id, true, null);
    const s = await prepareSubmission(ctx.intake, p.id, false);
    await revokeConsent(ctx.actor, s.consentId);
    await expect(recordManualSubmission(ctx.intake, s.id, "X")).rejects.toEqual(code("NO_CONSENT"));
    await expect(exportPackage(ctx.intake, s.id)).rejects.toEqual(code("NO_CONSENT"));
  });
  it("never routes to a disabled or candidate partner", async () => {
    const ctx = await ready();
    await expect(proposeDestination(ctx.intake, ctx.app.id, await partnerId("LENDIO"))).rejects.toEqual(code("DESTINATION_BLOCKED"));
    const s = await prepared(ctx);
    const compliance = await staff("COMPLIANCE");
    await setPartnerStatus(compliance, s.partnerId, "DISABLED", "");
    try {
      await expect(recordManualSubmission(ctx.intake, s.id, "X")).rejects.toEqual(code("DESTINATION_BLOCKED"));
      expect((await destinationsFor(ctx.intake, ctx.app.id)).map((d) => d.id)).not.toContain(s.partnerId);
    } finally { await db.partner.update({ where: { id: s.partnerId }, data: { status: "ONBOARDING" } }); }
    await expect(setPartnerStatus(compliance, await partnerId("PX"), "APPROVED", "Signed agreement dated today")).rejects.toThrow(/process/);
  });
});

describe("manual submission to DAC", () => {
  it("records the portal reference and hides the partner from the member", async () => {
    const m = await member({ plan: "PROFESSIONAL" });
    const ctx = await ready({ memberId: m.member.id });
    const s = await prepared(ctx);
    await expect(sendSubmission(ctx.intake, s.id)).rejects.toThrow(/manual/);
    await recordManualSubmission(ctx.intake, s.id, "DAC-998877");
    await expect(recordManualSubmission(ctx.intake, s.id, "DAC-1")).rejects.toEqual(code("CONFLICT"));
    expect(await getSubmission(ctx.intake, s.id)).toMatchObject({ externalRef: "DAC-998877", status: "SUBMITTED" });
    const view = JSON.stringify(await getMemberApplication(m.actor, ctx.app.id), (_k, v) => (typeof v === "bigint" ? String(v) : v));
    expect(view).not.toMatch(/DAC|David Allen|998877/);
    await expect(getSubmission(m.actor, s.id)).rejects.toEqual(code("FORBIDDEN"));
    await expect(listPartners(m.actor)).rejects.toEqual(code("FORBIDDEN"));
    await expect(getPartner(ctx.intake, s.partnerId)).rejects.toEqual(code("FORBIDDEN"));
  });
  it("freezes the document snapshot and exports exactly that package", async () => {
    const ctx = await ready(); const s = await prepared(ctx);
    await upload(ctx.actor, ctx.client.id, { applicationId: ctx.app.id, category: "OTHER" });
    const pack = await exportPackage(ctx.intake, s.id);
    const files = unzipSync(pack.data);
    expect(Object.keys(files).filter((f) => f.startsWith("documents/"))).toHaveLength(4);
    const manifest = JSON.parse(strFromU8(files["manifest.json"]!));
    expect(manifest.package.documents).toHaveLength(4);
    expect(manifest.package.consent.id).toBe(s.consentId);
    const snap = await db.submissionDocumentSnapshot.findFirstOrThrow({ where: { submissionId: s.id } });
    await expect(db.submissionDocumentSnapshot.delete({ where: { id: snap.id } })).rejects.toThrow(/append-only/);
    expect(await db.auditEvent.count({ where: { action: "submission.package_exported", targetId: s.id } })).toBe(1);
  });
});

describe("several destinations", () => {
  it("keeps two submissions separate, reviews lender overlap, and funds only once", async () => {
    const ctx = await ready();
    const a = await prepared(ctx);
    await recordManualSubmission(ctx.intake, a.id, "DAC-A");
    await expect(prepared(ctx, "SANDBOX")).rejects.toEqual(code("OVERLAP_REVIEW"));
    const p = await db.destinationProposal.findFirstOrThrow({ where: { applicationId: ctx.app.id, status: "CONSENTED" } });
    const b = await prepareSubmission(ctx.intake, p.id, true);
    expect(b.overlapFlag).toMatch(/Example Lender B/);
    await expect(proposeDestination(ctx.intake, ctx.app.id, a.partnerId)).rejects.toEqual(code("CONFLICT"));

    await sendSubmission(ctx.intake, b.id); await drainOutbox(100);
    const sent = await db.submission.findUniqueOrThrow({ where: { id: b.id } });
    expect(sent).toMatchObject({ status: "SUBMITTED", externalRef: expect.stringMatching(/^MOCK-/) });

    const hook = JSON.stringify({ eventId: "evt-1", externalRef: sent.externalRef, status: "APPROVED" });
    expect(await receivePartnerWebhook("sandbox", hook, "bad")).toBe(false);
    expect(await receivePartnerWebhook("dac", hook, signMockWebhook(hook))).toBe(false);
    for (let i = 0; i < 3; i++) expect(await receivePartnerWebhook("sandbox", hook, signMockWebhook(hook))).toBe(true);
    expect(await db.submissionStatusEvent.count({ where: { submissionId: b.id, to: "APPROVED" } })).toBe(1);

    await updateSubmissionStatus(ctx.intake, a.id, "APPROVED");
    const input = { externalRef: "FUND-1", fundedCents: 90_000_00n, expectedFeeCents: 9_000_00n, fundedOn: new Date("2026-12-01"), isRenewal: false };
    await recordFunding(ctx.intake, b.id, input);
    await expect(recordFunding(ctx.intake, b.id, input)).rejects.toEqual(code("DUPLICATE_FUNDING"));
    await expect(recordFunding(ctx.intake, a.id, { ...input, externalRef: "FUND-2" })).rejects.toEqual(code("DUPLICATE_FUNDING"));
    await recordFunding(ctx.intake, b.id, { ...input, externalRef: "FUND-1R", isRenewal: true });
    expect(await db.funding.count({ where: { submissionId: b.id } })).toBe(2);
  });
  it("returns the application to staff when the only partner declines", async () => {
    const ctx = await ready(); const s = await prepared(ctx);
    await recordManualSubmission(ctx.intake, s.id, "DAC-D");
    await updateSubmissionStatus(ctx.intake, s.id, "DECLINED");
    expect((await db.application.findUniqueOrThrow({ where: { id: ctx.app.id } })).status).toBe("READY");
    await expect(updateSubmissionStatus(ctx.intake, s.id, "APPROVED")).rejects.toEqual(code("CONFLICT"));
    const again = await prepared(ctx);
    expect(again.id).not.toBe(s.id);
  });
});

it("accepts the name of a secret, never the secret", async () => {
  const c = await staff("COMPLIANCE");
  const base = { label: "L", holderName: "H", status: "PENDING" as const };
  await expect(saveAccount(c, await partnerId("DAC"), { ...base, credentialRef: "sk_live_abc123" })).rejects.toThrow(/never the secret/);
  await saveAccount(c, await partnerId("DAC"), { ...base, credentialRef: "PARTNER_DAC_KEY" });
  await expect(saveAccount(c, await partnerId("DAC"), { ...base, status: "APPROVED" })).rejects.toThrow(/terms/);
});

it("moves production rank with funded volume, not subscription", async () => {
  const m = await member();
  await funded({ memberId: m.member.id, principal: 300_000_00n });
  expect((await db.member.findUniqueOrThrow({ where: { id: m.member.id } })).productionRank).toBe("PRODUCER");
});
