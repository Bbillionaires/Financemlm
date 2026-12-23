import "dotenv/config";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { reconcileSubscriptions } from "@/server/billing/service";
import { runRetention } from "@/server/documents/service";
import { drainOutbox } from "@/server/outbox";

const log = (event: string, detail: Record<string, unknown> = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), service: "worker", event, ...detail }));
const failed = (task: string, e: unknown) => log("task_failed", { task, name: e instanceof Error ? e.name : "unknown", code: (e as { code?: string })?.code ?? null });
let stopping = false;
const pause = (ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); wake = () => { clearTimeout(t); r(); }; });
let wake = () => {};

/** Runs until stopped, and never overlaps itself. All tasks are safe to run twice or on several workers. */
async function every(task: string, ms: number, fn: () => Promise<unknown>) {
  while (!stopping) {
    try { await fn(); } catch (e) { failed(task, e); }
    for (let left = ms; left > 0 && !stopping; left -= 1000) await new Promise((r) => setTimeout(r, Math.min(left, 1000)));
  }
}
async function jobs() {
  while (!stopping) {
    let n = 0;
    try { n = await drainOutbox(50); } catch (e) { failed("outbox", e); }
    if (!n) await pause(2000);
  }
}
async function main() {
  // The message names the settings that are wrong and never their values.
  try { env(); } catch (e) { console.error((e as Error).message); process.exit(1); }
  log("started", { mode: env().APP_MODE });
  for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, () => { log("stopping"); stopping = true; wake(); });
  await Promise.all([jobs(), every("subscriptions", 15 * 60_000, () => reconcileSubscriptions()), every("retention", 60 * 60_000, () => runRetention())]);
  await db.$disconnect();
  log("stopped");
}
main().then(() => process.exit(0), (e) => { failed("startup", e); process.exit(1); });
