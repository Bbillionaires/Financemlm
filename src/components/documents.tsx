import { removeDocument } from "@/app/actions/client";
import { formatDay } from "@/lib/format";
import { categoryLabel } from "@/server/catalog/defaults";
import type { listVault } from "@/server/documents/service";
import { Form } from "./form";
import { Badge, Table } from "./ui";
import { Uploader } from "./uploader";

type Version = Awaited<ReturnType<typeof listVault>>[number]["versions"][number];
type Doc = { id: string; title: string; category: string; clientId: string; versions: Version[]; links?: { application: { applicationNumber: string } }[] };
const canOpen = (v?: Version) => Boolean(v && !v.purgedAt && v.scanResult === "CLEAN" && !["UPLOADING", "QUARANTINED"].includes(v.state));
export const FileLink = ({ v, children }: { v?: Version; children: string }) => (canOpen(v) ? <a className="link break-all" href={`/api/documents/${v!.id}?view=1`} target="_blank" rel="noopener">{children}<span className="sr-only"> (opens in a new tab)</span></a> : <span className="break-all">{children}</span>);

export function DocumentTable({ docs, edit }: { docs: Doc[]; edit?: { accept: string; maxMb: number } }) {
  return (
    <Table caption="Documents" head={["File", "Type", "Status", "Added", ...(docs.some((d) => d.links) ? ["Used for"] : []), ...(edit ? [""] : [])]} empty="No documents yet."
      rows={docs.map((d) => {
        const v = d.versions[0];
        return { key: d.id, cells: [
          <div key="f"><FileLink v={v}>{d.title}</FileLink>{d.versions.length > 1 && <details className="text-sm"><summary className="text-soft">Version {v?.version}, see earlier</summary>{d.versions.slice(1).map((o) => <p key={o.id}><FileLink v={o}>{`Version ${o.version}: ${o.originalName}`}</FileLink></p>)}</details>}{v?.reviewNote && ["REJECTED", "EXPIRED"].includes(v.state) && <p className="text-sm font-medium text-bad">{v.reviewNote}</p>}</div>,
          categoryLabel(d.category), <Badge key="s" status={v?.state ?? "UPLOADING"} />, formatDay(v?.createdAt),
          ...(docs.some((x) => x.links) ? [d.links?.map((l) => l.application.applicationNumber).join(", ") || "–"] : []),
          ...(edit ? [<div key="a" className="flex flex-wrap gap-2 md:justify-end"><Uploader target={{ clientId: d.clientId, documentId: d.id }} category={d.category} label="Replace" multiple={false} small {...edit} /><Form action={removeDocument} hidden={{ id: d.id }} submit="Delete" tone="danger" small confirm={`Delete ${d.title}?`} /></div>] : []),
        ] };
      })} />
  );
}
