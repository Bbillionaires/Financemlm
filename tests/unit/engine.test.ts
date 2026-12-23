import { describe, expect, it } from "vitest";
import { sum } from "@/lib/money";
import { calculate, simulateSubscriptionReferral, type CalculationInput, type PlanTerms, type Rule } from "@/server/compensation/engine";

const rule = (kind: string, tier: string, level: number, rateBps: number, x: Partial<Rule> = {}): Rule => ({ kind, tier, level, rateBps, fixedCents: 0n, capCents: null, productId: null, ...x });
const plan = (basis: PlanTerms["overrideBasis"], basic = 2000, over: Partial<PlanTerms> = {}): PlanTerms => ({
  overrideBasis: basis, maxDepth: 1, minRetentionBps: 2000, reserveBps: 0,
  rules: [rule("DIRECT", "BASIC", 0, basic), rule("DIRECT", "PROFESSIONAL", 0, 3500), rule("DIRECT", "AGENCY", 0, 5000), rule("OVERRIDE", "BASIC", 1, 25), rule("OVERRIDE", "PROFESSIONAL", 1, 75), rule("OVERRIDE", "AGENCY", 1, 150), rule("SUBSCRIPTION_REFERRAL", "AGENCY", 1, 0, { fixedCents: 2000n })], ...over,
});
const run = (p: PlanTerms, tiers: string[], collected: bigint, x: Partial<CalculationInput> = {}) =>
  calculate({ plan: p, productId: "p", compensationAllowed: true, collectedCents: collected, principalCents: 100_000_00n, participants: tiers.map((tier, level) => ({ memberId: `m${level}`, level, tier })), ...x });
const amounts = (r: ReturnType<typeof run>) => r.lines.map((l) => l.amountCents);

describe("section 5 worked examples: $100,000 funded, $10,000 collected", () => {
  it.each([["AGENCY", 5_000_00n], ["PROFESSIONAL", 3_500_00n], ["BASIC", 2_000_00n]])("%s direct share", (tier, v) => expect(amounts(run(plan("COLLECTED_FEE"), [tier], 10_000_00n))).toEqual([v]));
  it("Basic at the 25% alternative is $2,500", () => expect(amounts(run(plan("COLLECTED_FEE", 2500), ["BASIC"], 10_000_00n))).toEqual([2_500_00n]));
  it.each([["AGENCY", 1_500_00n], ["PROFESSIONAL", 750_00n], ["BASIC", 250_00n]])("%s sponsor on funded principal", (tier, v) => expect(amounts(run(plan("FUNDED_PRINCIPAL"), ["BASIC", tier], 10_000_00n))[1]).toBe(v));
  it.each([["AGENCY", 150_00n], ["PROFESSIONAL", 75_00n], ["BASIC", 25_00n]])("%s sponsor on collected fee", (tier, v) => expect(amounts(run(plan("COLLECTED_FEE"), ["BASIC", tier], 10_000_00n))[1]).toBe(v));
  it("rejects the $3,000 fee case where a principal override would consume the company's share", () => {
    const r = run(plan("FUNDED_PRINCIPAL"), ["AGENCY", "AGENCY"], 3_000_00n);
    expect(r).toMatchObject({ ok: false, code: "MARGIN", totals: { obligationsCents: 3_000_00n, retainedCents: 0n } });
    expect(amounts(r)).toEqual([1_500_00n, 1_500_00n]);
    expect(run(plan("COLLECTED_FEE"), ["AGENCY", "AGENCY"], 3_000_00n).ok).toBe(true);
  });
});

describe("limits", () => {
  it("allows exactly the limit and rejects one cent more", () => {
    const p = plan("COLLECTED_FEE", 2000, { rules: [rule("DIRECT", "X", 0, 8000)] });
    expect(run(p, ["X"], 100_00n).ok).toBe(true);
    expect(run({ ...p, rules: [rule("DIRECT", "X", 0, 8000, { fixedCents: 1n })] }, ["X"], 100_00n).ok).toBe(false);
    expect(run({ ...p, reserveBps: 1 }, ["X"], 100_00n).ok).toBe(false);
  });
  it("applies caps, product-specific rules and depth", () => {
    const p = plan("COLLECTED_FEE", 2000, { rules: [rule("DIRECT", "X", 0, 5000, { capCents: 10_00n }), rule("DIRECT", "X", 0, 1000, { productId: "special" }), rule("OVERRIDE", "X", 1, 100), rule("OVERRIDE", "X", 2, 100)] });
    expect(run(p, ["X", "X", "X"], 100_00n).lines).toMatchObject([{ amountCents: 10_00n, capped: true }, { level: 1, amountCents: 1_00n }]);
    expect(amounts(run({ ...p, maxDepth: 2 }, ["X", "X", "X", "X"], 100_00n))).toHaveLength(3);
    expect(amounts(run(p, ["X"], 100_00n, { productId: "special" }))).toEqual([10_00n]);
  });
  it("blocks prohibited products and unknown tiers", () => {
    expect(run(plan("COLLECTED_FEE"), ["AGENCY"], 1n, { compensationAllowed: false })).toMatchObject({ ok: false, code: "PROHIBITED_PRODUCT", lines: [] });
    expect(run(plan("COLLECTED_FEE", 2000, { rules: [rule("PROHIBIT", "*", 0, 0, { productId: "p" })] }), ["AGENCY"], 1n)).toMatchObject({ code: "PROHIBITED_PRODUCT" });
    expect(run(plan("COLLECTED_FEE"), ["MYSTERY"], 100n)).toMatchObject({ code: "NO_RULE" });
  });
  it("owes nothing until cash is collected, on any basis", () => {
    for (const c of [0n, -5n]) expect(sum(amounts(run(plan("FUNDED_PRINCIPAL"), ["AGENCY", "AGENCY"], c)))).toBe(0n);
  });
  it("never promises more than the limit across many random inputs", () => {
    let seed = 7; const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const tiers = ["BASIC", "PROFESSIONAL", "AGENCY"];
    for (let i = 0; i < 3000; i++) {
      const collected = BigInt(next(5_000_000));
      const r = run(plan(i % 2 ? "FUNDED_PRINCIPAL" : "COLLECTED_FEE"), [tiers[next(3)]!, tiers[next(3)]!], collected, { principalCents: BigInt(next(100_000_000)) });
      if (r.ok) { expect(sum(amounts(r))).toBeLessThanOrEqual(r.totals.limitCents); expect(r.totals.retainedCents + sum(amounts(r))).toBe(collected); }
    }
  });
  it("prices the recruit scenario for illustration only", () => expect(simulateSubscriptionReferral(plan("COLLECTED_FEE").rules, "AGENCY", 3)).toBe(60_00n));
});
