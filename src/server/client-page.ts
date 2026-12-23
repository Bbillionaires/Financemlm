import "server-only";
import { redirect } from "next/navigation";
import { activeClient } from "./client-context";
import { clientPage } from "./session";
export async function customerFile() {
  const actor = await clientPage();
  const clientId = await activeClient(actor);
  if (!clientId) redirect("/dashboard");
  const manage = actor.clientId === clientId || actor.representedClientIds.some((r) => r.clientId === clientId && r.scope === "MANAGE");
  return { actor, clientId, manage };
}
