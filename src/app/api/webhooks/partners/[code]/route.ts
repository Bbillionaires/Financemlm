import { receivePartnerWebhook } from "@/server/partners/submissions";
import { rawBody, respond } from "@/server/route";
export const POST = (req: Request, { params }: { params: Promise<{ code: string }> }) => respond(async () => {
  const raw = await rawBody(req);
  const ok = raw !== null && (await receivePartnerWebhook((await params).code, raw, req.headers.get("x-partner-signature")));
  return new Response(null, { status: ok ? 200 : 401 });
});
