import Link from "next/link";
import { moveApplication, prepare, propose, staffMessage, stopRequest } from "@/app/actions/admin";
import { haveOf } from "@/components/client";
import { DocumentTable } from "@/components/documents";
import { Check, Field, Form } from "@/components/form";
import { RequestDocuments, ReviewForm } from "@/components/staff-forms";
import { Thread } from "@/components/thread";
import { Badge, Facts, More, Note, options, PageHead, Section, Table } from "@/components/ui";
import { db } from "@/lib/db";
import { formatDate, formatDay, formatTime, STATES } from "@/lib/format";
import { formatCents } from "@/lib/money";
import { can } from "@/server/actor";
import { getApplication, nextStatuses, WORKFLOW_ONLY } from "@/server/applications";
import { formDefinition, type Answers } from "@/server/catalog/forms";
import { destinationsFor, listSubmissions } from "@/server/partners/submissions";
import { orNotFound, staffPage } from "@/server/session";
import { categoryOptions } from "@/server/upload-options";

export default async function StaffApplication({ params }: { params: Promise<{ id: string }> }) {
  const a = await staffPage("clients.read");
  const app = await orNotFound(getApplication(a, (await params).id));
  const manage = can(a, "applications.manage"), route = can(a, "submissions.manage") && ["READY", "ROUTED", "APPROVED"].includes(app.status), seeDocs = can(a, "documents.read");
  const [destinations, subs, proposals, member] = await Promise.all([
    route ? destinationsFor(a, app.id) : [], can(a, "submissions.read") ? listSubmissions(a, { page: 1, applicationId: app.id }).then((r) => r.rows) : [],
    db.destinationProposal.findMany({ where: { applicationId: app.id }, include: { partner: { select: { name: true } } }, orderBy: { createdAt: "desc" } }),
    app.attributedMemberId ? db.member.findUnique({ where: { id: app.attributedMemberId }, select: { displayName: true, memberNumber: true } }) : null,
  ]);
  const fields = formDefinition.parse(app.productVersion.formSchema.definition), answers = app.answers as Answers;
  const next = nextStatuses(app.status).filter((s) => !WORKFLOW_ONLY.includes(s));
  const review = can(a, "documents.review") ? app.documents.map((d) => d.document).filter((d) => !d.deletedAt && d.versions[0]?.state === "NEEDS_REVIEW") : [];
  return (
    <>
      <PageHead back={{ href: "/admin/applications", label: "applications" }} title={`${app.applicationNumber}, ${app.productVersion.product.name}`} lead={<Badge status={app.status} />} />
      {app.duplicateFlag && <Note tone="warn" title="Possible duplicate">{app.duplicateFlag}</Note>}
      <Section title="Summary"><Facts items={[["Customer", <Link key="c" className="link" href={`/admin/clients/${app.clientId}`}>{app.client.firstName} {app.client.lastName} ({app.client.clientNumber})</Link>], ["Amount", formatCents(app.amountCents, { whole: true })], ["State", STATES[app.jurisdiction]], ["Business", app.business?.legalName], ["Submitted", formatTime(app.submittedAt)], ["Referred by", member ? `${member.displayName} (${member.memberNumber})` : "Nobody"]]} /></Section>
      {manage && next.length > 0 && <Section title="Move forward"><Form action={moveApplication} hidden={{ id: app.id }} submit="Update status" className="flex flex-wrap items-end gap-3"><Field name="to" label="New status" options={options(next)} /><Field name="note" label="Internal note" required={false} /></Form></Section>}
      <div className="mb-10"><More summary="Application answers"><Facts items={fields.filter((f) => answers[f.name] !== undefined).map((f) => [f.label, typeof answers[f.name] === "boolean" ? (answers[f.name] ? "Yes" : "No") : String(answers[f.name])])} /></More></div>
      <Section title="Checklist"><ul className="grid gap-x-8 gap-y-2 sm:grid-cols-2">{app.checklist.map((c) => <li key={c.id}><span className={`tabular-nums ${c.complete ? "font-semibold text-good" : "text-soft"}`}>{c.have} of {c.need}</span> {c.label}{!c.required && <span className="text-soft"> (optional)</span>}<span className="text-sm text-soft">, {c.verified} verified</span></li>)}</ul></Section>
      {seeDocs && <Section title="Documents"><DocumentTable docs={app.documents.filter((d) => !d.document.deletedAt).map((d) => d.document)} />{review.length > 0 && <div className="mt-6 grid gap-4">{review.map((d) => <div key={d.id} className="rounded-md bg-wash p-4"><p className="mb-2 font-semibold">Review {d.title}</p><ReviewForm id={d.versions[0]!.id} /></div>)}</div>}</Section>}
      <Section title="Document requests">
        <Table caption="Document requests" head={["Asked for", "Sent", "Due", "Received", "Status", ""]} empty="Nothing has been requested." rows={app.requests.map((r) => ({ key: r.id, cells: [r.items.map((i) => i.label).join(", "), formatDay(r.createdAt), formatDate(r.dueOn), `${r.items.reduce((n, i) => n + Math.min(haveOf(i), i.minFiles), 0)} of ${r.items.reduce((n, i) => n + i.minFiles, 0)}`, <Badge key="b" status={r.status} />, manage && r.status === "OPEN" ? <Form key="x" action={stopRequest} hidden={{ id: r.id }} submit="Cancel" tone="quiet" small /> : null] }))} />
        {manage && <div className="mt-4"><More summary="Ask for documents"><RequestDocuments clientId={app.clientId} applicationId={app.id} categories={categoryOptions} /></More></div>}
      </Section>
      {route && <Section title="Funding destinations" lead="Ask about one partner at a time. Nothing is sent until the customer agrees to that partner.">
        <ul className="divide-y divide-line border-y border-line">{destinations.map((d) => <li key={d.id} className="flex flex-wrap items-center justify-between gap-4 py-3"><div className="max-w-2xl"><p className="font-semibold">{d.name}</p>{d.reasons.length > 0 && <p className="text-sm text-soft">Not available: {d.reasons.join(". ")}.</p>}{d.overlap && <p className="text-sm text-warn">Possible lender overlap. {d.overlap}</p>}</div>{d.proposal ? <Badge status={d.proposal === "CONSENTED" ? "APPROVED" : "PENDING"}>{d.proposal === "CONSENTED" ? "Customer agreed" : "Waiting for customer"}</Badge> : d.reasons.length === 0 && <Form action={propose} hidden={{ applicationId: app.id, partnerId: d.id }} submit="Ask the customer" tone="quiet" small />}</li>)}</ul>
        {proposals.filter((p) => p.status === "CONSENTED").map((p) => { const overlap = destinations.find((d) => d.id === p.partnerId)?.overlap; return <div key={p.id} className="mt-4 rounded-md border-2 border-brand p-4"><p className="mb-2 font-semibold">{p.partner.name}: the customer agreed {formatDay(p.decidedAt)}</p><Form action={prepare} hidden={{ id: p.id }} submit="Prepare package" className="grid gap-3">{overlap && <Check name="ack" label={`I reviewed the possible lender overlap: ${overlap}`} />}</Form></div>; })}
      </Section>}
      {can(a, "submissions.read") && <Section title="Submissions"><Table caption="Submissions" head={["Submission", "Partner", "Status", "Created"]} empty="Nothing has gone to a partner." rows={subs.map((s) => ({ key: s.id, cells: [<Link key="l" className="link" href={`/admin/submissions/${s.id}`}>{s.submissionNumber}</Link>, s.partner.name, <Badge key="b" status={s.status} />, formatDay(s.createdAt)] }))} /></Section>}
      <Section title="Messages with the customer"><Thread items={app.messages.map((m) => ({ id: m.id, who: m.fromStaff ? "Our team" : `${app.client.firstName} ${app.client.lastName}`, mine: m.fromStaff, body: m.body, at: formatTime(m.createdAt) }))} />{manage && <Form action={staffMessage} hidden={{ id: app.id }} submit="Send message" className="mt-4 grid max-w-2xl gap-3"><Field name="body" label="Write to the customer" rows={3} /></Form>}</Section>
      <Section title="History"><ol className="grid gap-2">{app.events.map((e) => <li key={e.id} className="flex flex-wrap gap-x-4"><time className="w-48 text-soft">{formatTime(e.createdAt)}</time><Badge status={e.to} />{e.note && <span className="text-soft">{e.note}</span>}</li>)}</ol></Section>
    </>
  );
}
