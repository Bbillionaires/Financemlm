import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "./env";

export const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** `scope` separates uses so that a signature for one purpose can never be replayed for another. */
export const sign = (scope: string, value: string) =>
  createHmac("sha256", env().SIGNING_SECRET).update(`${scope}\n${value}`).digest("base64url");

export const verifySignature = (scope: string, value: string, signature: string) =>
  safeEqual(sign(scope, value), signature);

/** Signed, self-contained, expiring value. Readable by the holder, so never put secrets in it. */
export function sealToken(scope: string, data: object, ttlSeconds: number): string {
  const body = Buffer.from(JSON.stringify({ d: data, e: Math.floor(Date.now() / 1000) + ttlSeconds })).toString("base64url");
  return `${body}.${sign(scope, body)}`;
}

export function openToken<T>(scope: string, token: string | undefined | null): T | null {
  const [body, sig, extra] = (token ?? "").split(".");
  if (!body || !sig || extra !== undefined || !verifySignature(scope, body, sig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString()) as { d: T; e: number };
    return parsed.e > Date.now() / 1000 ? parsed.d : null;
  } catch {
    return null;
  }
}

/** Keyed so that stored hashes of IP addresses cannot be reversed by enumeration. */
export const hashIp = (ip: string | null | undefined) => (ip ? sign("ip", ip).slice(0, 32) : null);
