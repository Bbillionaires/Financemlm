import { demoEvent, newPackageVersion, processorStatus, publishPackage, refund } from "@/app/actions/admin";
import { Check, Field, Form, Submit } from "@/components/form";
import { Badge, Filters, More, options, PageHead, Pager, Section, Table } from "@/components/ui";
import { SubscriptionStatus } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { formatDay, label, one, pageOf, pick, type Query } from "@/lib/format";
import { formatCents } from "@/lib/money";
import { listSubscriptions } from "@/server/billing/service";
import { FEATURES, listPlans } from "@/server/catalog/admin";
import { staffPage } from "@/server/session";
const S = Object.values(SubscriptionStatus);
export default async function Billing({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await staffPage("billing.manage"), q = await searchParams, page = pageOf(q);
  const [{ rows, total }, plans, accounts] = await Promise.all([listSubscriptions(a, { page, status: pick(one(q, "status"), S) }), listPlans(a), db.paymentProviderAccount.findMany({ orderBy: { provider: "asc" } })]);
  return (
    <>
      <PageHead title="Memberships" lead="Subscription money has its own ledger and never mixes with referral revenue." />
      <Section title="Subscriptions"><Filters query={q} fields={[{ name: "status", label: "Status", options: options(S) }]} />
        <Table caption="Subscriptions" head={["Member", "Plan", "Processor", "Status", "Paid until", "Payments"]} empty="No subscriptions." rows={rows.map((s) => ({ key: s.id, cells: [<>{s.member.displayName}<span className="block text-sm text-soft">{s.member.memberNumber}</span></>, `${s.planVersion.plan.name}, ${formatCents(s.planVersion.priceCents)}`, label(s.provider), <><Badge status={s.status} />{s.cancelAtPeriodEnd && <span className="block text-sm text-soft">Will not renew</span>}</>, formatDay(s.currentPeriodEnd),
          <details key="d"><summary className="link">{s.transactions.length} recorded</summary><div className="mt-2 grid gap-4 text-left">{s.transactions.map((t) => <div key={t.id}><p>{formatDay(t.occurredAt)}: {label(t.kind)} {formatCents(t.amountCents)}</p>{t.kind === "PAYMENT" && <Form action={refund} hidden={{ id: t.id }} submit="Refund" tone="danger" small className="flex flex-wrap items-end gap-2" confirm="Send this refund?"><Field name="amount" label="Amount" defaultValue={formatCents(t.amountCents)} /><Field name="reason" label="Reason" /></Form>}</div>)}{s.provider === "DEMO" && s.externalId && <Form action={demoEvent} hidden={{ id: s.id }} className="flex flex-wrap items-center gap-2"><span className="w-full text-sm text-soft">Simulate a processor event</span><Submit small tone="quiet" name="kind" value="RENEW">Renewal</Submit><Submit small tone="quiet" name="kind" value="FAIL">Failed payment</Submit><Submit small tone="quiet" name="kind" value="CHARGEBACK">Chargeback</Submit><Submit small tone="quiet" name="kind" value="END">End now</Submit></Form>}</div></details>] }))} />
        <Pager page={page} total={total} path="/admin/billing" query={q} /></Section>
      <Section title="Packages"><div className="grid gap-3">{plans.map((p) => <More key={p.id} summary={p.name}>
        <Table caption={`${p.name} versions`} head={["Version", "Price", "Includes", "Subscribers", "Status", ""]} right={[1, 3]} empty="" rows={p.versions.map((v) => ({ key: v.id, cells: [v.version, formatCents(v.priceCents), (v.features as string[]).map((f) => FEATURES[f as keyof typeof FEATURES] ?? f).join(", "), v._count.subscriptions, <Badge key="b" status={v.status}>{v.status === "DRAFT" ? "Provisional" : undefined}</Badge>, v.status === "DRAFT" ? <Form key="f" action={publishPackage} hidden={{ id: v.id }} submit="Publish" tone="quiet" small /> : null] }))} />
        <Form action={newPackageVersion} hidden={{ planId: p.id }} submit="Save new draft" tone="quiet" className="mt-5 grid gap-3"><Field name="price" label="Monthly price" defaultValue={formatCents(p.versions[0]?.priceCents ?? 0n)} /><fieldset><legend className="font-semibold">Includes</legend>{Object.entries(FEATURES).map(([k, n]) => <Check key={k} name="features" value={k} label={n} defaultChecked={(p.versions[0]?.features as string[] | undefined)?.includes(k)} />)}</fieldset></Form>
      </More>)}</div></Section>
      <Section title="Processors" lead="If a processor suspends us, record it here. New checkouts through it stop. We never switch processors to get around a limit, a review or a reserve."><Table caption="Processors" head={["Processor", "Environment", "Legal entity", "Status", "Change"]} empty="None." rows={accounts.map((x) => ({ key: x.id, cells: [label(x.provider), label(x.environment), x.legalEntity, <><Badge status={x.status} />{x.statusReason && <span className="block text-sm text-soft">{x.statusReason}</span>}</>, <Form key="f" action={processorStatus} hidden={{ id: x.id }} submit="Save" tone="quiet" small className="flex flex-wrap items-end gap-2 text-left"><Field name="status" label="Status" options={options(["ACTIVE", "DISABLED", "SUSPENDED"])} defaultValue={x.status} /><Field name="reason" label="Reason" /></Form>] }))} /></Section>
    </>
  );
}
