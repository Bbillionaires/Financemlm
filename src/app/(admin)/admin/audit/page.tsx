import { Filters, PageHead, Pager, Table } from "@/components/ui";
import { formatTime, one, pageOf, type Query } from "@/lib/format";
import { listAudit } from "@/server/audit";
import { staffPage } from "@/server/session";
export default async function Audit({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await staffPage("audit.read"), q = await searchParams, page = pageOf(q), { rows, total } = await listAudit(a, { page, action: one(q, "action"), target: one(q, "target") });
  return <><PageHead title="Audit log" lead="Entries cannot be changed or deleted, even in the database." /><Filters query={q} fields={[{ name: "action", label: "Action contains", type: "search" }, { name: "target", label: "Record type or exact ID" }]} /><Table caption="Audit log" head={["When", "Who", "Action", "Record", "Details"]} empty="No entries match." rows={rows.map((r) => ({ key: r.id, cells: [formatTime(r.createdAt), r.actorName, <code key="a" className="text-sm">{r.action}</code>, <span key="t" className="break-all">{r.targetType}{r.targetId && <span className="block text-sm text-soft">{r.targetId}</span>}</span>, <code key="d" className="text-sm break-all text-soft">{JSON.stringify(r.detail) === "{}" ? "" : JSON.stringify(r.detail)}</code>] }))} /><Pager page={page} total={total} path="/admin/audit" query={q} /></>;
}
