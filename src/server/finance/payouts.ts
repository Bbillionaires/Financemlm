import "server-only";
import { db, nextNumber, serializable, type Tx } from "@/lib/db";
import { AppError, blocked, conflict, forbidden, notFound } from "@/lib/errors";
import { formatDay } from "@/lib/format";
import { centsToDecimal, sum } from "@/lib/money";
import { toCsv } from "@/lib/tabular";
import { audit, pageArgs } from "../audit";
import { requireMember, requirePermission, type Actor } from "../actor";
import { assertModeAllowed } from "../compliance";
import { notify } from "../notify";
import { rule } from "../rules";
import { UNPAID } from "./commissions";
import { post } from "./journal";

export type Skipped = { memberNumber: string; amountCents: bigint; reason: string };

/** When a balance below the smallest payout is paid to someone who left. */
export async function finalWindow(leftAt: Date, tx: Tx = db) {
  const day = async (key: "finalPayoutFromDays" | "finalPayoutByDays") => new Date(leftAt.getTime() + (await rule(key, tx)) * 86_400_000);
  return { from: await day("finalPayoutFromDays"), by: await day("finalPayoutByDays") };
}

const payeeReady = (p: { verifiedAt: Date | null; taxFormStatus: string; bankPayeeRef: string | null } | null) => Boolean(p?.verifiedAt && p.taxFormStatus === "VERIFIED" && p.bankPayeeRef);

/** Small balances of members who left, earliest deadline first, with what each one still needs. */
export async function finalPayouts(actor: Actor, tx: Tx = db) {
  requirePermission(actor, "finance.read");
  const now = new Date(), minimum = BigInt(await rule("minimumPayoutCents", tx));
  const entries = await tx.commissionEntry.findMany({ where: { status: { in: UNPAID }, receiptId: { not: null }, member: { status: "LEFT" } }, include: { member: { include: { payee: true } } } });
  const out = [];
  for (const [memberId, list] of Map.groupBy(entries, (e) => e.memberId)) {
    const m = list[0]!.member, amountCents = sum(list.map((e) => e.amountCents));
    if (amountCents <= 0n || amountCents >= minimum || !m.leftAt) continue;
    const w = await finalWindow(m.leftAt, tx);
    const next = list.every((e) => e.payoutItemId) ? "In a batch" : list.some((e) => ["COMPLIANCE_HOLD", "DISPUTED"].includes(e.status)) ? "Settle the hold or dispute" : list.some((e) => e.status === "CLEARED") ? "Approve the commissions"
      : !payeeReady(m.payee) ? "Verify the payee and tax form" : now < w.from ? "Wait for the first day" : "Ready for the next batch";
    out.push({ memberId, memberNumber: m.memberNumber, displayName: m.displayName, amountCents, leftAt: m.leftAt, ...w, next, open: now >= w.from, overdue: now > w.by });
  }
  return out.toSorted((a, b) => a.by.getTime() - b.by.getTime());
}

async function eligible(tx: Tx) {
  const entries = await tx.commissionEntry.findMany({ where: { status: "APPROVED", payoutItemId: null, receiptId: { not: null } }, include: { member: { include: { payee: true } } } });
  const minimum = BigInt(await rule("minimumPayoutCents", tx));
  const groups = Map.groupBy(entries, (e) => e.memberId);
  const payable: { memberId: string; amountCents: bigint; entryIds: string[] }[] = [];
  const skipped: Skipped[] = [];
  for (const [memberId, list] of groups) {
    const m = list[0]!.member;
    const amountCents = sum(list.map((e) => e.amountCents));
    const reason = m.status === "SUSPENDED" ? "Member is suspended" : !payeeReady(m.payee) ? "Payee or tax form not verified"
      : amountCents <= 0n ? "Balance is owed to the company" : amountCents >= minimum ? null : await smallBalance(m, tx);
    if (reason) skipped.push({ memberNumber: m.memberNumber, amountCents, reason });
    else payable.push({ memberId, amountCents, entryIds: list.map((e) => e.id) });
  }
  return { payable, skipped };
}

/** Why a balance under the smallest payout has to wait, or null once a former member's window has opened. */
async function smallBalance(m: { status: string; leftAt: Date | null }, tx: Tx) {
  if (m.status !== "LEFT" || !m.leftAt) return "Below the minimum payout";
  const { from } = await finalWindow(m.leftAt, tx);
  return new Date() < from ? `Left. Can be paid from ${formatDay(from)}` : null;
}

export async function previewPayouts(actor: Actor) {
  requirePermission(actor, "finance.read");
  return eligible(db);
}

export async function createBatch(actor: Actor) {
  requirePermission(actor, "finance.manage");
  return serializable(async (tx) => {
    const mode = await assertModeAllowed(tx);
    const { payable } = await eligible(tx);
    if (!payable.length) throw new AppError("No member has an approved balance that is ready to pay.");
    const batch = await tx.payoutBatch.create({ data: { batchNumber: await nextNumber(tx, "payout_batch"), mode, totalCents: sum(payable.map((p) => p.amountCents)), createdBy: actor.userId } });
    for (const p of payable) {
      const item = await tx.payoutItem.create({ data: { batchId: batch.id, memberId: p.memberId, amountCents: p.amountCents } });
      const { count } = await tx.commissionEntry.updateMany({ where: { id: { in: p.entryIds }, payoutItemId: null, status: "APPROVED" }, data: { payoutItemId: item.id } });
      if (count !== p.entryIds.length) throw conflict("Balances changed while the batch was being built. Try again.");
    }
    await audit(tx, actor, "payout.batch_created", "PayoutBatch", batch.id, { items: payable.length });
    return batch;
  });
}

/** Two different people must approve. Nobody approves a batch that pays them. */
export async function approveBatch(actor: Actor, id: string) {
  requirePermission(actor, "payouts.approve");
  return serializable(async (tx) => {
    const b = await tx.payoutBatch.findUnique({ where: { id }, include: { approvals: true, items: true } });
    if (!b || b.status !== "PENDING_APPROVAL") throw conflict("This batch is not waiting for approval.");
    if (actor.memberId && b.items.some((i) => i.memberId === actor.memberId)) throw forbidden("You cannot approve a batch that pays you.");
    if (b.approvals.some((a) => a.userId === actor.userId)) throw forbidden("You already approved this batch. A second person must approve it.");
    await tx.payoutApproval.create({ data: { batchId: id, userId: actor.userId } });
    const approved = b.approvals.length + 1 >= 2;
    if (approved) await tx.payoutBatch.update({ where: { id }, data: { status: "APPROVED" } });
    await audit(tx, actor, "payout.approved", "PayoutBatch", id, { approval: b.approvals.length + 1 });
    return approved;
  });
}

/** Bank upload file. It refers to payees by the bank's own reference, so no account numbers leave this system. */
export async function exportBatch(actor: Actor, id: string): Promise<{ name: string; csv: string }> {
  requirePermission(actor, "finance.manage");
  return serializable(async (tx) => {
    await assertModeAllowed(tx);
    const b = await tx.payoutBatch.findUnique({ where: { id }, include: { items: { include: { member: { include: { payee: true } } }, orderBy: { memberId: "asc" } } } });
    if (!b || !["APPROVED", "EXPORTED"].includes(b.status)) throw blocked("Two people must approve this batch before it can be exported.");
    if (b.status === "APPROVED") await tx.payoutBatch.update({ where: { id }, data: { status: "EXPORTED" } });
    await audit(tx, actor, "payout.exported", "PayoutBatch", id);
    return {
      name: `${b.batchNumber}${b.mode === "sandbox" ? "-SANDBOX" : ""}.csv`,
      csv: toCsv(["batch", "mode", "payee_reference", "payee_name", "account_last4", "amount_usd", "memo"], b.items.map((i) => [b.batchNumber, b.mode, i.member.payee?.bankPayeeRef ?? "", i.member.payee?.legalName ?? "", i.member.payee?.accountLast4 ?? "", centsToDecimal(i.amountCents), `${b.batchNumber} ${i.member.memberNumber}`])),
    };
  });
}

export async function confirmBatchPaid(actor: Actor, id: string, bankConfirmation: string) {
  requirePermission(actor, "finance.manage");
  if (bankConfirmation.trim().length < 4) throw new AppError("Enter the bank's confirmation reference.");
  await serializable(async (tx) => {
    await assertModeAllowed(tx);
    const b = await tx.payoutBatch.findUnique({ where: { id }, include: { items: { include: { member: true } } } });
    if (!b || b.status !== "EXPORTED") throw conflict("Export the batch and send it to the bank first.");
    await tx.payoutBatch.update({ where: { id }, data: { status: "PAID", bankConfirmation: bankConfirmation.trim(), paidAt: new Date() } });
    for (const i of b.items) {
      await tx.commissionEntry.updateMany({ where: { payoutItemId: i.id }, data: { status: "PAID" } });
      await post(tx, { book: "TRANSACTION_COMMISSION", key: `payout:${i.id}`, description: `Payout ${b.batchNumber}`, refType: "PayoutItem", refId: i.id, mode: b.mode }, { account: "COMMISSION_PAYABLE", memberId: i.memberId }, { account: "CASH" }, i.amountCents);
      await notify(tx, { userId: i.member.userId, title: "Payout sent", body: `Payout ${b.batchNumber} was confirmed by the bank.`, href: "/member/commissions" });
    }
    await audit(tx, actor, "payout.confirmed", "PayoutBatch", id);
  });
}

export async function cancelBatch(actor: Actor, id: string, reason: string) {
  requirePermission(actor, "finance.manage");
  if (reason.trim().length < 5) throw new AppError("Give a reason.");
  await serializable(async (tx) => {
    const b = await tx.payoutBatch.findUnique({ where: { id }, include: { items: true } });
    if (!b || !["PENDING_APPROVAL", "APPROVED", "EXPORTED"].includes(b.status)) throw conflict("This batch cannot be canceled.");
    await tx.commissionEntry.updateMany({ where: { payoutItemId: { in: b.items.map((i) => i.id) } }, data: { payoutItemId: null } });
    await tx.payoutBatch.update({ where: { id }, data: { status: "CANCELED" } });
    await audit(tx, actor, "payout.canceled", "PayoutBatch", id, { reason });
  });
}

export async function listBatches(actor: Actor, page: number) {
  requirePermission(actor, "finance.read");
  const [rows, total] = await Promise.all([db.payoutBatch.findMany({ ...pageArgs(page), orderBy: { createdAt: "desc" }, include: { approvals: true, items: { include: { member: { select: { memberNumber: true, displayName: true } } } } } }), db.payoutBatch.count()]);
  return { rows, total };
}

export async function memberPayouts(actor: Actor) {
  return db.payoutItem.findMany({ where: { memberId: requireMember(actor), batch: { status: { not: "CANCELED" } } }, include: { batch: { select: { batchNumber: true, status: true, paidAt: true, createdAt: true } } }, orderBy: { batch: { createdAt: "desc" } }, take: 50 });
}

/** The member declares a name only. Bank and tax details are collected in the bank's or tax provider's own flow. */
export async function startPayeeOnboarding(actor: Actor, legalName: string) {
  const memberId = requireMember(actor);
  if (legalName.trim().length < 2) throw new AppError("Enter the legal name for tax reporting.");
  await db.$transaction(async (tx) => {
    await tx.payeeProfile.upsert({ where: { memberId }, create: { memberId, legalName: legalName.trim() }, update: { legalName: legalName.trim(), verifiedAt: null, verifiedBy: null } });
    await audit(tx, actor, "payee.submitted", "Member", memberId);
  });
}

export async function verifyPayee(actor: Actor, memberId: string, input: { taxFormStatus: "NOT_RECEIVED" | "RECEIVED" | "VERIFIED"; bankPayeeRef: string; accountLast4?: string }) {
  requirePermission(actor, "finance.manage");
  if (actor.memberId === memberId) throw forbidden("Someone else must verify your payee details.");
  if (/^\d{9,17}$/.test(input.bankPayeeRef.replace(/[\s-]/g, ""))) throw new AppError("That looks like an account or routing number. Enter the bank's payee reference instead.");
  if (input.accountLast4 && !/^\d{4}$/.test(input.accountLast4)) throw new AppError("Enter only the last four digits.");
  await db.$transaction(async (tx) => {
    const p = await tx.payeeProfile.findUnique({ where: { memberId } });
    if (!p) throw notFound("Payee profile");
    const complete = input.taxFormStatus === "VERIFIED" && Boolean(input.bankPayeeRef.trim());
    await tx.payeeProfile.update({ where: { memberId }, data: { taxFormStatus: input.taxFormStatus, bankPayeeRef: input.bankPayeeRef.trim() || null, accountLast4: input.accountLast4 || null, verifiedBy: complete ? actor.userId : null, verifiedAt: complete ? new Date() : null } });
    await audit(tx, actor, "payee.reviewed", "Member", memberId, { complete });
  });
}
