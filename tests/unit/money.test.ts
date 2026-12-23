import { describe, expect, it } from "vitest";
import { bpsOf, centsToDecimal, formatBps, formatCents, parseCents, parsePercent } from "@/lib/money";

describe("money", () => {
  it("applies basis points with half-away-from-zero rounding, symmetrically", () => {
    expect(bpsOf(1_000_000n, 3500)).toBe(350_000n);
    expect(bpsOf(1n, 5000)).toBe(1n);
    expect(bpsOf(-1n, 5000)).toBe(-1n);
    expect(bpsOf(333n, 25)).toBe(1n);
    for (const c of [1n, 7n, 99n, 12_345_679n]) for (const r of [1, 25, 75, 150, 3333]) expect(bpsOf(-c, r)).toBe(-bpsOf(c, r));
  });
  it("stays exact beyond the safe integer range", () => expect(bpsOf(90_071_992_547_409_930n, 1000)).toBe(9_007_199_254_740_993n));
  it("rejects invalid rates", () => { for (const r of [-1, 10_001, 0.5, NaN]) expect(() => bpsOf(100n, r)).toThrow(); });
  it.each([["1,234.5", 123450n], ["$0.07", 7n], ["-12", -1200n], ["(12.00)", -1200n], ["1.234", null], ["", null], ["1e5", null], ["abc", null]])("parses %s", (s, v) => expect(parseCents(s)).toBe(v));
  it("formats", () => {
    expect(formatCents(-123456789n)).toBe("-$1,234,567.89");
    expect(formatCents(500000n, { whole: true })).toBe("$5,000");
    expect(centsToDecimal(-5n)).toBe("-0.05");
    expect(formatBps(75)).toBe("0.75%");
    expect(formatBps(3500)).toBe("35%");
    expect(formatBps(0)).toBe("0%");
    expect(formatBps(1000)).toBe("10%");
  });
  it.each([["0.75", 75], ["35", 3500], ["100", 10000], ["100.01", null], ["1.234", null]])("percent %s", (s, v) => expect(parsePercent(s)).toBe(v));
});
