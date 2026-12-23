import { bpsOf, sum } from "@/lib/money";

/** Pure commission math. No database, clock or environment access, so every result can be reproduced from its inputs. */

export type Rule = { kind: string; tier: string; level: number; rateBps: number; fixedCents: bigint; capCents: bigint | null; productId: string | null };
export type PlanTerms = { overrideBasis: "COLLECTED_FEE" | "FUNDED_PRINCIPAL"; maxDepth: number; minRetentionBps: number; reserveBps: number; rules: Rule[] };
export type Participant = { memberId: string; level: number; tier: string };

export type CalculationInput = {
  plan: PlanTerms; productId: string; compensationAllowed: boolean;
  /** Fee actually collected and cleared to date for this funding, net of refunds. */
  collectedCents: bigint;
  principalCents: bigint;
  /** Level 0 is the direct member; 1 and up are sponsors, nearest first. */
  participants: Participant[];
};
export type Line = { memberId: string; kind: "DIRECT" | "OVERRIDE"; level: number; tier: string; basis: string; basisCents: bigint; rateBps: number; fixedCents: bigint; capped: boolean; amountCents: bigint };
export type Totals = { collectedCents: bigint; reserveCents: bigint; minRetentionCents: bigint; limitCents: bigint; obligationsCents: bigint; retainedCents: bigint };
export type CalculationResult =
  | { ok: true; lines: Line[]; totals: Totals }
  | { ok: false; code: "PROHIBITED_PRODUCT" | "NO_RULE" | "MARGIN"; message: string; lines: Line[]; totals: Totals };

/** A product-specific rule beats the general one for the same tier and level. */
function findRule(rules: Rule[], kind: string, tier: string, level: number, productId: string) {
  const matches = rules.filter((r) => r.kind === kind && r.tier === tier && r.level === level);
  return matches.find((r) => r.productId === productId) ?? matches.find((r) => r.productId === null);
}

/**
 * The tier that sets one person's rate, from facts frozen at submission. In a combined plan the direct member gets
 * whichever is higher, their software plan's rate or the rate their results earned. Sponsors use their plan only.
 */
export function tierFor(source: string, rules: Rule[], productId: string, m: { level: number; subscriptionTier: string; productionRank: string }): string {
  if (source === "PRODUCTION_RANK") return m.productionRank;
  if (source !== "COMBINED" || m.level > 0) return m.subscriptionTier;
  const rate = (tier: string) => findRule(rules, "DIRECT", tier, 0, productId)?.rateBps ?? -1;
  return rate(m.productionRank) > rate(m.subscriptionTier) ? m.productionRank : m.subscriptionTier;
}

export function calculate(input: CalculationInput): CalculationResult {
  const { plan, productId } = input;
  const collected = input.collectedCents > 0n ? input.collectedCents : 0n;
  const reserveCents = bpsOf(collected, plan.reserveBps);
  const minRetentionCents = bpsOf(collected, plan.minRetentionBps);
  const limitCents = collected - reserveCents - minRetentionCents;
  const totals = (lines: Line[]): Totals => {
    const obligationsCents = sum(lines.map((l) => l.amountCents));
    return { collectedCents: collected, reserveCents, minRetentionCents, limitCents, obligationsCents, retainedCents: collected - obligationsCents };
  };

  const prohibited = !input.compensationAllowed || plan.rules.some((r) => r.kind === "PROHIBIT" && r.productId === productId);
  if (prohibited) return { ok: false, code: "PROHIBITED_PRODUCT", message: "Referral compensation is not permitted for this product.", lines: [], totals: totals([]) };

  const lines: Line[] = [];
  for (const p of [...input.participants].sort((a, b) => a.level - b.level)) {
    if (p.level > plan.maxDepth) continue;
    const kind = p.level === 0 ? "DIRECT" : "OVERRIDE";
    const rule = findRule(plan.rules, kind, p.tier, p.level, productId);
    if (!rule) {
      if (kind === "DIRECT") return { ok: false, code: "NO_RULE", message: `The plan has no direct rate for tier ${p.tier}.`, lines: [], totals: totals([]) };
      continue;
    }
    const principalBasis = kind === "OVERRIDE" && plan.overrideBasis === "FUNDED_PRINCIPAL";
    // Nothing is owed on any basis until the company has actually collected a fee.
    const basisCents = collected === 0n ? 0n : principalBasis ? input.principalCents : collected;
    let amountCents = basisCents === 0n ? 0n : bpsOf(basisCents, rule.rateBps) + rule.fixedCents;
    const capped = rule.capCents !== null && amountCents > rule.capCents;
    if (capped) amountCents = rule.capCents!;
    lines.push({ memberId: p.memberId, kind, level: p.level, tier: p.tier, basis: principalBasis ? "FUNDED_PRINCIPAL" : "COLLECTED_FEE", basisCents, rateBps: rule.rateBps, fixedCents: rule.fixedCents, capped, amountCents });
  }

  const t = totals(lines);
  if (t.obligationsCents > t.limitCents) {
    return { ok: false, code: "MARGIN", message: "Obligations exceed the fee left after the reserve and minimum retention. Nothing was prorated.", lines, totals: t };
  }
  return { ok: true, lines, totals: t };
}

/** Owner-proposed recruit payments. For the simulator only: nothing in the system can post this amount. */
export function simulateSubscriptionReferral(rules: Rule[], sponsorTier: string, payingRecruits: number): bigint {
  const rule = rules.find((r) => r.kind === "SUBSCRIPTION_REFERRAL" && r.tier === sponsorTier);
  return (rule?.fixedCents ?? 0n) * BigInt(Math.max(0, Math.trunc(payingRecruits)));
}
