import { execFileSync } from "node:child_process";
import { createSign } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { trustedIp } from "@/lib/ip";
import { sendEmail } from "@/server/email";
import { checkIntegration, deadJobs, decodeVin, handleSns, integrationHealth, removeSuppression, retryJob, snsStringToSign, toggleIntegration, verifyTurnstile } from "@/server/integrations";
import { client, code, staff } from "./fixtures";

const TOPIC = "arn:aws:sns:us-east-1:000000000000:ses-events";
vi.mock("@/lib/env", async (load) => {
  const real = await load<typeof import("@/lib/env")>();
  return { ...real, env: () => ({ ...real.env(), SES_SNS_TOPIC_ARN: TOPIC, TURNSTILE_SECRET_KEY: "test-secret", CLIENT_IP_HEADER: process.env.TEST_IP_HEADER }) };
});
const reply = (body: unknown, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })));
afterEach(() => { vi.unstubAllGlobals(); delete process.env.TEST_IP_HEADER; });

describe("vehicle lookup", () => {
  const GOOD = "1HGCM82633A004352";
  it("validates before calling, reports outages, and can be switched off", async () => {
    const c = await client(), admin = await staff("SUPERADMIN");
    await toggleIntegration(admin, "vin", true);
    reply({ Results: [{ Make: "HONDA", Model: "Accord", ModelYear: "2003", BodyClass: "Coupe", ErrorCode: "0" }] });
    await expect(decodeVin(c.actor, "1HGCM82633A00435O")).rejects.toThrow(/17 letters/);
    expect(fetch).not.toHaveBeenCalled();
    expect(await decodeVin(c.actor, GOOD.toLowerCase())).toMatchObject({ make: "HONDA", year: "2003", warning: undefined });
    reply("down", 503);
    await expect(decodeVin(c.actor, GOOD)).rejects.toEqual(code("BLOCKED"));
    expect((await db.integrationConfig.findUniqueOrThrow({ where: { code: "vin" } })).lastError).toContain("503");
    await toggleIntegration(admin, "vin", false);
    await expect(decodeVin(c.actor, GOOD)).rejects.toThrow(/turned off/);
  });
});

describe("bot check", () => {
  it("fails closed", async () => {
    reply({ success: true });
    await expect(verifyTurnstile("token", "203.0.113.4")).resolves.toBeUndefined();
    reply({ success: false });
    await expect(verifyTurnstile("token", "unknown")).rejects.toEqual(code("BOT_CHECK"));
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await expect(verifyTurnstile(null, "unknown")).rejects.toEqual(code("BOT_CHECK"));
  });
});

describe("email bounce notices", () => {
  const dir = mkdtempSync(join(tmpdir(), "sns-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"), "-days", "1", "-subj", "/CN=test"], { stdio: "pipe" });
  const key = readFileSync(join(dir, "k.pem")), cert = readFileSync(join(dir, "c.pem"), "utf8");
  const notice = (address: string, over: Record<string, string> = {}) => {
    const m = { Type: "Notification", MessageId: "1", TopicArn: TOPIC, Timestamp: "2026-12-23T00:00:00Z", SignatureVersion: "2", SigningCertURL: "https://sns.us-east-1.amazonaws.com/cert.pem", Signature: "", Message: JSON.stringify({ eventType: "Bounce", mail: { messageId: "none" }, bounce: { bounceType: "Permanent", bouncedRecipients: [{ emailAddress: address }] } }), ...over };
    m.Signature = createSign("RSA-SHA256").update(snsStringToSign(m)).sign(key, "base64");
    return m;
  };
  it("accepts only our topic, Amazon's certificate host and a valid signature", async () => {
    reply(cert);
    for (const over of <Record<string, string>[]>[{ TopicArn: "arn:other" }, { SigningCertURL: "https://evil.example/cert.pem" }, { SigningCertURL: "https://sns.us-east-1.amazonaws.com.evil.example/cert.pem" }, { SigningCertURL: "http://sns.us-east-1.amazonaws.com/cert.pem" }]) expect(await handleSns(JSON.stringify(notice("x@t.test", over)))).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(await handleSns(JSON.stringify({ ...notice("x@t.test"), Message: "{}" }))).toBe(false);
    expect(await handleSns("not json")).toBe(false);
    expect(await db.emailSuppression.count()).toBe(0);
    expect(await handleSns(JSON.stringify(notice("Gone@T.test")))).toBe(true);
    await sendEmail("gone@t.test", "verify", { url: "http://localhost:3000/x" });
    expect(await db.emailMessage.count({ where: { toAddress: "gone@t.test" } })).toBe(0);
    await removeSuppression(await staff("SUPERADMIN"), "gone@t.test");
    await sendEmail("gone@t.test", "verify", { url: "http://localhost:3000/x" });
    expect(await db.emailMessage.count({ where: { toAddress: "gone@t.test" } })).toBe(1);
  });
});

describe("health", () => {
  it("never calls an unbuilt or unconfigured service working", async () => {
    const admin = await staff("SUPERADMIN"), finance = await staff("FINANCE");
    await expect(integrationHealth(finance)).rejects.toEqual(code("FORBIDDEN"));
    const by = new Map((await integrationHealth(admin)).rows.map((r) => [r.code, r]));
    expect(by.get("teller")).toMatchObject({ built: false, configured: false, canCheck: false });
    expect(by.get("square")).toMatchObject({ built: true, configured: false, canCheck: false });
    await expect(checkIntegration(admin, "square")).rejects.toEqual(code("BLOCKED"));
    await expect(toggleIntegration(admin, "square", true)).rejects.toEqual(code("BLOCKED"));
    expect(await checkIntegration(admin, "storage")).toBe(true);
    expect(await checkIntegration(admin, "scanner")).toBe(true);
  });
  it("retries only jobs that gave up", async () => {
    const admin = await staff("SUPERADMIN");
    const j = await db.outboxJob.create({ data: { kind: "email.send", idempotencyKey: "dead-1", payload: {}, status: "DEAD", attempts: 8 } });
    expect((await deadJobs(admin, 1)).rows.map((r) => r.id)).toContain(j.id);
    await retryJob(admin, j.id);
    await expect(retryJob(admin, j.id)).rejects.toEqual(code("CONFLICT"));
  });
});

describe("client address", () => {
  const h = new Headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.9", "cf-connecting-ip": "6.6.6.6" });
  it("ignores values a visitor can forge", () => {
    expect(trustedIp(h)).toBe("203.0.113.9");
    process.env.TEST_IP_HEADER = "cf-connecting-ip";
    expect(trustedIp(h)).toBe("6.6.6.6");
    process.env.TEST_IP_HEADER = "x-real-ip";
    expect(trustedIp(h)).toBe("unknown");
  });
});
