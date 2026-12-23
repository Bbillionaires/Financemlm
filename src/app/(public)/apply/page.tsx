import type { Metadata } from "next";
import Link from "next/link";
import { ProfileForm } from "@/components/register-forms";
import { StartForm } from "@/components/start-form";
import { Note, PageHead } from "@/components/ui";
import { formatCents } from "@/lib/money";
import { one, STATES, type Query } from "@/lib/format";
import { db } from "@/lib/db";
import { publicCatalog } from "@/server/catalog/admin";
import { activeClient } from "@/server/client-context";
import { getActor } from "@/server/session";
export const metadata: Metadata = { title: "Start an application" };

export default async function Apply({ searchParams }: { searchParams: Promise<Query> }) {
  const [actor, catalog, q] = await Promise.all([getActor(), publicCatalog(), searchParams]);
  const products = catalog.filter((p) => p.states.length);
  const chosen = products.find((p) => p.code === one(q, "product"));
  const here = `/apply${chosen ? `?product=${chosen.code}` : ""}`;
  const clientId = actor && (await activeClient(actor));
  const businesses = clientId ? await db.clientBusiness.findMany({ where: { clientId }, select: { id: true, legalName: true } }) : [];
  return (
    <div className="wrap max-w-2xl! py-12">
      <PageHead title={chosen ? `Apply: ${chosen.name}` : "Start an application"} lead="It is free to apply, and nothing is sent to a funding partner until you say so." />
      {!products.length ? <Note tone="warn">Applications are not open in any state right now.</Note>
        : !actor ? <div className="grid gap-4 rounded-md bg-wash p-6"><p>First create an account, so that you can stop, come back and upload documents safely.</p><div className="flex flex-wrap gap-3"><Link className="btn btn-primary" href="/register">Create an account</Link><Link className="btn btn-quiet" href={`/login?next=${encodeURIComponent(here)}`}>I already have one</Link></div></div>
        : !clientId ? <><p className="mb-6">You have an account but not a customer profile yet. Add one to apply.</p><ProfileForm next={here} /></>
        : <StartForm initial={chosen?.code} businesses={businesses} products={products.map((p) => ({ code: p.code, name: p.name, business: p.purpose === "BUSINESS", states: p.states.map((s) => ({ value: s, label: STATES[s] ?? s })), range: `${formatCents(p.version.minAmountCents, { whole: true })} to ${formatCents(p.version.maxAmountCents, { whole: true })}`, disclosure: p.version.disclosure }))} />}
    </div>
  );
}
