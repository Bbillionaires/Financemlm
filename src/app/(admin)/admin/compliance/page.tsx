import { gateReopen, gateSign, newPolicy, settlePolicy, stopPolicy } from "@/app/actions/admin";
import { Field, Form, Submit } from "@/components/form";
import { stateOptions } from "@/components/options";
import { Badge, Filters, More, Note, PageHead, Section, Table } from "@/components/ui";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { formatDay, one, pick, type Query } from "@/lib/format";
import { can } from "@/server/actor";
import { ACTIVITIES, listPolicies } from "@/server/compliance";
import { staffPage } from "@/server/session";
const NAMES: Record<string, string> = { INTAKE: "Take applications", PARTNER_SUBMISSION: "Submit to a partner", MEMBER_COMPENSATION: "Pay members" };
export default async function Compliance({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await staffPage("compliance.propose"), q = await searchParams, decide = can(a, "compliance.decide"), boss = a.roles.includes("SUPERADMIN");
  const activities = ACTIVITIES.map((x) => ({ value: x, label: NAMES[x]! }));
  const [policies, gates, products, partners, plans] = await Promise.all([listPolicies(a, { state: one(q, "state"), activity: pick(one(q, "activity"), ACTIVITIES) }), db.launchGate.findMany({ orderBy: { code: "asc" } }), db.product.findMany({ orderBy: { sortOrder: "asc" } }), db.partner.findMany({ orderBy: { name: "asc" } }), db.compensationPlanVersion.findMany({ include: { plan: true }, orderBy: { createdAt: "asc" } })]);
  const plan = new Map(plans.map((v) => [v.id, `${v.plan.name} v${v.version}`])), signed = gates.filter((g) => g.signedAt).length;
  const stateOf = (p: (typeof policies)[number]) => (p.revokedAt ? "REVOKED" : p.effectiveTo && p.effectiveTo < new Date() ? "EXPIRED" : p.decision);
  return (
    <>
      <PageHead title="Compliance" lead="Nothing is allowed unless an approval here covers the state, the product and the activity." />
      <Section title="Launch gates" aside={<span className="text-soft">{signed} of {gates.length} signed</span>}>
        <Note tone={signed === gates.length ? "info" : "warn"}>This system runs in {env().APP_MODE} mode. Live mode refuses to move money or data until every gate is signed. A signature records evidence. It is not legal advice.</Note>
        <div className="grid gap-3">{gates.map((g) => <More key={g.code} summary={`${g.title}: ${g.signedAt ? "signed" : "open"}`}><p className="mb-3 max-w-3xl">{g.description}</p>{g.signedAt ? <><p className="mb-3 whitespace-pre-line rounded bg-wash p-3">{g.evidence}</p><p className="mb-3 text-sm text-soft">Signed by {g.signedName}, {formatDay(g.signedAt)}</p>{decide && <Form action={gateReopen} hidden={{ code: g.code }} submit="Reopen" tone="danger" small className="flex flex-wrap items-end gap-3"><Field name="reason" label="Reason" /></Form>}</> : boss ? <Form action={gateSign} hidden={{ code: g.code }} submit="Sign this gate" className="grid max-w-2xl gap-3"><Field name="evidence" label="Evidence" rows={3} hint="Document name, date and who issued it." /></Form> : <p className="text-soft">A superadmin signs this.</p>}</More>)}</div>
      </Section>
      <Section title="Approvals by state">
        <Filters query={q} fields={[{ name: "state", label: "State", options: stateOptions }, { name: "activity", label: "Activity", options: activities }]} />
        <Table caption="Approvals" head={["State", "Product", "Activity", "Basis", "Dates", "Decision", ""]} empty="No approvals match, so nothing is allowed." rows={policies.map((p) => { const s = stateOf(p); return { key: p.id, cells: [p.jurisdiction, p.product.name, <>{NAMES[p.activity]}<span className="block text-sm text-soft">{p.partner?.name ?? (p.compPlanVersionId && plan.get(p.compPlanVersionId))}</span></>, <>{p.source}<span className="block text-sm text-soft">Reviewed by {p.reviewer}{p.requiredLicense && `. License: ${p.requiredLicense}`}{p.conditions && `. ${p.conditions}`}</span></>, `${formatDay(p.effectiveFrom)}${p.effectiveTo ? ` to ${formatDay(p.effectiveTo)}` : ""}`, <><Badge status={s === "REVOKED" ? "REVERSED" : s}>{s === "REVOKED" ? "Revoked" : undefined}</Badge>{p.revokedReason && <span className="block text-sm text-soft">{p.revokedReason}</span>}</>,
          decide && s === "PROPOSED" ? (p.proposedBy === a.userId ? <span key="o" className="text-sm text-soft">Someone else must decide</span> : <Form key="d" action={settlePolicy} hidden={{ id: p.id }} className="flex gap-2"><Submit small name="answer" value="APPROVED">Approve</Submit><Submit small tone="quiet" name="answer" value="REJECTED">Reject</Submit></Form>) : decide && s === "APPROVED" ? <details key="r"><summary className="link text-sm whitespace-nowrap">Revoke</summary><Form action={stopPolicy} hidden={{ id: p.id }} submit="Revoke" tone="danger" small className="mt-2 grid gap-2 text-left"><Field name="reason" label="Reason" /></Form></details> : null] }; })} />
      </Section>
      <Section title="Propose an approval" lead="A different person has to approve it before it counts."><Form action={newPolicy} submit="Propose" className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3"><Field name="jurisdiction" label="State" options={stateOptions} /><Field name="productId" label="Product" options={products.map((p) => ({ value: p.id, label: p.name }))} /><Field name="activity" label="Activity" options={activities} /><Field name="partnerId" label="Partner (to submit)" required={false} empty="None" options={partners.map((p) => ({ value: p.id, label: p.name }))} /><Field name="compPlanVersionId" label="Compensation plan (to pay members)" required={false} empty="None" options={plans.map((v) => ({ value: v.id, label: plan.get(v.id)! }))} /><Field name="requiredLicense" label="License needed" required={false} /><Field name="source" label="Source" hint="Statute, opinion letter or contract" /><Field name="reviewer" label="Reviewer" hint="Who reached this conclusion" /><Field name="conditions" label="Conditions" required={false} /><Field name="effectiveFrom" label="From" type="date" /><Field name="effectiveTo" label="Until" type="date" required={false} /></Form></Section>
    </>
  );
}
