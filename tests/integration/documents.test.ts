import { describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { checklist, getMemberApplication } from "@/server/applications";
import { requestDocuments, resolveRequestToken } from "@/server/documents/requests";
import { deleteDocument, finalizeUpload, initUpload, linkDocument, listVault, openDocument, reviewDocument, runRetention } from "@/server/documents/service";
import { drainOutbox } from "@/server/outbox";
import { storage } from "@/server/storage";
import { EICAR, pdf } from "../files";
import { client, code, member, staff, submitted, upload, versionState } from "./fixtures";

const yes = { agreed: true, ipHash: null };
const bank = async (appId: string) => (await checklist(db, appId)).find((c) => c.category === "BANK_STATEMENT")!;

describe("document vault", () => {
  it("six statements, a later request for a seventh, and reuse on a second application without copies", async () => {
    const m = await member(); const c = await client(m.member.id); const intake = await staff("INTAKE_REVIEWER");
    const app = await submitted(c.actor, c.client.id);
    const docs = await Promise.all(Array.from({ length: 6 }, () => upload(c.actor, c.client.id, { applicationId: app.id, drain: false })));
    await drainOutbox(200);
    expect(await bank(app.id)).toMatchObject({ need: 6, have: 6, complete: true });

    const { request, token } = await requestDocuments(intake, { clientId: c.client.id, applicationId: app.id, items: [{ category: "BANK_STATEMENT", label: "December statement", minFiles: 1 }] });
    expect(await resolveRequestToken(token)).toBe(request.id);
    expect(await resolveRequestToken("wrong")).toBeNull();
    expect((await db.application.findUniqueOrThrow({ where: { id: app.id } })).status).toBe("DOCUMENTS_REQUESTED");
    const item = await db.documentRequestItem.findFirstOrThrow({ where: { requestId: request.id } });
    await upload(c.actor, c.client.id, { requestItemId: item.id });
    expect((await db.documentRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("COMPLETED");
    expect((await bank(app.id)).have).toBe(7);

    const second = await submitted(c.actor, c.client.id, { productCode: "BUSINESS_LOC" });
    const before = await db.documentVersion.count({ where: { document: { clientId: c.client.id } } });
    await expect(linkDocument(c.actor, docs[0]!.documentId, second.id, { agreed: false, ipHash: null })).rejects.toThrow(/confirm/);
    for (const d of docs.slice(0, 3)) await linkDocument(c.actor, d.documentId, second.id, yes);
    expect(await bank(second.id)).toMatchObject({ need: 3, have: 3, complete: true });
    expect(await db.documentVersion.count({ where: { document: { clientId: c.client.id } } })).toBe(before);

    const view = await getMemberApplication(m.actor, app.id);
    expect(view.checklist.find((x) => /bank/i.test(x.label))).toMatchObject({ have: 7 });
    expect(JSON.stringify(view, (_k, v) => (typeof v === "bigint" ? String(v) : v))).not.toContain("statement.pdf");
  });

  it("denies files to members, other customers and the wrong staff, and logs who opened what", async () => {
    const m = await member(); const c = await client(m.member.id); const other = await client();
    const d = await upload(c.actor, c.client.id);
    for (const a of [m.actor, other.actor, await staff("SUPPORT"), await staff("FINANCE")]) await expect(openDocument(a, d.versionId, false)).rejects.toEqual(code("NOT_FOUND"));
    await expect(listVault(m.actor, c.client.id)).rejects.toEqual(code("FORBIDDEN"));
    const intake = await staff("INTAKE_REVIEWER");
    expect(await openDocument(intake, d.versionId, true)).toMatch(/^\/api\/storage\//);
    expect(await db.auditEvent.count({ where: { action: "document.viewed", targetId: d.versionId, actorUserId: intake.userId } })).toBe(1);
    const medical = await upload(c.actor, c.client.id, { category: "MEDICAL" });
    await expect(openDocument(intake, medical.versionId, false)).rejects.toEqual(code("NOT_FOUND"));
    await expect(openDocument(await staff("COMPLIANCE"), medical.versionId, false)).resolves.toBeTruthy();
    expect((await db.documentVersion.findUniqueOrThrow({ where: { id: medical.versionId } })).storageKey).toMatch(/^restricted\//);
  });

  it("keeps quarantined files closed, removes infected ones, and never fails open", async () => {
    const c = await client();
    const d = await upload(c.actor, c.client.id, { drain: false });
    expect(await versionState(d.versionId)).toBe("QUARANTINED");
    await expect(openDocument(c.actor, d.versionId, false)).rejects.toEqual(code("NOT_AVAILABLE"));
    // Scanner down: still quarantined, job rescheduled.
    const e = env(); const saved = e.SCANNER_PROVIDER;
    Object.assign(e, { SCANNER_PROVIDER: "clamav", CLAMAV_HOST: undefined });
    await drainOutbox(100);
    expect(await versionState(d.versionId)).toBe("QUARANTINED");
    expect(await db.outboxJob.findUniqueOrThrow({ where: { idempotencyKey: `scan:${d.versionId}` } })).toMatchObject({ status: "PENDING", attempts: 1, lastError: expect.stringContaining("CLAMAV_HOST") });
    Object.assign(e, { SCANNER_PROVIDER: saved });

    const bad = await upload(c.actor, c.client.id, { data: pdf(EICAR) });
    const v = await db.documentVersion.findUniqueOrThrow({ where: { id: bad.versionId } });
    expect(v).toMatchObject({ state: "REJECTED", scanResult: "INFECTED" });
    expect(await storage().size(v.storageKey)).toBeNull();
    await expect(openDocument(c.actor, bad.versionId, false)).rejects.toEqual(code("NOT_AVAILABLE"));
  });

  it("checks the stored bytes rather than what the browser claimed", async () => {
    const c = await client();
    expect((await upload(c.actor, c.client.id, { data: Buffer.from("MZ not a pdf") })).result).toMatchObject({ state: "REJECTED" });
    await expect(initUpload(c.actor, { clientId: c.client.id, category: "OTHER", fileName: "a.exe", size: 5 })).rejects.toEqual(code("UNSUPPORTED_TYPE"));
    await expect(initUpload(c.actor, { clientId: c.client.id, category: "OTHER", fileName: "a.pdf", size: 26 * 1024 * 1024 })).rejects.toEqual(code("TOO_LARGE"));
    const init = await initUpload(c.actor, { clientId: c.client.id, category: "OTHER", fileName: "a.pdf", size: 10 });
    await expect(finalizeUpload(c.actor, init.versionId)).rejects.toEqual(code("NOT_UPLOADED"));
    await expect(finalizeUpload((await client()).actor, init.versionId)).rejects.toEqual(code("NOT_FOUND"));
  });

  it("versions, reviews and supersedes", async () => {
    const c = await client(); const intake = await staff("INTAKE_REVIEWER"); const app = await submitted(c.actor, c.client.id);
    const v1 = await upload(c.actor, c.client.id, { applicationId: app.id });
    expect(await versionState(v1.versionId)).toBe("NEEDS_REVIEW");
    await expect(reviewDocument(intake, v1.versionId, "REJECTED")).rejects.toThrow(/what is wrong/);
    await reviewDocument(intake, v1.versionId, "VERIFIED");
    const v2 = await upload(c.actor, c.client.id, { documentId: v1.documentId });
    expect(await versionState(v1.versionId)).toBe("SUPERSEDED");
    expect(await versionState(v2.versionId)).toBe("NEEDS_REVIEW");
    await expect(reviewDocument(c.actor, v2.versionId, "VERIFIED")).rejects.toEqual(code("FORBIDDEN"));
  });

  it("deletes stored bytes, honours legal hold, and clears abandoned uploads", async () => {
    const c = await client(); const d = await upload(c.actor, c.client.id);
    const key = (await db.documentVersion.findUniqueOrThrow({ where: { id: d.versionId } })).storageKey;
    await db.client.update({ where: { id: c.client.id }, data: { legalHold: true } });
    await expect(deleteDocument(c.actor, d.documentId)).rejects.toEqual(code("BLOCKED"));
    await db.client.update({ where: { id: c.client.id }, data: { legalHold: false } });
    await deleteDocument(c.actor, d.documentId); await drainOutbox(50);
    expect(await storage().size(key)).toBeNull();
    const init = await initUpload(c.actor, { clientId: c.client.id, category: "OTHER", fileName: "a.pdf", size: 10 });
    await runRetention(new Date(Date.now() + 2 * 86_400_000));
    expect(await versionState(init.versionId)).toBe("REJECTED");
  });

  it("cannot attach a file to someone else's application", async () => {
    const [a, b] = [await client(), await client()]; const app = await submitted(a.actor, a.client.id);
    await expect(initUpload(b.actor, { clientId: b.client.id, category: "OTHER", fileName: "a.pdf", size: 10, applicationId: app.id })).rejects.toEqual(code("NOT_FOUND"));
    const d = await upload(b.actor, b.client.id);
    await expect(linkDocument(b.actor, d.documentId, app.id, yes)).rejects.toEqual(code("NOT_FOUND"));
  });
});

describe("outbox", () => {
  it("sends each email once, clears payloads, and dead-letters after the last attempt", async () => {
    const { enqueue } = await import("@/server/outbox");
    for (let i = 0; i < 2; i++) await enqueue(db, "email.send", "once", { to: "x@t.test", template: "verify", vars: { url: "https://secret" } });
    await Promise.all([drainOutbox(50), drainOutbox(50)]);
    expect(await db.emailMessage.count({ where: { toAddress: "x@t.test" } })).toBe(1);
    expect((await db.outboxJob.findUniqueOrThrow({ where: { idempotencyKey: "once" } })).payload).toEqual({});
    await db.outboxJob.create({ data: { kind: "email.send", idempotencyKey: "dead", payload: { to: "y@t.test", template: "nope", vars: {} }, maxAttempts: 1 } });
    await drainOutbox(50);
    expect((await db.outboxJob.findUniqueOrThrow({ where: { idempotencyKey: "dead" } })).status).toBe("DEAD");
    vi.restoreAllMocks();
  });
});
