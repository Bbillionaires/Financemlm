import type { Metadata } from "next";
import Link from "next/link";
import { Note, PageHead, Section, Table } from "@/components/ui";
import { formatBps, formatCents } from "@/lib/money";
import { db } from "@/lib/db";
import { FEATURES } from "@/server/catalog/admin";
import { publicRates } from "@/server/compensation/service";
export const metadata: Metadata = { title: "For referring members" };
export default async function Membership() {
  const plans = await db.membershipPlan.findMany({ orderBy: { sortOrder: "asc" }, include: { versions: { where: { status: { not: "RETIRED" } }, orderBy: [{ status: "desc" }, { version: "desc" }], take: 1 } } });
  const rates = await publicRates();
  const codes = Object.keys(FEATURES) as (keyof typeof FEATURES)[];
  return (
    <div className="wrap py-12">
      <PageHead title="For referring members" lead="Joining is free. You get a personal page and QR code, and you can see how your referrals are progressing."><Link className="btn btn-primary" href="/join">Join free</Link></PageHead>
      <Note title="What membership is not">You never need a paid package to join, refer someone or reach a higher rate. Buying one does not promise income. Nobody is paid for recruiting people, and residential mortgage referrals earn nothing.</Note>
      {rates && <Section title="Commission rates" lead="Your share of the fee a funding partner pays us. It is not a share of the amount the customer borrows.">
        {!rates.approved && <Note tone="warn" title="Draft rates">These rates are for the sandbox. No commissions are being paid yet.</Note>}
        <div className="grid gap-8 md:grid-cols-2">
          <Table caption="Rates by results" head={["Funded in the last 12 months", "Your rate"]} right={[1]} empty="" rows={[{ key: "start", cells: ["Starting rate, free", formatBps(rates.startBps)] }, ...rates.levels.map((l) => ({ key: String(l.volumeCents), cells: [`${formatCents(l.volumeCents, { whole: true })} or more`, formatBps(l.rateBps)] }))]} />
          <Table caption="Rates by package" head={["Paid package", "Your rate", "Share from members you introduced"]} right={[1, 2]} empty="" rows={plans.filter((p) => p.code !== "FREE").map((p) => ({ key: p.id, cells: [p.name, formatBps(rates.direct(p.code)), formatBps(rates.sponsor(p.code))] }))} />
        </div>
        <ul className="mt-5 max-w-2xl list-disc space-y-1 pl-5"><li>You get the higher of the two rates.</li><li>Your rate is set when a customer submits an application. Later changes do not affect that application.</li><li>You are paid only after the customer is funded and the partner&apos;s fee has reached our bank.</li><li>The share from members you introduced comes from the same fee, and covers one level. Free members do not receive it.</li><li>Many referrals are not funded, so you may earn nothing.</li></ul>
        <p className="mt-4"><Link className="link" href="/legal/member-agreement">Read the full member agreement</Link></p>
      </Section>}
      <Section title="What each package includes" lead="Prices are provisional. In this sandbox, checkout is a demonstration and no card is charged.">
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Plan comparison">
          <table className="w-full min-w-[40rem] text-left"><thead><tr><th scope="col" className="py-3 pr-4">What you get</th>{plans.map((p) => <th key={p.id} scope="col" className="px-3 py-3 align-bottom"><span className="block">{p.name}</span><span className="text-xl font-bold tabular-nums">{formatCents(p.versions[0]?.priceCents ?? 0n, { whole: true })}</span>{p.code !== "FREE" && <span className="text-sm font-normal text-soft"> a month</span>}</th>)}</tr></thead>
            <tbody>{codes.map((c) => <tr key={c} className="border-t border-line"><th scope="row" className="py-3 pr-4 font-medium">{FEATURES[c]}</th>{plans.map((p) => { const has = (p.versions[0]?.features as string[] | undefined)?.includes(c); return <td key={p.id} className={`px-3 py-3 ${has ? "font-semibold text-good" : "text-soft"}`}>{has ? "Included" : "No"}</td>; })}</tr>)}</tbody></table>
        </div>
      </Section>
      <Section title="What we ask of members"><ul className="max-w-2xl list-disc space-y-1 pl-5"><li>Describe us as a referral service, never as a lender.</li><li>Never promise approval, a rate or a date.</li><li>Never collect documents. Customers upload in their own account.</li><li>Accept the member agreement and finish the short compliance training before your page goes live.</li></ul></Section>
    </div>
  );
}
