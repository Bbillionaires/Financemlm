import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { sha256 } from "@/lib/crypto";
import { db, isUniqueViolation, serializable, type Tx } from "@/lib/db";
import { AppError, conflict, notFound } from "@/lib/errors";
import { parseCents } from "@/lib/money";
import { parseTable } from "@/lib/tabular";
import { audit, pageArgs } from "../audit";
import { requirePermission, type Actor } from "../actor";
import { assertModeAllowed } from "../compliance";
import { accrue, reverseUnpaidEntries } from "./commissions";
import { post } from "./journal";

export const STATEMENT_COLUMNS = ["line_ref", "funding_ref", "type", "amount", "received_on"] as const;

export type StatementRow = {
  line: number; lineRef: string; fundingRef: string; kind: "RECEIPT" | "ADJUSTMENT"; amount: string; receivedOn: string;
  outcome: "MATCHED" | "UNMATCHED" | "DUPLICATE" | "INVALID"; message?: string;
};
const dedupeKey = (partnerId: string, lineRef: string) => `${partnerId}:${lineRef.toUpperCase()}`;

/** Parses and classifies every line. Nothing financial is recorded until the preview is committed. */
export async function previewStatement(actor: Actor, input: { partnerId: string; statementRef: string; fileName: string; data: Buffer }) {
  requirePermission(actor, "finance.manage");
  if (!input.statementRef.trim()) throw new AppError("Enter the partner's statement reference.");
  if (input.data.length > 2 * 1024 * 1024) throw new AppError("Statement files can be up to 2 MB.");
  const fileSha256 = sha256(input.data);
  if (await db.statementImport.findUnique({ where: { fileSha256 } })) throw conflict("This exact file was already imported.", "DUPLICATE_FILE");
  const table = parseTable(input.data, input.fileName);
  const missing = STATEMENT_COLUMNS.filter((c) => !table.columns.includes(c));
  if (missing.length) throw new AppError(`Missing columns: ${missing.join(", ")}.`);
  if (!table.rows.length || table.rows.length > 2000) throw new AppError("A statement needs between 1 and 2,000 lines.");

  const seen = new Set<string>();
  const rows: StatementRow[] = [];
  for (const [i, r] of table.rows.entries()) {
    const lineRef = (r.line_ref ?? "").trim(), fundingRef = (r.funding_ref ?? "").trim(), type = (r.type ?? "").trim().toUpperCase() || "RECEIPT";
    const cents = parseCents(r.amount ?? ""), receivedOn = (r.received_on ?? "").trim();
    const row: StatementRow = { line: i + 2, lineRef, fundingRef, kind: type === "ADJUSTMENT" ? "ADJUSTMENT" : "RECEIPT", amount: String(cents ?? 0n), receivedOn, outcome: "UNMATCHED" };
    const invalid = !lineRef ? "Missing line reference" : !fundingRef ? "Missing funding reference" : !["RECEIPT", "ADJUSTMENT"].includes(type) ? "Type must be receipt or adjustment"
      : cents === null || cents === 0n ? "Invalid amount" : type === "RECEIPT" && cents < 0n ? "A negative line must be an adjustment"
      : !/^\d{4}-\d{2}-\d{2}$/.test(receivedOn) || Number.isNaN(Date.parse(receivedOn)) ? "Date must be YYYY-MM-DD" : null;
    const key = dedupeKey(input.partnerId, lineRef);
    if (invalid) Object.assign(row, { outcome: "INVALID", message: invalid });
    else if (seen.has(key)) Object.assign(row, { outcome: "DUPLICATE", message: "Repeated in this file" });
    else if (await db.revenueReceipt.findUnique({ where: { dedupeKey: key }, select: { id: true } })) Object.assign(row, { outcome: "DUPLICATE", message: "Already recorded" });
    else if (await findFunding(db, input.partnerId, fundingRef)) row.outcome = "MATCHED";
    else row.message = "No funding with this reference";
    seen.add(key);
    rows.push(row);
  }
  return db.$transaction(async (tx) => {
    const imp = await tx.statementImport.create({ data: { partnerId: input.partnerId, statementRef: input.statementRef.trim(), fileName: input.fileName.slice(0, 200), fileSha256, rows, uploadedBy: actor.userId } });
    await audit(tx, actor, "statement.previewed", "StatementImport", imp.id, { lines: rows.length });
    return imp;
  });
}

const findFunding = (tx: Tx, partnerId: string, externalRef: string) =>
  tx.funding.findFirst({ where: { externalRef, submission: { partnerId } }, select: { id: true } });

export async function commitStatement(actor: Actor, importId: string) {
  requirePermission(actor, "finance.manage");
  return serializable(async (tx) => {
    const mode = await assertModeAllowed(tx);
    const imp = await tx.statementImport.findUnique({ where: { id: importId } });
    if (!imp || imp.status !== "PREVIEW") throw conflict("This statement was already processed.");
    const rows = imp.rows as unknown as StatementRow[];
    if (rows.some((r) => r.outcome === "INVALID")) throw new AppError("Fix the invalid lines and upload the statement again.");
    let created = 0;
    for (const r of rows.filter((x) => x.outcome !== "DUPLICATE")) {
      const key = dedupeKey(imp.partnerId, r.lineRef);
      if (await tx.revenueReceipt.findUnique({ where: { dedupeKey: key }, select: { id: true } })) continue;
      const funding = await findFunding(tx, imp.partnerId, r.fundingRef);
      await tx.revenueReceipt.create({
        data: { partnerId: imp.partnerId, importId, statementRef: imp.statementRef, dedupeKey: key, externalFundingRef: r.fundingRef, fundingId: funding?.id, kind: r.kind, amountCents: BigInt(r.amount), receivedOn: new Date(r.receivedOn), status: funding ? "MATCHED" : "UNMATCHED", mode },
      });
      created++;
    }
    await tx.statementImport.update({ where: { id: importId }, data: { status: "COMMITTED", committedBy: actor.userId, committedAt: new Date() } });
    await audit(tx, actor, "statement.committed", "StatementImport", importId, { created });
    return created;
  });
}

export async function discardStatement(actor: Actor, importId: string) {
  requirePermission(actor, "finance.manage");
  const imp = await db.statementImport.findUnique({ where: { id: importId } });
  if (imp?.status !== "PREVIEW") throw conflict("Only a preview can be discarded.");
  // Released so that a corrected copy, or the same file later, can be uploaded.
  await db.statementImport.update({ where: { id: importId }, data: { status: "DISCARDED", fileSha256: `discarded:${importId}` } });
  await audit(db, actor, "statement.discarded", "StatementImport", importId);
}

export async function matchReceipt(actor: Actor, receiptId: string, fundingRef: string) {
  requirePermission(actor, "finance.manage");
  await serializable(async (tx) => {
    const r = await tx.revenueReceipt.findUnique({ where: { id: receiptId } });
    if (!r || r.status !== "UNMATCHED") throw conflict("This receipt is already matched.");
    const f = await findFunding(tx, r.partnerId, fundingRef.trim());
    if (!f) throw notFound("Funding");
    await tx.revenueReceipt.update({ where: { id: receiptId }, data: { fundingId: f.id, status: "MATCHED" } });
    await audit(tx, actor, "receipt.matched", "RevenueReceipt", receiptId, { fundingRef });
  });
}

/** A statement line is not money. This is the confirmation that the cash is in the bank. */
export async function clearReceipt(actor: Actor, receiptId: string) {
  requirePermission(actor, "finance.manage");
  return serializable(async (tx) => {
    await assertModeAllowed(tx);
    const r = await tx.revenueReceipt.findUnique({ where: { id: receiptId }, include: { funding: { include: { submission: true } } } });
    if (!r) throw notFound("Receipt");
    if (r.status !== "MATCHED" || !r.funding) throw conflict(r.status === "UNMATCHED" ? "Match this receipt to a funding first." : "This receipt was already cleared.");
    await tx.revenueReceipt.update({ where: { id: receiptId }, data: { status: "CLEARED", clearedBy: actor.userId, clearedAt: new Date() } });
    await post(tx, { book: "PARTNER_REVENUE", key: `receipt:${r.id}`, description: "Partner fee cleared", refType: "RevenueReceipt", refId: r.id, mode: r.mode }, { account: "CASH" }, { account: "PARTNER_REVENUE" }, r.amountCents);
    const result = await accrue(tx, receiptId);
    if (r.funding.submission.status === "FUNDED") {
      await tx.submission.update({ where: { id: r.funding.submissionId }, data: { status: "COMMISSION_PAID" } });
      await tx.submissionStatusEvent.create({ data: { submissionId: r.funding.submissionId, from: "FUNDED", to: "COMMISSION_PAID", actorUserId: actor.userId } });
    }
    await audit(tx, actor, "receipt.cleared", "RevenueReceipt", receiptId, { posted: result.posted, exception: result.exception ?? null });
    return result;
  });
}

/** The partner took a payment back. The original stays on the books and a mirror receipt cancels it. */
export async function reverseReceipt(actor: Actor, receiptId: string, reason: string) {
  requirePermission(actor, "finance.manage");
  if (reason.trim().length < 5) throw new AppError("Give the reason for the reversal.");
  try {
    return await serializable(async (tx) => {
      const mode = await assertModeAllowed(tx);
      const r = await tx.revenueReceipt.findUnique({ where: { id: receiptId } });
      if (!r) throw notFound("Receipt");
      if (r.status !== "CLEARED" || r.kind !== "RECEIPT") throw conflict("Only a cleared receipt can be reversed.");
      await tx.revenueReceipt.update({ where: { id: receiptId }, data: { status: "REVERSED" } });
      const rev = await tx.revenueReceipt.create({
        data: { partnerId: r.partnerId, fundingId: r.fundingId, statementRef: r.statementRef, dedupeKey: `${r.dedupeKey}:reversal`, externalFundingRef: r.externalFundingRef, kind: "REVERSAL", reversalOfId: r.id, amountCents: -r.amountCents, receivedOn: new Date(), status: "CLEARED", clearedBy: actor.userId, clearedAt: new Date(), mode },
      });
      await post(tx, { book: "PARTNER_REVENUE", key: `receipt:${rev.id}`, description: "Partner fee reversed", refType: "RevenueReceipt", refId: rev.id, mode }, { account: "CASH" }, { account: "PARTNER_REVENUE" }, rev.amountCents);
      await reverseUnpaidEntries(tx, r.id, "Partner reversed the payment");
      const result = await accrue(tx, rev.id);
      await audit(tx, actor, "receipt.reversed", "RevenueReceipt", receiptId, { reason });
      return result;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("This receipt was already reversed.");
    throw e;
  }
}

export async function listReceipts(actor: Actor, q: { page: number; status?: string; partner?: string }) {
  requirePermission(actor, "finance.read");
  const where: Prisma.RevenueReceiptWhereInput = { ...(q.status ? { status: q.status } : {}), ...(q.partner ? { partner: { code: q.partner } } : {}) };
  const [rows, total] = await Promise.all([
    db.revenueReceipt.findMany({ where, ...pageArgs(q.page), orderBy: { createdAt: "desc" }, include: { partner: { select: { name: true } }, funding: { include: { submission: { select: { id: true, submissionNumber: true } } } } } }),
    db.revenueReceipt.count({ where }),
  ]);
  return { rows, total };
}
