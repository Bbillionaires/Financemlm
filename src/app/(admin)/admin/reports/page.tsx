import { PageHead, Section, Note } from "@/components/ui";
import { stateOptions } from "@/components/options";
import { can } from "@/server/actor";
import { partnerOptions, productOptions } from "@/server/report-filter";
import { EXPORTS } from "@/server/reports";
import { staffPage } from "@/server/session";
const NEED = { pipeline: "reports.read", applications: "clients.read", commissions: "finance.read", journal: "finance.read", audit: "audit.read" } as const;
export default async function Reports() {
  const a = await staffPage(), kinds = (Object.keys(EXPORTS) as (keyof typeof EXPORTS)[]).filter((k) => can(a, NEED[k])), [products, partners] = await Promise.all([productOptions(), partnerOptions()]);
  const select = (name: string, text: string, list: { value: string; label: string }[], any = "Any") => <label className="grid gap-1 font-semibold">{text}<select name={name} className="input font-normal"><option value="">{any}</option>{list.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>;
  const fields = <>{select("product", "Product", products)}{select("state", "State", stateOptions)}<label className="grid gap-1 font-semibold">Member number<input name="member" className="input font-normal" /></label><label className="grid gap-1 font-semibold">From<input type="date" name="from" className="input font-normal" /></label><label className="grid gap-1 font-semibold">To<input type="date" name="to" className="input font-normal" /></label></>;
  const buttons = <div className="flex gap-3 sm:col-span-3"><button className="btn btn-primary" name="format" value="csv">Download CSV</button><button className="btn btn-quiet" name="format" value="xlsx">Download Excel</button></div>;
  return (
    <>
      <PageHead title="Exports" lead="Up to 10,000 rows, newest first. Customers appear by number only. Every export is recorded in the audit log." />
      {kinds.length ? <Section title="Export"><form method="get" action="/api/exports/report" className="grid items-end gap-4 sm:grid-cols-3"><label className="grid gap-1 font-semibold">Report<select name="kind" className="input font-normal">{kinds.map((k) => <option key={k} value={k}>{EXPORTS[k]}</option>)}</select></label>{kinds.includes("pipeline") && select("partner", "Partner", partners)}{fields}{buttons}</form><p className="mt-3 text-sm text-soft">Filters that do not apply to a report are ignored.</p></Section> : <Note>Your role has no exports.</Note>}
      {a.roles.some((r) => r === "SUPERADMIN" || r === "COMPLIANCE") && <Section title="Export with personal details" lead="Applications with names, emails and phone numbers. Use this only when you cannot do the work without them."><form method="post" action="/api/exports/report" className="grid items-end gap-4 sm:grid-cols-3"><input type="hidden" name="kind" value="applications" /><label className="grid gap-1 font-semibold sm:col-span-3">Why do you need them?<input name="reason" required minLength={10} className="input font-normal" /></label>{fields}{buttons}</form></Section>}
    </>
  );
}
