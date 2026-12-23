import { exportOwnData } from "@/server/clients";
import { download, respond } from "@/server/route";
import { currentActor } from "@/server/session";
export const GET = () => respond(async () => download({ name: "my-data.json", data: await exportOwnData(await currentActor()) }));
