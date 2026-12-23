import "server-only";
import { after } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { db, type Tx } from "@/lib/db";

export type JobPayloads = {
  "email.send": { to: string; template: string; vars: Record<string, string> };
  "document.scan": { versionId: string };
  "storage.delete": { key: string };
  "partner.submit": { submissionId: string };
  "request.remind": { requestId: string };
};
export type JobKind = keyof JobPayloads;

/** Must be called inside the transaction whose effect it belongs to, so the job exists if and only if the change does. */
export async function enqueue<K extends JobKind>(
  tx: Tx, kind: K, idempotencyKey: string, payload: JobPayloads[K], runAt?: Date,
) {
  await tx.outboxJob.createMany({
    data: [{ kind, idempotencyKey, payload: payload as Prisma.InputJsonObject, ...(runAt ? { runAt } : {}) }],
    skipDuplicates: true,
  });
}

const redact = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]").replace(/https?:\/\/\S+/g, "[url]").slice(0, 300);

type Handler = (payload: never, attempt: number) => Promise<void>;

/** Claims with SKIP LOCKED, so any number of workers can run. Abandoned claims are retried after five minutes. */
export async function drainOutbox(max = 20): Promise<number> {
  const { handlers } = await import("./jobs");
  let done = 0;
  while (done < max) {
    const claimed = await db.$queryRaw<{ id: string; kind: JobKind; payload: unknown; attempts: number; maxAttempts: number }[]>`
      UPDATE "OutboxJob" SET "status" = 'RUNNING', "lockedAt" = now(), "attempts" = "attempts" + 1
      WHERE "id" = (
        SELECT "id" FROM "OutboxJob"
        WHERE ("status" = 'PENDING' AND "runAt" <= now()) OR ("status" = 'RUNNING' AND "lockedAt" < now() - interval '5 minutes')
        ORDER BY "runAt" LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING "id", "kind", "payload", "attempts", "maxAttempts"`;
    const job = claimed[0];
    if (!job) break;
    done++;
    try {
      const handler = handlers[job.kind] as Handler | undefined;
      if (!handler) throw new Error(`no handler for ${job.kind}`);
      await handler(job.payload as never, job.attempts);
      // Payloads can hold one-time links, so they are cleared once delivered.
      await db.outboxJob.update({ where: { id: job.id }, data: { status: "DONE", finishedAt: new Date(), payload: {}, lastError: null } });
    } catch (e) {
      const dead = job.attempts >= job.maxAttempts;
      const delay = Math.min(3600, 5 * 2 ** job.attempts) * (0.8 + Math.random() * 0.4);
      await db.outboxJob.update({
        where: { id: job.id },
        data: { status: dead ? "DEAD" : "PENDING", lastError: redact(e), lockedAt: null, runAt: new Date(Date.now() + delay * 1000) },
      });
    }
  }
  return done;
}

/** Runs jobs promptly after the response. The worker process remains responsible for retries. */
export function kickOutbox() {
  try {
    after(async () => { await drainOutbox(5).catch(() => undefined); });
  } catch {
    // Outside a request (tests, scripts): the worker or the caller drains explicitly.
  }
}
