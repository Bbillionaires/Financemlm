import Link from "next/link";
import { Badge, PageHead, Table } from "@/components/ui";
import { formatCents } from "@/lib/money";
import { listProducts } from "@/server/catalog/admin";
import { openStates } from "@/server/compliance";
import { staffPage } from "@/server/session";
export default async function Products() {
  const rows = await Promise.all((await listProducts(await staffPage("products.manage"))).map(async (p) => ({ ...p, states: await openStates(p.id) })));
  return <><PageHead title="Products" lead="Amounts, application forms and document checklists. The states come from approvals on the compliance page." /><Table caption="Products" head={["Product", "Category", "Published", "Range", "Open in", "Referral pay", "Draft"]} empty="None." rows={rows.map((p) => { const v = p.versions.find((x) => x.status === "PUBLISHED"); return { key: p.id, cells: [<Link key="l" className="link" href={`/admin/products/${p.id}`}>{p.name}</Link>, p.category, v ? `Version ${v.version}` : "No", v ? `${formatCents(v.minAmountCents, { whole: true })} to ${formatCents(v.maxAmountCents, { whole: true })}` : "–", p.states.join(", ") || "Closed", p.referralCompAllowed ? "Needs approval" : "Prohibited", p.versions.some((x) => x.status === "DRAFT") ? <Badge key="b" status="DRAFT" /> : "–"] }; })} /></>;
}
