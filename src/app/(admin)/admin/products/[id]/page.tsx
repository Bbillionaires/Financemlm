import { newProductVersion, publishProduct } from "@/app/actions/admin";
import { Field, Form } from "@/components/form";
import { Badge, More, Note, PageHead, Section, Table } from "@/components/ui";
import { formatDay } from "@/lib/format";
import { formatCents } from "@/lib/money";
import { getProduct } from "@/server/catalog/admin";
import { categoryLabel, DOCUMENT_CATEGORIES } from "@/server/catalog/defaults";
import { formDefinition } from "@/server/catalog/forms";
import { orNotFound, staffPage } from "@/server/session";
export default async function StaffProduct({ params }: { params: Promise<{ id: string }> }) {
  const p = await orNotFound(getProduct(await staffPage("products.manage"), (await params).id)), last = p.versions[0];
  return (
    <>
      <PageHead back={{ href: "/admin/products", label: "products" }} title={p.name} lead={p.summary} />
      {p.residentialMortgage && <Note tone="warn">This is a residential mortgage product. Referral pay is prohibited and cannot be switched on.</Note>}
      <Section title="Versions" lead="Publishing affects new applications only. Applications in progress keep their version."><div className="grid gap-3">{p.versions.map((v) => (
        <More key={v.id} summary={`Version ${v.version} (${v.status.toLowerCase()}), ${v._count.applications} applications`} open={v.status === "DRAFT"}>
          <p className="mb-3"><Badge status={v.status} /> {formatCents(v.minAmountCents, { whole: true })} to {formatCents(v.maxAmountCents, { whole: true })}, saved {formatDay(v.createdAt)}</p>
          <div className="grid gap-6 lg:grid-cols-2"><div><h3 className="mb-2 font-bold">Form</h3><Table caption="Form fields" head={["Question", "Type"]} empty="" rows={formDefinition.parse(v.formSchema.definition).map((f) => ({ key: f.name, cells: [<>{f.label}{!f.required && <span className="text-soft"> (optional)</span>}</>, f.type] }))} /></div><div><h3 className="mb-2 font-bold">Checklist</h3><Table caption="Checklist" head={["Document", "Files"]} empty="" rows={v.requirements.map((r) => ({ key: r.id, cells: [<>{r.label}<span className="block text-sm text-soft">{categoryLabel(r.category)}{!r.required && ", optional"}{r.partnerId && ", one partner only"}</span></>, r.minFiles] }))} /></div></div>
          {v.status === "DRAFT" && <Form action={publishProduct} hidden={{ id: v.id }} submit="Publish" className="mt-4" confirm="Publish this version for new applications?" />}
        </More>))}</div></Section>
      {last && <Section title="New version" lead="Starts from the newest version. Fields and checklist items use JSON. Questions that ask for Social Security, card or bank account numbers are refused.">
        <Form action={newProductVersion} hidden={{ productId: p.id }} submit="Save draft" keep className="grid gap-4"><div className="grid gap-4 sm:grid-cols-2"><Field name="min" label="Smallest amount" defaultValue={formatCents(last.minAmountCents)} /><Field name="max" label="Largest amount" defaultValue={formatCents(last.maxAmountCents)} /></div><Field name="disclosure" label="Disclosure" rows={4} defaultValue={last.disclosure} /><Field name="form" label="Form fields" rows={14} defaultValue={JSON.stringify(last.formSchema.definition, null, 2)} /><Field name="requirements" label="Checklist" rows={12} hint={<details><summary>Document types you can use</summary>{Object.keys(DOCUMENT_CATEGORIES).join(", ")}</details>} defaultValue={JSON.stringify(last.requirements.filter((r) => !r.partnerId).map((r) => ({ category: r.category, label: r.label, required: r.required, minFiles: r.minFiles, condition: r.condition })), null, 2)} /></Form>
      </Section>}
    </>
  );
}
