import { handleSns } from "@/server/integrations";
import { rawBody, respond } from "@/server/route";
export const POST = (req: Request) => respond(async () => { const raw = await rawBody(req); return new Response(null, { status: raw && (await handleSns(raw)) ? 200 : 401 }); });
