import Link from "next/link";
import { Badge, Filters, options, PageHead, Pager, Table } from "@/components/ui";
import { formatDay, one, pageOf, pick, type Query } from "@/lib/format";
import { formatCents, sum } from "@/lib/money";
import { listSubmissions } from "@/server/partners/submissions";
import { partnerOptions, SUBMISSION_STATUSES } from "@/server/report-filter";
import { staffPage } from "@/server/session";
export default async function Submissions({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await staffPage("submissions.read"), q = await searchParams, page = pageOf(q);
  const [{ rows, total }, partners] = await Promise.all([listSubmissions(a, { page, status: pick(one(q, "status"), SUBMISSION_STATUSES), partner: one(q, "partner") }), partnerOptions()]);
  return <><PageHead title="Submissions" lead="One row for each package prepared for a funding partner." /><Filters query={q} fields={[{ name: "partner", label: "Partner", options: partners }, { name: "status", label: "Status", options: options(SUBMISSION_STATUSES) }]} /><Table caption="Submissions" head={["Submission", "Application", "Partner", "Product", "Partner reference", "Status", "Requested", "Funded", "Created"]} right={[6, 7]} empty="No submissions match." rows={rows.map((s) => ({ key: s.id, cells: [<Link key="l" className="link" href={`/admin/submissions/${s.id}`}>{s.submissionNumber}</Link>, s.application.applicationNumber, s.partner.name, s.product.name, s.externalRef ?? "–", <Badge key="b" status={s.status} />, formatCents(s.requestedCents, { whole: true }), s.fundings.length ? formatCents(sum(s.fundings.map((f) => f.fundedCents)), { whole: true }) : "–", formatDay(s.createdAt)] }))} /><Pager page={page} total={total} path="/admin/submissions" query={q} /></>;
}
