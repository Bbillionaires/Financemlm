import { stopTwoFactor } from "@/app/actions/auth";
import { Field, Form } from "@/components/form";
import { TwoFactorSetup } from "@/components/two-factor-setup";
import { Note, PageHead } from "@/components/ui";
import { one, type Query } from "@/lib/format";
import { getSession, requireUserPage } from "@/server/session";
export default async function Security({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUserPage("/account/security");
  const on = (await getSession())?.user.twoFactorEnabled;
  return <><PageHead back={{ href: "/account", label: "account" }} title="Two-step sign-in" lead="A code from your phone, on top of your password." />{one(await searchParams, "required") && !on && <Note tone="warn">Staff pages open once two-step sign-in is on.</Note>}{on ? <><Note tone="good">Two-step sign-in is on.</Note><Form action={stopTwoFactor} submit="Turn off" tone="danger" className="grid max-w-md gap-4"><Field name="password" label="Your password" type="password" autoComplete="current-password" /></Form></> : <TwoFactorSetup />}</>;
}
