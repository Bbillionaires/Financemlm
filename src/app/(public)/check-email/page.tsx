import Link from "next/link";
import { Note, PageHead } from "@/components/ui";
import { env, isDevLike } from "@/lib/env";
export default function CheckEmail() {
  return <div className="wrap max-w-xl! py-12"><PageHead title="Check your email" lead="Open the link we sent to confirm your address. If nothing arrives, look in your spam folder, or sign in to have it sent again." />{isDevLike() && env().EMAIL_PROVIDER === "dev" && <Note title="Development">No email leaves this machine. Read it in the <Link className="link" href="/dev/mailbox">development mailbox</Link>.</Note>}<p>Already have an account with that address? <Link className="link" href="/login">Sign in</Link> or <Link className="link" href="/forgot-password">reset your password</Link>.</p></div>;
}
