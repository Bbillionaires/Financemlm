import { approvePlan, newPlanVersion, useInSandbox as sandboxAction } from "@/app/actions/admin";
import { Field, Form } from "@/components/form";
import { Badge, Filters, Figures, More, Note, PageHead, Section, Table } from "@/components/ui";
import { publicError } from "@/server/action";
import { formatDay, label, one, type Query } from "@/lib/format";
import { formatBps, formatCents, parseCents } from "@/lib/money";
import { can } from "@/server/actor";
import { listPlanVersions, productionCautions, productionObjections, simulate } from "@/server/compensation/service";
import { thresholdsOf } from "@/server/partners/ranks";
import { productOptions } from "@/server/report-filter";
import { staffPage } from "@/server/session";

const pct = (b: number) => formatBps(b).replace("%", "");
export default async function Compensation({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await staffPage("finance.read"), q = await searchParams, manage = can(a, "compensation.manage");
  const [versions, products] = await Promise.all([listPlanVersions(a), productOptions()]);
  const tiers = [...new Set(versions.flatMap((v) => v.rules.filter((r) => r.kind === "DIRECT").map((r) => r.tier)))].map((t) => ({ value: t, label: label(t) }));
  const planId = one(q, "plan"), productCode = one(q, "product");
  const principal = parseCents(one(q, "principal") ?? ""), fee = parseCents(one(q, "fee") ?? "");
  const input = { tiers: [one(q, "t0") ?? "", one(q, "t1") ?? "", one(q, "t2") ?? ""], recruits: Math.min(100_000, Math.max(0, Math.trunc(Number(one(q, "recruits"))) || 0)) };
  let sim: Awaited<ReturnType<typeof simulate>> | null = null, problem: string | null = null;
  if (planId && productCode) {
    if (principal === null || fee === null || principal < 0n || fee < 0n) problem = "Enter the funded amount and the fee as dollar amounts.";
    else if (!versions.some((v) => v.id === planId)) problem = "Choose a plan version.";
    else try { sim = await simulate(a, { planVersionId: planId, productCode, principalCents: principal, collectedCents: fee, ...input }); } catch (e) { problem = publicError(e).error; }
  }
  const t = sim?.result.totals;
  return (
    <>
      <PageHead title="Rules and simulator" lead="Every plan here is provisional until counsel approves the exact version. The simulator writes nothing." />
      <Section title="Simulator">
        <Filters query={q} submit="Calculate" empty="Choose…" fields={[{ name: "plan", label: "Plan version", options: versions.map((v) => ({ value: v.id, label: `${v.plan.name} v${v.version}` })) }, { name: "product", label: "Product", options: products }, { name: "principal", label: "Funded amount" }, { name: "fee", label: "Fee collected" }, { name: "t0", label: "Direct member's tier", options: tiers }, { name: "t1", label: "Sponsor's tier", options: tiers }, { name: "t2", label: "Second sponsor's tier", options: tiers }, { name: "recruits", label: "Paying recruits (scenario)" }]} />
        {problem && <Note tone="warn">{problem}</Note>}
        {sim && t && <>
          {!sim.result.ok && <Note tone="bad" title="Blocked">{sim.result.message}</Note>}
          <Table caption="Simulated commissions" head={["Who", "Tier", "Based on", "Rate", "Amount"]} right={[2, 3, 4]} empty="No commission lines." rows={sim.result.lines.map((l) => ({ key: l.memberId, cells: [l.level === 0 ? "Direct member" : `Sponsor, level ${l.level}`, label(l.tier), `${formatCents(l.basisCents)} ${l.basis === "FUNDED_PRINCIPAL" ? "funded" : "fee"}`, formatBps(l.rateBps), <>{formatCents(l.amountCents)}{l.capped && " (capped)"}</>] }))} />
          <div className="mt-6"><Figures items={[{ label: "Fee collected", value: formatCents(t.collectedCents) }, { label: "Most that can be paid", value: formatCents(t.limitCents), note: `After ${formatCents(t.reserveCents)} reserve and ${formatCents(t.minRetentionCents)} minimum retention` }, { label: "Commissions", value: formatCents(t.obligationsCents) }, { label: "We keep", value: formatCents(t.retainedCents) }]} /></div>
          {input.recruits > 0 && <Note tone="warn" title="Recruiting scenario, for illustration only">The owner&apos;s proposal would pay {formatCents(sim.subscriptionScenarioCents)} a month for {input.recruits} paying {input.recruits === 1 ? "recruit" : "recruits"}. Paying for recruitment is prohibited in this system. No screen, job or import can post it.</Note>}
        </>}
      </Section>
      <Section title="Plan versions" lead="Versions never change after they are saved. Applications keep the version they were submitted under.">
        <div className="grid gap-3">{versions.map((v) => {
          const objections = productionObjections(v), levels = thresholdsOf(v).slice(1), rates = v.rules.filter((r) => ["DIRECT", "OVERRIDE"].includes(r.kind) && !r.productId);
          return (
            <More key={v.id} summary={`${v.plan.name} v${v.version}: ${v.label} (${label(v.status).toLowerCase()})`}>
              <p className="mb-4"><Badge status={v.status} /> Overrides are based on the {v.overrideBasis === "COLLECTED_FEE" ? "fee we collect" : "funded amount"}, up to {v.maxDepth} {v.maxDepth === 1 ? "level" : "levels"}. We keep at least {formatBps(v.minRetentionBps)}, plus a {formatBps(v.reserveBps)} reserve. Rates come from {v.tierSource === "SUBSCRIPTION" ? "the software plan" : v.tierSource === "COMBINED" ? "the software plan or funded results, whichever is higher" : "funded results"}.{levels.length > 0 && ` Levels over 12 months: ${levels.map((l) => `${label(l.rank)} at ${formatCents(BigInt(l.volumeCents))}`).join(", ")}.`} Saved {formatDay(v.createdAt)}.</p>
              {objections.length > 0 && <Note tone="warn" title="Can never be used in production">{objections.join(". ")}.</Note>}
              {!objections.length && productionCautions(v).map((c) => <Note key={c} tone="warn" title="Before production">{c}.</Note>)}
              <Table caption="Rates" head={["Rule", "Tier", "Level", "Rate", "Cap"]} right={[3, 4]} empty="No rates." rows={v.rules.filter((r) => r.kind !== "PROHIBIT").map((r) => ({ key: r.id, cells: [r.kind === "SUBSCRIPTION_REFERRAL" ? "Recruiting (simulator only)" : label(r.kind), label(r.tier), r.level || "–", r.kind === "SUBSCRIPTION_REFERRAL" ? `${formatCents(r.fixedCents)} each` : formatBps(r.rateBps), r.capCents === null ? "–" : formatCents(r.capCents)] }))} />
              <div className="mt-5 grid gap-4">
                {manage && v.status === "DRAFT" && <Form action={sandboxAction} hidden={{ id: v.id }} submit="Use in the sandbox" tone="quiet" small confirm="Use this version for new sandbox applications? If its rates differ, publish a new member agreement too. The membership page updates by itself." />}
                {a.roles.includes("SUPERADMIN") && !objections.length && ["DRAFT", "SANDBOX_ACTIVE"].includes(v.status) && <Form action={approvePlan} hidden={{ id: v.id }} submit="Approve for production" tone="danger" small className="grid max-w-xl gap-3"><Field name="approvalRef" label="Counsel's written approval" hint="Document name, date and author. The compensation launch gate must be signed first." /></Form>}
                {manage && <details><summary className="link">Copy into a new version</summary><Form action={newPlanVersion} hidden={{ fromId: v.id }} submit="Save draft" className="mt-4 grid gap-4">
                  <div className="grid items-end gap-4 sm:grid-cols-3"><Field name="label" label="Version name" /><Field name="overrideBasis" label="Overrides based on" options={[{ value: "COLLECTED_FEE", label: "Fee we collect" }, { value: "FUNDED_PRINCIPAL", label: "Funded amount" }]} defaultValue={v.overrideBasis} /><Field name="maxDepth" label="Sponsor levels" type="number" defaultValue={v.maxDepth} /><Field name="minRetention" label="Minimum we keep, %" defaultValue={pct(v.minRetentionBps)} /><Field name="reserve" label="Reserve, %" defaultValue={pct(v.reserveBps)} /></div>
                  {rates.map((r) => <div key={r.id} className="grid grid-cols-2 gap-4 sm:grid-cols-3"><Field name={`rate:${r.kind}:${r.tier}:${r.level}`} label={`${label(r.kind)}, ${label(r.tier)}${r.level ? `, level ${r.level}` : ""}, %`} defaultValue={pct(r.rateBps)} /><Field name={`cap:${r.kind}:${r.tier}:${r.level}`} label="Cap, $" required={false} defaultValue={r.capCents === null ? "" : formatCents(r.capCents)} /></div>)}
                  {levels.length > 0 && <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">{levels.map((l) => <Field key={l.rank} name={`threshold:${l.rank}`} label={`${label(l.rank)}: funded in 12 months, $`} defaultValue={formatCents(BigInt(l.volumeCents))} />)}</div>}
                </Form></details>}
              </div>
            </More>
          );
        })}</div>
      </Section>
    </>
  );
}
