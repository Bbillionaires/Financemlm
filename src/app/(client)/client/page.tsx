import Link from "next/link";
import { AcceptList } from "@/components/agreements";
import { ApplicationTable, RequestList } from "@/components/client";
import { PageHead, Section } from "@/components/ui";
import { formatTime } from "@/lib/format";
import { listClientApplications } from "@/server/applications";
import { customerFile } from "@/server/client-page";
import { outstandingAgreements } from "@/server/content";
import { listRequests } from "@/server/documents/requests";
import { myNotifications } from "@/server/support";

export default async function ClientHome() {
  const { actor, clientId, manage } = await customerFile();
  const [apps, requests, pending, news] = await Promise.all([listClientApplications(actor, clientId), listRequests(actor, clientId), outstandingAgreements(actor), myNotifications(actor, 1)]);
  const open = requests.filter((r) => r.status === "OPEN");
  return (
    <>
      <PageHead title={`Hello, ${actor.name.split(" ")[0]}`} lead={open.length ? `We are waiting for ${open.length === 1 ? "one set" : `${open.length} sets`} of documents from you.` : undefined}>{manage && <Link className="btn btn-primary" href="/apply">New application</Link>}</PageHead>
      {pending.length > 0 && <AcceptList items={pending} />}
      {open.length > 0 && <Section title="We need from you"><RequestList requests={open} /></Section>}
      <Section title="Your applications"><ApplicationTable apps={apps} /></Section>
      <Section title="Recent activity" aside={<Link className="link" href="/notifications">All notices</Link>}>{news.rows.length ? <ul className="divide-y divide-line">{news.rows.slice(0, 6).map((n) => <li key={n.id} className="flex flex-wrap justify-between gap-x-6 py-2.5"><span>{n.href ? <Link className="link" href={n.href}>{n.title}</Link> : <strong>{n.title}</strong>} <span className="text-soft">{n.body}</span></span><time className="text-sm text-soft">{formatTime(n.createdAt)}</time></li>)}</ul> : <p className="text-soft">Updates on your applications will appear here.</p>}</Section>
    </>
  );
}
