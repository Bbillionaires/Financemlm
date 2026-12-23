import "server-only";
import { cookies } from "next/headers";
import type { Actor } from "./actor";
export const CLIENT_COOKIE = "customer";
/** Which customer file is open: the person's own, or one they represent. The cookie is only a preference and is checked every time. */
export async function activeClient(actor: Actor): Promise<string | null> {
  const wanted = (await cookies()).get(CLIENT_COOKIE)?.value;
  const allowed = [...(actor.clientId ? [actor.clientId] : []), ...actor.representedClientIds.map((r) => r.clientId)];
  return allowed.find((id) => id === wanted) ?? allowed[0] ?? null;
}
