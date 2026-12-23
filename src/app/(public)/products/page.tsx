import type { Metadata } from "next";
import { ProductList } from "@/components/catalog";
import { PageHead } from "@/components/ui";
import { publicCatalog } from "@/server/catalog/admin";
export const metadata: Metadata = { title: "Funding types" };
export default async function Products() {
  const items = await publicCatalog();
  const groups = Object.entries(Object.groupBy(items, (i) => i.category));
  return (
    <div className="wrap py-12">
      <PageHead title="Funding types" lead="Each type opens state by state after a licensing review. Where one is not open, you cannot apply for it yet." />
      {groups.map(([g, list]) => <section key={g} className="mb-10"><h2 className="mb-2 text-xl font-bold">{g}</h2><ProductList items={list!} /></section>)}
    </div>
  );
}
