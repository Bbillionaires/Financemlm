import { dispute, savePayee } from "@/app/actions/member";
import { Field, Form } from "@/components/form";
import { LeftNote } from "@/components/left";
import { Badge, Figures, Note, PageHead, Pager, Section, Table } from "@/components/ui";
import { db } from "@/lib/db";
import { formatDay, pageOf, type Query } from "@/lib/format";
import { formatBps, formatCents } from "@/lib/money";
import { memberCommissions, memberRate } from "@/server/finance/commissions";
import { memberPayouts } from "@/server/finance/payouts";
import { memberPage } from "@/server/session";
export default async function Commissions({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await memberPage(), page = pageOf(await searchParams);
  const [c, payouts, payee, rate, me] = await Promise.all([memberCommissions(a, page), memberPayouts(a), db.payeeProfile.findUnique({ where: { memberId: a.memberId } }), memberRate(a), db.member.findUniqueOrThrow({ where: { id: a.memberId }, select: { status: true, leftAt: true } })]);
  const t = c.totals;
  return (
    <>
      <PageHead title="Commissions" lead="An estimate is not a promise. A commission is only cleared after the funding partner's fee has reached our bank."><a className="btn btn-quiet btn-small" href="/api/exports/statement?format=csv">CSV statement</a><a className="btn btn-quiet btn-small" href="/api/exports/statement?format=xlsx">Excel statement</a></PageHead>
      <Figures items={[{ label: "Estimated", value: formatCents((t.ESTIMATED ?? 0n) + (t.AWAITING_FUNDING ?? 0n) + (t.AWAITING_RECEIPT ?? 0n)) }, { label: "On hold or disputed", value: formatCents((t.COMPLIANCE_HOLD ?? 0n) + (t.DISPUTED ?? 0n)) }, { label: "Cleared, not yet paid", value: formatCents((t.CLEARED ?? 0n) + (t.APPROVED ?? 0n)) }, { label: "Paid", value: formatCents(t.PAID ?? 0n) }]} />
      {me.leftAt && <div className="mb-8"><LeftNote leftAt={me.leftAt} /></div>}
      {rate && me.status !== "LEFT" && <Section title="Your rate" lead="Your share of the fee a funding partner pays us. It is set when a customer submits an application, and later changes do not affect that application.">
        <p className="text-3xl font-bold tabular-nums">{formatBps(rate.rateBps)}</p>
        <p className="mt-1">{rate.fromResults ? "Earned from funded results." : "From your membership."} Your customers received {formatCents(rate.volume)} in funding over the last 12 months.</p>
        {rate.next && <p className="mt-1">At {formatCents(rate.next.volumeCents)}, your rate becomes {formatBps(rate.next.rateBps)}. You do not need to buy anything.</p>}
      </Section>}
      <Section title="Activity">
        <Table caption="Commissions" head={["Date", "Reference", "Type", "Based on", "Rate", "Amount", "Status"]} right={[3, 4, 5]} empty="No commissions yet."
          rows={c.rows.map((r) => ({ key: r.id, cells: [formatDay(r.createdAt), r.reference, r.kind === "DIRECT" ? "Direct" : `Override, level ${r.level}`, formatCents(r.basisCents), formatBps(r.rateBps), formatCents(r.amountCents), <div key="s"><Badge status={r.status} />{r.statusReason && <p className="text-sm text-soft">{r.statusReason}</p>}{r.disputes[0]?.resolution && <p className="text-sm text-soft">Answer: {r.disputes[0].resolution}</p>}{["CLEARED", "APPROVED", "COMPLIANCE_HOLD"].includes(r.status) && !r.payoutItemId && <details className="text-sm"><summary className="link">Something wrong?</summary><Form action={dispute} hidden={{ id: r.id }} submit="Dispute" tone="quiet" small className="mt-2 grid gap-2"><Field name="reason" label="What looks wrong?" rows={2} /></Form></details>}</div>] }))} />
        <Pager page={page} total={c.total} path="/member/commissions" />
      </Section>
      <Section title="Payouts"><Table caption="Payouts" head={["Payout", "Amount", "Status", "Sent"]} right={[1]} empty="No payouts yet." rows={payouts.map((p) => ({ key: p.id, cells: [p.batch.batchNumber, formatCents(p.amountCents), <Badge key="b" status={p.batch.status === "PAID" ? "PAID" : "PENDING"}>{p.batch.status === "PAID" ? "Paid" : "In progress"}</Badge>, formatDay(p.batch.paidAt)] }))} /></Section>
      <Section title="How you get paid">
        {payee?.verifiedAt ? <Note tone="good">Verified for {payee.legalName}{payee.accountLast4 && `, account ending ${payee.accountLast4}`}. Saving a new name starts verification again.</Note> : payee ? <Note>We have your name ({payee.legalName}). Finance still needs to verify your tax form and bank details, which you give directly to the bank.</Note> : <p className="mb-4 max-w-2xl text-soft">Start with your legal name. We never ask for bank or tax numbers here.</p>}
        <Form action={savePayee} submit="Save" tone="quiet" className="flex flex-wrap items-end gap-3"><Field name="legalName" label="Legal name for tax reporting" defaultValue={payee?.legalName ?? ""} /></Form>
      </Section>
    </>
  );
}
