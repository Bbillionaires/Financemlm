import Link from "next/link";
import { addFunding, moveSubmission, recordManual, send } from "@/app/actions/admin";
import { Check, Field, Form } from "@/components/form";
import { Badge, Facts, Note, options, PageHead, Section, Table } from "@/components/ui";
import { formatDate, formatTime } from "@/lib/format";
import { formatCents, sum } from "@/lib/money";
import { can } from "@/server/actor";
import { categoryLabel } from "@/server/catalog/defaults";
import { adapterFor } from "@/server/partners/adapters";
import { getSubmission, nextSubmissionStatuses } from "@/server/partners/submissions";
import { orNotFound, staffPage } from "@/server/session";
export default async function StaffSubmission({ params }: { params: Promise<{ id: string }> }) {
  const a = await staffPage("submissions.read"), s = await orNotFound(getSubmission(a, (await params).id));
  const manage = can(a, "submissions.manage"), api = adapterFor(s.partner.adapter).capabilities.apiSubmit, next = nextSubmissionStatuses(s.status);
  const canFund = (manage || can(a, "finance.manage")) && ["APPROVED", "FUNDED", "COMMISSION_PAID"].includes(s.status);
  return (
    <>
      <PageHead back={{ href: "/admin/submissions", label: "submissions" }} title={`${s.submissionNumber}, ${s.partner.name}`} lead={<><Badge status={s.status} /> <span className="ml-1">{s.mode === "sandbox" ? "Sandbox record. Nothing real was sent." : "Live"}</span></>}>{manage && <a className="btn btn-quiet btn-small" href={`/api/submissions/${s.id}`}>Download package</a>}</PageHead>
      {s.overlapFlag && <Note tone="warn" title="Reviewed lender overlap">{s.overlapFlag}</Note>}
      <Section title="Summary"><Facts items={[["Application", can(a, "clients.read") ? <Link key="l" className="link" href={`/admin/applications/${s.applicationId}`}>{s.application.applicationNumber}</Link> : s.application.applicationNumber], ["Product", s.product.name], ["Requested", formatCents(s.requestedCents, { whole: true })], ["Expected fee", formatCents(s.expectedFeeCents)], ["Partner reference", s.externalRef], ["Lender behind it", s.underlyingLender], ["Partner account", s.partnerAccount.label], ["Sent", formatTime(s.submittedAt)], ["Referred by", s.application.attributedMember?.displayName ?? "Nobody"]]} /></Section>
      {manage && s.status === "PREPARED" && <Section title="Send" lead={api ? "Goes through the partner's integration, once." : "Download the package, enter it in the partner's own portal with an authorized account, then record the reference the portal gives you."}>{api ? <Form action={send} hidden={{ id: s.id }} submit="Send to partner" confirm={`Send this package to ${s.partner.name}?`} /> : <Form action={recordManual} hidden={{ id: s.id }} submit="Record submission" className="flex flex-wrap items-end gap-3"><Field name="externalRef" label="Partner's reference" /></Form>}</Section>}
      {manage && s.status !== "PREPARED" && next.length > 0 && <Section title="Partner's answer"><Form action={moveSubmission} hidden={{ id: s.id }} submit="Update status" className="flex flex-wrap items-end gap-3"><Field name="to" label="New status" options={options(next)} /><Field name="underlyingLender" label="Lender behind it" required={false} /><Field name="note" label="Internal note" required={false} /></Form></Section>}
      <Section title="Fundings"><Table caption="Fundings" head={["Reference", "Date", "Funded", "Expected fee", "Cleared fee", "Type"]} right={[2, 3, 4]} empty="Not funded." rows={s.fundings.map((f) => ({ key: f.id, cells: [f.externalRef, formatDate(f.fundedOn), formatCents(f.fundedCents), formatCents(f.expectedFeeCents), formatCents(sum(f.receipts.filter((r) => ["CLEARED", "REVERSED"].includes(r.status)).map((r) => r.amountCents))), f.isRenewal ? "Renewal" : "First"] }))} />
        {canFund && <Form action={addFunding} hidden={{ id: s.id }} submit="Record funding" tone="quiet" className="mt-5 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4"><Field name="externalRef" label="Funding reference" /><Field name="fundedOn" label="Funded on" type="date" /><Field name="funded" label="Funded amount" inputMode="decimal" /><Field name="fee" label="Expected fee" inputMode="decimal" /><Check name="isRenewal" label="This is a renewal" /></Form>}
      </Section>
      <Section title="Documents in the package" lead="Frozen when the package was prepared. Later uploads do not change it."><Table caption="Package documents" head={["Type", "File", "Fingerprint"]} empty="None." rows={s.documents.map((d) => ({ key: d.id, cells: [categoryLabel(d.category), d.fileName, <code key="h" className="text-sm">{d.sha256.slice(0, 16)}</code>] }))} /></Section>
      <Section title="History"><ol className="grid gap-2">{s.events.map((e) => <li key={e.id} className="flex flex-wrap gap-x-4"><time className="w-48 text-soft">{formatTime(e.createdAt)}</time><Badge status={e.to} />{e.note && <span className="text-soft">{e.note}</span>}</li>)}</ol></Section>
    </>
  );
}
