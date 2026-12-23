import Link from "next/link";
import { Badge, Filters, options, PageHead, Pager, Table } from "@/components/ui";
import { formatTime, one, pageOf, pick, type Query } from "@/lib/format";
import { staffPage } from "@/server/session";
import { listTickets } from "@/server/support";
const S = ["OPEN", "WAITING", "CLOSED"] as const;
export default async function Tickets({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await staffPage("support.manage"), q = await searchParams, page = pageOf(q), { rows, total } = await listTickets(a, { page, status: pick(one(q, "status"), S) });
  return <><PageHead title="Support" /><Filters query={q} fields={[{ name: "status", label: "Status", options: options(S) }]} /><Table caption="Tickets" head={["Ticket", "Subject", "Status", "Updated"]} empty="No tickets." rows={rows.map((t) => ({ key: t.id, cells: [<Link key="l" className="link" href={`/support/${t.id}`}>{t.ticketNumber}</Link>, t.subject, <Badge key="b" status={t.status}>{t.status === "WAITING" ? "Waiting for them" : undefined}</Badge>, formatTime(t.updatedAt)] }))} /><Pager page={page} total={total} path="/admin/support" query={q} /></>;
}
