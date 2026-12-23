import { exportPackage } from "@/server/partners/submissions";
import { download, respond } from "@/server/route";
import { currentActor } from "@/server/session";
export const GET = (_r: Request, { params }: { params: Promise<{ id: string }> }) => respond(async () => download(await exportPackage(await currentActor(), (await params).id)));
