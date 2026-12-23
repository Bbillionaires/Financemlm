import { verifySecondStep } from "@/app/actions/auth";
import { Field, Form } from "@/components/form";
import { PageHead } from "@/components/ui";
import { one, safePath, type Query } from "@/lib/format";
export default async function TwoFactor({ searchParams }: { searchParams: Promise<Query> }) {
  return <div className="wrap max-w-md! py-12"><PageHead title="Enter your code" lead="Open your authenticator app and type the six digits. You can also use one of your backup codes." /><Form action={verifySecondStep} submit="Continue" hidden={{ next: safePath(one(await searchParams, "next")) }}><Field name="code" label="Code" autoComplete="one-time-code" /></Form></div>;
}
