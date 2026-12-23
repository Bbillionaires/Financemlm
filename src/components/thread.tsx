export function Thread({ items }: { items: { id: string; who: string; mine: boolean; body: string; at: string }[] }) {
  return items.length ? <ol className="grid max-w-2xl gap-3">{items.map((m) => <li key={m.id} className={`rounded-md p-3 ${m.mine ? "bg-tint" : "bg-wash"}`}><p className="text-sm text-soft"><strong className="text-ink">{m.who}</strong> {m.at}</p><p className="whitespace-pre-line">{m.body}</p></li>)}</ol> : <p className="text-soft">No messages yet.</p>;
}
