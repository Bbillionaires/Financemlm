import { exportBatch } from "@/server/finance/payouts";
import { download, respond, sameOrigin } from "@/server/route";
import { currentActor } from "@/server/session";
/** POST because the first export moves the batch to its next state. */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) => respond(async () => {
  sameOrigin(req);
  const f = await exportBatch(await currentActor(), (await params).id);
  return download({ name: f.name, data: f.csv });
});
