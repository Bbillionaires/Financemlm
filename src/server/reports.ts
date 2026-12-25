import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { AppError, forbidden } from "@/lib/errors";
import { centsToDecimal, formatBps } from "@/lib/money";
import { toCsv, toXlsx } from "@/lib/tabular";
import { can, requireMember, requirePermission, type Actor } from "./actor";
import { audit } from "./audit";
import { memberCommissions } from "./finance/commissions";
import { finalPayouts } from "./finance/payouts";

export type ReportFilter = { product?: string; member?: string; state?: string; partner?: string; status?: string; from?: Date; to?: Date; received?: "yes" | "no" };

/** One row per funding, or per unfunded submission. Every dashboard figure and export is derived from these rows. */
type Row = {
  applicationNumber: string; submissionNumber: string; product: string; state: string; partner: string; memberNumber: string | null; status: string; submittedAt: Date | null; fundedOn: Date | null;
  requestedCents: bigint; fundedCents: bigint; expectedCents: bigint; receivedCents: bigint; commissionCents: bigint; mode: string;
};
const conditions = (f: ReportFilter) => {
  const w: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (f.product) w.push(Prisma.sql`p."code" = ${f.product}`);
  if (f.member) w.push(Prisma.sql`m."memberNumber" = ${f.member.toUpperCase()}`);
  if (f.state) w.push(Prisma.sql`a."jurisdiction" = ${f.state.toUpperCase()}`);
  if (f.partner) w.push(Prisma.sql`pa."code" = ${f.partner}`);
  if (f.status) w.push(Prisma.sql`s."status"::text = ${f.status}`);
  if (f.from) w.push(Prisma.sql`COALESCE(s."submittedAt", s."createdAt") >= ${f.from}`);
  if (f.to) w.push(Prisma.sql`COALESCE(s."submittedAt", s."createdAt") < ${f.to}`);
  if (f.received === "yes") w.push(Prisma.sql`COALESCE(r.received, 0) > 0`);
  if (f.received === "no") w.push(Prisma.sql`fu."id" IS NOT NULL AND COALESCE(r.received, 0) = 0`);
  return Prisma.join(w, " AND ");
};
const FROM = Prisma.sql`
  FROM "Submission" s JOIN "Application" a ON a."id" = s."applicationId" JOIN "Product" p ON p."id" = s."productId" JOIN "Partner" pa ON pa."id" = s."partnerId"
  LEFT JOIN "Member" m ON m."id" = a."attributedMemberId" LEFT JOIN "Funding" fu ON fu."submissionId" = s."id"
  LEFT JOIN LATERAL (SELECT SUM(x."amountCents") AS received FROM "RevenueReceipt" x WHERE x."fundingId" = fu."id" AND x."status" IN ('CLEARED','REVERSED')) r ON TRUE
  LEFT JOIN LATERAL (SELECT SUM(c."amountCents") AS commission FROM "CommissionEntry" c WHERE c."fundingId" = fu."id" AND c."receiptId" IS NOT NULL AND c."status" NOT IN ('SUPERSEDED','REVERSED')) c ON TRUE`;

export async function overview(actor: Actor, f: ReportFilter) {
  if (!actor.roles.length) throw forbidden();
  const money = can(actor, "reports.read");
  const where = conditions(f);
  const [sums] = await db.$queryRaw<{ submissions: bigint; attributed: bigint; funded: bigint; fundedCents: bigint; expected: bigint; received: bigint; commission: bigint }[]>`
    SELECT COUNT(DISTINCT s."id") AS submissions, COUNT(DISTINCT s."id") FILTER (WHERE a."attributedMemberId" IS NOT NULL) AS attributed, COUNT(fu."id") AS funded,
      COALESCE(SUM(fu."fundedCents"),0)::bigint AS "fundedCents", COALESCE(SUM(fu."expectedFeeCents"),0)::bigint AS expected, COALESCE(SUM(r.received),0)::bigint AS received, COALESCE(SUM(c.commission),0)::bigint AS commission
    ${FROM} WHERE ${where}`;
  const byProduct = await db.$queryRaw<{ name: string; submissions: bigint; fundedCents: bigint }[]>`
    SELECT p."name", COUNT(DISTINCT s."id") AS submissions, COALESCE(SUM(fu."fundedCents"),0)::bigint AS "fundedCents" ${FROM} WHERE ${where} GROUP BY p."name" ORDER BY 3 DESC, 2 DESC LIMIT 8`;
  const [applications, subs, exceptions, holds, disputes, dead, duplicates, duplicateApps, suspended, openRequests, privacy, tickets] = await Promise.all([
    db.application.count({ where: { status: { not: "DRAFT" } } }),
    db.subscription.findMany({ where: { status: { in: ["ACTIVE", "TRIAL", "PAST_DUE"] } }, select: { status: true, planVersion: { select: { plan: { select: { name: true } } } } } }),
    db.calculationException.count({ where: { status: "OPEN" } }), db.commissionEntry.count({ where: { status: "COMPLIANCE_HOLD" } }), db.dispute.count({ where: { status: "OPEN" } }), db.outboxJob.count({ where: { status: "DEAD" } }),
    db.client.count({ where: { possibleDuplicateOf: { not: null } } }), db.application.count({ where: { duplicateFlag: { not: null }, status: { in: ["SUBMITTED", "IN_REVIEW", "DOCUMENTS_REQUESTED", "READY"] } } }),
    db.paymentProviderAccount.count({ where: { status: "SUSPENDED" } }), db.documentRequest.count({ where: { status: "OPEN" } }), db.dataRequest.count({ where: { status: "OPEN" } }), db.supportTicket.count({ where: { status: "OPEN" } }),
  ]);
  const finals = can(actor, "finance.read") ? (await finalPayouts(actor)).filter((p) => p.open && p.next !== "In a batch").length : 0;
  const plans = Object.entries(Object.groupBy(subs, (s) => s.planVersion.plan.name)).map(([name, l]) => ({ name, count: l!.length }));
  const flags = [
    { label: "Commission calculations blocked", count: exceptions, href: "/admin/commissions" }, { label: "Commissions on compliance hold", count: holds, href: "/admin/commissions?status=COMPLIANCE_HOLD" }, { label: "Open commission disputes", count: disputes, href: "/admin/commissions" },
    { label: "Possible duplicate customers", count: duplicates, href: "/admin/clients" }, { label: "Possible duplicate applications", count: duplicateApps, href: "/admin/applications" }, { label: "Suspended payment processors", count: suspended, href: "/admin/billing" },
    { label: "Background jobs that gave up", count: dead, href: "/admin/integrations" }, { label: "Open privacy requests", count: privacy, href: "/admin/clients/requests" },
    { label: "Final payouts due to former members", count: finals, href: "/admin/payouts" },
  ].filter((x) => x.count > 0);
  const s = sums!;
  return {
    applications, submissions: Number(s.submissions), attributed: Number(s.attributed), fundedCount: Number(s.funded), openRequests, tickets, flags, plans, pastDue: subs.filter((x) => x.status === "PAST_DUE").length,
    byProduct: byProduct.map((r) => ({ ...r, submissions: Number(r.submissions), fundedCents: money ? r.fundedCents : 0n })),
    money: money ? { funded: s.fundedCents, expected: s.expected, received: s.received, outstanding: s.expected > s.received ? s.expected - s.received : 0n, commission: s.commission, retained: s.received - s.commission } : null,
  };
}

// ───────── Exports ─────────

type Sheet = { columns: string[]; rows: string[][] };
const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? "";
const LIMIT = 10_000;
export const EXPORTS = { pipeline: "Submissions, funding and revenue", applications: "Applications", commissions: "Commission entries", journal: "Accounting journal", audit: "Audit log" } as const;
export type ExportKind = keyof typeof EXPORTS;

async function sheet(actor: Actor, kind: ExportKind, f: ReportFilter, pii: boolean): Promise<Sheet> {
  if (kind === "pipeline") {
    requirePermission(actor, "reports.read");
    const rows = await db.$queryRaw<Row[]>`
      SELECT a."applicationNumber", s."submissionNumber", p."name" AS product, a."jurisdiction" AS state, pa."name" AS partner, m."memberNumber", s."status"::text AS status, s."submittedAt", fu."fundedOn", s."requestedCents", COALESCE(fu."fundedCents",0)::bigint AS "fundedCents",
        COALESCE(fu."expectedFeeCents",0)::bigint AS "expectedCents", COALESCE(r.received,0)::bigint AS "receivedCents", COALESCE(c.commission,0)::bigint AS "commissionCents", s."mode" ${FROM} WHERE ${conditions(f)} ORDER BY s."createdAt" DESC LIMIT ${LIMIT}`;
    return {
      columns: ["application", "submission", "product", "state", "partner", "member", "status", "submitted_on", "funded_on", "requested_usd", "funded_usd", "expected_fee_usd", "received_fee_usd", "member_commission_usd", "retained_usd", "mode"],
      rows: rows.map((r) => [r.applicationNumber, r.submissionNumber, r.product, r.state, r.partner, r.memberNumber ?? "", r.status, day(r.submittedAt), day(r.fundedOn), ...[r.requestedCents, r.fundedCents, r.expectedCents, r.receivedCents, r.commissionCents, r.receivedCents - r.commissionCents].map(centsToDecimal), r.mode]),
    };
  }
  if (kind === "applications") {
    requirePermission(actor, "clients.read");
    const rows = await db.application.findMany({
      where: { status: { not: "DRAFT" }, ...(f.state ? { jurisdiction: f.state.toUpperCase() } : {}), ...(f.product ? { productVersion: { product: { code: f.product } } } : {}), ...(f.member ? { attributedMember: { memberNumber: f.member.toUpperCase() } } : {}), ...(f.from || f.to ? { submittedAt: { gte: f.from, lt: f.to } } : {}) },
      include: { client: true, productVersion: { include: { product: true } }, attributedMember: true }, orderBy: { submittedAt: "desc" }, take: LIMIT,
    });
    return {
      columns: ["application", "customer", "product", "state", "status", "amount_usd", "submitted_on", "member", ...(pii ? ["first_name", "last_name", "email", "phone"] : [])],
      rows: rows.map((r) => [r.applicationNumber, r.client.clientNumber, r.productVersion.product.name, r.jurisdiction, r.status, centsToDecimal(r.amountCents), day(r.submittedAt), r.attributedMember?.memberNumber ?? "", ...(pii ? [r.client.firstName, r.client.lastName, r.client.email, r.client.phone ?? ""] : [])]),
    };
  }
  if (kind === "commissions") {
    requirePermission(actor, "finance.read");
    const rows = await db.commissionEntry.findMany({ where: { status: { not: "SUPERSEDED" }, ...(f.member ? { member: { memberNumber: f.member.toUpperCase() } } : {}), ...(f.from || f.to ? { createdAt: { gte: f.from, lt: f.to } } : {}) }, include: { member: true, funding: true }, orderBy: { createdAt: "desc" }, take: LIMIT });
    return { columns: ["created_on", "member", "kind", "level", "funding_ref", "basis_usd", "rate", "amount_usd", "status", "reason", "mode"], rows: rows.map((r) => [day(r.createdAt), r.member.memberNumber, r.kind, String(r.level), r.funding?.externalRef ?? "", centsToDecimal(r.basisCents), formatBps(r.rateBps), centsToDecimal(r.amountCents), r.status, r.statusReason ?? "", r.mode]) };
  }
  if (kind === "journal") {
    requirePermission(actor, "finance.read");
    const rows = await db.journalLine.findMany({ where: f.from || f.to ? { entry: { postedAt: { gte: f.from, lt: f.to } } } : {}, include: { entry: true }, orderBy: { entry: { postedAt: "desc" } }, take: LIMIT });
    return { columns: ["posted_at", "entry", "book", "description", "account", "debit_usd", "credit_usd", "mode"], rows: rows.map((r) => [r.entry.postedAt.toISOString(), r.entryId, r.entry.book, r.entry.description, r.account, centsToDecimal(r.debitCents), centsToDecimal(r.creditCents), r.entry.mode]) };
  }
  requirePermission(actor, "audit.read");
  const rows = await db.auditEvent.findMany({ where: f.from || f.to ? { createdAt: { gte: f.from, lt: f.to } } : {}, orderBy: { createdAt: "desc" }, take: LIMIT });
  return { columns: ["at", "actor_kind", "actor_id", "action", "target_type", "target_id", "detail"], rows: rows.map((r) => [r.createdAt.toISOString(), r.actorKind, r.actorUserId ?? "", r.action, r.targetType, r.targetId ?? "", JSON.stringify(r.detail)]) };
}

const encode = (s: Sheet, format: "csv" | "xlsx") => (format === "csv" ? Buffer.from(toCsv(s.columns, s.rows)) : Buffer.from(toXlsx(s.columns, s.rows)));

/** No names or contact details unless they are asked for with a reason, which is kept in the audit log. */
export async function exportReport(actor: Actor, kind: string, format: "csv" | "xlsx", f: ReportFilter, pii?: { reason: string }) {
  if (!(kind in EXPORTS)) throw new AppError("Unknown export.");
  if (pii) {
    if (kind !== "applications" || !actor.roles.some((r) => r === "SUPERADMIN" || r === "COMPLIANCE")) throw forbidden("Personal details are not available in this export.");
    if (pii.reason.trim().length < 10) throw new AppError("Explain why personal details are needed.");
  }
  const s = await sheet(actor, kind as ExportKind, f, Boolean(pii));
  await audit(db, actor, "report.exported", "Report", null, { kind, format, rows: s.rows.length, personalDetails: Boolean(pii), ...(pii ? { reason: pii.reason } : {}) });
  return { name: `${kind}-${day(new Date())}.${format}`, data: encode(s, format) };
}

export async function memberStatement(actor: Actor, format: "csv" | "xlsx") {
  requireMember(actor);
  const rows: string[][] = [];
  for (let page = 1; ; page++) {
    const r = await memberCommissions(actor, page);
    rows.push(...r.rows.map((c) => [day(c.createdAt), c.reference, c.kind === "DIRECT" ? "Direct" : `Override level ${c.level}`, centsToDecimal(c.basisCents), formatBps(c.rateBps), centsToDecimal(c.amountCents), c.status, c.statusReason ?? ""]));
    if (rows.length >= r.total || !r.rows.length) break;
  }
  await audit(db, actor, "member.statement_exported", "Member", actor.memberId);
  return { name: `commission-statement-${day(new Date())}.${format}`, data: encode({ columns: ["date", "reference", "type", "basis_usd", "rate", "amount_usd", "status", "reason"], rows }, format) };
}
