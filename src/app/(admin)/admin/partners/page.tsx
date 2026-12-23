import Link from "next/link";
import { Badge, Note, PageHead, Table } from "@/components/ui";
import { label } from "@/lib/format";
import { listPartners } from "@/server/partners/admin";
import { staffPage } from "@/server/session";
const HOW: Record<string, string> = { manual: "By hand, in the partner's portal", mock: "Test integration", stub: "Not built" };
export default async function Partners() {
  const rows = await listPartners(await staffPage("partners.manage"));
  return <><PageHead title="Partners" /><Note>A candidate is only a name on a list. It does not mean that an agreement or an integration exists.</Note><Table caption="Partners" head={["Partner", "Kind", "How we submit", "Products on", "Accounts", "Submissions", "Status"]} right={[3, 4, 5]} empty="None." rows={rows.map((p) => ({ key: p.id, cells: [<Link key="l" className="link" href={`/admin/partners/${p.id}`}>{p.name}</Link>, label(p.kind), HOW[p.adapter] ?? p.adapter, p.products.length, p._count.accounts, p._count.submissions, <Badge key="b" status={p.status} />] }))} /></>;
}
