import { giveRole, saveBrand, saveRule, takeRole } from "@/app/actions/admin";
import { Check, Field, Form } from "@/components/form";
import { Badge, Note, PageHead, Section, Table } from "@/components/ui";
import { env } from "@/lib/env";
import { getBrand } from "@/server/brand";
import { listStaff, STAFF_ROLES } from "@/server/roles";
import { listRules } from "@/server/rules";
import { staffPage } from "@/server/session";
export default async function Settings() {
  const a = await staffPage("settings.manage"), [b, rules, staff] = await Promise.all([getBrand(), listRules(), listStaff(a)]);
  return (
    <>
      <PageHead title="Settings" />
      <Section title="Brand">{b.isPlaceholder && <Note tone="warn">This is still the neutral placeholder. The owner has not chosen a name, legal entity or colors.</Note>}<Form action={saveBrand} submit="Save brand" keep className="grid items-start gap-4 sm:grid-cols-2"><Field name="brandName" label="Name" defaultValue={b.brandName} /><Field name="legalEntity" label="Legal entity" defaultValue={b.legalEntity} /><Field name="tagline" label="Description for search engines" defaultValue={b.tagline} /><Field name="supportEmail" label="Support email" type="email" defaultValue={b.supportEmail} /><Field name="supportPhone" label="Support phone" required={false} defaultValue={b.supportPhone ?? ""} /><Field name="addressLine" label="Mailing address" required={false} defaultValue={b.addressLine ?? ""} /><Field name="primaryColor" label="Main color" type="color" hint="Needs to be dark enough for white text." defaultValue={b.primaryColor} /><Field name="accentColor" label="Accent color" type="color" defaultValue={b.accentColor} /><Check name="isPlaceholder" label="This is still a placeholder" defaultChecked={b.isPlaceholder} /></Form></Section>
      <Section title="Business rules" lead="Provisional values were chosen while building. Confirm each one."><ul className="divide-y divide-line">{rules.map((r) => <li key={r.key} className="py-3"><Form action={saveRule} hidden={{ key: r.key }} submit="Save" tone="quiet" small keep className="grid items-end gap-3 sm:grid-cols-[1fr_auto_auto]"><Field name="value" label={r.description} type="number" defaultValue={r.value} /><Check name="confirmed" label="Confirmed by the owner" defaultChecked={!r.provisional} /></Form></li>)}</ul></Section>
      <Section title="Staff" lead={env().REQUIRE_STAFF_MFA ? "Staff must turn on two-step sign-in before their role works." : "Two-step sign-in is optional for staff in this environment. It must be required in production."}><Table caption="Staff" head={["Person", "Two-step sign-in", "Roles"]} empty="" rows={staff.map((u) => ({ key: u.id, cells: [<>{u.name}<span className="block text-sm text-soft">{u.email}</span></>, u.twoFactorEnabled ? "On" : "Off", <ul key="r" className="grid gap-1">{u.roles.map((r) => <li key={r.id} className="flex flex-wrap items-center gap-2"><Badge status="ROUTED">{STAFF_ROLES[r.role]}</Badge>{u.id !== a.userId && <Form action={takeRole} hidden={{ id: r.id }} submit="Remove" tone="danger" small confirm={`Remove ${STAFF_ROLES[r.role]} from ${u.name}?`} />}</li>)}</ul>] }))} /><Form action={giveRole} submit="Give role" tone="quiet" className="mt-5 flex flex-wrap items-end gap-3"><Field name="email" label="Email of a confirmed account" type="email" /><Field name="role" label="Role" options={Object.entries(STAFF_ROLES).map(([value, l]) => ({ value, label: l }))} /></Form></Section>
    </>
  );
}
