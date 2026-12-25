import { checkPayee, dropBatch, newBatch, paidBatch, signBatch } from "@/app/actions/admin";
import { Field, Form } from "@/components/form";
import { Badge, Empty, More, Note, PageHead, Pager, Section, Table } from "@/components/ui";
import { db } from "@/lib/db";
import { formatDay, formatTime, label, pageOf, type Query } from "@/lib/format";
import { formatCents, sum } from "@/lib/money";
import { can } from "@/server/actor";
import { finalPayouts, listBatches, previewPayouts } from "@/server/finance/payouts";
import { staffPage } from "@/server/session";
export default async function Payouts({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await staffPage("finance.read"), page = pageOf(await searchParams), manage = can(a, "finance.manage");
  const [ready, { rows, total }, payees, finals] = await Promise.all([previewPayouts(a), listBatches(a, page), db.payeeProfile.findMany({ where: { verifiedAt: null }, include: { member: { select: { displayName: true, memberNumber: true } } }, take: 50 }), finalPayouts(a)]);
  const people = new Map((await db.user.findMany({ where: { id: { in: rows.flatMap((b) => b.approvals.map((x) => x.userId)) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return (
    <>
      <PageHead title="Payouts" lead="Approved commissions become a batch. Two different people approve it, finance pays it through the bank, then records the confirmation. This system never moves money itself." />
      <Section title="Ready to pay">{ready.payable.length ? <div className="flex flex-wrap items-center justify-between gap-4"><p className="text-xl"><strong className="tabular-nums">{formatCents(sum(ready.payable.map((p) => p.amountCents)))}</strong> to {ready.payable.length} {ready.payable.length === 1 ? "member" : "members"}</p>{manage && <Form action={newBatch} submit="Create batch" />}</div> : <Empty>No approved balance is ready to pay.</Empty>}
        {ready.skipped.length > 0 && <div className="mt-5"><Table caption="Not included" head={["Not included", "Balance", "Why"]} right={[1]} empty="" rows={ready.skipped.map((s) => ({ key: s.memberNumber, cells: [s.memberNumber, formatCents(s.amountCents), s.reason] }))} /></div>}</Section>
      {finals.length > 0 && <Section title="Final payouts" lead="Members who left with a balance under the smallest payout. Pay each one inside its window."><Table caption="Final payouts" head={["Member", "Balance", "Left", "Pay from", "Pay by", "Next step"]} right={[1]} empty="" rows={finals.map((p) => ({ key: p.memberId, cells: [`${p.displayName} (${p.memberNumber})`, formatCents(p.amountCents), formatDay(p.leftAt), formatDay(p.from), <span key="by" className={p.overdue ? "font-bold text-bad" : ""}>{formatDay(p.by)}{p.overdue && " (overdue)"}</span>, p.next] }))} /></Section>}
      <Section title="Batches">{rows.length ? <ul className="grid gap-5">{rows.map((b) => (
        <li key={b.id} className="rounded-md border border-line p-4">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-3"><h3 className="text-lg font-bold">{b.batchNumber} <Badge status={b.status} /></h3><p className="text-lg font-bold tabular-nums">{formatCents(b.totalCents)}</p></div>
          <p className="text-sm text-soft">Created {formatTime(b.createdAt)}. Approvals: {b.approvals.length ? b.approvals.map((x) => people.get(x.userId) ?? "Unknown").join(" and ") : "none"} ({b.approvals.length} of 2){b.bankConfirmation && `. Bank confirmation ${b.bankConfirmation}, ${formatDay(b.paidAt)}`}</p>
          <div className="my-3"><Table caption={`Members in ${b.batchNumber}`} head={["Member", "Amount"]} right={[1]} empty="" rows={b.items.map((i) => ({ key: i.id, cells: [`${i.member.displayName} (${i.member.memberNumber})`, formatCents(i.amountCents)] }))} /></div>
          <div className="flex flex-wrap items-end gap-3">
            {b.status === "PENDING_APPROVAL" && can(a, "payouts.approve") && !b.approvals.some((x) => x.userId === a.userId) && <Form action={signBatch} hidden={{ id: b.id }} submit="Approve" small confirm={`Approve ${b.batchNumber} for ${formatCents(b.totalCents)}?`} />}
            {["APPROVED", "EXPORTED"].includes(b.status) && manage && <form method="post" action={`/api/exports/payout/${b.id}`}><button className="btn btn-quiet btn-small">Download payment file</button></form>}
            {b.status === "EXPORTED" && manage && <Form action={paidBatch} hidden={{ id: b.id }} submit="Record as paid" small className="flex flex-wrap items-end gap-2"><Field name="bankConfirmation" label="Bank confirmation number" /></Form>}
            {["PENDING_APPROVAL", "APPROVED", "EXPORTED"].includes(b.status) && manage && <details><summary className="link text-sm">Cancel batch</summary><Form action={dropBatch} hidden={{ id: b.id }} submit="Cancel batch" tone="danger" small className="mt-2 grid gap-2"><Field name="reason" label="Reason" hint={b.status === "EXPORTED" ? "Make sure that the bank has not sent it." : undefined} /></Form></details>}
          </div>
        </li>))}</ul> : <Empty>No batches yet.</Empty>}<Pager page={page} total={total} path="/admin/payouts" /></Section>
      <Section title="Payees to verify" lead="Tax forms and bank details stay with the bank or tax provider. Record only their status and the bank's payee reference.">
        {payees.length ? <div className="grid gap-3">{payees.map((p) => <More key={p.memberId} summary={`${p.member.displayName} (${p.member.memberNumber}), tax form ${label(p.taxFormStatus).toLowerCase()}`}><p className="mb-3">Legal name: {p.legalName}</p>{manage && a.memberId !== p.memberId ? <Form action={checkPayee} hidden={{ memberId: p.memberId }} submit="Save" className="grid items-end gap-4 sm:grid-cols-4"><Field name="taxFormStatus" label="Tax form" options={[{ value: "NOT_RECEIVED", label: "Not received" }, { value: "RECEIVED", label: "Received" }, { value: "VERIFIED", label: "Verified" }]} defaultValue={p.taxFormStatus} /><Field name="bankPayeeRef" label="Bank payee reference" required={false} defaultValue={p.bankPayeeRef ?? ""} /><Field name="accountLast4" label="Account, last 4" maxLength={4} required={false} defaultValue={p.accountLast4 ?? ""} /></Form> : <Note>Someone else in finance must verify this payee.</Note>}</More>)}</div> : <Empty>Nobody is waiting.</Empty>}
      </Section>
    </>
  );
}
