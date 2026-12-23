import { openToken } from "@/lib/crypto";
import { AppError, forbidden } from "@/lib/errors";
import { respond } from "@/server/route";
import { localStorage } from "@/server/storage";

type Params = { params: Promise<{ token: string }> };
const expired = () => forbidden("This link has expired. Go back and open the file again.");

/** Stands in for S3 in development. Links are signed, short-lived and useless for any other file. */
export const PUT = (req: Request, { params }: Params) => respond(async () => {
  const t = openToken<{ key: string; size: number }>("upload", (await params).token);
  if (!t) throw expired();
  if (Number(req.headers.get("content-length")) !== t.size) throw new AppError("The file is not the size that was announced.");
  const data = Buffer.from(await req.arrayBuffer());
  if (data.length !== t.size) throw new AppError("The file is not the size that was announced.");
  const s = localStorage();
  if ((await s.size(t.key)) !== null) throw new AppError("This upload link was already used.", "USED", 409);
  await s.write(t.key, data);
  return new Response(null, { status: 200 });
});
export const GET = (_req: Request, { params }: Params) => respond(async () => {
  const t = openToken<{ key: string; mime: string; disposition: string }>("download", (await params).token);
  if (!t) throw expired();
  const s = localStorage();
  if ((await s.size(t.key)) === null) throw new AppError("File not found.", "NOT_FOUND", 404);
  return new Response(s.stream(t.key), { headers: { "content-type": t.mime, "content-disposition": t.disposition, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox", "cache-control": "private, no-store" } });
});
