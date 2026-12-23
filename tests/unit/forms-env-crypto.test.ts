import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_SEEDS } from "@/server/catalog/defaults";
import { formDefinition, validateAnswers, type FormField } from "@/server/catalog/forms";
import { openToken, sealToken } from "@/lib/crypto";
import { parseEnv } from "@/lib/env";

afterEach(() => vi.useRealTimers());

describe("dynamic forms", () => {
  const fields = formDefinition.parse([
    { name: "amount", label: "Amount", type: "money", required: true },
    { name: "hasDebt", label: "Has debt", type: "boolean" },
    { name: "debt", label: "Debt", type: "money", required: true, showIf: { field: "hasDebt", equals: true } },
  ]) as FormField[];
  it("ships valid definitions for all 18 products", () => {
    expect(PRODUCT_SEEDS).toHaveLength(18);
    for (const p of PRODUCT_SEEDS) expect(formDefinition.safeParse(p.form).success, p.code).toBe(true);
  });
  it("never allows compensation on residential mortgage products", () => {
    const res = PRODUCT_SEEDS.filter((p) => p.residentialMortgage);
    expect(res.map((p) => p.code)).toEqual(["HOME_PURCHASE", "MORTGAGE_REFI"]);
    expect(res.every((p) => !p.referralCompAllowed)).toBe(true);
  });
  it("requires conditional fields only while visible, and drops hidden answers", () => {
    expect(validateAnswers(fields, { amount: "5", debt: "9" }, true)).toMatchObject({ ok: true, answers: { amount: "5", hasDebt: false } });
    expect(validateAnswers(fields, { amount: "5", hasDebt: "on" }, true).errors).toHaveProperty("debt");
  });
  it("drops unknown fields", () => expect(validateAnswers(fields, { amount: "5", role: "admin" }, true).answers).not.toHaveProperty("role"));
  it("refuses an SSN typed into any field", () => {
    const text = formDefinition.parse([{ name: "note", label: "Note", type: "text" }]) as FormField[];
    expect(validateAnswers(text, { note: "mine is 123-45-6789" }, false).ok).toBe(false);
  });
  it.each(["ssn", "bankPassword", "cvv", "routingNumber"])("refuses to define a %s field", (name) =>
    expect(formDefinition.safeParse([{ name, label: "x", type: "text" }]).success).toBe(false));
});

describe("signed tokens", () => {
  it("round-trips and is bound to its scope", () => {
    const t = sealToken("a", { x: 1 }, 60);
    expect(openToken("a", t)).toEqual({ x: 1 });
    expect(openToken("b", t)).toBeNull();
  });
  it("rejects tampering, garbage and expiry", () => {
    const t = sealToken("a", { x: 1 }, 60);
    const [body, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ d: { x: 2 }, e: 9e9 })).toString("base64url");
    expect(openToken("a", `${forged}.${sig}`)).toBeNull();
    expect(openToken("a", `${body}.${sig}.x`)).toBeNull();
    expect(openToken("a", undefined)).toBeNull();
    vi.useFakeTimers({ now: Date.now() + 61_000 });
    expect(openToken("a", t)).toBeNull();
  });
});

describe("environment safety", () => {
  const base = { DATABASE_URL: "x", APP_URL: "https://x.test", APP_ENV: "production", BETTER_AUTH_SECRET: "a".repeat(32), SIGNING_SECRET: "b".repeat(32), STORAGE_PROVIDER: "s3", S3_BUCKET: "a", S3_RESTRICTED_BUCKET: "b", SCANNER_PROVIDER: "clamav", EMAIL_PROVIDER: "ses", TURNSTILE_SECRET_KEY: "t" };
  const bad = (over: object) => { const r = parseEnv({ ...base, ...over }); return r.success ? [] : r.error.issues.map((i) => i.path[0]); };
  it("accepts a complete production configuration", () => expect(bad({})).toEqual([]));
  it.each([["REQUIRE_STAFF_MFA", "false"], ["STORAGE_PROVIDER", "local"], ["SCANNER_PROVIDER", "dev-signature"], ["EMAIL_PROVIDER", "dev"], ["APP_URL", "http://x.test"], ["SQUARE_ENV", "production"], ["PAYPAL_ENV", "production"]])(
    "refuses %s=%s in production sandbox mode", (k, v) => expect(bad({ [k]: v })).toContain(k));
  it("refuses live mode outside production", () => expect(bad({ APP_ENV: "staging", APP_MODE: "live" })).toContain("APP_MODE"));
  it("refuses sharing one bucket for restricted files", () => expect(bad({ S3_RESTRICTED_BUCKET: "a" })).toContain("S3_RESTRICTED_BUCKET"));
});
