import Link from "next/link";
import { changePassword, signOutOthers } from "@/app/actions/auth";
import { Field, Form } from "@/components/form";
import { Badge, Facts, PageHead, Section, Table } from "@/components/ui";
import { db } from "@/lib/db";
import { formatDay, formatTime } from "@/lib/format";
import { myAcceptances } from "@/server/content";
import { getSession, requireUserPage } from "@/server/session";
export default async function Account() {
  const a = await requireUserPage("/account");
  const [session, sessions, accepted] = await Promise.all([getSession(), db.session.findMany({ where: { userId: a.userId, expiresAt: { gt: new Date() } }, orderBy: { updatedAt: "desc" }, select: { id: true, userAgent: true, updatedAt: true } }), myAcceptances(a)]);
  return (
    <>
      <PageHead title="Account" />
      <Section title="Sign-in"><Facts items={[["Name", a.name], ["Email", a.email], ["Two-step sign-in", <span key="t">{session?.user.twoFactorEnabled ? "On" : "Off"} <Link className="link ml-2" href="/account/security">{session?.user.twoFactorEnabled ? "Manage" : "Turn on"}</Link></span>]]} /></Section>
      <Section title="Change password"><Form action={changePassword} submit="Change password" className="grid max-w-md gap-4"><Field name="currentPassword" label="Current password" type="password" autoComplete="current-password" /><Field name="password" label="New password" type="password" autoComplete="new-password" hint="At least 12 characters. Other devices will be signed out." /></Form></Section>
      <Section title="Where you are signed in"><Table caption="Sessions" head={["Device", "Last used"]} empty="" rows={sessions.map((s) => ({ key: s.id, cells: [<>{/Mobile/.test(s.userAgent ?? "") ? "Phone or tablet" : "Computer"} {s.id === session?.session.id && <Badge status="ACTIVE">This one</Badge>}</>, formatTime(s.updatedAt)] }))} />{sessions.length > 1 && <Form action={signOutOthers} submit="Sign out other devices" tone="quiet" small className="mt-4" />}</Section>
      <Section title="Agreements you accepted"><Table caption="Accepted agreements" head={["Agreement", "Version", "Accepted"]} empty="None yet." rows={accepted.map((x) => ({ key: x.id, cells: [x.agreement.title, String(x.agreement.version), formatDay(x.acceptedAt)] }))} /></Section>
    </>
  );
}
