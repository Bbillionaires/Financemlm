import { buyPlan, stopPlan, switchPlan } from "@/app/actions/member";
import { Check, Field, Form } from "@/components/form";
import { Badge, More, Note, PageHead, Section, Table } from "@/components/ui";
import { formatDay, label, one, type Query } from "@/lib/format";
import { formatCents } from "@/lib/money";
import { availableProviders, memberBilling, purchasablePlans, recurringTerms } from "@/server/billing/service";
import { FEATURES } from "@/server/catalog/admin";
import { memberFile } from "@/server/member-page";
const PAY: Record<string, string> = { DEMO: "Demo checkout (no money moves)", SQUARE: "Card, through Square", PAYPAL: "PayPal" };
export default async function Billing({ searchParams }: { searchParams: Promise<Query> }) {
  const { actor, tier } = await memberFile();
  const [subs, plans, providers, q] = await Promise.all([memberBilling(actor), purchasablePlans(), availableProviders(), searchParams]);
  const current = subs.find((s) => ["ACTIVE", "TRIAL", "PAST_DUE", "SUSPENDED"].includes(s.status)), renewing = current && !current.cancelAtPeriodEnd;
  const back = one(q, "checkout");
  return (
    <>
      <PageHead title="Software plan" lead="Optional tools for your referral work. A plan also sets a commission rate, and you get that rate or the one your results earn, whichever is higher. You never need a plan to join, and buying one does not promise income." />
      {back === "returned" && !current && <Note title="Waiting for confirmation">Your plan starts as soon as the payment company confirms the payment to us. That usually takes under a minute. Refresh this page to check.</Note>}
      {back === "canceled" && <Note>Checkout was canceled. Nothing was charged.</Note>}
      <Section title="Current plan">
        {current ? <div className="grid gap-3"><p className="text-xl font-bold">{current.planVersion.plan.name} <Badge status={current.status} /></p><p>{formatCents(current.planVersion.priceCents)} a month, paid through {PAY[current.provider]}. {current.cancelAtPeriodEnd ? `It ends ${formatDay(current.currentPeriodEnd)} and will not renew.` : current.currentPeriodEnd && `Renews ${formatDay(current.currentPeriodEnd)}.`}</p>
          {current.status === "PAST_DUE" && <Note tone="warn">The last payment did not go through. Your tools stay on until {formatDay(current.gracePeriodEndsAt)} while it is retried.</Note>}
          {renewing && <Form action={stopPlan} hidden={{ id: current.id }} submit="Cancel plan" tone="danger" small confirm="Cancel this plan? It stays on until the end of the paid month." />}</div>
          : <p>{tier === "FREE" ? "Free participant. There is nothing to pay." : `Your ${label(tier)} tools stay on until the end of the paid month.`}</p>}
      </Section>
      <Section title={renewing ? "Change plan" : "Add a plan"}>
        {!providers.length ? <p>Paid plans are not available right now.</p> : <div className="grid gap-3">{plans.filter((p) => p.version.id !== current?.planVersionId || !renewing).map((p) => (
          <More key={p.code} summary={`${p.name}, ${formatCents(p.version.priceCents)} a month`}>
            <ul className="mb-4 list-disc pl-5">{p.features.map((f) => <li key={f}>{FEATURES[f as keyof typeof FEATURES] ?? f}</li>)}</ul>{p.provisional && <p className="mb-3 text-sm text-soft">Provisional price, shown for the sandbox only.</p>}
            <Form action={renewing ? switchPlan : buyPlan} hidden={{ plan: p.code, ...(renewing ? { id: current.id } : {}) }} submit={renewing ? `Change to ${p.name}` : "Continue to checkout"}>{!renewing && <Field name="provider" label="Pay with" options={providers.map((x) => ({ value: x, label: PAY[x]! }))} defaultValue={providers[0]} />}<Check name="agree" label={recurringTerms(p.name, p.version.priceCents)} /></Form>
          </More>))}</div>}
      </Section>
      <Section title="Payments"><Table caption="Payments" head={["Date", "Plan", "Type", "Amount"]} right={[3]} empty="No payments yet." rows={subs.flatMap((s) => s.transactions.map((t) => ({ key: t.id, cells: [formatDay(t.occurredAt), s.planVersion.plan.name, label(t.kind), formatCents(t.kind === "PAYMENT" ? t.amountCents : -t.amountCents)] })))} /></Section>
    </>
  );
}
