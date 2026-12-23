import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signIn } from "@/app/actions/auth";
import { Field, Form } from "@/components/form";
import { Note, PageHead } from "@/components/ui";
import { one, safePath, type Query } from "@/lib/format";
import { getActor } from "@/server/session";
export const metadata: Metadata = { title: "Sign in" };
export default async function Login({ searchParams }: { searchParams: Promise<Query> }) {
  const q = await searchParams;
  const next = safePath(one(q, "next"));
  if (await getActor()) redirect(next);
  return (
    <div className="wrap max-w-md! py-12">
      <PageHead title="Sign in" />
      {one(q, "reset") && <Note tone="good">Your password was changed. Sign in with the new one.</Note>}
      <Form action={signIn} submit="Sign in" hidden={{ next }}><Field name="email" label="Email" type="email" autoComplete="username" /><Field name="password" label="Password" type="password" autoComplete="current-password" /></Form>
      <p className="mt-6"><Link className="link" href="/forgot-password">Forgot your password?</Link></p>
      <p className="mt-2">New here? <Link className="link" href="/register">Apply for funding</Link> or <Link className="link" href="/join">join as a referring member</Link>.</p>
    </div>
  );
}
