import "server-only";
import { db } from "@/lib/db";
import { sign } from "@/lib/crypto";
import { AppError } from "@/lib/errors";

/** Fixed window, stored in PostgreSQL so that it holds across instances. The subject is stored hashed. */
export async function rateLimit(action: string, subject: string, limit: number, windowSeconds: number) {
  const now = Date.now();
  const window = Math.floor(now / (windowSeconds * 1000));
  const key = `app:${action}:${sign("rate", subject).slice(0, 24)}:${window}`;
  const rows = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimit" ("id", "key", "count", "lastRequest") VALUES (gen_random_uuid(), ${key}, 1, ${BigInt(now)})
    ON CONFLICT ("key") DO UPDATE SET "count" = "RateLimit"."count" + 1, "lastRequest" = ${BigInt(now)}
    RETURNING "count"`;
  if (rows[0]!.count > limit) throw new AppError("Too many attempts. Please wait a few minutes and try again.", "RATE_LIMITED", 429);
}
