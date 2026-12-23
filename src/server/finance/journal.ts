import "server-only";
import type { LedgerBook } from "@/generated/prisma/enums";
import type { Tx } from "@/lib/db";

export type Account = "CASH" | "PARTNER_REVENUE" | "COMMISSION_EXPENSE" | "COMMISSION_PAYABLE" | "SUBSCRIPTION_REVENUE";
type Posting = { book: LedgerBook; key: string; description: string; refType: string; refId: string; mode: string; reversalOfId?: string };

/**
 * One balanced entry: debit one account, credit the other. A negative amount swaps the sides, so refunds post as real
 * entries. Returns null when the idempotency key was already used.
 */
export async function post(tx: Tx, p: Posting, debit: { account: Account; memberId?: string }, credit: { account: Account; memberId?: string }, amountCents: bigint) {
  if (amountCents === 0n) return null;
  if (await tx.journalEntry.findUnique({ where: { idempotencyKey: p.key }, select: { id: true } })) return null;
  const [d, c] = amountCents > 0n ? [debit, credit] : [credit, debit];
  const amount = amountCents > 0n ? amountCents : -amountCents;
  const { key, ...rest } = p;
  return tx.journalEntry.create({
    data: { ...rest, idempotencyKey: key, lines: { create: [{ ...d, debitCents: amount }, { ...c, creditCents: amount }] } },
  });
}

/** Mirror image of an existing entry. Each entry can be reversed once (unique reversalOfId). */
export async function reverse(tx: Tx, key: string, reversalKey: string, description: string) {
  const original = await tx.journalEntry.findUniqueOrThrow({ where: { idempotencyKey: key }, include: { lines: true, reversedBy: { select: { id: true } } } });
  if (original.reversedBy) return null;
  return tx.journalEntry.create({
    data: {
      book: original.book, idempotencyKey: reversalKey, description, refType: original.refType, refId: original.refId, mode: original.mode, reversalOfId: original.id,
      lines: { create: original.lines.map((l) => ({ account: l.account, memberId: l.memberId, debitCents: l.creditCents, creditCents: l.debitCents })) },
    },
  });
}

/** Credit balance of commission payable: what the company owes the member. */
export async function payableBalance(tx: Tx, memberId: string): Promise<bigint> {
  const r = await tx.journalLine.aggregate({ where: { account: "COMMISSION_PAYABLE", memberId }, _sum: { debitCents: true, creditCents: true } });
  return (r._sum.creditCents ?? 0n) - (r._sum.debitCents ?? 0n);
}
