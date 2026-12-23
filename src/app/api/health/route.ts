import { db } from "@/lib/db";
/** For the platform's health check. Says nothing about versions or configuration. */
export async function GET() {
  try { await db.$queryRaw`SELECT 1`; return Response.json({ status: "ok" }, { headers: { "cache-control": "no-store" } }); } catch { return Response.json({ status: "unavailable" }, { status: 503 }); }
}
