import Link from "next/link";
import { STATES } from "@/lib/format";
import { formatCents } from "@/lib/money";
import type { publicCatalog } from "@/server/catalog/admin";

type Item = Awaited<ReturnType<typeof publicCatalog>>[number];
export const stateNames = (s: string[]) => s.map((x) => STATES[x] ?? x).join(", ");
export const range = (v: { minAmountCents: bigint; maxAmountCents: bigint }) => (v.minAmountCents === 0n ? `Up to ${formatCents(v.maxAmountCents, { whole: true })}` : `${formatCents(v.minAmountCents, { whole: true })} to ${formatCents(v.maxAmountCents, { whole: true })}`);

export function ProductList({ items }: { items: Item[] }) {
  return (
    <ul className="divide-y divide-line border-y border-line">
      {items.map((p) => (
        <li key={p.id} className="grid gap-x-8 gap-y-1 py-5 md:grid-cols-[minmax(0,1fr)_14rem_9rem] md:items-start">
          <div><h3 className="text-lg font-bold"><Link href={`/products/${p.code}`} className="hover:underline">{p.name}</Link></h3><p className="max-w-xl text-soft">{p.summary}</p></div>
          <p className="tabular-nums">{range(p.version)}<span className="block text-sm text-soft">{p.states.length ? `Open in ${stateNames(p.states)}` : "Not open in any state yet"}</span></p>
          <p className="md:text-right">{p.states.length ? <Link href={`/apply?product=${p.code}`} className="btn btn-primary btn-small">Apply<span className="sr-only"> for {p.name}</span></Link> : <Link href={`/products/${p.code}`} className="link">What to expect<span className="sr-only"> for {p.name}</span></Link>}</p>
        </li>
      ))}
    </ul>
  );
}
