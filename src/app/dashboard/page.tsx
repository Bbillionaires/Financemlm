import Link from "next/link";
import { redirect } from "next/navigation";
import { PublicShell } from "@/components/shell";
import { PageHead } from "@/components/ui";
import { isStaff } from "@/server/actor";
import { requireUserPage } from "@/server/session";
export default async function Dashboard() {
  const a = await requireUserPage("/dashboard");
  if (isStaff(a)) redirect("/admin");
  if (a.memberId) redirect("/member");
  if (a.clientId || a.representedClientIds.length) redirect("/client");
  return <PublicShell><div className="wrap max-w-xl! py-12"><PageHead title="Welcome" lead="Your account is ready, but it has no customer profile yet." /><Link className="btn btn-primary" href="/apply">Apply for funding</Link></div></PublicShell>;
}
