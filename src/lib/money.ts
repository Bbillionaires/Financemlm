/** All money is integer cents in bigint. Rates are integer basis points. No floating point. */

const BPS = 10_000n;

/** Round half away from zero. Deterministic for negative adjustments as well as positive receipts. */
export function bpsOf(cents: bigint, bps: number): bigint {
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) throw new RangeError(`invalid basis points: ${bps}`);
  const product = cents * BigInt(bps);
  const sign = product < 0n ? -1n : 1n;
  return sign * ((product * sign + BPS / 2n) / BPS);
}

export const sum = (values: bigint[]) => values.reduce((a, b) => a + b, 0n);

/** Parses "1,234.50", "$1234.5", "-12", "(12.00)". Rejects anything with more than two decimals. */
export function parseCents(input: string): bigint | null {
  const raw = input.trim().replace(/[$,\s]/g, "");
  const parens = /^\((.*)\)$/.exec(raw);
  const m = /^(-?)(\d{1,13})(?:\.(\d{1,2}))?$/.exec(parens ? `-${parens[1]}` : raw);
  if (!m) return null;
  const cents = BigInt(m[2]!) * 100n + BigInt((m[3] ?? "").padEnd(2, "0") || "0");
  return m[1] ? -cents : cents;
}

export function formatCents(cents: bigint, opts: { whole?: boolean } = {}): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const dollars = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const rest = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}$${dollars}${opts.whole && rest === "00" ? "" : `.${rest}`}`;
}

export function centsToDecimal(cents: bigint): string {
  const abs = cents < 0n ? -cents : cents;
  return `${cents < 0n ? "-" : ""}${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}`;
}

export const formatBps = (bps: number) => `${(bps / 100).toFixed(2).replace(/\.?0+$/, "")}%`;

/** "35" or "0.75" percent to basis points. */
export function parsePercent(input: string): number | null {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?%?$/.exec(input.trim());
  if (!m) return null;
  const bps = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return bps <= 10_000 ? bps : null;
}
