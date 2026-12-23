import Link from "next/link";
import { Empty, Figures, Filters, Note, options, PageHead, Section } from "@/components/ui";
import { one, type Query } from "@/lib/format";
import { formatCents } from "@/lib/money";
import { can } from "@/server/actor";
import { partnerOptions, productOptions, reportFilter, stateFilter, SUBMISSION_STATUSES } from "@/server/report-filter";
import { overview } from "@/server/reports";
import { staffPage } from "@/server/session";

const usd = (c: bigint) => formatCents(c, { whole: true });
export default async function Admin({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await staffPage(), q = await searchParams;
  const [d, products, partners] = await Promise.all([overview(a, reportFilter(q)), productOptions(), partnerOptions()]);
  const m = d.money, top = d.byProduct.reduce((x, r) => (m ? (r.fundedCents > x ? r.fundedCents : x) : BigInt(r.submissions) > x ? BigInt(r.submissions) : x), 0n);
  const qs = new URLSearchParams(Object.entries(q).flatMap(([k, v]) => (typeof v === "string" && v ? [[k, v]] : [])));
  return (
    <>
      <PageHead title="Overview">{can(a, "reports.read") && <><a className="btn btn-quiet btn-small" href={`/api/exports/report?kind=pipeline&format=csv&${qs}`}>Export CSV</a><a className="btn btn-quiet btn-small" href={`/api/exports/report?kind=pipeline&format=xlsx&${qs}`}>Export Excel</a></>}</PageHead>
      {one(q, "denied") && <Note tone="warn">Your role does not include that page.</Note>}
      {d.flags.length > 0 && <section aria-label="Needs attention" className="mb-8 rounded-md border-l-4 border-warn bg-warn/5 p-4"><h2 className="mb-1 font-bold">Needs attention</h2><ul className="flex flex-wrap gap-x-8 gap-y-1">{d.flags.map((f) => <li key={f.label}><Link className="link" href={f.href}>{f.label}</Link> <strong className="tabular-nums">{f.count}</strong></li>)}</ul></section>}
      <Filters query={q} fields={[{ name: "product", label: "Product", options: products }, { name: "partner", label: "Partner", options: partners }, { name: "state", label: "State", options: stateFilter }, { name: "status", label: "Submission status", options: options(SUBMISSION_STATUSES) }, { name: "member", label: "Member number" }, { name: "received", label: "Fee received", options: [{ value: "yes", label: "Received" }, { value: "no", label: "Funded, not received" }] }, { name: "from", label: "From", type: "date" }, { name: "to", label: "To", type: "date" }]} />
      <Figures items={[{ label: "Submissions to partners", value: d.submissions, note: `${d.attributed} referred by a member` }, { label: "Fundings", value: d.fundedCount }, ...(m ? [{ label: "Funded volume", value: usd(m.funded) }, { label: "Fees received", value: usd(m.received) }, { label: "Fees outstanding", value: usd(m.outstanding), note: `of ${usd(m.expected)} expected` }, { label: "Member commissions", value: usd(m.commission) }, { label: "Retained revenue", value: usd(m.retained), note: "Received less commissions" }] : [])]} />
      <div className="grid gap-x-10 lg:grid-cols-[3fr_2fr]">
        <Section title={m ? "Funded volume by product" : "Submissions by product"}>
          {d.byProduct.length ? <ul className="grid gap-3">{d.byProduct.map((r) => { const v = m ? r.fundedCents : BigInt(r.submissions); return <li key={r.name}><div className="flex justify-between gap-4"><span>{r.name}</span><span className="tabular-nums"><strong>{m ? usd(v) : r.submissions}</strong>{m && <span className="text-soft">, {r.submissions} {r.submissions === 1 ? "submission" : "submissions"}</span>}</span></div><div className="mt-1 h-2 rounded bg-wash" aria-hidden><div className="h-2 rounded bg-brand" style={{ width: `${top ? Number((v * 100n) / top) : 0}%` }} /></div></li>; })}</ul> : <Empty>No submissions match these filters.</Empty>}
        </Section>
        <Section title="Everything, right now" lead="These counts ignore the filters above.">
          <dl className="divide-y divide-line">{([["Applications received", d.applications], ["Open document requests", d.openRequests], ["Open support tickets", d.tickets], ...d.plans.map((p) => [`${p.name} subscriptions`, p.count] as const), ["Payments past due", d.pastDue]] as [string, number][]).map(([k, v]) => <div key={k} className="flex justify-between py-2"><dt>{k}</dt><dd className="font-bold tabular-nums">{v}</dd></div>)}</dl>
        </Section>
      </div>
    </>
  );
}
