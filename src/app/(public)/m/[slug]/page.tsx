import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ProductList } from "@/components/catalog";
import { getBrand } from "@/server/brand";
import { publicCatalog } from "@/server/catalog/admin";
import { getStorefront } from "@/server/members";
type P = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: P): Promise<Metadata> { return { title: (await getStorefront((await params).slug))?.displayName ?? "Not found" }; }
export default async function Storefront({ params }: P) {
  const [m, brand, items] = await Promise.all([params.then((p) => getStorefront(p.slug)), getBrand(), publicCatalog()]);
  if (!m) notFound();
  return (
    <>
      <section className="border-b border-line bg-tint">
        <div className="wrap grid gap-8 py-12 md:grid-cols-[1fr_18rem] md:items-end">
          <div>
            <p className="font-semibold text-brand">{m.displayName} invited you to {brand.brandName}</p>
            <h1 className="mt-2 text-4xl font-extrabold tracking-tight">Apply for funding once. Decide who sees it.</h1>
            {m.bio && <p className="mt-4 max-w-xl text-lg">{m.bio}</p>}
            <Link href="/apply" className="btn btn-primary mt-6">Start an application</Link>
          </div>
          <div><p className="font-bold">{m.displayName}</p><p className="text-sm text-soft">Independent referring member {m.memberNumber}</p><p className="mt-2"><a className="link break-all" href={`mailto:${m.contactEmail}`}>{m.contactEmail}</a></p>{m.contactPhone && <p><a className="link" href={`tel:${m.contactPhone.replace(/[^\d+]/g, "")}`}>{m.contactPhone}</a></p>}</div>
        </div>
      </section>
      <div className="wrap mt-10">
        <h2 className="mb-4 text-2xl font-bold">Open for applications</h2>
        <ProductList items={items.filter((i) => i.states.length)} />
        <p className="mt-6 max-w-2xl text-soft">{m.displayName} may be credited for this referral. They can see your first name, last initial and progress, but never your answers or documents. You can change or remove the credit in your profile. They are not a lender and cannot approve an application.</p>
      </div>
    </>
  );
}
