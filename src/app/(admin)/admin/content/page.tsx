import { announce, materialStatus, newAgreement, newMaterial, releaseAgreement } from "@/app/actions/admin";
import { Field, Form, Submit } from "@/components/form";
import { Badge, More, Note, PageHead, Prose, Section } from "@/components/ui";
import { formatDay, label } from "@/lib/format";
import { AGREEMENT_CODES, listAgreements, listMaterials } from "@/server/content";
import { staffPage } from "@/server/session";
export default async function Content() {
  const a = await staffPage("content.manage"), [agreements, materials] = await Promise.all([listAgreements(a), listMaterials(a)]);
  return (
    <>
      <PageHead title="Agreements and content" />
      <Section title="Agreements"><Note tone="warn">The texts that came with this system are placeholders. Counsel must replace them before launch.</Note><div className="grid gap-3">{agreements.map((g) => <More key={g.id} summary={`${g.title}, version ${g.version} (${g.status.toLowerCase()}), accepted ${g._count.acceptances} times`}><Prose text={g.body} />{g.status === "DRAFT" && <Form action={releaseAgreement} hidden={{ id: g.id }} submit="Publish" className="mt-4" confirm="Publish? Everyone it applies to must accept the new version." />}</More>)}<More summary="Write a new version"><Form action={newAgreement} submit="Save draft"><Field name="code" label="Agreement" options={AGREEMENT_CODES.map((c) => ({ value: c, label: label(c) }))} /><Field name="title" label="Title" /><Field name="body" label="Full text" rows={12} /></Form></More></div></Section>
      <Section title="Marketing library" lead="Members can copy published texts only. Wording that promises approval or income, or calls us a lender, is refused."><div className="grid gap-3">{materials.map((m) => <More key={m.id} summary={`${m.title} (${m.status.toLowerCase()})`}><p className="mb-3 whitespace-pre-line">{m.body}</p><p className="mb-3 text-sm text-soft">{m.channel}, {formatDay(m.createdAt)} <Badge status={m.status} /></p><Form action={materialStatus} hidden={{ id: m.id }}>{m.status === "PUBLISHED" ? <div><Submit small tone="danger" name="status" value="RETIRED">Retire</Submit></div> : <div><Submit small name="status" value="PUBLISHED">Approve and publish</Submit></div>}</Form></More>)}<More summary="Write a new text"><Form action={newMaterial} submit="Save draft"><Field name="title" label="Title" /><Field name="channel" label="For" options={["Email", "Social post", "Text message", "Flyer"]} /><Field name="body" label="Text" rows={5} /></Form></More></div></Section>
      <Section title="Post a notice" lead="Appears in people's portals. It is not emailed or texted."><Form action={announce} submit="Post notice" className="grid max-w-2xl gap-4" confirm="Post this notice to everyone in the group?"><Field name="audience" label="Who sees it" options={[{ value: "MEMBERS", label: "All active members" }, { value: "CLIENTS", label: "All customers" }, { value: "STAFF", label: "All staff" }]} /><Field name="title" label="Title" /><Field name="body" label="Message" rows={3} /></Form></Section>
    </>
  );
}
