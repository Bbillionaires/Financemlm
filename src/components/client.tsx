import Link from "next/link";
import { formatDate, formatDay } from "@/lib/format";
import { formatCents } from "@/lib/money";
import type { listClientApplications } from "@/server/applications";
import type { listRequests } from "@/server/documents/requests";
import { USABLE } from "@/server/documents/service";
import { Badge, Table } from "./ui";

export const ApplicationTable = ({ apps }: { apps: Awaited<ReturnType<typeof listClientApplications>> }) => (
  <Table caption="Applications" head={["Application", "Funding type", "Amount", "Status", "Updated"]} right={[2]} empty={<>You have no applications yet. <Link className="link" href="/apply">Start one</Link>.</>}
    rows={apps.map((a) => ({ key: a.id, cells: [<Link key="l" className="link" href={`/client/applications/${a.id}`}>{a.applicationNumber}</Link>, <>{a.productVersion.product.name}{a.business && <span className="block text-sm text-soft">{a.business.legalName}</span>}</>, formatCents(a.amountCents, { whole: true }), <Badge key="s" status={a.status} />, formatDay(a.updatedAt)] }))} />
);
type Requests = Awaited<ReturnType<typeof listRequests>>;
export const haveOf = (i: { links: { document: { deletedAt: Date | null; versions: { state: string }[] } }[] }) => i.links.filter((l) => !l.document.deletedAt && (USABLE as string[]).includes(l.document.versions[0]?.state ?? "")).length;
export const RequestList = ({ requests }: { requests: Requests }) => (
  <ul className="grid gap-3">{requests.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-line p-4"><div><p className="font-semibold">{r.items.map((i) => i.label).join(", ")}</p><p className="text-sm text-soft">{r.application ? `For ${r.application.applicationNumber}. ` : ""}{r.dueOn ? `Please send by ${formatDate(r.dueOn)}.` : ""} {r.items.reduce((n, i) => n + Math.min(haveOf(i), i.minFiles), 0)} of {r.items.reduce((n, i) => n + i.minFiles, 0)} files received.</p></div><Link className="btn btn-primary btn-small" href={`/client/requests/${r.id}`}>{r.status === "OPEN" ? "Add documents" : "View"}</Link></li>)}</ul>
);
