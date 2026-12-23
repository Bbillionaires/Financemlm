import { DocumentTable } from "@/components/documents";
import { RequestList } from "@/components/client";
import { Uploader } from "@/components/uploader";
import { PageHead, Section } from "@/components/ui";
import { customerFile } from "@/server/client-page";
import { listRequests } from "@/server/documents/requests";
import { listVault } from "@/server/documents/service";
import { categoryOptions, uploadOptions } from "@/server/upload-options";
export default async function Documents() {
  const { actor, clientId, manage } = await customerFile();
  const [docs, requests, up] = await Promise.all([listVault(actor, clientId), listRequests(actor, clientId), uploadOptions()]);
  const open = requests.filter((r) => r.status === "OPEN"), past = requests.filter((r) => r.status !== "OPEN");
  return (
    <>
      <PageHead title="Your documents" lead="Files stay here so that you can use them again. Nobody outside our team sees one unless you agree to a funding partner." />
      {open.length > 0 && <Section title="Requested"><RequestList requests={open} /></Section>}
      {manage && <Section title="Add a document"><Uploader target={{ clientId }} categories={categoryOptions} {...up} /></Section>}
      <Section title="In your vault"><DocumentTable docs={docs} edit={manage ? up : undefined} /></Section>
      {past.length > 0 && <Section title="Past requests"><RequestList requests={past} /></Section>}
    </>
  );
}
