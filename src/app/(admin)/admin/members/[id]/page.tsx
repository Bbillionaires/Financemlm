import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { askSponsorChange, memberStatus } from "@/app/actions/admin";
import { Field, Form } from "@/components/form";
import { Badge, Facts, PageHead, Section, Table } from "@/components/ui";
import { db } from "@/lib/db";
import { formatDay, label } from "@/lib/format";
import { can } from "@/server/actor";
import { staffPage } from "@/server/session";
export default async function StaffMember({ params }: { params: Promise<{ id: string }> }) {
  const a = await staffPage("members.read"), { id } = await params;
  const m = z.uuid().safeParse(id).success ? await db.member.findUnique({ where: { id }, include: { payee: true, sponsorEdges: { orderBy: { effectiveFrom: "desc" }, include: { sponsor: { select: { id: true, displayName: true, memberNumber: true } } } }, recruitEdges: { where: { effectiveTo: null }, include: { member: { select: { id: true, displayName: true, memberNumber: true, status: true } } } } } }) : null;
  if (!m) notFound();
  const manage = can(a, "members.manage") && m.userId !== a.userId;
  const away = m.status === "SUSPENDED" || m.status === "LEFT";
  return (
    <>
      <PageHead back={{ href: "/admin/members", label: "members" }} title={m.displayName} lead={<>{m.memberNumber} <Badge status={m.status} /></>}>{m.status === "ACTIVE" && <Link className="btn btn-quiet btn-small" href={`/m/${m.publicSlug}`}>View public page</Link>}</PageHead>
      <Section title="Profile"><Facts items={[["Public email", m.contactEmail], ["Public phone", m.contactPhone], ["Joined as", m.entityType === "BUSINESS" ? m.businessName : "Individual"], ["Production rank", label(m.productionRank)], ["Payee", m.payee?.verifiedAt ? "Verified" : m.payee ? "Waiting for verification" : "Not started"], ["Joined", formatDay(m.createdAt)], ...(m.leftAt ? [["Left", formatDay(m.leftAt)] as [string, string]] : [])]} /></Section>
      <Section title="Sponsor history"><Table caption="Sponsors" head={["Sponsor", "From", "To"]} empty="No sponsor." rows={m.sponsorEdges.map((e) => ({ key: e.id, cells: [<Link key="l" className="link" href={`/admin/members/${e.sponsor.id}`}>{e.sponsor.displayName}</Link>, formatDay(e.effectiveFrom), e.effectiveTo ? formatDay(e.effectiveTo) : "Now"] }))} /></Section>
      <Section title="Direct recruits"><Table caption="Recruits" head={["Member", "Number", "Status"]} empty="None." rows={m.recruitEdges.map((e) => ({ key: e.id, cells: [<Link key="l" className="link" href={`/admin/members/${e.member.id}`}>{e.member.displayName}</Link>, e.member.memberNumber, <Badge key="b" status={e.member.status} />] }))} /></Section>
      {manage && <><Section title={away ? "Restore membership" : "Suspend membership"} lead={away ? undefined : "The public page goes offline and new commissions are held. Earned commissions are kept."}><Form action={memberStatus} hidden={{ id, status: away ? "ACTIVE" : "SUSPENDED" }} submit={away ? "Restore" : "Suspend"} tone={away ? "primary" : "danger"} className="flex flex-wrap items-end gap-3"><Field name="reason" label="Reason" /></Form></Section>
        <Section title="Change sponsor" lead="A second person must approve."><Form action={askSponsorChange} hidden={{ id }} submit="Ask for approval" tone="quiet" className="flex flex-wrap items-end gap-3"><Field name="sponsorNumber" label="New sponsor's number" /><Field name="reason" label="Reason" /></Form></Section></>}
    </>
  );
}
