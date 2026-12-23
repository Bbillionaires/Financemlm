import { notFound } from "next/navigation";
import { PageHead, Prose } from "@/components/ui";
import { formatDay } from "@/lib/format";
import { currentAgreement } from "@/server/content";
const CODES: Record<string, string> = { terms: "TERMS", privacy: "PRIVACY", "member-agreement": "MEMBER_AGREEMENT" };
export default async function Legal({ params }: { params: Promise<{ code: string }> }) {
  const code = CODES[(await params).code];
  const a = code && (await currentAgreement(code));
  if (!a) notFound();
  return <div className="wrap py-12"><PageHead title={a.title} lead={`Version ${a.version}, ${formatDay(a.createdAt)}`} /><Prose text={a.body} /></div>;
}
