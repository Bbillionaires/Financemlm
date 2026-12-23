import "server-only";
import { env } from "./env";
/** The visitor's address as reported by our own edge. A header the visitor can set would defeat rate limits. */
export function trustedIp(h: Headers): string {
  const named = env().CLIENT_IP_HEADER;
  if (named) return h.get(named)?.trim() || "unknown";
  return h.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";
}
