import { probe, retry, toggle, unsuppress } from "@/app/actions/admin";
import { Field, Form } from "@/components/form";
import { Badge, Figures, PageHead, Pager, Section, Table } from "@/components/ui";
import { db } from "@/lib/db";
import { formatDay, formatTime, pageOf, type Query } from "@/lib/format";
import { deadJobs, integrationHealth } from "@/server/integrations";
import { staffPage } from "@/server/session";
export default async function Integrations({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await staffPage("integrations.manage"), page = pageOf(await searchParams);
  const [h, dead, blocked] = await Promise.all([integrationHealth(a), deadJobs(a, page), db.emailSuppression.findMany({ orderBy: { createdAt: "desc" }, take: 50 })]);
  return (
    <>
      <PageHead title="Integrations" lead="Working means that a check has succeeded, not only that settings exist." />
      <Figures items={[{ label: "Jobs waiting", value: h.jobs.PENDING ?? 0, note: h.oldestDue ? `Oldest due ${formatTime(h.oldestDue)}` : undefined }, { label: "Jobs that gave up", value: h.jobs.DEAD ?? 0 }, { label: "Payment events handled", value: h.webhooks.filter((w) => w.status === "PROCESSED").reduce((n, w) => n + w._count, 0) }, { label: "Payment events failed", value: h.webhooks.filter((w) => w.status === "FAILED").reduce((n, w) => n + w._count, 0) }]} />
      <Section title="Services"><Table caption="Services" head={["Service", "What it does", "State", "Last success", "Last problem", ""]} empty="" rows={h.rows.map((r) => ({ key: r.code, cells: [<>{r.name}<span className="block text-sm text-soft">{r.envKeys.join(", ")}</span></>, <>{r.capability}{r.notes && <span className="block text-sm text-soft">{r.notes}</span>}</>, !r.built ? <Badge key="b" status="DRAFT">Not built</Badge> : !r.configured ? <Badge key="b" status="PENDING">Not configured</Badge> : r.canToggle && !r.enabled ? <Badge key="b" status="DRAFT">Off</Badge> : r.lastOkAt && (!r.lastErrorAt || r.lastOkAt > r.lastErrorAt) ? <Badge key="b" status="ACTIVE">Working</Badge> : r.lastErrorAt ? <Badge key="b" status="REJECTED">Failing</Badge> : <Badge key="b" status="PENDING">Not checked</Badge>, formatTime(r.lastOkAt), r.lastError ? <>{r.lastError}<span className="block text-sm text-soft">{formatTime(r.lastErrorAt)}</span></> : "–", <div key="a" className="flex flex-wrap gap-2">{r.canCheck && <Form action={probe} hidden={{ code: r.code }} submit="Check now" tone="quiet" small />}{r.canToggle && <Form action={toggle} hidden={{ code: r.code, enabled: r.enabled ? "off" : "on" }} submit={r.enabled ? "Turn off" : "Turn on"} tone="quiet" small />}</div>] }))} /></Section>
      <Section title="Jobs that gave up"><Table caption="Failed jobs" head={["Job", "Attempts", "Problem", "Created", ""]} empty="None." rows={dead.rows.map((j) => ({ key: j.id, cells: [j.kind, j.attempts, j.lastError, formatTime(j.createdAt), <Form key="f" action={retry} hidden={{ id: j.id }} submit="Try again" tone="quiet" small />] }))} /><Pager page={page} total={dead.total} path="/admin/integrations" /></Section>
      <Section title="Email addresses we stopped using" lead="These bounced or complained. Remove one only if its owner asks."><Table caption="Suppressed addresses" head={["Address", "Reason", "Since"]} empty="None." rows={blocked.map((b) => ({ key: b.address, cells: [b.address, b.reason.toLowerCase(), formatDay(b.createdAt)] }))} />{blocked.length > 0 && <Form action={unsuppress} submit="Allow again" tone="quiet" className="mt-4 flex flex-wrap items-end gap-3"><Field name="address" label="Address" type="email" /></Form>}</Section>
    </>
  );
}
