import Link from "next/link";
import { addNote } from "@/app/actions/member";
import { Field, Form } from "@/components/form";
import { Badge, Facts, PageHead, Section } from "@/components/ui";
import { formatDate, formatTime, STATES } from "@/lib/format";
import { formatCents } from "@/lib/money";
import { getMemberApplication } from "@/server/applications";
import { memberFile } from "@/server/member-page";
import { orNotFound } from "@/server/session";
export default async function Referral({ params }: { params: Promise<{ id: string }> }) {
  const { actor, features } = await memberFile();
  const r = await orNotFound(getMemberApplication(actor, (await params).id));
  return (
    <>
      <PageHead back={{ href: "/member/referrals", label: "referrals" }} title={`${r.clientName}, ${r.productVersion.product.name}`} lead={<><Badge status={r.status} /> {r.applicationNumber}</>} />
      <Section title="Details"><Facts items={[["Amount", formatCents(r.amountCents, { whole: true })], ["State", STATES[r.jurisdiction]], ["Customer number", r.clientNumber], ["Submitted", formatTime(r.submittedAt)]]} /></Section>
      <Section title="Document progress" lead="If something is missing, ask the customer to sign in. Never collect files yourself."><ul className="grid gap-2 sm:grid-cols-2">{r.checklist.map((c) => <li key={c.label}><span className={c.complete ? "font-semibold text-good" : "text-soft"}>{c.have} of {c.need}</span> {c.label}{!c.required && " (optional)"}</li>)}</ul></Section>
      <Section title="History"><ol className="grid gap-2">{r.events.map((e, i) => <li key={i} className="flex flex-wrap gap-x-4"><time className="w-48 text-soft">{formatTime(e.createdAt)}</time><Badge status={e.to} /></li>)}</ol></Section>
      <Section title="Your notes" lead="Only you can see these.">
        {features.includes("ADVANCED_CRM") ? <><ul className="mb-4 grid gap-2">{r.memberNotes.map((n) => <li key={n.id} className="rounded-md bg-wash p-3"><p className="whitespace-pre-line">{n.body}</p><p className="text-sm text-soft">{formatTime(n.createdAt)}{n.followUpAt && `. Follow up ${formatDate(n.followUpAt)}`}</p></li>)}</ul><Form action={addNote} hidden={{ id: r.id }} submit="Add note" className="grid max-w-2xl gap-4"><Field name="body" label="Note" rows={3} /><Field name="followUpAt" label="Follow up on" type="date" required={false} /></Form></>
          : <p>Notes and follow-up dates come with the Professional and Agency software plans. <Link className="link" href="/member/billing">Compare plans</Link></p>}
      </Section>
    </>
  );
}
