import type { BillingProvider } from "@/generated/prisma/enums";
import { handleWebhook } from "@/server/billing/service";
import { rawBody, respond } from "@/server/route";

const PROVIDERS: Record<string, BillingProvider> = { square: "SQUARE", paypal: "PAYPAL", demo: "DEMO" };
export const POST = (req: Request, { params }: { params: Promise<{ provider: string }> }) => respond(async () => {
  const provider = PROVIDERS[(await params).provider];
  const raw = provider && (await rawBody(req));
  if (!provider || !raw) return new Response(null, { status: 404 });
  const outcome = await handleWebhook(provider, raw, req.headers);
  // Anything other than 2xx makes the processor send the event again.
  return new Response(null, { status: outcome === "INVALID_SIGNATURE" ? 401 : outcome === "RETRY" ? 503 : 200 });
});
