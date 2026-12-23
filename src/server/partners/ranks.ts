import "server-only";
import type { Tx } from "@/lib/db";
import { sum } from "@/lib/money";

export type Threshold = { rank: string; volumeCents: number };
export const thresholdsOf = (v: { rankThresholds: unknown } | null) => ((v?.rankThresholds ?? []) as Threshold[]).toSorted((a, b) => a.volumeCents - b.volumeCents);

/** Levels come from the plan in use, or from the production-rank draft when that plan has none. */
async function currentThresholds(tx: Tx) {
  const active = await tx.compensationPlanVersion.findFirst({ where: { status: { in: ["SANDBOX_ACTIVE", "APPROVED"] } }, orderBy: { createdAt: "desc" } });
  const own = thresholdsOf(active);
  return own.length ? own : thresholdsOf(await tx.compensationPlanVersion.findFirst({ where: { plan: { code: "PRODUCTION_RANK" }, status: { not: "RETIRED" } }, orderBy: { version: "desc" } }));
}

/** Funded by outside customers over twelve months. Independent of subscriptions and recruiting. */
export async function fundedVolume(tx: Tx, memberId: string): Promise<bigint> {
  const since = new Date(Date.now() - 365 * 86_400_000);
  const rows = await tx.funding.findMany({ where: { fundedOn: { gte: since }, submission: { application: { attributedMemberId: memberId } } }, select: { fundedCents: true } });
  return sum(rows.map((r) => r.fundedCents));
}

export async function refreshProductionRank(tx: Tx, memberId: string): Promise<string | undefined> {
  const thresholds = await currentThresholds(tx);
  if (!thresholds.length) return;
  const volume = await fundedVolume(tx, memberId);
  const rank = thresholds.findLast((t) => volume >= BigInt(t.volumeCents))?.rank;
  if (rank) await tx.member.update({ where: { id: memberId }, data: { productionRank: rank } });
  return rank;
}
