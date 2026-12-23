import Link from "next/link";
import { clear, match, reverse, uploadStatement } from "@/app/actions/admin";
import { Field, Form } from "@/components/form";
import { Badge, Filters, More, options, PageHead, Pager, Section, Table } from "@/components/ui";
import { db } from "@/lib/db";
import { formatDate, formatDay, label, one, pageOf, pick, type Query } from "@/lib/format";
import { formatCents } from "@/lib/money";
import { can } from "@/server/actor";
import { listReceipts, STATEMENT_COLUMNS } from "@/server/finance/receipts";
import { partnerOptions } from "@/server/report-filter";
import { staffPage } from "@/server/session";
const S = ["UNMATCHED", "MATCHED", "CLEARED", "REVERSED"] as const;
export default async function Reconcile({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await staffPage("finance.read"), q = await searchParams, page = pageOf(q), manage = can(a, "finance.manage");
  const [{ rows, total }, partners, list, imports] = await Promise.all([listReceipts(a, { page, status: pick(one(q, "status"), S), partner: one(q, "partner") }), partnerOptions(), db.partner.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }), db.statementImport.findMany({ orderBy: { createdAt: "desc" }, take: 10, include: { partner: { select: { name: true } } } })]);
  return (
    <>
      <PageHead title="Reconcile" lead="Import a partner's fee statement, check it, then clear each line once the money is in the bank. Commissions exist only for cleared money." />
      {manage && <div className="mb-10"><More summary="Import a statement" open={!imports.length}><Form action={uploadStatement} submit="Check the file" className="grid gap-4 sm:grid-cols-3"><Field name="partnerId" label="Partner" options={list.map((p) => ({ value: p.id, label: p.name }))} /><Field name="statementRef" label="Statement reference" /><Field name="file" label="File (CSV or Excel)" type="file" accept=".csv,.xlsx" /></Form><p className="mt-3 text-sm text-soft">Columns: {STATEMENT_COLUMNS.join(", ")}. Type is receipt or adjustment. Dates are YYYY-MM-DD.</p></More></div>}
      <Section title="Receipts"><Filters query={q} fields={[{ name: "partner", label: "Partner", options: partners }, { name: "status", label: "Status", options: options(S) }]} />
        <Table caption="Receipts" head={["Received", "Partner", "Statement", "Funding", "Type", "Amount", "Status", ""]} right={[5]} empty="No receipts." rows={rows.map((r) => ({ key: r.id, cells: [formatDate(r.receivedOn), r.partner.name, r.statementRef, r.funding ? <Link key="l" className="link" href={`/admin/submissions/${r.funding.submission.id}`}>{r.externalFundingRef}</Link> : r.externalFundingRef, label(r.kind), formatCents(r.amountCents), <Badge key="b" status={r.status} />,
          manage && (r.status === "MATCHED" ? <Form key="c" action={clear} hidden={{ id: r.id }} submit="Money is in the bank" small confirm={`Confirm that ${formatCents(r.amountCents)} is in the bank? This posts commissions.`} />
            : r.status === "UNMATCHED" ? <Form key="m" action={match} hidden={{ id: r.id }} submit="Match" tone="quiet" small className="flex flex-wrap items-end gap-2"><Field name="fundingRef" label="Funding reference" hideLabel placeholder="Funding reference" /></Form>
            : r.status === "CLEARED" && r.kind === "RECEIPT" ? <details key="r"><summary className="link text-sm">Reverse</summary><Form action={reverse} hidden={{ id: r.id }} submit="Reverse" tone="danger" small className="mt-2 grid gap-2"><Field name="reason" label="Why did the partner take it back?" /></Form></details> : null)] }))} />
        <Pager page={page} total={total} path="/admin/reconcile" query={q} /></Section>
      <Section title="Recent imports"><Table caption="Imports" head={["Statement", "Partner", "File", "Status", "Uploaded"]} empty="None yet." rows={imports.map((i) => ({ key: i.id, cells: [<Link key="l" className="link" href={`/admin/reconcile/${i.id}`}>{i.statementRef}</Link>, i.partner.name, i.fileName, <Badge key="b" status={i.status} />, formatDay(i.createdAt)] }))} /></Section>
    </>
  );
}
