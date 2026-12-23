import { ReferralTable } from "@/components/member";
import { Filters, options, PageHead, Pager } from "@/components/ui";
import { ApplicationStatus } from "@/generated/prisma/enums";
import { one, pageOf, pick, type Query } from "@/lib/format";
import { listMemberApplications } from "@/server/applications";
import { memberPage } from "@/server/session";
const STATUSES = Object.values(ApplicationStatus);
export default async function Referrals({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await memberPage(), q = await searchParams, page = pageOf(q);
  const { rows, total } = await listMemberApplications(a, { page, status: pick(one(q, "status"), STATUSES), search: one(q, "search") });
  return <><PageHead title="Referrals" lead="You see progress only. Customers' answers, documents and contact details stay private." /><Filters query={q} fields={[{ name: "search", label: "Application or last name", type: "search" }, { name: "status", label: "Status", options: options(STATUSES) }]} /><ReferralTable rows={rows} /><Pager page={page} total={total} path="/member/referrals" query={q} /></>;
}
