import Link from "next/link";
import type { ReactNode } from "react";
import { label, type Query } from "@/lib/format";
import { PAGE_SIZE } from "@/server/audit";

export function PageHead({ title, lead, children, back }: { title: string; lead?: ReactNode; children?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-2xl">
        {back && <Link href={back.href} className="link mb-2 inline-block text-sm">Back to {back.label}</Link>}
        <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
        {lead && <div className="mt-2 text-soft">{lead}</div>}
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </header>
  );
}
export function Section({ title, lead, children, id, aside }: { title: string; lead?: ReactNode; children: ReactNode; id?: string; aside?: ReactNode }) {
  return (
    <section id={id} className="mb-10">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2 border-b border-line pb-2"><h2 className="text-xl font-bold">{title}</h2>{aside}</div>
      {lead && <p className="mb-4 max-w-3xl text-soft">{lead}</p>}
      {children}
    </section>
  );
}
const TONES: Record<string, string> = {
  good: "bg-good/10 text-good", warn: "bg-warn/10 text-warn", bad: "bg-bad/10 text-bad", plain: "bg-wash text-soft", info: "bg-tint text-brand",
};
const TONE_OF: Record<string, keyof typeof TONES> = {
  ACTIVE: "good", APPROVED: "good", VERIFIED: "good", FUNDED: "good", PAID: "good", CLEARED: "good", COMMISSION_PAID: "good", COMPLETED: "good", PUBLISHED: "good", MATCHED: "info", SANDBOX_ACTIVE: "info",
  DECLINED: "bad", REJECTED: "bad", SUSPENDED: "bad", REVERSED: "bad", CHARGEBACK: "bad", INVALID: "bad", COMPLIANCE_HOLD: "bad", DEAD: "bad", REFUNDED: "bad", INFECTED: "bad",
  DOCUMENTS_REQUESTED: "warn", PAST_DUE: "warn", QUARANTINED: "warn", NEEDS_REVIEW: "warn", DISPUTED: "warn", UNMATCHED: "warn", PENDING: "warn", PENDING_APPROVAL: "warn", OPEN: "warn", PROPOSED: "warn", EXPIRED: "warn", DUPLICATE: "warn", WAITING: "info", READY: "info", ROUTED: "info", SUBMITTED: "info", IN_REVIEW: "info", RECEIVED: "info",
};
const NAMES: Record<string, string> = { QUARANTINED: "Checking for viruses", NEEDS_REVIEW: "Waiting for review", ROUTED: "With a funding partner", COMMISSION_PAID: "Partner fee received", SANDBOX_ACTIVE: "Active in sandbox", ACTIVE: "Active" };
export const Badge = ({ status, children }: { status: string; children?: ReactNode }) => <span className={`inline-block rounded px-2 py-0.5 text-sm font-semibold whitespace-nowrap ${TONES[TONE_OF[status] ?? "plain"]}`}>{children ?? NAMES[status] ?? label(status)}</span>;

export const Note = ({ tone = "info", title, children }: { tone?: "info" | "warn" | "bad" | "good"; title?: string; children: ReactNode }) => (
  <div className={`mb-6 rounded-md px-4 py-3 ${TONES[tone]}`}>{title && <p className="font-bold">{title}</p>}<div className="text-ink">{children}</div></div>
);
export const Empty = ({ children }: { children: ReactNode }) => <p className="rounded-md bg-wash px-4 py-6 text-soft">{children}</p>;

export type Cell = ReactNode;
/** On small screens each row becomes a labelled block, so nothing scrolls sideways. */
export function Table({ head, rows, empty, right = [], caption }: { head: string[]; rows: { key: string; cells: Cell[] }[]; empty: ReactNode; right?: number[]; caption: string }) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <table className="w-full border-collapse text-[0.95rem] max-md:block">
      <caption className="sr-only">{caption}</caption>
      <thead className="max-md:sr-only"><tr>{head.map((h, i) => <th key={h || i} scope="col" className={`border-b-2 border-ink/70 px-2 py-2 font-semibold first:pl-0 last:pr-0 ${right.includes(i) ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
      <tbody className="max-md:block">
        {rows.map((r) => (
          <tr key={r.key} className="border-b border-line max-md:block max-md:py-3">
            {r.cells.map((c, i) => (
              <td key={i} className={`px-2 py-2.5 align-top first:pl-0 last:pr-0 max-md:flex max-md:justify-between max-md:gap-4 max-md:px-0 max-md:py-1 ${right.includes(i) ? "tabular-nums md:text-right" : ""}`}>
                {head[i] && <span className="shrink-0 text-soft md:hidden" aria-hidden>{head[i]}</span>}<div className="min-w-0 max-md:text-right">{c}</div>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
export function Pager({ page, total, path, query = {} }: { page: number; total: number; path: string; query?: Query }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const href = (p: number) => { const q = new URLSearchParams(); for (const [k, v] of Object.entries(query)) if (typeof v === "string" && v && k !== "page") q.set(k, v); q.set("page", String(p)); return `${path}?${q}`; };
  return (
    <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-4 text-sm text-soft">
      <p>{total === 1 ? "1 record" : `${total.toLocaleString("en-US")} records`}{pages > 1 && `, page ${page} of ${pages}`}</p>
      {pages > 1 && <div className="flex gap-2">{page > 1 && <Link className="btn btn-quiet btn-small" href={href(page - 1)}>Previous</Link>}{page < pages && <Link className="btn btn-quiet btn-small" href={href(page + 1)}>Next</Link>}</div>}
    </nav>
  );
}
type Filter = { name: string; label: string; type?: "text" | "date" | "search"; options?: { value: string; label: string }[] };
export function Filters({ fields, query, children, submit = "Apply", empty = "Any" }: { fields: Filter[]; query: Query; children?: ReactNode; submit?: string; empty?: string }) {
  return (
    <form method="get" role="search" className="mb-6 flex flex-wrap items-end gap-3 rounded-md bg-wash p-3">
      {fields.map((f) => {
        const value = typeof query[f.name] === "string" ? (query[f.name] as string) : "";
        return (
          <label key={f.name} className="grid min-w-36 flex-1 grid-cols-[minmax(0,1fr)] gap-1 text-sm font-semibold sm:max-w-56">{f.label}
            {f.options ? <select name={f.name} defaultValue={value} className="input font-normal"><option value="">{empty}</option>{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
              : <input type={f.type ?? "text"} name={f.name} defaultValue={value} className="input font-normal" />}
          </label>
        );
      })}
      <button className="btn btn-quiet">{submit}</button>{children}
    </form>
  );
}
export const options = (values: readonly string[]) => values.map((v) => ({ value: v, label: NAMES[v] ?? label(v) }));
export const Facts = ({ items }: { items: [string, ReactNode][] }) => (
  <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">{items.map(([k, v]) => <div key={k}><dt className="text-sm text-soft">{k}</dt><dd className="font-medium break-words">{v ?? "–"}</dd></div>)}</dl>
);
export const Figures = ({ items }: { items: { label: string; value: ReactNode; note?: string }[] }) => (
  <dl className="mb-8 grid grid-cols-2 gap-x-6 gap-y-5 border-y border-line py-5 lg:grid-cols-4">{items.map((i) => <div key={i.label} className="min-w-0"><dt className="text-sm text-soft">{i.label}</dt><dd className="text-2xl font-bold tabular-nums">{i.value}</dd>{i.note && <dd className="text-sm text-soft">{i.note}</dd>}</div>)}</dl>
);
export const More = ({ summary, children, open }: { summary: string; children: ReactNode; open?: boolean }) => <details open={open} className="rounded-md border border-line"><summary className="px-4 py-3 font-semibold text-brand">{summary}</summary><div className="border-t border-line p-4">{children}</div></details>;
export const Prose = ({ text }: { text: string }) => <div className="max-w-2xl space-y-3 whitespace-pre-line">{text}</div>;
