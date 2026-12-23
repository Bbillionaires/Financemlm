import { approveEntries, releaseHold, settleDispute, settleException } from "@/app/actions/admin";
import { Field, Form, Submit } from "@/components/form";
import { Badge, Filters, options, PageHead, Pager, Section, Table } from "@/components/ui";
import { CommissionStatus } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { formatDay, one, pageOf, pick, type Query } from "@/lib/format";
import { formatBps, formatCents } from "@/lib/money";
import { can } from "@/server/actor";
import { listCommissions } from "@/server/finance/commissions";
import { staffPage } from "@/server/session";
const S = Object.values(CommissionStatus);
const WHY: Record<string, string> = { MARGIN: "Commissions would exceed the fee left after our reserve and minimum retention.", PROHIBITED_PRODUCT: "Referral pay is prohibited for this product.", NO_PLAN: "The application was frozen without a compensation plan.", NO_RULE: "The plan has no rate for the member's tier.", COMPLIANCE: "No current approval covers paying members here." };
export default async function Commissions({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await staffPage("finance.read"), q = await searchParams, page = pageOf(q), manage = can(a, "finance.manage");
  const [{ rows, total }, blocked, disputes] = await Promise.all([
    listCommissions(a, { page, status: pick(one(q, "status"), S), member: one(q, "member") }),
    db.calculationException.findMany({ where: { status: "OPEN" }, orderBy: { createdAt: "asc" }, take: 50, include: { funding: { select: { externalRef: true } }, receipt: { select: { amountCents: true } } } }),
    db.dispute.findMany({ where: { status: "OPEN" }, orderBy: { createdAt: "asc" }, take: 50, include: { member: { select: { displayName: true, memberNumber: true } }, commissionEntry: { select: { amountCents: true } } } }),
  ]);
  const ready = rows.filter((r) => r.status === "CLEARED" && r.memberId !== a.memberId);
  return (
    <>
      <PageHead title="Commissions">{can(a, "finance.read") && <a className="btn btn-quiet btn-small" href="/api/exports/report?kind=commissions&format=csv">Export CSV</a>}</PageHead>
      {blocked.length > 0 && <Section title="Blocked calculations" lead="Nothing was posted for these. Fix the cause and recalculate, or record that no commission is payable."><ul className="grid gap-4">{blocked.map((x) => <li key={x.id} className="rounded-md border-l-4 border-warn bg-warn/5 p-4"><p className="font-semibold">Funding {x.funding.externalRef}, receipt of {formatCents(x.receipt.amountCents)}</p><p className="mb-3">{WHY[x.code] ?? x.code}</p>{manage && <Form action={settleException} hidden={{ id: x.id }} className="flex flex-wrap items-end gap-3"><Field name="note" label="Reason, if nothing is payable" required={false} /><Submit small name="answer" value="RETRY">Recalculate</Submit><Submit small tone="quiet" name="answer" value="NO_COMMISSION">Nothing payable</Submit></Form>}</li>)}</ul></Section>}
      {disputes.length > 0 && <Section title="Disputes"><ul className="grid gap-4">{disputes.map((d) => <li key={d.id} className="rounded-md border border-line p-4"><p className="font-semibold">{d.member.displayName} ({d.member.memberNumber}), {formatCents(d.commissionEntry.amountCents)}</p><p className="mb-3 whitespace-pre-line">{d.reason}</p>{manage && <Form action={settleDispute} hidden={{ id: d.id }} submit="Resolve" tone="quiet" small className="flex flex-wrap items-end gap-3"><Field name="resolution" label="Answer to the member" /></Form>}</li>)}</ul></Section>}
      <Section title="Entries">
        <Filters query={q} fields={[{ name: "member", label: "Member number" }, { name: "status", label: "Status", options: options(S) }]} />
        <Form action={approveEntries} className="block">
          <Table caption="Commission entries" head={[...(manage ? ["Approve"] : []), "Date", "Member", "Type", "Funding", "Based on", "Rate", "Amount", "Status"]} right={manage ? [5, 6, 7] : [4, 5, 6]} empty="No entries match." rows={rows.map((r) => ({ key: r.id, cells: [...(manage ? [ready.includes(r) ? <input key="c" type="checkbox" name="ids" value={r.id} className="size-5 accent-brand" aria-label={`Approve ${formatCents(r.amountCents)} for ${r.member.displayName}`} /> : null] : []), formatDay(r.createdAt), <>{r.member.displayName}<span className="block text-sm text-soft">{r.member.memberNumber}</span></>, r.kind === "DIRECT" ? "Direct" : `Override, level ${r.level}`, r.funding?.externalRef ?? "Estimate", formatCents(r.basisCents), formatBps(r.rateBps), formatCents(r.amountCents), <><Badge status={r.status} />{r.statusReason && <span className="block text-sm text-soft">{r.statusReason}</span>}</>] }))} />
          {manage && ready.length > 0 && <div className="mt-4"><Submit>Approve selected</Submit></div>}
        </Form>
        <Pager page={page} total={total} path="/admin/commissions" query={q} />
      </Section>
      {manage && rows.some((r) => r.status === "COMPLIANCE_HOLD") && <Section title="On hold" lead="A hold ends only when its cause is gone. It cannot be overridden."><ul className="grid gap-3">{rows.filter((r) => r.status === "COMPLIANCE_HOLD").map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3"><span>{r.member.displayName}, {formatCents(r.amountCents)}: {r.statusReason}</span><Form action={releaseHold} hidden={{ id: r.id }} submit="Check again" tone="quiet" small /></li>)}</ul></Section>}
    </>
  );
}
