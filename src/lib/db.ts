import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "@/generated/prisma/client";
import { env } from "./env";

const holder = globalThis as unknown as { prisma?: PrismaClient };

function create() {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: env().DATABASE_URL, max: 10 }) });
}

/** Lazy so that `next build` can import modules without a database. */
export const db = new Proxy({} as PrismaClient, {
  get(_t, prop) {
    const client = (holder.prisma ??= create());
    const value = Reflect.get(client, prop);
    return typeof value === "function" ? value.bind(client) : value;
  },
});

export type Tx = Prisma.TransactionClient;

const isRetryable = (e: unknown) => {
  const text = `${(e as { code?: string })?.code ?? ""} ${e instanceof Error ? e.message : ""}`;
  return /P2034|40001|40P01|could not serialize|deadlock detected|TransactionWriteConflict/.test(text);
};

/** Serializable transaction with bounded retries. Used for everything that moves money or state machines. */
export async function serializable<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction(fn, { isolationLevel: "Serializable", timeout: 20_000, maxWait: 10_000 });
    } catch (e) {
      if (attempt >= 6 || !isRetryable(e)) throw e;
      await new Promise((r) => setTimeout(r, 15 * 2 ** attempt * Math.random()));
    }
  }
}

type Sequence = "member" | "client" | "application" | "submission" | "payout_batch" | "ticket";
const PREFIX: Record<Sequence, string> = {
  member: "MEM", client: "CLI", application: "APP", submission: "SUB", payout_batch: "PAY", ticket: "TKT",
};

export async function nextNumber(tx: Tx, seq: Sequence): Promise<string> {
  const rows = await tx.$queryRawUnsafe<{ n: bigint }[]>(`SELECT nextval('${seq}_number_seq') AS n`);
  return `${PREFIX[seq]}-${String(rows[0]!.n).padStart(6, "0")}`;
}

export const isUniqueViolation = (e: unknown) => {
  const err = e as { code?: string; message?: string };
  return err?.code === "P2002" || /23505|23P01|unique constraint|exclusion constraint/i.test(err?.message ?? "");
};
