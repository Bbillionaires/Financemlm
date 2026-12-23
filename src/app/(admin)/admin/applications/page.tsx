import Link from "next/link";
import { Badge, Filters, options, PageHead, Pager, Table } from "@/components/ui";
import { ApplicationStatus } from "@/generated/prisma/enums";
import { formatDay, one, pageOf, pick, type Query } from "@/lib/format";
import { formatCents } from "@/lib/money";
import { listApplications } from "@/server/applications";
import { productOptions, reportFilter, stateFilter } from "@/server/report-filter";
import { staffPage } from "@/server/session";
const STATUSES = Object.values(ApplicationStatus);
export default async function Applications({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await staffPage("clients.read"), q = await searchParams, page = pageOf(q), f = reportFilter(q);
  const [{ rows, total }, products] = await Promise.all([listApplications(a, { page, status: pick(one(q, "status"), STATUSES), search: one(q, "search"), state: f.state, product: f.product, member: f.member, from: f.from, to: f.to }), productOptions()]);
  return (
    <>
      <PageHead title="Applications" />
      <Filters query={q} fields={[{ name: "search", label: "Number, last name or business", type: "search" }, { name: "status", label: "Status", options: options(STATUSES) }, { name: "product", label: "Product", options: products }, { name: "state", label: "State", options: stateFilter }, { name: "member", label: "Member number" }, { name: "from", label: "From", type: "date" }, { name: "to", label: "To", type: "date" }]} />
      <Table caption="Applications" head={["Application", "Customer", "Product", "State", "Amount", "Status", "Submitted", "Referred by"]} right={[4]} empty="No applications match." rows={rows.map((r) => ({ key: r.id, cells: [<Link key="l" className="link" href={`/admin/applications/${r.id}`}>{r.applicationNumber}</Link>, <>{r.client.firstName} {r.client.lastName}{r.business && <span className="block text-sm text-soft">{r.business.legalName}</span>}</>, r.productVersion.product.name, r.jurisdiction, formatCents(r.amountCents, { whole: true }), <><Badge status={r.status} />{r.duplicateFlag && <span className="block text-sm font-medium text-warn">Possible duplicate</span>}</>, formatDay(r.submittedAt), r.attributedMember?.displayName ?? "–"] }))} />
      <Pager page={page} total={total} path="/admin/applications" query={q} />
    </>
  );
}
