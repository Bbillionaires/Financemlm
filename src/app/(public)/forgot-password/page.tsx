import { forgotPassword } from "@/app/actions/auth";
import { Field, Form } from "@/components/form";
import { PageHead } from "@/components/ui";
export default function Forgot() { return <div className="wrap max-w-md! py-12"><PageHead title="Reset your password" lead="We will email you a link that works for one hour." /><Form action={forgotPassword} submit="Send link"><Field name="email" label="Email" type="email" autoComplete="email" /></Form></div>; }
