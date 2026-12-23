import Link from "next/link";
import { redirect } from "next/navigation";
import { PublicShell } from "@/components/shell";
import { PageHead } from "@/components/ui";
import { resolveRequestToken } from "@/server/documents/requests";
import { rateLimit } from "@/server/rate-limit";
import { clientIp, getActor } from "@/server/session";
/** The emailed link only finds the request. Seeing or answering it still needs the right person to be signed in. */
export default async function RequestLink({ params }: { params: Promise<{ token: string }> }) {
  const ok = await rateLimit("request-link", await clientIp(), 30, 600).then(() => true, () => false);
  const id = ok ? await resolveRequestToken((await params).token) : null;
  if (id) redirect((await getActor()) ? `/client/requests/${id}` : `/login?next=${encodeURIComponent(`/client/requests/${id}`)}`);
  return <PublicShell><div className="wrap max-w-xl! py-12"><PageHead title="This link has expired" lead="Your documents and requests are safe in your account." /><Link className="btn btn-primary" href="/login?next=/client">Sign in to see them</Link></div></PublicShell>;
}
