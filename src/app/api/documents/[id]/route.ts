import { z } from "zod";
import { env } from "@/lib/env";
import { notFound } from "@/lib/errors";
import { openDocument } from "@/server/documents/service";
import { respond } from "@/server/route";
import { currentActor } from "@/server/session";

/** The only way to a stored file. Access is checked and logged on every open. */
export const GET = (req: Request, { params }: { params: Promise<{ id: string }> }) => respond(async () => {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) throw notFound("Document");
  const url = await openDocument(await currentActor(), id.data, new URL(req.url).searchParams.get("view") === "1");
  return new Response(null, { status: 303, headers: { location: new URL(url, env().APP_URL).href, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
});
