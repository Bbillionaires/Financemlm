import "server-only";
import { AppError, forbidden } from "@/lib/errors";
import { env } from "@/lib/env";
import { publicError } from "./action";

/** Shared handling for route handlers: known errors become their status, anything else is logged without details. */
export async function respond(fn: () => Promise<Response>): Promise<Response> {
  try { return await fn(); } catch (e) {
    return new Response(publicError(e).error, { status: e instanceof AppError ? e.status : 500, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
}
export function sameOrigin(req: Request) {
  if (req.headers.get("origin") !== new URL(env().APP_URL).origin) throw forbidden("This request came from another site.");
}
export const download = (f: { name: string; data: Uint8Array | string }) => new Response(typeof f.data === "string" ? f.data : new Uint8Array(f.data), {
  headers: { "content-type": f.name.endsWith(".csv") ? "text/csv; charset=utf-8" : f.name.endsWith(".json") ? "application/json" : "application/octet-stream", "content-disposition": `attachment; filename="${f.name}"`, "cache-control": "private, no-store" },
});
/** Webhook bodies must be read as raw text for the signature, with a size limit. */
export async function rawBody(req: Request, max = 512 * 1024): Promise<string | null> {
  if (Number(req.headers.get("content-length") ?? 0) > max) return null;
  const t = await req.text();
  return t.length > max ? null : t;
}
