import { beforeAll, describe, expect, it } from "vitest";
import { db, serializable } from "@/lib/db";
import { sum } from "@/lib/money";
import { toCsv, toXlsx } from "@/lib/tabular";
import type { Actor } from "@/server/actor";
import { activateInSandbox, approveForProduction, createVersion, publicRates, simulate } from "@/server/compensation/service";
import { currentAgreement } from "@/server/content";
import { revokePolicy } from "@/server/compliance";
import { accrue, approveCommissions, listCommissions, memberCommissions, memberRate, openDispute, recheckHold, resolveDispute, resolveException } from "@/server/finance/commissions";
import { payableBalance, post } from "@/server/finance/journal";
import { approveBatch, cancelBatch, confirmBatchPaid, createBatch, exportBatch, finalPayouts, previewPayouts, startPayeeOnboarding, verifyPayee } from "@/server/finance/payouts";
import { clearReceipt, commitStatement, matchReceipt, previewStatement, reverseReceipt, type StatementRow } from "@/server/finance/receipts";
import { startCheckout } from "@/server/billing/service";
import { leaveMembership } from "@/server/leaving";
import { getStorefront, setMemberStatus } from "@/server/members";
import { rule, setRule } from "@/server/rules";
import { seedReference } from "@/server/seed/reference";
import { client, code, funded, member, staff } from "./fixtures";

const COLS = ["line_ref", "funding_ref", "type", "amount", "received_on"];
let finance: Actor; let n = 0;
beforeAll(async () => { finance = await staff("FINANCE"); });

async function importLines(lines: [ref: string, funding: string, type: string, amount: string][], as: "csv" | "xlsx" = "csv") {
  const partnerId = (await db.partner.findUniqueOrThrow({ where: { code: "DAC" } })).id;
  const rows = lines.map((l) => [...l, "2026-12-10"]);
  const data = as === "csv" ? Buffer.from(toCsv(COLS, rows)) : Buffer.from(toXlsx(COLS, rows));
  const imp = await previewStatement(finance, { partnerId, statementRef: `ST-${++n}`, fileName: `s.${as}`, data });
  return { imp, rows: imp.rows as unknown as StatementRow[], commit: () => commitStatement(finance, imp.id) };
}
async function receive(fundingRef: string, amount: string, type = "receipt") {
  const ref = `L-${++n}`;
  await (await importLines([[ref, fundingRef, type, amount]])).commit();
  const r = await db.revenueReceipt.findFirstOrThrow({ where: { externalFundingRef: fundingRef, dedupeKey: { endsWith: `:${ref}` } } });
  return { id: r.id, result: await clearReceipt(finance, r.id) };
}
const live = (fundingId: string) => db.commissionEntry.findMany({ where: { fundingId, receiptId: { not: null }, status: { not: "REVERSED" } }, orderBy: [{ level: "asc" }, { createdAt: "asc" }] });
const net = async (memberId: string) => serializable((tx) => payableBalance(tx, memberId));
async function pair(direct = "AGENCY", sponsor = "AGENCY") {
  const up = await member({ plan: sponsor }); const m = await member({ plan: direct, sponsorId: up.member.id });
  return { up, m };
}
async function booksBalance() {
  const [r] = await db.$queryRaw<{ d: bigint; c: bigint }[]>`SELECT sum("debitCents")::bigint d, sum("creditCents")::bigint c FROM "JournalLine"`;
  expect(r!.d).toBe(r!.c);
}

describe("statement import", () => {
  it("classifies lines, dedupes, and records money only on commit", async () => {
    const f = await funded();
    const p = await importLines([["A-1", f.ref, "receipt", "10,000.00"], ["a-1", f.ref, "receipt", "10000"], ["A-2", "NOPE", "receipt", "5"], ["A-3", f.ref, "receipt", "1.234"]]);
    expect(p.rows.map((r) => r.outcome)).toEqual(["MATCHED", "DUPLICATE", "UNMATCHED", "INVALID"]);
    await expect(p.commit()).rejects.toThrow(/invalid lines/);
    const good = await importLines([["A-1", f.ref, "receipt", "10,000.00"], ["A-2", "NOPE", "receipt", "5"]], "xlsx");
    expect(await good.commit()).toBe(2);
    await expect(good.commit()).rejects.toEqual(code("CONFLICT"));
    // The same money on a different statement is still a duplicate.
    const again = await importLines([["A-1", f.ref, "receipt", "10000"], ["A-9", f.ref, "adjustment", "-1"]]);
    expect(again.rows.map((r) => r.outcome)).toEqual(["DUPLICATE", "MATCHED"]);
    expect(await again.commit()).toBe(1);
    const lost = await db.revenueReceipt.findFirstOrThrow({ where: { externalFundingRef: "NOPE" } });
    await expect(clearReceipt(finance, lost.id)).rejects.toThrow(/Match this receipt/);
    await matchReceipt(finance, lost.id, f.ref);
    expect(await db.commissionEntry.count({ where: { receiptId: { not: null }, fundingId: f.funding.id } })).toBe(0);
  });
  it("refuses the same file twice", async () => {
    const f = await funded(); const partnerId = f.submission.partnerId;
    const data = Buffer.from(toCsv(COLS, [["Z-1", f.ref, "receipt", "1", "2026-12-10"]]));
    await previewStatement(finance, { partnerId, statementRef: "S", fileName: "a.csv", data });
    await expect(previewStatement(finance, { partnerId, statementRef: "S2", fileName: "b.csv", data })).rejects.toEqual(code("DUPLICATE_FILE"));
  });
});

describe("accrual", () => {
  it("posts direct and sponsor commissions once, even under concurrent clearing", async () => {
    const { up, m } = await pair("PROFESSIONAL", "AGENCY");
    const f = await funded({ memberId: m.member.id });
    expect((await db.commissionEntry.findMany({ where: { fundingId: f.funding.id } })).map((e) => e.status)).toEqual(["AWAITING_RECEIPT", "AWAITING_RECEIPT"]);
    await (await importLines([[`C-${++n}`, f.ref, "receipt", "10000"]])).commit();
    const r = await db.revenueReceipt.findFirstOrThrow({ where: { fundingId: f.funding.id } });
    const tries = await Promise.allSettled(Array.from({ length: 4 }, () => clearReceipt(finance, r.id)));
    expect(tries.filter((t) => t.status === "fulfilled")).toHaveLength(1);
    expect((await live(f.funding.id)).map((e) => [e.kind, e.amountCents, e.status])).toEqual([["DIRECT", 3_500_00n, "CLEARED"], ["OVERRIDE", 150_00n, "CLEARED"]]);
    await serializable((tx) => accrue(tx, r.id));
    expect(await net(m.member.id)).toBe(3_500_00n);
    expect(await net(up.member.id)).toBe(150_00n);
    await booksBalance();
  });
  it("uses the terms frozen at submission after an upgrade, plan change and cancellation", async () => {
    const { m } = await pair("BASIC");
    const f = await funded({ memberId: m.member.id });
    const agency = await db.membershipPlanVersion.findFirstOrThrow({ where: { plan: { code: "AGENCY" } } });
    await db.subscription.updateMany({ where: { memberId: m.member.id }, data: { planVersionId: agency.id, status: "CANCELED" } });
    await receive(f.ref, "10000");
    expect((await live(f.funding.id))[0]!.amountCents).toBe(2_000_00n);
  });
  it("converges for split payments, a partial refund and a full reversal", async () => {
    const { m, up } = await pair();
    const f = await funded({ memberId: m.member.id });
    const a = await receive(f.ref, "3333.33"); await receive(f.ref, "6666.67");
    expect(await net(m.member.id)).toBe(5_000_00n);
    await receive(f.ref, "-1000", "adjustment");
    expect(await net(m.member.id)).toBe(4_500_00n);
    await reverseReceipt(finance, a.id, "Chargeback by lender");
    expect(await net(m.member.id)).toBe(2_833_34n);
    expect(await net(up.member.id)).toBe(85_00n);
    expect(sum((await live(f.funding.id)).filter((e) => e.memberId === m.member.id).map((e) => e.amountCents))).toBe(2_833_34n);
    await expect(reverseReceipt(finance, a.id, "Chargeback by lender")).rejects.toEqual(code("CONFLICT"));
    await booksBalance();
  });
  it("sends margin failures to the exception queue without posting or prorating", async () => {
    const v3 = await db.compensationPlanVersion.findFirstOrThrow({ where: { overrideBasis: "FUNDED_PRINCIPAL" } });
    const v1 = await db.compensationPlanVersion.findFirstOrThrow({ where: { status: "SANDBOX_ACTIVE" } });
    await db.compensationPlanVersion.update({ where: { id: v1.id }, data: { status: "RETIRED" } });
    await db.compensationPlanVersion.update({ where: { id: v3.id }, data: { status: "SANDBOX_ACTIVE" } });
    const { m } = await pair(); let f;
    try { f = await funded({ memberId: m.member.id, fee: 3_000_00n }); } finally {
      await db.compensationPlanVersion.update({ where: { id: v3.id }, data: { status: "DRAFT" } });
      await db.compensationPlanVersion.update({ where: { id: v1.id }, data: { status: "SANDBOX_ACTIVE" } });
    }
    const r = await receive(f.ref, "3000");
    expect(r.result).toEqual({ posted: 0, exception: "MARGIN" });
    expect(await live(f.funding.id)).toEqual([]);
    const x = await db.calculationException.findFirstOrThrow({ where: { receiptId: r.id } });
    await resolveException(finance, x.id, "RETRY", "");
    expect(await db.calculationException.count({ where: { receiptId: r.id } })).toBe(1);
    // More money arrives: the cumulative result now fits, posts in full, and closes the exception.
    expect((await receive(f.ref, "7000")).result.posted).toBe(2);
    expect((await db.calculationException.findUniqueOrThrow({ where: { id: x.id } })).status).toBe("RESOLVED");
    expect(await net(m.member.id)).toBe(5_000_00n);
  });
  it("blocks payouts on residential mortgage and other prohibited products", async () => {
    const m = await member({ plan: "AGENCY" }); const f = await funded({ memberId: m.member.id });
    const home = await db.product.findUniqueOrThrow({ where: { code: "HOME_PURCHASE" } });
    // Even if someone flips the allow flag, the residential flag still blocks it.
    await db.product.update({ where: { id: home.id }, data: { referralCompAllowed: true } });
    await db.submission.update({ where: { id: f.submission.id }, data: { productId: home.id } });
    expect((await receive(f.ref, "10000")).result.exception).toBe("PROHIBITED_PRODUCT");
    expect(await net(m.member.id)).toBe(0n);
  });
  it("holds commissions without a compensation approval, and cannot release them by hand", async () => {
    const m = await member({ plan: "AGENCY" }); const f = await funded({ memberId: m.member.id });
    const pol = await db.jurisdictionPolicy.findFirstOrThrow({ where: { activity: "MEMBER_COMPENSATION", productId: f.submission.productId } });
    await revokePolicy(await staff("COMPLIANCE"), pol.id, "test");
    await receive(f.ref, "10000");
    const [e] = await live(f.funding.id);
    expect(e!.status).toBe("COMPLIANCE_HOLD");
    await expect(approveCommissions(finance, [e!.id])).rejects.toEqual(code("CONFLICT"));
    await expect(recheckHold(finance, e!.id)).rejects.toEqual(code("COMPLIANCE_BLOCKED"));
    await db.jurisdictionPolicy.update({ where: { id: pol.id }, data: { revokedAt: null } });
    await recheckHold(finance, e!.id);
    expect((await live(f.funding.id))[0]!.status).toBe("CLEARED");
  });
  it("records the fee but owes nobody when there is no referring member", async () => {
    const f = await funded(); expect((await receive(f.ref, "10000")).result).toEqual({ posted: 0 });
  });
});

describe("ledger guarantees", () => {
  it("rejects edits, deletes and unbalanced entries in the database itself", async () => {
    const line = await db.journalLine.findFirstOrThrow();
    await expect(db.journalLine.update({ where: { id: line.id }, data: { debitCents: 1n } })).rejects.toThrow(/append-only/);
    await expect(db.journalEntry.deleteMany({})).rejects.toThrow(/append-only/);
    const base = { book: "SUBSCRIPTION" as const, description: "x", refType: "x", refId: line.id };
    await expect(db.$transaction((tx) => tx.journalEntry.create({ data: { ...base, idempotencyKey: "bad1", lines: { create: [{ account: "CASH", debitCents: 5n }, { account: "CASH", creditCents: 4n }] } } }))).rejects.toThrow(/not balanced/);
    await expect(db.$transaction((tx) => tx.journalEntry.create({ data: { ...base, idempotencyKey: "bad2" } }))).rejects.toThrow(/not balanced/);
    const p = { ...base, key: "once", mode: "sandbox" };
    expect(await serializable((tx) => post(tx, p, { account: "CASH" }, { account: "SUBSCRIPTION_REVENUE" }, 5n))).not.toBeNull();
    expect(await serializable((tx) => post(tx, p, { account: "CASH" }, { account: "SUBSCRIPTION_REVENUE" }, 5n))).toBeNull();
  });
});

describe("payouts", () => {
  async function approved() {
    const m = await member({ plan: "AGENCY" }); const f = await funded({ memberId: m.member.id }); const r = await receive(f.ref, "10000");
    const ids = (await live(f.funding.id)).map((e) => e.id);
    await approveCommissions(finance, ids);
    return { m, f, r, ids };
  }
  async function verify(m: Awaited<ReturnType<typeof member>>) {
    await startPayeeOnboarding(m.actor, "Legal Name");
    await expect(verifyPayee(finance, m.member.id, { taxFormStatus: "VERIFIED", bankPayeeRef: "123456789012" })).rejects.toThrow(/account or routing/);
    await verifyPayee(finance, m.member.id, { taxFormStatus: "VERIFIED", bankPayeeRef: "BANK-PAYEE-7", accountLast4: "1234" });
  }
  it("requires verification, two approvers, export and bank confirmation, then recovers a later reversal", async () => {
    const { m, r } = await approved();
    expect((await previewPayouts(finance)).skipped.find((s) => s.memberNumber === m.member.memberNumber)?.reason).toMatch(/not verified/);
    await verify(m);
    const batch = await createBatch(finance);
    await expect(exportBatch(finance, batch.id)).rejects.toEqual(code("BLOCKED"));
    expect(await approveBatch(finance, batch.id)).toBe(false);
    await expect(approveBatch(finance, batch.id)).rejects.toEqual(code("FORBIDDEN"));
    await expect(approveBatch(await staff("INTAKE_REVIEWER"), batch.id)).rejects.toEqual(code("FORBIDDEN"));
    expect(await approveBatch(await staff("FINANCE"), batch.id)).toBe(true);
    await expect(confirmBatchPaid(finance, batch.id, "ACH-1")).rejects.toEqual(code("CONFLICT"));
    const file = await exportBatch(finance, batch.id);
    expect(file.name).toMatch(/SANDBOX/); expect(file.csv).toContain("BANK-PAYEE-7"); expect(file.csv).toContain("5000.00");
    await confirmBatchPaid(finance, batch.id, "ACH-1");
    await expect(confirmBatchPaid(finance, batch.id, "ACH-1")).rejects.toEqual(code("CONFLICT"));
    expect(await net(m.member.id)).toBe(0n);

    await reverseReceipt(finance, r.id, "Clawback");
    expect(await net(m.member.id)).toBe(-5_000_00n);
    const entries = await db.commissionEntry.findMany({ where: { memberId: m.member.id, receiptId: { not: null } }, orderBy: { createdAt: "asc" } });
    expect(entries.map((e) => [e.amountCents, e.status])).toEqual([[5_000_00n, "PAID"], [-5_000_00n, "CLEARED"]]);
    await approveCommissions(finance, [entries[1]!.id]);
    expect((await previewPayouts(finance)).skipped.find((s) => s.memberNumber === m.member.memberNumber)?.reason).toMatch(/owed to the company/);
    await booksBalance();
  });
  it("carries a balance under $200 over until it reaches the minimum", async () => {
    const m = await member(); await verify(m);
    const earn = async (fee: bigint) => {
      const f = await funded({ memberId: m.member.id, principal: 20_000_00n, fee });
      await receive(f.ref, String(fee / 100n));
      await approveCommissions(finance, (await live(f.funding.id)).map((e) => e.id));
    };
    await earn(1_999_00n);
    expect((await previewPayouts(finance)).skipped.find((s) => s.memberNumber === m.member.memberNumber)).toMatchObject({ amountCents: 199_90n, reason: "Below the minimum payout" });
    await earn(1_00n);
    expect((await previewPayouts(finance)).payable.find((p) => p.memberId === m.member.id)?.amountCents).toBe(200_00n);
  });
  describe("leaving", () => {
    const DAY = 86_400_000;
    const left = (memberId: string, days: number) => db.member.update({ where: { id: memberId }, data: { leftAt: new Date(Date.now() - days * DAY) } });
    const skipped = async (memberId: string) => { const m = await db.member.findUniqueOrThrow({ where: { id: memberId } }); return (await previewPayouts(finance)).skipped.find((s) => s.memberNumber === m.memberNumber)?.reason; };
    const payable = async (memberId: string) => (await previewPayouts(finance)).payable.find((p) => p.memberId === memberId)?.amountCents;
    const due = async (memberId: string) => (await finalPayouts(finance)).find((p) => p.memberId === memberId);

    it("pays a small balance from day 90, flags it after day 180, and still pays larger ones at once", async () => {
      const m = await member();
      const f = await funded({ memberId: m.member.id, fee: 1_500_00n });
      await expect(leaveMembership(m.actor, false)).rejects.toThrow(/confirm/);
      await leaveMembership(m.actor, true);
      await expect(leaveMembership(m.actor, true)).rejects.toEqual(code("CONFLICT"));
      // The partner pays after the member left. The commission is earned, not held.
      await receive(f.ref, "1500");
      expect((await live(f.funding.id)).map((e) => [e.amountCents, e.status])).toEqual([[150_00n, "CLEARED"]]);
      expect((await due(m.member.id))?.next).toBe("Approve the commissions");
      await approveCommissions(finance, (await live(f.funding.id)).map((e) => e.id));
      expect((await due(m.member.id))?.next).toBe("Verify the payee and tax form");
      await verify(m);
      expect(await skipped(m.member.id)).toMatch(/^Left\. Can be paid from/);
      await left(m.member.id, 89.9);
      expect(await payable(m.member.id)).toBeUndefined();
      expect(await due(m.member.id)).toMatchObject({ next: "Wait for the first day", open: false, overdue: false });
      await left(m.member.id, 90.1);
      expect(await payable(m.member.id)).toBe(150_00n);
      expect(await due(m.member.id)).toMatchObject({ next: "Ready for the next batch", open: true, overdue: false });
      await left(m.member.id, 180.1);
      expect(await due(m.member.id)).toMatchObject({ overdue: true });
      const batch = await createBatch(finance);
      expect((await due(m.member.id))?.next).toBe("In a batch");
      await cancelBatch(finance, batch.id, "Test only");

      const big = await member(); await verify(big);
      const g = await funded({ memberId: big.member.id, fee: 2_000_00n });
      await receive(g.ref, "2000"); await approveCommissions(finance, (await live(g.funding.id)).map((e) => e.id));
      await leaveMembership(big.actor, true);
      expect(await payable(big.member.id)).toBe(200_00n);
      expect(await due(big.member.id)).toBeUndefined();
      await expect(finalPayouts(m.actor)).rejects.toEqual(code("FORBIDDEN"));
    });

    it("stops renewals and new credit, keeps the sponsor line honest, and lets staff bring someone back", async () => {
      const { up, m } = await pair("PROFESSIONAL", "AGENCY");
      await leaveMembership(up.actor, true);
      const sub = await db.subscription.findFirstOrThrow({ where: { memberId: up.member.id } });
      expect(sub.cancelAtPeriodEnd).toBe(true);
      expect(await getStorefront(up.member.publicSlug)).toBeNull();
      await expect(startCheckout(up.actor, "BASIC", "DEMO", true)).rejects.toThrow();
      // A deal by the recruit after the sponsor left pays the recruit only.
      const f = await funded({ memberId: m.member.id });
      expect((await db.commissionEntry.findMany({ where: { fundingId: f.funding.id } })).map((e) => e.memberId)).toEqual([m.member.id]);
      // The former member's own customers are no longer credited.
      const g = await funded({ memberId: up.member.id });
      expect(await db.commissionEntry.count({ where: { fundingId: g.funding.id } })).toBe(0);
      const compliance = await staff("COMPLIANCE");
      await expect(setMemberStatus(compliance, up.member.id, "SUSPENDED", "Test")).rejects.toEqual(code("CONFLICT"));
      await setMemberStatus(compliance, up.member.id, "ACTIVE", "Came back");
      expect(await db.member.findUniqueOrThrow({ where: { id: up.member.id } })).toMatchObject({ status: "ACTIVE", leftAt: null });
      await setMemberStatus(compliance, up.member.id, "SUSPENDED", "Test");
      await expect(leaveMembership(up.actor, true)).rejects.toEqual(code("CONFLICT"));
    });

    it("keeps the first day before the last day", async () => {
      const admin = await staff("SUPERADMIN");
      await expect(setRule(admin, "finalPayoutFromDays", 180, true)).rejects.toThrow(/before the last day/);
      await expect(setRule(admin, "finalPayoutByDays", 90, true)).rejects.toThrow(/before the last day/);
      expect([await rule("finalPayoutFromDays"), await rule("finalPayoutByDays")]).toEqual([90, 180]);
      expect((await currentAgreement("MEMBER_AGREEMENT"))!.body).toContain("no sooner than 90 days and no later than 180 days");
    });
  });
  it("releases entries when a batch is canceled", async () => {
    const { m, ids } = await approved(); await verify(m);
    const b = await createBatch(finance);
    await cancelBatch(finance, b.id, "Wrong period");
    expect((await db.commissionEntry.findUniqueOrThrow({ where: { id: ids[0]! } })).payoutItemId).toBeNull();
  });
  it("supports disputes without letting members see each other's records", async () => {
    const { m, ids } = await approved(); const other = await member();
    await expect(openDispute(other.actor, ids[0]!, "This is not right")).rejects.toEqual(code("NOT_FOUND"));
    await openDispute(m.actor, ids[0]!, "The rate looks wrong");
    await verify(m);
    expect((await previewPayouts(finance)).payable.some((p) => p.memberId === m.member.id)).toBe(false);
    const d = await db.dispute.findFirstOrThrow({ where: { commissionEntryId: ids[0]! } });
    await resolveDispute(finance, d.id, "Rate confirmed");
    expect((await db.commissionEntry.findUniqueOrThrow({ where: { id: ids[0]! } })).status).toBe("APPROVED");
    expect((await memberCommissions(other.actor, 1)).total).toBe(0);
    await expect(listCommissions(m.actor, { page: 1 })).rejects.toEqual(code("FORBIDDEN"));
    await expect(clearReceipt((await client()).actor, ids[0]!)).rejects.toEqual(code("FORBIDDEN"));
  });
});

describe("compensation plans", () => {
  it("simulates without writing, versions immutably, and blocks unlawful designs from production", async () => {
    const v1 = await db.compensationPlanVersion.findFirstOrThrow({ where: { plan: { code: "OWNER_PROPOSED" }, version: 1 }, include: { rules: true } });
    const before = await db.journalEntry.count();
    const sim = await simulate(finance, { planVersionId: v1.id, productCode: "MCA", principalCents: 100_000_00n, collectedCents: 10_000_00n, tiers: ["BASIC", "AGENCY"], recruits: 4 });
    expect(sim.result.lines.map((l) => l.amountCents)).toEqual([2_000_00n, 150_00n]);
    expect(sim.subscriptionScenarioCents).toBe(80_00n);
    expect(await db.journalEntry.count()).toBe(before);
    const mortgage = await simulate(finance, { planVersionId: v1.id, productCode: "HOME_PURCHASE", principalCents: 1n, collectedCents: 1n, tiers: ["AGENCY"], recruits: 0 });
    expect(mortgage.result.ok).toBe(false);

    const v = await createVersion(finance, v1.id, { label: "Test", overrideBasis: "COLLECTED_FEE", maxDepth: 2, minRetentionBps: 2500, reserveBps: 100, rates: [{ kind: "DIRECT", tier: "BASIC", level: 0, rateBps: 2100, capCents: null }, { kind: "OVERRIDE", tier: "AGENCY", level: 2, rateBps: 10, capCents: 100n }] });
    expect(await db.compensationRule.count({ where: { planVersionId: v.id } })).toBe(v1.rules.length + 1);
    const admin = await staff("SUPERADMIN");
    await expect(approveForProduction(admin, v.id, "Counsel memo 2026-12-01")).rejects.toThrow(/paid subscription; It pays for recruiting/);
    const alt = await db.compensationPlanVersion.findFirstOrThrow({ where: { plan: { code: "PRODUCTION_RANK" } } });
    await expect(approveForProduction(admin, alt.id, "Counsel memo 2026-12-01")).rejects.toEqual(code("LAUNCH_GATE"));
    const active = await db.compensationPlanVersion.findFirstOrThrow({ where: { status: "SANDBOX_ACTIVE" } });
    await expect(activateInSandbox(finance, active.id)).rejects.toEqual(code("CONFLICT"));
  });
});

it("keeps the member agreement and the public page in step with the plan in use", async () => {
  const rates = (await publicRates())!, agreement = (await currentAgreement("MEMBER_AGREEMENT"))!;
  expect(agreement.version).toBe(2);
  const percent = (bps: number) => `${bps / 100}%`, dollars = (c: bigint) => `$${(c / 100n).toLocaleString("en-US")}`;
  expect(agreement.body).toContain(`free members start at ${percent(rates.startBps)}`);
  expect(rates.levels).toHaveLength(2);
  for (const l of rates.levels) expect(agreement.body).toContain(`${percent(l.rateBps)} at ${dollars(l.volumeCents)}`);
  for (const [name, plan] of [["Basic", "BASIC"], ["Professional", "PROFESSIONAL"], ["Agency", "AGENCY"]] as const) {
    expect(agreement.body).toContain(`${name} ${percent(rates.direct(plan))}`);
    expect(agreement.body).toContain(`${name} ${percent(rates.sponsor(plan))}`);
  }
  expect(agreement.body).toContain(`at least ${percent(rates.keepBps)} of each fee`);
  expect(await rule("minimumPayoutCents")).toBe(200_00);
  expect(agreement.body).toContain("minimum payout, currently $200.");
});

it("moves an existing site from the $50 text and setting to $200 once, then leaves staff changes alone", async () => {
  const code = "MEMBER_AGREEMENT", now = (await currentAgreement(code))!;
  const before = now.body.split("\n\n9. Leaving")[0]!, old = before.replace("$200. A smaller balance stays in your account and carries over until it does.", "$50.");
  await db.agreement.update({ where: { id: now.id }, data: { status: "RETIRED" } });
  await db.agreement.create({ data: { code, version: now.version + 1, title: now.title, body: old, status: "PUBLISHED" } });
  await db.businessRule.update({ where: { key: "minimumPayoutCents" }, data: { value: 50_00 } });
  await seedReference();
  expect(await currentAgreement(code)).toMatchObject({ version: now.version + 2, body: now.body });
  expect(await db.agreement.count({ where: { code, status: "PUBLISHED" } })).toBe(1);
  expect(await rule("minimumPayoutCents")).toBe(200_00);
  await db.businessRule.update({ where: { key: "minimumPayoutCents" }, data: { value: 50_00 } });
  await seedReference();
  expect((await currentAgreement(code))!.version).toBe(now.version + 2);
  expect(await rule("minimumPayoutCents")).toBe(50_00);
  // The version without the leaving terms is replaced too, and a minimum that staff chose since then stays.
  await db.agreement.updateMany({ where: { code, status: "PUBLISHED" }, data: { body: before } });
  await seedReference();
  expect(await currentAgreement(code)).toMatchObject({ version: now.version + 3, body: now.body });
  expect(await rule("minimumPayoutCents")).toBe(50_00);
  await db.businessRule.update({ where: { key: "minimumPayoutCents" }, data: { value: 200_00 } });
});

describe("combined plan", () => {
  const combined = () => db.compensationPlanVersion.findFirstOrThrow({ where: { plan: { code: "COMBINED" }, version: 1 } });
  const estimate = async (submissionId: string, memberId: string) => (await db.commissionEntry.findFirstOrThrow({ where: { submissionId, memberId, status: "AWAITING_RECEIPT" } })).rateBps;

  it("is the plan in use: free members start at 10% and move up only with results, for later applications", async () => {
    expect((await combined()).status).toBe("SANDBOX_ACTIVE");
    const m = await member();
    expect(await memberRate(m.actor)).toMatchObject({ rateBps: 1000, next: { rateBps: 3500, volumeCents: 250_000_00n } });
    const first = await funded({ memberId: m.member.id, principal: 249_999_99n });
    expect(await estimate(first.submission.id, m.member.id)).toBe(1000);
    expect((await memberRate(m.actor))!.rateBps).toBe(1000);
    const second = await funded({ memberId: m.member.id, principal: 20_000_00n });
    expect(await estimate(second.submission.id, m.member.id)).toBe(1000);
    expect(await memberRate(m.actor)).toMatchObject({ rateBps: 3500, fromResults: true, next: { rateBps: 5000 } });
    const third = await funded({ memberId: m.member.id });
    expect(await estimate(third.submission.id, m.member.id)).toBe(3500);
    // Funding older than twelve months stops counting, even when nothing new is funded.
    await db.funding.updateMany({ where: { id: { in: [first.funding.id, second.funding.id, third.funding.id] } }, data: { fundedOn: new Date(Date.now() - 370 * 86_400_000) } });
    expect(await estimate((await funded({ memberId: m.member.id })).submission.id, m.member.id)).toBe(1000);
  });

  it("gives a paying member the higher of the two, and gives free sponsors no share", async () => {
    const free = await member(), basic = await member({ plan: "BASIC", sponsorId: free.member.id });
    const a = await funded({ memberId: basic.member.id, principal: 300_000_00n });
    expect(await estimate(a.submission.id, basic.member.id)).toBe(2000);
    expect(await db.commissionEntry.count({ where: { memberId: free.member.id } })).toBe(0);
    expect(await estimate((await funded({ memberId: basic.member.id })).submission.id, basic.member.id)).toBe(3500);
    const agency = await member({ plan: "AGENCY" });
    await funded({ memberId: agency.member.id, principal: 300_000_00n });
    expect(await memberRate(agency.actor)).toMatchObject({ rateBps: 5000, fromResults: false, next: undefined });
  });

  it("lets staff change the funding levels, in order, and still needs the launch gate", async () => {
    const v = await combined(), base = { label: "Levels", overrideBasis: "COLLECTED_FEE" as const, maxDepth: 1, minRetentionBps: 2000, reserveBps: 0, rates: [] };
    const next = await createVersion(finance, v.id, { ...base, thresholds: [{ rank: "PRODUCER", volumeCents: 100_000_00 }, { rank: "STARTER", volumeCents: 5 }] });
    expect(next.rankThresholds).toEqual([{ rank: "STARTER", volumeCents: 0 }, { rank: "PRODUCER", volumeCents: 100_000_00 }, { rank: "LEADER", volumeCents: 1_000_000_00 }]);
    expect(next.tierSource).toBe("COMBINED");
    await expect(createVersion(finance, v.id, { ...base, thresholds: [{ rank: "PRODUCER", volumeCents: 2_000_000_00 }] })).rejects.toThrow(/more funding/);
    expect(await db.compensationRule.count({ where: { planVersionId: v.id, kind: "SUBSCRIPTION_REFERRAL" } })).toBe(0);
    await expect(approveForProduction(await staff("SUPERADMIN"), v.id, "Counsel memo 2026-12-01")).rejects.toEqual(code("LAUNCH_GATE"));
  });
});
