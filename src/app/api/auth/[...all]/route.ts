import { trustedIp } from "@/lib/ip";
import { auth } from "@/server/auth";

/** Only the links in our emails arrive here. Everything else goes through server actions, which add our own checks. */
const ALLOWED = /^\/api\/auth\/(verify-email|reset-password\/[\w-]+)$/;
export function GET(req: Request) {
  if (!ALLOWED.test(new URL(req.url).pathname)) return new Response(null, { status: 404 });
  const headers = new Headers(req.headers);
  headers.set("x-client-ip", trustedIp(req.headers));
  return auth().handler(new Request(req.url, { headers }));
}
