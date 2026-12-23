import Link from "next/link";
import { finishDataRequest } from "@/app/actions/admin";
import { Field, Form, Submit } from "@/components/form";
import { Badge, Note, PageHead, Pager, Table } from "@/components/ui";
import { formatDay, label, pageOf, type Query } from "@/lib/format";
import { listDataRequests } from "@/server/clients";
import { staffPage } from "@/server/session";
export default async function Privacy({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await staffPage("members.manage"), page = pageOf(await searchParams), { rows, total } = await listDataRequests(a, page);
  return <><PageHead back={{ href: "/admin/clients", label: "customers" }} title="Privacy requests" /><Note tone="warn">Completing a deletion erases the customer&apos;s contact details, answers, messages and files, and cannot be undone. Confirm who is asking first. Consents, submission history and money records are kept.</Note><Table caption="Privacy requests" head={["Customer", "Request", "Received", "Status", "Decision"]} empty="No requests." rows={rows.map((r) => ({ key: r.id, cells: [<Link key="l" className="link" href={`/admin/clients/${r.client.id}`}>{r.client.firstName} {r.client.lastName}</Link>, label(r.kind), formatDay(r.createdAt), <Badge key="b" status={r.status} />, r.status === "OPEN" ? <Form key="f" action={finishDataRequest} hidden={{ id: r.id }} className="grid gap-2 text-left" confirm="Close this request? A completed deletion cannot be undone."><Field name="notes" label="Note for the record" /><div className="flex gap-2"><Submit small tone="danger" name="outcome" value="COMPLETED">Complete</Submit><Submit small tone="quiet" name="outcome" value="DENIED">Deny</Submit></div></Form> : r.notes] }))} /><Pager page={page} total={total} path="/admin/clients/requests" /></>;
}
