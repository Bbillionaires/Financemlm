import { addHelper, askForData, removeHelper, saveProfile, setReferrer, withdrawConsent } from "@/app/actions/client";
import { Field, Form } from "@/components/form";
import { stateOptions } from "@/components/options";
import { Badge, PageHead, Section, Table } from "@/components/ui";
import { formatDay, label } from "@/lib/format";
import { customerFile } from "@/server/client-page";
import { getClientProfile } from "@/server/clients";
const PURPOSE: Record<string, string> = { APPLICATION_PROCESSING: "Review by our team", PARTNER_SHARING: "Sharing with a funding partner", DOCUMENT_REUSE: "Reuse of a stored document", MARKETING: "Marketing messages" };
export default async function Profile() {
  const { actor, clientId, manage } = await customerFile();
  const c = await getClientProfile(actor, clientId);
  const ref = c.attributions.find((a) => !a.endedAt)?.member, own = actor.clientId === clientId;
  return (
    <>
      <PageHead title="Profile and privacy" lead={`Customer number ${c.clientNumber}`} />
      {manage && <Section title="Your details"><Form action={saveProfile} submit="Save changes" keep className="grid max-w-2xl gap-4 sm:grid-cols-2"><Field name="firstName" label="First name" defaultValue={c.firstName} /><Field name="lastName" label="Last name" defaultValue={c.lastName} /><Field name="phone" label="Phone" type="tel" required={false} defaultValue={c.phone ?? ""} /><Field name="contactPreference" label="How should we reach you?" options={[{ value: "EMAIL", label: "Email" }, { value: "PHONE", label: "Phone" }]} defaultValue={c.contactPreference} /><Field name="city" label="City" required={false} defaultValue={c.city ?? ""} /><Field name="state" label="State" options={stateOptions} defaultValue={c.state ?? undefined} /></Form></Section>}
      <Section title="Referring member" lead="They can see your first name, last initial and progress. Changing this affects new applications only.">
        <p className="mb-4">{ref ? <><strong>{ref.displayName}</strong> ({ref.memberNumber})</> : "No member is credited."}</p>
        {manage && <div className="flex flex-wrap items-end gap-4"><Form action={setReferrer} submit="Change" tone="quiet" className="flex flex-wrap items-end gap-3"><Field name="member" label="Member number or page address" /></Form>{ref && <Form action={setReferrer} hidden={{ none: "1" }} submit="Remove credit" tone="quiet" />}</div>}
      </Section>
      {own && <Section title="People who can help you" lead="Give a bookkeeper, attorney or family member access to this file. They need their own confirmed account.">
        <Table caption="People with access" head={["Person", "Access", ""]} empty="Nobody else has access." rows={c.representatives.map((r) => ({ key: r.id, cells: [<>{r.user.name}<span className="block text-sm text-soft">{r.user.email}</span></>, r.scope === "MANAGE" ? "Can view and act for you" : "Can view", <Form key="x" action={removeHelper} hidden={{ id: r.id }} submit="Remove" tone="danger" small />] }))} />
        <Form action={addHelper} submit="Give access" tone="quiet" className="mt-4 flex flex-wrap items-end gap-3"><Field name="email" label="Their email" type="email" /><Field name="scope" label="Access" options={[{ value: "VIEW", label: "View only" }, { value: "MANAGE", label: "View and act for me" }]} defaultValue="VIEW" /></Form>
      </Section>}
      <Section title="Permissions you gave"><Table caption="Permissions" head={["Permission", "For", "Given", "State"]} empty="None yet." rows={c.consents.map((x) => ({ key: x.id, cells: [<details key="d"><summary>{PURPOSE[x.purpose] ?? label(x.purpose)}</summary><p className="mt-1 text-sm text-soft">{x.text}</p></details>, x.partner?.name ?? x.application?.applicationNumber ?? "–", formatDay(x.grantedAt), x.revokedAt ? <>Withdrawn {formatDay(x.revokedAt)}</> : x.purpose === "PARTNER_SHARING" && manage ? <Form action={withdrawConsent} hidden={{ id: x.id }} submit="Withdraw" tone="quiet" small /> : <Badge status="ACTIVE" />] }))} /></Section>
      {own && <Section title="Your data" lead="Download a copy at any time, or ask us to delete your file. We may have to keep some records by law, and we will tell you which.">
        <div className="flex flex-wrap gap-3"><a className="btn btn-quiet" href="/api/exports/my-data">Download my data</a><Form action={askForData} hidden={{ kind: "DELETION" }} submit="Ask for deletion" tone="danger" confirm="Ask us to delete your file? A person will confirm it with you first." /></div>
        {c.dataRequests.length > 0 && <ul className="mt-4 grid gap-1">{c.dataRequests.map((r) => <li key={r.id}>{label(r.kind)} asked {formatDay(r.createdAt)} <Badge status={r.status} /> {r.notes}</li>)}</ul>}
      </Section>}
    </>
  );
}
