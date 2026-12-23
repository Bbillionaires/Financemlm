import Link from "next/link";
import { ProductList } from "@/components/catalog";
import { getBrand } from "@/server/brand";
import { publicCatalog } from "@/server/catalog/admin";

const VIEWERS = [
  ["You", "Everything, any time"],
  ["Our reviewers", "Your application, to check that it is complete"],
  ["A funding partner", "Only a partner you have said yes to, one at a time"],
  ["The member who referred you", "Your first name, last initial and progress. Never your documents"],
];
const STEPS = [
  ["Tell us what you need", "Choose the type of funding, the amount and your state. You can stop and come back."],
  ["Add your documents", "Upload from your phone or computer. A file you add once can be used for a later application."],
  ["A person checks your file", "If something is missing, you get a list of exactly what to add."],
  ["You approve each partner", "We name the partner first. Your file goes nowhere until you agree."],
];

export default async function Home() {
  const [brand, items] = await Promise.all([getBrand(), publicCatalog()]);
  const open = items.filter((i) => i.states.length), later = items.filter((i) => !i.states.length);
  return (
    <>
      <section className="bg-brand text-white">
        <div className="wrap grid items-center gap-10 py-14 lg:grid-cols-[1.1fr_1fr] lg:py-20">
          <div>
            <h1 className="text-4xl leading-tight font-extrabold tracking-tight sm:text-5xl">Apply for funding once. Decide who sees it.</h1>
            <p className="mt-5 max-w-lg text-lg text-white/85">{brand.brandName} prepares one complete application and suggests funding partners. You say yes or no to each one.</p>
            <div className="mt-8 flex flex-wrap gap-3"><Link href="/apply" className="btn bg-white text-ink hover:bg-wash">Start an application</Link><Link href="/login" className="btn border border-white/60 text-white hover:bg-white/10">Return to yours</Link></div>
          </div>
          <div className="rounded-lg bg-white p-6 text-ink">
            <h2 className="font-bold">Who can see your file</h2>
            <dl className="mt-3 divide-y divide-line">{VIEWERS.map(([who, what]) => <div key={who} className="grid gap-x-4 py-3 sm:grid-cols-[10rem_1fr]"><dt className="font-semibold">{who}</dt><dd className="text-soft">{what}</dd></div>)}</dl>
          </div>
        </div>
      </section>
      <div className="wrap mt-14">
        <h2 className="mb-5 text-2xl font-bold">Open for applications</h2>
        {open.length ? <ProductList items={open} /> : <p className="text-soft">No funding type is open yet. We open each one state by state, after a licensing review.</p>}
        {later.length > 0 && <p className="mt-5"><Link className="link" href="/products">See {later.length} more funding types we are preparing</Link></p>}
      </div>
      <section className="wrap mt-16">
        <h2 className="mb-6 text-2xl font-bold">How it works</h2>
        <ol className="grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">{STEPS.map(([t, d], i) => <li key={t} className="border-t-2 border-brand pt-3"><p className="font-bold text-accent tabular-nums">{i + 1}</p><h3 className="text-lg font-bold">{t}</h3><p className="text-soft">{d}</p></li>)}</ol>
      </section>
    </>
  );
}
