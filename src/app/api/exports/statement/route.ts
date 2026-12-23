import { memberStatement } from "@/server/reports";
import { download, respond } from "@/server/route";
import { currentActor } from "@/server/session";
export const GET = (req: Request) => respond(async () => download(await memberStatement(await currentActor(), new URL(req.url).searchParams.get("format") === "xlsx" ? "xlsx" : "csv")));
