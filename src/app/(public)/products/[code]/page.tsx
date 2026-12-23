import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { range, stateNames } from "@/components/catalog";
import { Facts, Note, PageHead, Section } from "@/components/ui";
import { publicProduct } from "@/server/catalog/admin";
type P = { params: Promise<{ code: string }> };
export async function generateMetadata({ params }: P): Promise<Metadata> { return { title: (await publicProduct((await params).code))?.name ?? "Not found" }; }
export default async function Product({ params }: P) {
  const p = await publicProduct((await params).code);
  if (!p) notFound();
  return (
    <div className="wrap py-12">
      <PageHead title={p.name} lead={p.summary} back={{ href: "/products", label: "funding types" }}>{p.states.length > 0 && <Link className="btn btn-primary" href={`/apply?product=${p.code}`}>Apply</Link>}</PageHead>
      {!p.states.length && <Note tone="warn">This funding type is not open in any state yet, so applications are closed.</Note>}
      <Section title="At a glance"><Facts items={[["Amount", range(p.version)], ["Open in", p.states.length ? stateNames(p.states) : "Not open yet"], ["For", p.purpose === "BUSINESS" ? "Businesses" : "Individuals"], ["Cost to apply", "None"]]} /></Section>
      <Section title="Documents to have ready" lead="A starting list. A funding partner may ask for others."><ul className="grid gap-2 sm:grid-cols-2">{p.version.requirements.map((r) => <li key={r.id} className="border-l-2 border-line pl-3">{r.label}{r.minFiles > 1 && ` (${r.minFiles} files)`}<span className="text-soft">{r.condition ? ", if it applies" : r.required ? "" : ", optional"}</span></li>)}</ul></Section>
      <Section title="Before you apply"><p className="max-w-2xl">{p.version.disclosure}</p></Section>
    </div>
  );
}
