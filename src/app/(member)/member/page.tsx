import Link from "next/link";
import QRCode from "qrcode";
import { AcceptList } from "@/components/agreements";
import { CopyButton } from "@/components/form";
import { LeftNote } from "@/components/left";
import { ReferralTable } from "@/components/member";
import { Figures, Note, PageHead, Section } from "@/components/ui";
import { formatCents } from "@/lib/money";
import { listMemberApplications } from "@/server/applications";
import { outstandingAgreements } from "@/server/content";
import { memberCommissions } from "@/server/finance/commissions";
import { memberFile } from "@/server/member-page";
export default async function MemberHome() {
  const { actor, member, link } = await memberFile();
  const [apps, money, pending, qr] = await Promise.all([listMemberApplications(actor, { page: 1 }), memberCommissions(actor, 1), outstandingAgreements(actor), QRCode.toDataURL(link, { width: 480, margin: 1 })]);
  const t = money.totals;
  return (
    <>
      <PageHead title={member.displayName} lead={`Member ${member.memberNumber}`} />
      {member.status === "PENDING" && <Note tone="warn" title="Your page is not live yet">Accept the agreements below to switch it on. There is nothing to pay.</Note>}
      {member.status === "SUSPENDED" && <Note tone="bad" title="Your membership is suspended">Your page is offline and new referrals are not credited. Contact support for details.</Note>}
      {member.status === "LEFT" && member.leftAt && <LeftNote leftAt={member.leftAt} />}
      {pending.length > 0 && member.status !== "LEFT" && <AcceptList items={pending} />}
      {member.status === "ACTIVE" && <section aria-label="Your referral page" className="mb-10 grid items-center gap-6 rounded-md bg-tint p-5 sm:grid-cols-[auto_1fr]"><img src={qr} alt="QR code for your referral page" className="size-36 rounded bg-white" /><div><h2 className="text-xl font-bold">Share your page</h2><p className="my-2 break-all"><a className="link" href={link}>{link}</a></p><p className="mb-3 text-soft">People who follow it and create an account are credited to you.</p><div className="flex flex-wrap gap-2"><CopyButton value={link}>Copy link</CopyButton><a className="btn btn-quiet btn-small" href={qr} download={`${member.publicSlug}-qr.png`}>Download QR code</a></div></div></section>}
      <Figures items={[{ label: "Referrals", value: apps.total }, { label: "Estimated", value: formatCents((t.ESTIMATED ?? 0n) + (t.AWAITING_FUNDING ?? 0n) + (t.AWAITING_RECEIPT ?? 0n)), note: "Not earned yet, may change" }, { label: "Cleared, not yet paid", value: formatCents((t.CLEARED ?? 0n) + (t.APPROVED ?? 0n)) }, { label: "Paid", value: formatCents(t.PAID ?? 0n) }]} />
      <Section title="Latest referrals" aside={<Link className="link" href="/member/referrals">See all</Link>}><ReferralTable rows={apps.rows.slice(0, 5)} /></Section>
    </>
  );
}
