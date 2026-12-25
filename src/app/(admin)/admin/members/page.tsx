import Link from "next/link";
import { settleSponsorChange } from "@/app/actions/admin";
import { Form, Submit } from "@/components/form";
import { Badge, Filters, options, PageHead, Pager, Section, Table } from "@/components/ui";
import { db } from "@/lib/db";
import { formatDay, one, pageOf, pick, type Query } from "@/lib/format";
import { can } from "@/server/actor";
import { listMembers } from "@/server/members";
import { staffPage } from "@/server/session";
const S = ["PENDING", "ACTIVE", "SUSPENDED", "LEFT"] as const;
export default async function Members({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await staffPage("members.read"), q = await searchParams, page = pageOf(q);
  const [{ rows, total }, changes] = await Promise.all([listMembers(a, { page, search: one(q, "search"), status: pick(one(q, "status"), S) }), can(a, "members.manage") ? db.sponsorChangeRequest.findMany({ where: { status: "PENDING" }, include: { member: { select: { displayName: true, memberNumber: true } } }, orderBy: { createdAt: "asc" } }) : []]);
  const sponsors = new Map((await db.member.findMany({ where: { id: { in: changes.map((c) => c.newSponsorId) } }, select: { id: true, displayName: true, memberNumber: true } })).map((m) => [m.id, m]));
  return (
    <>
      <PageHead title="Members" />
      {changes.length > 0 && <Section title="Sponsor changes to decide" lead="A change applies from now on. Past applications keep their sponsor line."><ul className="grid gap-3">{changes.map((c) => { const s = sponsors.get(c.newSponsorId); return <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line p-4"><p>{c.member.displayName} ({c.member.memberNumber}) to {s?.displayName} ({s?.memberNumber})<span className="block text-sm text-soft">{c.reason}</span></p>{c.requestedBy === a.userId ? <span className="text-sm text-soft">Someone else must decide this.</span> : <Form action={settleSponsorChange} hidden={{ id: c.id }} className="flex gap-2"><Submit small name="answer" value="yes">Approve</Submit><Submit small tone="quiet" name="answer" value="no">Reject</Submit></Form>}</li>; })}</ul></Section>}
      <Filters query={q} fields={[{ name: "search", label: "Name, number or page address", type: "search" }, { name: "status", label: "Status", options: options(S) }]} />
      <Table caption="Members" head={["Member", "Number", "Sponsor", "Software plan", "Status", "Referrals", "Recruits", "Joined"]} right={[5, 6]} empty="No members match." rows={rows.map((m) => ({ key: m.id, cells: [<Link key="l" className="link" href={`/admin/members/${m.id}`}>{m.displayName}</Link>, m.memberNumber, m.sponsorEdges[0]?.sponsor.displayName ?? "–", m.subscriptions[0]?.planVersion.plan.name ?? "Free", <Badge key="b" status={m.status} />, m._count.applications, m._count.recruitEdges, formatDay(m.createdAt)] }))} />
      <Pager page={page} total={total} path="/admin/members" query={q} />
    </>
  );
}
