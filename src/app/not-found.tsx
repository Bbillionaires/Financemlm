import Link from "next/link";
import { PublicShell } from "@/components/shell";
import { PageHead } from "@/components/ui";
export default function NotFound() { return <PublicShell><div className="wrap max-w-xl! py-12"><PageHead title="Page not found" lead="It may have moved, or your account may not have access to it." /><Link className="btn btn-primary" href="/dashboard">Go to your account</Link></div></PublicShell>; }
