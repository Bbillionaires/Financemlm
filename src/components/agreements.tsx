import { accept } from "@/app/actions/client";
import { Check, Form } from "./form";
import { Prose } from "./ui";
export function AcceptList({ items }: { items: { id: string; title: string; version: number; body: string }[] }) {
  return <section aria-label="Agreements to accept" className="mb-10 grid gap-4">{items.map((a) => <article key={a.id} className="rounded-md border-2 border-brand p-5"><h2 className="text-xl font-bold">{a.title}</h2><p className="mb-3 text-sm text-soft">Version {a.version}. Please read and accept it to continue.</p><div className="max-h-64 overflow-y-auto rounded bg-wash p-4" tabIndex={0} role="region" aria-label={a.title}><Prose text={a.body} /></div><Form action={accept} hidden={{ id: a.id }} submit="Accept" className="mt-3 grid gap-3"><Check name="agree" label="I have read this and accept it." /></Form></article>)}</section>;
}
