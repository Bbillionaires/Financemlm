import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { CustomerForm } from "@/components/register-forms";
import { Note, PageHead } from "@/components/ui";
import { REF_COOKIE, resolveReferral } from "@/server/attribution";
import { botProps } from "@/server/bot";
export const metadata: Metadata = { title: "Create a customer account" };
export default async function Register() {
  const ref = await resolveReferral((await cookies()).get(REF_COOKIE)?.value);
  return <div className="wrap max-w-xl! py-12"><PageHead title="Create your account" lead={<>Already have one? <Link className="link" href="/login">Sign in</Link></>} />{ref && <Note>Referred by {ref.member.displayName}. You can change this later in your profile.</Note>}<CustomerForm {...await botProps()} /></div>;
}
