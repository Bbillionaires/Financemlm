import type { Metadata } from "next";
import Link from "next/link";
import { Note, PageHead, Section } from "@/components/ui";
import { formatCents } from "@/lib/money";
import { db } from "@/lib/db";
import { FEATURES } from "@/server/catalog/admin";
export const metadata: Metadata = { title: "For referring members" };
export default async function Membership() {
  const plans = await db.membershipPlan.findMany({ orderBy: { sortOrder: "asc" }, include: { versions: { where: { status: { not: "RETIRED" } }, orderBy: [{ status: "desc" }, { version: "desc" }], take: 1 } } });
  const codes = Object.keys(FEATURES) as (keyof typeof FEATURES)[];
  return (
    <div className="wrap py-12">
      <PageHead title="For referring members" lead="Joining is free. You get a personal page and QR code, and you can see how your referrals are progressing."><Link className="btn btn-primary" href="/join">Join free</Link></PageHead>
      <Note title="What membership is not">Paid plans are software. You never need one to join or to refer someone. Buying a plan does not promise income, and nobody is paid for recruiting people. Whether and how referrals can be paid is still under legal review, and residential mortgage referrals earn nothing.</Note>
      <Section title="Software plans" lead="Prices are provisional. In this sandbox, checkout is a demonstration and no card is charged.">
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Plan comparison">
          <table className="w-full min-w-[40rem] text-left"><thead><tr><th scope="col" className="py-3 pr-4">What you get</th>{plans.map((p) => <th key={p.id} scope="col" className="px-3 py-3 align-bottom"><span className="block">{p.name}</span><span className="text-xl font-bold tabular-nums">{formatCents(p.versions[0]?.priceCents ?? 0n, { whole: true })}</span>{p.code !== "FREE" && <span className="text-sm font-normal text-soft"> a month</span>}</th>)}</tr></thead>
            <tbody>{codes.map((c) => <tr key={c} className="border-t border-line"><th scope="row" className="py-3 pr-4 font-medium">{FEATURES[c]}</th>{plans.map((p) => { const has = (p.versions[0]?.features as string[] | undefined)?.includes(c); return <td key={p.id} className={`px-3 py-3 ${has ? "font-semibold text-good" : "text-soft"}`}>{has ? "Included" : "No"}</td>; })}</tr>)}</tbody></table>
        </div>
      </Section>
      <Section title="What we ask of members"><ul className="max-w-2xl list-disc space-y-1 pl-5"><li>Describe us as a referral service, never as a lender.</li><li>Never promise approval, a rate or a date.</li><li>Never collect documents. Customers upload in their own account.</li><li>Accept the member agreement and finish the short compliance training before your page goes live.</li></ul></Section>
    </div>
  );
}
