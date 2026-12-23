import Link from "next/link";
import { legalHold } from "@/app/actions/admin";
import { DocumentTable } from "@/components/documents";
import { Field, Form } from "@/components/form";
import { RequestDocuments } from "@/components/staff-forms";
import { Badge, Facts, More, Note, PageHead, Section, Table } from "@/components/ui";
import { db } from "@/lib/db";
import { formatDay, label, STATES } from "@/lib/format";
import { can } from "@/server/actor";
import { getClientProfile } from "@/server/clients";
import { listVault } from "@/server/documents/service";
import { orNotFound, staffPage } from "@/server/session";
import { categoryOptions } from "@/server/upload-options";
export default async function StaffClient({ params }: { params: Promise<{ id: string }> }) {
  const a = await staffPage("clients.read"), { id } = await params, c = await orNotFound(getClientProfile(a, id));
  const [apps, docs, twin] = await Promise.all([
    db.application.findMany({ where: { clientId: id }, orderBy: { createdAt: "desc" }, include: { productVersion: { select: { product: { select: { name: true } } } } } }), can(a, "documents.read") ? listVault(a, id) : null,
    c.possibleDuplicateOf ? db.client.findUnique({ where: { id: c.possibleDuplicateOf }, select: { id: true, clientNumber: true } }) : null,
  ]);
  const ref = c.attributions.find((x) => !x.endedAt)?.member;
  return (
    <>
      <PageHead back={{ href: "/admin/clients", label: "customers" }} title={`${c.firstName} ${c.lastName}`} lead={c.clientNumber} />
      {twin && <Note tone="warn" title="Possible duplicate">The contact details match <Link className="link" href={`/admin/clients/${twin.id}`}>{twin.clientNumber}</Link>. Check both before you continue.</Note>}
      {c.legalHold && <Note tone="bad">This customer is on legal hold. Nothing can be deleted.</Note>}
      <Section title="Contact"><Facts items={[["Email", c.email], ["Phone", c.phone], ["Prefers", c.contactPreference === "PHONE" ? "Phone" : "Email"], ["Location", [c.city, c.state && STATES[c.state]].filter(Boolean).join(", ")], ["Businesses", c.businesses.map((b) => b.legalName).join(", ") || "–"], ["Referred by", ref ? `${ref.displayName} (${ref.memberNumber})` : "Nobody"]]} /></Section>
      <Section title="Applications"><Table caption="Applications" head={["Application", "Product", "Status", "Updated"]} empty="None yet." rows={apps.map((x) => ({ key: x.id, cells: [<Link key="l" className="link" href={`/admin/applications/${x.id}`}>{x.applicationNumber}</Link>, x.productVersion.product.name, <Badge key="b" status={x.status} />, formatDay(x.updatedAt)] }))} /></Section>
      {docs && <Section title="Documents"><DocumentTable docs={docs} /></Section>}
      {can(a, "applications.manage") && <div className="mb-10"><More summary="Ask for documents"><RequestDocuments clientId={id} categories={categoryOptions} /></More></div>}
      <Section title="Permissions given"><Table caption="Consents" head={["Permission", "For", "Given", "Withdrawn"]} empty="None." rows={c.consents.map((x) => ({ key: x.id, cells: [label(x.purpose), x.partner?.name ?? x.application?.applicationNumber ?? "–", formatDay(x.grantedAt), formatDay(x.revokedAt)] }))} /></Section>
      {can(a, "members.manage") && <Section title="Legal hold" lead="A hold stops every deletion, including automatic ones."><Form action={legalHold} hidden={{ id, hold: c.legalHold ? "off" : "on" }} submit={c.legalHold ? "Release hold" : "Place hold"} tone="quiet" className="flex flex-wrap items-end gap-3"><Field name="reason" label="Reason" /></Form></Section>}
    </>
  );
}
