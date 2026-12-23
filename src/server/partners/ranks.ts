import "server-only";
import type { Tx } from "@/lib/db";
import { sum } from "@/lib/money";

/** Rank from funded volume by outside customers over twelve months. Independent of subscriptions and recruiting. */
export async function refreshProductionRank(tx: Tx, memberId: string) {
  const plan = await tx.compensationPlanVersion.findFirst({ where: { plan: { code: "PRODUCTION_RANK" }, status: { not: "RETIRED" } }, orderBy: { version: "desc" } });
  const thresholds = (plan?.rankThresholds ?? []) as { rank: string; volumeCents: number }[];
  if (!thresholds.length) return;
  const since = new Date(Date.now() - 365 * 86_400_000);
  const rows = await tx.funding.findMany({ where: { fundedOn: { gte: since }, submission: { application: { attributedMemberId: memberId } } }, select: { fundedCents: true } });
  const volume = sum(rows.map((r) => r.fundedCents));
  const rank = [...thresholds].sort((a, b) => b.volumeCents - a.volumeCents).find((t) => volume >= BigInt(t.volumeCents))?.rank;
  if (rank) await tx.member.update({ where: { id: memberId }, data: { productionRank: rank } });
}
