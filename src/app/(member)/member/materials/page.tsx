import Link from "next/link";
import { CopyButton } from "@/components/form";
import { Empty, PageHead } from "@/components/ui";
import { memberMaterials } from "@/server/content";
import { memberFile } from "@/server/member-page";
export default async function Materials() {
  const { actor, link } = await memberFile(), items = await memberMaterials(actor);
  return <><PageHead title="Marketing" lead="Use these texts as they are. Get permission before you text or call anyone." />{!items ? <Empty>The marketing library comes with the paid software plans. <Link className="link" href="/member/billing">Compare plans</Link></Empty> : items.length ? <div className="grid gap-6 lg:grid-cols-2">{items.map((m) => <article key={m.id} className="grid content-start gap-3 border-t-2 border-brand pt-3"><h2 className="text-lg font-bold">{m.title} <span className="text-sm font-normal text-soft">{m.channel}</span></h2><p className="whitespace-pre-line">{m.body}</p><div><CopyButton value={`${m.body}\n\n${link}`}>Copy with your link</CopyButton></div></article>)}</div> : <Empty>No approved materials yet.</Empty>}</>;
}
