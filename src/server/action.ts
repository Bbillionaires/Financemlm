import "server-only";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { parseCents, parsePercent } from "@/lib/money";
import type { ActionState } from "@/lib/action-state";
import type { Actor } from "./actor";
import { rateLimit } from "./rate-limit";
import { currentActor } from "./session";

/** Typed, validated access to submitted fields. Nothing outside the fields an action names is ever read. */
export class Fields {
  constructor(private readonly data: FormData) {}
  private raw(name: string) { const v = this.data.get(name); return typeof v === "string" ? v.trim() : ""; }
  private check<T>(name: string, schema: z.ZodType<T>, value: unknown, message: string): T {
    const r = schema.safeParse(value);
    if (!r.success) throw new FieldError(name, message);
    return r.data;
  }
  str(name: string, max = 4000) { return this.check(name, z.string().min(1).max(max), this.raw(name), this.raw(name) ? `Use at most ${max} characters.` : "This is required."); }
  opt(name: string, max = 4000) { return this.check(name, z.string().max(max), this.raw(name), `Use at most ${max} characters.`) || undefined; }
  id(name: string) { return this.check(name, z.uuid(), this.raw(name), "Choose an option."); }
  optId(name: string) { return this.raw(name) ? this.id(name) : undefined; }
  email(name = "email") { return this.check(name, z.email().max(254), this.raw(name).toLowerCase(), "Enter a valid email address."); }
  oneOf<const T extends string>(name: string, values: readonly T[]) { return this.check(name, z.enum(values as readonly [T, ...T[]]), this.raw(name), "Choose an option.") as T; }
  state(name = "state") { return this.check(name, z.string().regex(/^[A-Z]{2}$/), this.raw(name).toUpperCase(), "Choose a state."); }
  int(name: string, min = 0, max = 1_000_000) { return this.check(name, z.coerce.number().int().min(min).max(max), this.raw(name) || undefined, `Enter a whole number from ${min} to ${max}.`); }
  bool(name: string) { return ["on", "true", "yes"].includes(this.raw(name)); }
  cents(name: string) { const c = parseCents(this.raw(name)); if (c === null || c < 0n) throw new FieldError(name, "Enter a dollar amount."); return c; }
  optCents(name: string) { return this.raw(name) ? this.cents(name) : null; }
  bps(name: string) { const b = parsePercent(this.raw(name)); if (b === null || b < 0 || b > 10_000) throw new FieldError(name, "Enter a percentage from 0 to 100."); return b; }
  date(name: string) { return this.check(name, z.iso.date().transform((d) => new Date(`${d}T00:00:00Z`)), this.raw(name), "Enter a date."); }
  optDate(name: string) { return this.raw(name) ? this.date(name) : undefined; }
  all(name: string) { return this.data.getAll(name).filter((v): v is string => typeof v === "string").map((v) => v.trim()); }
  file(name: string) { const v = this.data.get(name); if (!(v instanceof File) || !v.size) throw new FieldError(name, "Choose a file."); return v; }
  /** Password text is never trimmed. */
  secret(name: string) { const v = this.data.get(name); return this.check(name, z.string().min(1).max(128), typeof v === "string" ? v : "", "This is required."); }
  json(name: string): unknown { try { return JSON.parse(this.raw(name)); } catch { throw new FieldError(name, "This is not valid JSON."); } }
  /** For answers to a stored form, which are validated against that form's own definition. */
  record() { return Object.fromEntries([...this.data.entries()].filter((e): e is [string, string] => typeof e[1] === "string")); }
}
export class FieldError extends AppError {
  constructor(readonly field: string, message: string) { super(message, "INVALID_FIELD"); }
}

type Result = string | void | Omit<ActionState, "at">;
export type { ActionState };

async function run(fn: () => Promise<Result>): Promise<ActionState> {
  const at = Date.now();
  try {
    const r = await fn();
    if (typeof r === "object") { if (!r.error && !r.fields) revalidatePath("/", "layout"); return { ...r, at }; }
    revalidatePath("/", "layout");
    return { ok: r ?? "Saved.", at };
  } catch (e) {
    unstable_rethrow(e);
    return { ...publicError(e), at };
  }
}
export function publicError(e: unknown): { error: string; fields?: Record<string, string> } {
  if (e instanceof FieldError) return { error: "Please check the highlighted answer.", fields: { [e.field]: e.message } };
  if (e instanceof AppError) return { error: e.message };
  const ref = randomUUID().slice(0, 8);
  // Database messages can quote field values, so only the error class and code are logged.
  console.error(JSON.stringify({ level: "error", ref, name: e instanceof Error ? e.name : "unknown", code: (e as { code?: string })?.code ?? null, at: e instanceof Error ? e.stack?.split("\n").find((l) => l.includes("src/") || l.includes("server/"))?.trim() : null }));
  return { error: `Something went wrong on our side. Nothing was changed. Reference ${ref}.` };
}

/** Signed-in action. The actor always comes from the session; the called service checks what they may do. */
export const action = (fn: (actor: Actor, f: Fields) => Promise<Result>) => async (_prev: ActionState | null, data: FormData): Promise<ActionState> =>
  run(async () => {
    const actor = await currentActor();
    await rateLimit("action", actor.userId, 120, 60);
    return fn(actor, new Fields(data));
  });
export const publicAction = (fn: (f: Fields) => Promise<Result>) => async (_prev: ActionState | null, data: FormData): Promise<ActionState> => run(() => fn(new Fields(data)));
