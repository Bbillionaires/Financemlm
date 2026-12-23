import type { ReactNode } from "react";
import { switchCustomer } from "@/app/actions/client";
import { Field, Form } from "@/components/form";
import { PortalShell } from "@/components/shell";
import { db } from "@/lib/db";
import { activeClient } from "@/server/client-context";
import { clientPage } from "@/server/session";
export default async function Layout({ children }: { children: ReactNode }) {
  const a = await clientPage();
  const ids = [...(a.clientId ? [a.clientId] : []), ...a.representedClientIds.map((r) => r.clientId)];
  const files = ids.length > 1 || !a.clientId ? await db.client.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } }) : [];
  const now = await activeClient(a);
  return (
    <PortalShell actor={a} area="client">
      {files.length > 0 && <div className="mb-6 rounded-md bg-tint p-3"><p>You are looking at the file of <strong>{(() => { const c = files.find((x) => x.id === now); return c ? `${c.firstName} ${c.lastName}` : ""; })()}</strong>.</p>{files.length > 1 && <Form action={switchCustomer} submit="Switch" tone="quiet" small className="mt-2 flex flex-wrap items-end gap-2"><Field name="clientId" label="Customer file" hideLabel options={files.map((c) => ({ value: c.id, label: `${c.firstName} ${c.lastName}` }))} defaultValue={now ?? undefined} /></Form>}</div>}
      {children}
    </PortalShell>
  );
}
