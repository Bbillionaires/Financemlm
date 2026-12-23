import Link from "next/link";
import { ApplicationTable } from "@/components/client";
import { PageHead } from "@/components/ui";
import { listClientApplications } from "@/server/applications";
import { customerFile } from "@/server/client-page";
export default async function Apps() { const { actor, clientId, manage } = await customerFile(); return <><PageHead title="Applications">{manage && <Link className="btn btn-primary" href="/apply">New application</Link>}</PageHead><ApplicationTable apps={await listClientApplications(actor, clientId)} /></>; }
