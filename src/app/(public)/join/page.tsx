import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { MemberForm } from "@/components/register-forms";
import { PageHead } from "@/components/ui";
import { env } from "@/lib/env";
import { REF_COOKIE, resolveReferral } from "@/server/attribution";
import { botProps } from "@/server/bot";
export const metadata: Metadata = { title: "Join as a referring member" };
export default async function Join() {
  const ref = await resolveReferral((await cookies()).get(REF_COOKIE)?.value);
  return <div className="wrap max-w-xl! py-12"><PageHead title="Join as a referring member" lead={<>Free, with no payment details. Looking for funding instead? <Link className="link" href="/register">Create a customer account</Link></>} /><MemberForm {...await botProps()} sponsor={ref?.member.displayName} host={new URL(env().APP_URL).host} /></div>;
}
