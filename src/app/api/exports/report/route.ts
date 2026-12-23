import { dateOf, one, type Query } from "@/lib/format";
import { exportReport, type ReportFilter } from "@/server/reports";
import { download, respond, sameOrigin } from "@/server/route";
import { currentActor } from "@/server/session";

const filterOf = (q: Query): ReportFilter => ({ product: one(q, "product"), member: one(q, "member"), state: one(q, "state"), partner: one(q, "partner"), status: one(q, "status"), from: dateOf(q, "from"), to: dateOf(q, "to"), received: one(q, "received") as "yes" | undefined });
const build = async (q: Query, pii?: { reason: string }) => download(await exportReport(await currentActor(), one(q, "kind") ?? "", one(q, "format") === "xlsx" ? "xlsx" : "csv", filterOf(q), pii));

export const GET = (req: Request) => respond(() => build(Object.fromEntries(new URL(req.url).searchParams)));
export const POST = (req: Request) => respond(async () => {
  sameOrigin(req);
  const q = Object.fromEntries([...(await req.formData()).entries()].map(([k, v]) => [k, String(v)]));
  return build(q, { reason: q.reason ?? "" });
});
