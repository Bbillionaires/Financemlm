import Link from "next/link";
import { FileLink } from "@/components/documents";
import { ReviewForm } from "@/components/staff-forms";
import { Badge, Empty, PageHead, Pager, Section, Table } from "@/components/ui";
import { formatDay, formatTime, pageOf, type Query } from "@/lib/format";
import { listApplications } from "@/server/applications";
import { categoryLabel } from "@/server/catalog/defaults";
import { reviewQueue } from "@/server/documents/service";
import { staffPage } from "@/server/session";
export default async function Queue({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await staffPage("documents.review"), page = pageOf(await searchParams);
  const [docs, ...lists] = await Promise.all([reviewQueue(a, page), ...(["SUBMITTED", "IN_REVIEW", "READY"] as const).map((status) => listApplications(a, { page: 1, status }))]);
  const names = ["New", "In review", "Ready for a partner"];
  return (
    <>
      <PageHead title="Preparation queue" lead="Work from the top. We check that a file is complete. We never decide credit." />
      {lists.map((l, i) => <Section key={names[i]} title={names[i]!} aside={<span className="text-soft">{l.total}</span>}><Table caption={names[i]!} head={["Application", "Customer", "Product", "Submitted"]} empty="Nothing here." rows={l.rows.map((r) => ({ key: r.id, cells: [<Link key="l" className="link" href={`/admin/applications/${r.id}`}>{r.applicationNumber}</Link>, `${r.client.firstName} ${r.client.lastName}`, r.productVersion.product.name, formatDay(r.submittedAt)] }))} /></Section>)}
      <Section title="Documents to check" aside={<span className="text-soft">{docs.total}</span>}>
        {docs.rows.length ? <ul className="grid gap-4">{docs.rows.map((v) => <li key={v.id} className="rounded-md border border-line p-4"><div className="mb-3 flex flex-wrap items-baseline gap-x-4 gap-y-1"><FileLink v={v}>{v.document.title}</FileLink><span>{categoryLabel(v.document.category)}</span><Badge status={v.state} /><span className="text-sm text-soft">{v.document.client.firstName} {v.document.client.lastName}, {formatTime(v.createdAt)}</span>{v.document.links.map((l) => <Link key={l.id} className="link text-sm" href={`/admin/applications/${l.application.id}`}>{l.application.applicationNumber}</Link>)}</div>{v.state === "NEEDS_REVIEW" && <ReviewForm id={v.id} />}</li>)}</ul> : <Empty>No documents are waiting.</Empty>}
        <Pager page={page} total={docs.total} path="/admin/queue" />
      </Section>
    </>
  );
}
