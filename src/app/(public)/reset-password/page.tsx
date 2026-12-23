import Link from "next/link";
import { resetPassword } from "@/app/actions/auth";
import { Field, Form } from "@/components/form";
import { PageHead } from "@/components/ui";
import { one, type Query } from "@/lib/format";
export default async function Reset({ searchParams }: { searchParams: Promise<Query> }) {
  const token = one(await searchParams, "token");
  return <div className="wrap max-w-md! py-12"><PageHead title="Choose a new password" />{token ? <Form action={resetPassword} submit="Change password" hidden={{ token }}><Field name="password" label="New password" type="password" autoComplete="new-password" hint="At least 12 characters." /></Form> : <p>This link has expired or was already used. <Link className="link" href="/forgot-password">Ask for a new one</Link>.</p>}</div>;
}
