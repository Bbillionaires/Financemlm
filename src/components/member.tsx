import Link from "next/link";
import { formatDate, formatDay } from "@/lib/format";
import { formatCents } from "@/lib/money";
import type { listMemberApplications } from "@/server/applications";
import { Badge, Table } from "./ui";
export const ReferralTable = ({ rows }: { rows: Awaited<ReturnType<typeof listMemberApplications>>["rows"] }) => (
  <Table caption="Referrals" head={["Application", "Customer", "Funding type", "Amount", "Status", "Documents"]} right={[3]} empty="No referrals yet. Share your page to get started."
    rows={rows.map((r) => { const open = r.requests[0], need = open?.items.reduce((n, i) => n + i.minFiles, 0) ?? 0, have = open?.items.reduce((n, i) => n + Math.min(i.minFiles, i._count.links), 0) ?? 0;
      return { key: r.id, cells: [<Link key="l" className="link" href={`/member/referrals/${r.id}`}>{r.applicationNumber}</Link>, r.clientName, r.productVersion.product.name, formatCents(r.amountCents, { whole: true }), <Badge key="b" status={r.status} />, open ? `${have} of ${need} received${open.dueOn ? `, due ${formatDate(open.dueOn)}` : ""}` : `Updated ${formatDay(r.updatedAt)}`] }; })} />
);
