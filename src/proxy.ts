import { NextResponse, type NextRequest } from "next/server";
import { env, isDevLike } from "@/lib/env";
import { trustedIp } from "@/lib/ip";
import { REF_COOKIE, sealReferral } from "@/server/attribution";
import { getStorefront } from "@/server/members";

const uploadHosts = () => {
  const e = env();
  if (e.STORAGE_PROVIDER !== "s3") return "";
  if (e.S3_ENDPOINT) {
    const { protocol, host } = new URL(e.S3_ENDPOINT);
    return e.S3_PATH_STYLE ? `${protocol}//${host}` : [e.S3_BUCKET, e.S3_RESTRICTED_BUCKET].map((b) => `${protocol}//${b}.${host}`).join(" ");
  }
  return [e.S3_BUCKET, e.S3_RESTRICTED_BUCKET].map((b) => `https://${b}.s3.${e.S3_REGION}.amazonaws.com`).join(" ");
};

export async function proxy(req: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const turnstile = "https://challenges.cloudflare.com";
  const csp = [
    "default-src 'self'", `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'",
    `connect-src 'self' ${uploadHosts()}`.trim(), `frame-src ${turnstile}`, "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'", ...(isDevLike() ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
  const headers = new Headers(req.headers);
  headers.set("content-security-policy", csp);
  headers.set("x-nonce", nonce);
  headers.set("x-client-ip", trustedIp(req.headers));
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("content-security-policy", csp);
  if (env().APP_ENV !== "production") res.headers.set("x-robots-tag", "noindex, nofollow");

  // Last touch wins, but a mistyped or suspended member address never replaces a real referral.
  const slug = /^\/m\/([a-z0-9-]{3,40})$/.exec(req.nextUrl.pathname)?.[1];
  if (slug && req.method === "GET" && (await getStorefront(slug))) {
    res.cookies.set(REF_COOKIE, sealReferral(slug), { httpOnly: true, sameSite: "lax", secure: env().APP_URL.startsWith("https://"), path: "/", maxAge: 365 * 86_400 });
  }
  return res;
}
export const config = { matcher: [{ source: "/((?!api/|_next/static|_next/image|favicon.ico|icon.svg).*)" }] };
