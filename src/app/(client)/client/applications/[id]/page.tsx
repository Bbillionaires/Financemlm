import { answerDestination, reuseDocument, sendMessage, withdraw, withdrawConsent } from "@/app/actions/client";
import { RequestList } from "@/components/client";
import { DraftForm } from "@/components/draft-form";
import { Check, Field, Form, Submit } from "@/components/form";
import { DocumentTable } from "@/components/documents";
import { Thread } from "@/components/thread";
import { Uploader } from "@/components/uploader";
import { Badge, Facts, More, Note, PageHead, Section } from "@/components/ui";
import { db } from "@/lib/db";
import { formatDay, formatTime, one, STATES, type Query } from "@/lib/format";
import { formatCents } from "@/lib/money";
import { getApplication, PROCESSING_CONSENT, STATUS_COPY } from "@/server/applications";
import { formDefinition, type Answers } from "@/server/catalog/forms";
import { customerFile } from "@/server/client-page";
import { listVault, USABLE } from "@/server/documents/service";
import { partnerConsentText } from "@/server/partners/submissions";
import { orNotFound } from "@/server/session";
import { categoryOptions, uploadOptions } from "@/server/upload-options";

export default async function ApplicationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Query> }) {
  const { actor, clientId, manage } = await customerFile();
  const app = await orNotFound(getApplication(actor, (await params).id));
  const [proposals, consents, vault, up, q] = await Promise.all([
    db.destinationProposal.findMany({ where: { applicationId: app.id, status: { in: ["PENDING", "CONSENTED"] } }, include: { partner: { select: { name: true, customerDisclosure: true } } }, orderBy: { createdAt: "asc" } }),
    db.consent.findMany({ where: { applicationId: app.id, purpose: "PARTNER_SHARING", revokedAt: null }, include: { partner: { select: { name: true } } } }), listVault(actor, clientId), uploadOptions(), searchParams,
  ]);
  const fields = formDefinition.parse(app.productVersion.formSchema.definition), answers = app.answers as Answers;
  const closed = ["DECLINED", "WITHDRAWN", "FUNDED"].includes(app.status), draft = app.status === "DRAFT";
  const linked = new Set(app.documents.map((d) => d.documentId));
  const reusable = vault.filter((d) => !linked.has(d.id) && USABLE.includes(d.versions[0]?.state ?? "REJECTED"));
  const target = { clientId: app.clientId, applicationId: app.id };
  const waiting = proposals.filter((p) => p.status === "PENDING");

  return (
    <>
      <PageHead back={{ href: "/client/applications", label: "applications" }} title={app.productVersion.product.name} lead={<><Badge status={app.status} /> <span className="ml-1">{app.applicationNumber}. {STATUS_COPY[app.status]}</span></>} />
      {one(q, "submitted") && <Note tone="good" title="Application submitted">Next, add the documents listed below. That is usually what decides how quickly we can move.</Note>}
      {waiting.map((p) => (
        <section key={p.id} className="mb-8 rounded-md border-2 border-accent p-5" aria-label="Your permission is needed">
          <h2 className="text-xl font-bold">May we share this file with {p.partner.name}?</h2>
          <p className="mt-2 max-w-2xl">{partnerConsentText(p.partner)}</p><p className="mt-2 text-soft">This covers only this application and this partner.</p>
          {manage && <Form action={answerDestination} hidden={{ id: p.id }} className="mt-4 flex flex-wrap gap-3"><Submit name="answer" value="yes">Yes, share it</Submit><Submit name="answer" value="no" tone="quiet">No, do not share</Submit></Form>}
        </section>
      ))}
      <Section title="Details"><Facts items={[["Amount", formatCents(app.amountCents, { whole: true })], ["State", STATES[app.jurisdiction]], ["Business", app.business?.legalName], ["Started", formatDay(app.createdAt)], ["Submitted", formatDay(app.submittedAt)]]} /></Section>
      {draft && manage ? <Section title="Your answers"><DraftForm id={app.id} fields={fields} initial={answers} consent={PROCESSING_CONSENT.text} /></Section>
        : !draft && <div className="mb-10"><More summary="See your answers"><Facts items={fields.filter((f) => answers[f.name] !== undefined).map((f) => [f.label, typeof answers[f.name] === "boolean" ? (answers[f.name] ? "Yes" : "No") : String(answers[f.name])])} /></More></div>}
      {app.requests.some((r) => r.status === "OPEN") && <Section title="We need from you"><RequestList requests={app.requests.filter((r) => r.status === "OPEN").map((r) => ({ ...r, application: { applicationNumber: app.applicationNumber } }))} /></Section>}
      <Section title="Documents" lead={closed ? undefined : "PDF, JPG, PNG, DOCX, XLSX or CSV. Every file is checked for viruses first."}>
        <ul className="mb-6 divide-y divide-line border-y border-line">{app.checklist.map((c) => <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="font-medium">{c.label}{!c.required && <span className="text-soft"> (optional)</span>}</p><p className={`text-sm ${c.complete ? "font-semibold text-good" : "text-soft"}`}>{c.complete ? `Complete, ${c.have} ${c.have === 1 ? "file" : "files"}` : `${c.have} of ${c.need} received`}</p></div>{manage && !closed && <Uploader target={target} category={c.category} label="Add files" small {...up} />}</li>)}</ul>
        <DocumentTable docs={app.documents.map((d) => d.document)} />
        {manage && !closed && <div className="mt-6 grid gap-3"><More summary="Add something else"><Uploader target={target} categories={categoryOptions} {...up} /></More>
          {reusable.length > 0 && <More summary="Use a document you already uploaded"><Form action={reuseDocument} hidden={{ applicationId: app.id }} submit="Add to this application"><Field name="documentId" label="Document" options={reusable.map((d) => ({ value: d.id, label: d.title }))} /><Check name="agree" label="I agree that this document may be used for this application." /></Form></More>}</div>}
      </Section>
      {consents.length > 0 && <Section title="Partners you agreed to"><ul className="divide-y divide-line">{consents.map((c) => <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><span>{c.partner?.name} <span className="text-soft">since {formatDay(c.grantedAt)}</span></span>{manage && <Form action={withdrawConsent} hidden={{ id: c.id }} submit="Withdraw permission" tone="quiet" small confirm="Withdraw permission? If the file was already sent, we will also need to tell the partner." />}</li>)}</ul></Section>}
      {!draft && <Section title="Messages"><Thread items={app.messages.map((m) => ({ id: m.id, who: m.fromStaff ? "Our team" : "You", mine: !m.fromStaff, body: m.body, at: formatTime(m.createdAt) }))} />{manage && <Form action={sendMessage} hidden={{ id: app.id }} submit="Send message" className="mt-4 grid max-w-2xl gap-3"><Field name="body" label="Write to our team" rows={3} hint="Please do not include Social Security, card or bank account numbers." /></Form>}</Section>}
      <Section title="History"><ol className="grid gap-2">{app.events.map((e) => <li key={e.id} className="flex flex-wrap gap-x-4"><time className="w-48 text-soft">{formatTime(e.createdAt)}</time><Badge status={e.to} /></li>)}</ol></Section>
      {manage && !closed && <Form action={withdraw} hidden={{ id: app.id }} submit="Withdraw this application" tone="danger" small confirm="Withdraw this application? You cannot reopen it." />}
    </>
  );
}
