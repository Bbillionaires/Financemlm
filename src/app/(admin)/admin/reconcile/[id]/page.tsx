import { notFound } from "next/navigation";
import { z } from "zod";
import { commitImport, discardImport } from "@/app/actions/admin";
import { Form } from "@/components/form";
import { Badge, Figures, Note, PageHead, Table } from "@/components/ui";
import { db } from "@/lib/db";
import { label } from "@/lib/format";
import { formatCents, sum } from "@/lib/money";
import { can } from "@/server/actor";
import type { StatementRow } from "@/server/finance/receipts";
import { staffPage } from "@/server/session";
export default async function Import({ params }: { params: Promise<{ id: string }> }) {
  const a = await staffPage("finance.read"), { id } = await params;
  const i = z.uuid().safeParse(id).success ? await db.statementImport.findUnique({ where: { id }, include: { partner: { select: { name: true } } } }) : null;
  if (!i) notFound();
  const rows = i.rows as unknown as StatementRow[], of = (o: string) => rows.filter((r) => r.outcome === o);
  const take = rows.filter((r) => ["MATCHED", "UNMATCHED"].includes(r.outcome));
  return (
    <>
      <PageHead back={{ href: "/admin/reconcile", label: "reconcile" }} title={`Statement ${i.statementRef}`} lead={<>{i.partner.name}, {i.fileName} <Badge status={i.status} /></>}>{i.status === "PREVIEW" && can(a, "finance.manage") && <><Form action={commitImport} hidden={{ id }} submit={`Record ${take.length} ${take.length === 1 ? "line" : "lines"}`} /><Form action={discardImport} hidden={{ id }} submit="Discard" tone="quiet" /></>}</PageHead>
      {i.status === "PREVIEW" && <Note>Nothing is recorded yet. Duplicate and invalid lines will be left out.</Note>}
      <Figures items={[{ label: "Matched", value: of("MATCHED").length }, { label: "No funding found", value: of("UNMATCHED").length }, { label: "Duplicates", value: of("DUPLICATE").length }, { label: "To record", value: formatCents(sum(take.map((r) => BigInt(r.amount)))), note: of("INVALID").length ? `${of("INVALID").length} invalid left out` : undefined }]} />
      <Table caption="Statement lines" head={["Line", "Reference", "Funding", "Type", "Amount", "Received", "Result"]} right={[4]} empty="No lines." rows={rows.map((r) => ({ key: String(r.line), cells: [r.line, r.lineRef, r.fundingRef, label(r.kind), formatCents(BigInt(r.amount)), r.receivedOn, <><Badge status={r.outcome} />{r.message && <span className="block text-sm text-soft">{r.message}</span>}</>] }))} />
    </>
  );
}
