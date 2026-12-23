import "server-only";
import { createVerify } from "node:crypto";
import { GetAccountCommand, SESv2Client } from "@aws-sdk/client-sesv2";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError, blocked, conflict, notFound } from "@/lib/errors";
import { requirePermission, type Actor } from "./actor";
import { audit, pageArgs } from "./audit";
import { probeStorage } from "./clients";
import { scan } from "./documents/scanner";
import { probePayPal } from "./billing/paypal";
import { probeSquare } from "./billing/square";
import { rateLimit } from "./rate-limit";

// ───────── VIN lookup (NHTSA vPIC, free and without a key) ─────────

export const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;
export type Vehicle = { year: string; make: string; model: string; bodyClass: string; warning?: string };

async function fetchVin(vin: string): Promise<Vehicle | null> {
  const res = await fetch(`https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${vin}?format=json`, { signal: AbortSignal.timeout(8_000), redirect: "error" });
  if (!res.ok) throw new Error(`vPIC returned HTTP ${res.status}`);
  const r = ((await res.json()) as { Results?: Record<string, string>[] }).Results?.[0];
  if (!r?.Make) return null;
  return { year: r.ModelYear ?? "", make: r.Make, model: r.Model ?? "", bodyClass: r.BodyClass ?? "", warning: r.ErrorCode && !r.ErrorCode.startsWith("0") ? "NHTSA reported a problem with this VIN. Check it against the vehicle." : undefined };
}
export async function decodeVin(actor: Actor, input: string): Promise<Vehicle> {
  await rateLimit("vin", actor.userId, 20, 600);
  const vin = input.trim().toUpperCase();
  if (!VIN.test(vin)) throw new AppError("A VIN has 17 letters and numbers, and never I, O or Q.");
  const cfg = await db.integrationConfig.findUnique({ where: { code: "vin" } });
  if (!cfg?.enabled) throw blocked("Vehicle lookup is turned off. You can still type the details yourself.");
  let v: Vehicle | null;
  try { v = await fetchVin(vin); await mark("vin"); } catch (e) { await mark("vin", e); throw blocked("Vehicle lookup is not responding. You can still continue without it."); }
  if (!v) throw new AppError("NHTSA has no vehicle for this VIN. Please check it.");
  return v;
}

// ───────── Turnstile ─────────

export async function verifyTurnstile(token: string | null, ip: string) {
  const secret = env().TURNSTILE_SECRET_KEY;
  if (!secret) return; // env validation makes it mandatory in production
  const body = new URLSearchParams({ secret, response: token ?? "" });
  if (ip !== "unknown") body.set("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body, signal: AbortSignal.timeout(8_000) }).catch(() => null);
  const ok = res?.ok && ((await res.json()) as { success: boolean }).success;
  if (!ok) throw new AppError("We could not confirm that you are a person. Please try again.", "BOT_CHECK");
}

// ───────── Health ─────────

const mark = (code: string, error?: unknown) => db.integrationConfig.updateMany({ where: { code }, data: error ? { lastErrorAt: new Date(), lastError: (error instanceof Error ? error.message : "failed").slice(0, 200) } : { lastOkAt: new Date(), lastError: null } });

const PROBES: Record<string, () => Promise<void>> = {
  storage: probeStorage,
  scanner: async () => { if (!(await scan(Buffer.from("clean probe"))).clean) throw new Error("a clean sample was flagged"); },
  email: async () => { if (env().EMAIL_PROVIDER === "ses") { const a = await new SESv2Client({ region: env().SES_REGION }).send(new GetAccountCommand({})); if (!a.SendingEnabled) throw new Error("SES sending is disabled"); if (!a.ProductionAccessEnabled) throw new Error("SES is still in its sandbox"); } },
  vin: async () => { await fetchVin("1HGCM82633A004352"); },
  square: probeSquare, paypal: probePayPal,
};
const configured: Record<string, () => boolean> = {
  storage: () => true, scanner: () => env().SCANNER_PROVIDER === "dev-signature" || Boolean(env().CLAMAV_HOST), email: () => true, vin: () => true,
  turnstile: () => Boolean(env().TURNSTILE_SECRET_KEY && env().NEXT_PUBLIC_TURNSTILE_SITE_KEY),
  square: () => Boolean(env().SQUARE_ACCESS_TOKEN), paypal: () => Boolean(env().PAYPAL_CLIENT_ID),
};

export async function integrationHealth(actor: Actor) {
  requirePermission(actor, "integrations.manage");
  const [rows, jobs, oldest, webhooks] = await Promise.all([
    db.integrationConfig.findMany({ orderBy: [{ category: "asc" }, { name: "asc" }] }), db.outboxJob.groupBy({ by: ["status"], _count: true }),
    db.outboxJob.findFirst({ where: { status: "PENDING", runAt: { lte: new Date() } }, orderBy: { runAt: "asc" }, select: { runAt: true } }), db.paymentEvent.groupBy({ by: ["provider", "status"], _count: true }),
  ]);
  return {
    rows: rows.map((r) => ({ ...r, built: r.code in configured, configured: configured[r.code]?.() ?? false, canCheck: r.code in PROBES && (configured[r.code]?.() ?? false), canToggle: r.code === "vin" })),
    jobs: Object.fromEntries(jobs.map((j) => [j.status, j._count])) as Record<string, number>, oldestDue: oldest?.runAt ?? null, webhooks,
  };
}
export async function checkIntegration(actor: Actor, code: string) {
  requirePermission(actor, "integrations.manage");
  const probe = PROBES[code];
  if (!probe || !configured[code]?.()) throw blocked("This integration is not configured, so there is nothing to check.");
  try { await probe(); await mark(code); return true; } catch (e) { await mark(code, e); return false; }
}
export async function toggleIntegration(actor: Actor, code: string, enabled: boolean) {
  requirePermission(actor, "integrations.manage");
  if (code !== "vin") throw blocked("This integration is controlled by its environment settings.");
  await db.integrationConfig.update({ where: { code }, data: { enabled } });
  await audit(db, actor, "integration.toggled", "IntegrationConfig", code, { enabled });
}

export async function deadJobs(actor: Actor, page: number) {
  requirePermission(actor, "integrations.manage");
  const where = { status: "DEAD" };
  const [rows, total] = await Promise.all([db.outboxJob.findMany({ where, ...pageArgs(page), orderBy: { createdAt: "desc" }, select: { id: true, kind: true, attempts: true, lastError: true, createdAt: true } }), db.outboxJob.count({ where })]);
  return { rows, total };
}
export async function retryJob(actor: Actor, id: string) {
  requirePermission(actor, "integrations.manage");
  const { count } = await db.outboxJob.updateMany({ where: { id, status: "DEAD" }, data: { status: "PENDING", attempts: 0, runAt: new Date() } });
  if (!count) throw conflict("This job is no longer waiting for a retry.");
  await audit(db, actor, "job.retried", "OutboxJob", id);
}

// ───────── SES bounce and complaint notices, through SNS ─────────

const SNS_HOST = /^sns\.[a-z0-9-]+\.amazonaws\.com$/;
type Sns = Record<"Type" | "MessageId" | "TopicArn" | "Message" | "Timestamp" | "Signature" | "SignatureVersion" | "SigningCertURL", string> & { Subject?: string; SubscribeURL?: string; Token?: string };

export function snsStringToSign(m: Sns) {
  const keys = m.Type === "Notification" ? ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"] : ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"];
  return keys.flatMap((k) => { const v = m[k as keyof Sns]; return v === undefined ? [] : [k, v]; }).join("\n") + "\n";
}
const amazonUrl = (u: string | undefined) => { try { const x = new URL(u ?? ""); return x.protocol === "https:" && !x.port && SNS_HOST.test(x.hostname) ? x : null; } catch { return null; } };

export async function handleSns(raw: string): Promise<boolean> {
  let m: Sns;
  try { m = JSON.parse(raw) as Sns; } catch { return false; }
  const topic = env().SES_SNS_TOPIC_ARN, cert = amazonUrl(m.SigningCertURL);
  // The certificate address comes from the message, so it is only fetched from Amazon's own host.
  if (!topic || m.TopicArn !== topic || !cert || !cert.pathname.endsWith(".pem")) return false;
  const pem = await (await fetch(cert, { signal: AbortSignal.timeout(8_000), redirect: "error" })).text();
  const valid = createVerify(m.SignatureVersion === "2" ? "RSA-SHA256" : "RSA-SHA1").update(snsStringToSign(m)).verify(pem, m.Signature, "base64");
  if (!valid) return false;
  if (m.Type === "SubscriptionConfirmation") {
    const url = amazonUrl(m.SubscribeURL);
    if (url) await fetch(url, { signal: AbortSignal.timeout(8_000), redirect: "error" });
    return true;
  }
  if (m.Type !== "Notification") return true;
  const e = JSON.parse(m.Message) as { eventType?: string; notificationType?: string; mail?: { messageId?: string }; bounce?: { bounceType: string; bouncedRecipients: { emailAddress: string }[] }; complaint?: { complainedRecipients: { emailAddress: string }[] } };
  const kind = e.eventType ?? e.notificationType;
  const list = kind === "Bounce" && e.bounce?.bounceType === "Permanent" ? e.bounce.bouncedRecipients : kind === "Complaint" ? (e.complaint?.complainedRecipients ?? []) : [];
  await db.emailSuppression.createMany({ data: list.map((r) => ({ address: r.emailAddress.toLowerCase(), reason: kind!.toUpperCase() })), skipDuplicates: true });
  if (list.length && e.mail?.messageId) await db.emailMessage.updateMany({ where: { providerId: e.mail.messageId }, data: { status: kind === "Bounce" ? "BOUNCED" : "COMPLAINED" } });
  return true;
}
export async function removeSuppression(actor: Actor, address: string) {
  requirePermission(actor, "integrations.manage");
  const { count } = await db.emailSuppression.deleteMany({ where: { address: address.trim().toLowerCase() } });
  if (!count) throw notFound("Suppressed address");
  await audit(db, actor, "email.suppression_removed", "EmailSuppression", null);
}
