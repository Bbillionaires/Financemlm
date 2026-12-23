import { one, type Query } from "@/lib/format";
import { reportFilter } from "@/server/report-filter";
import { exportReport } from "@/server/reports";
import { download, respond, sameOrigin } from "@/server/route";
import { currentActor } from "@/server/session";

const build = async (q: Query, pii?: { reason: string }) => download(await exportReport(await currentActor(), one(q, "kind") ?? "", one(q, "format") === "xlsx" ? "xlsx" : "csv", reportFilter(q), pii));

export const GET = (req: Request) => respond(() => build(Object.fromEntries(new URL(req.url).searchParams)));
export const POST = (req: Request) => respond(async () => {
  sameOrigin(req);
  const q = Object.fromEntries([...(await req.formData()).entries()].map(([k, v]) => [k, String(v)]));
  return build(q, { reason: q.reason ?? "" });
});
