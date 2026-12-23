import Link from "next/link";
import { reuseDocument } from "@/app/actions/client";
import { haveOf } from "@/components/client";
import { Check, Field, Form } from "@/components/form";
import { FileLink } from "@/components/documents";
import { Uploader } from "@/components/uploader";
import { Badge, More, Note, PageHead, Section } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { canActForClient } from "@/server/actor";
import { getRequest } from "@/server/documents/requests";
import { listVault, USABLE } from "@/server/documents/service";
import { clientPage, orNotFound } from "@/server/session";
import { uploadOptions } from "@/server/upload-options";
export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await clientPage();
  const r = await orNotFound(getRequest(actor, (await params).id));
  const [vault, up] = await Promise.all([listVault(actor, r.clientId), uploadOptions()]);
  const edit = r.status === "OPEN" && canActForClient(actor, r.clientId, "MANAGE");
  return (
    <>
      <PageHead back={{ href: "/client", label: "overview" }} title="Documents we need" lead={<>{r.application && <>For <Link className="link" href={`/client/applications/${r.application.id}`}>{r.application.applicationNumber}</Link>. </>}{r.dueOn && `Please send by ${formatDate(r.dueOn)}.`}</>} />
      {r.status === "COMPLETED" && <Note tone="good" title="All received">Thank you. We will review these files and contact you if anything else is needed.</Note>}
      {r.status === "CANCELED" && <Note>This request was canceled. There is nothing you need to do.</Note>}
      {r.instructions && <Note title="From our team"><span className="whitespace-pre-line">{r.instructions}</span></Note>}
      {r.items.map((i) => {
        const have = haveOf(i), linked = new Set(i.links.map((l) => l.document.id));
        const reuse = vault.filter((d) => d.category === i.category && !linked.has(d.id) && USABLE.includes(d.versions[0]?.state ?? "REJECTED"));
        return (
          <Section key={i.id} title={i.label} aside={<span className={have >= i.minFiles ? "font-semibold text-good" : "text-soft"}>{have} of {i.minFiles} received</span>}>
            <ul className="mb-4 grid gap-2">{i.links.filter((l) => !l.document.deletedAt).map((l) => <li key={l.id} className="flex flex-wrap items-center gap-3"><FileLink v={l.document.versions[0]}>{l.document.title}</FileLink><Badge status={l.document.versions[0]?.state ?? "UPLOADING"} />{l.document.versions[0]?.reviewNote && <span className="text-sm text-bad">{l.document.versions[0].reviewNote}</span>}</li>)}</ul>
            {edit && <div className="grid gap-3"><Uploader target={{ clientId: r.clientId, requestItemId: i.id }} category={i.category} label={`Add ${i.minFiles > 1 ? "files" : "a file"}`} {...up} />{reuse.length > 0 && r.applicationId && <More summary="Use one you already uploaded"><Form action={reuseDocument} hidden={{ applicationId: r.applicationId, requestItemId: i.id }} submit="Use this document"><Field name="documentId" label="Document" options={reuse.map((d) => ({ value: d.id, label: d.title }))} /><Check name="agree" label="I agree that this document may be used for this application." /></Form></More>}</div>}
          </Section>
        );
      })}
    </>
  );
}
