import Link from "next/link";
import { Filters, PageHead, Pager, Table } from "@/components/ui";
import { formatDay, one, pageOf, type Query } from "@/lib/format";
import { can } from "@/server/actor";
import { listClients } from "@/server/clients";
import { staffPage } from "@/server/session";
export default async function Clients({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await staffPage("clients.read"), q = await searchParams, page = pageOf(q), { rows, total } = await listClients(a, { page, search: one(q, "search") });
  return <><PageHead title="Customers">{can(a, "members.manage") && <Link className="btn btn-quiet btn-small" href="/admin/clients/requests">Privacy requests</Link>}</PageHead><Filters query={q} fields={[{ name: "search", label: "Name, customer number or exact email", type: "search" }]} /><Table caption="Customers" head={["Customer", "Number", "State", "Applications", "Documents", "Open requests", "Referred by", "Joined"]} right={[3, 4, 5]} empty="No customers match." rows={rows.map((c) => ({ key: c.id, cells: [<><Link className="link" href={`/admin/clients/${c.id}`}>{c.firstName} {c.lastName}</Link>{c.possibleDuplicateOf && <span className="block text-sm font-medium text-warn">Possible duplicate</span>}{c.legalHold && <span className="block text-sm font-medium text-bad">Legal hold</span>}</>, c.clientNumber, c.state ?? "–", c._count.applications, c._count.documents, c.documentRequests.length, c.attributions[0]?.member?.memberNumber ?? "–", formatDay(c.createdAt)] }))} /><Pager page={page} total={total} path="/admin/clients" query={q} /></>;
}
