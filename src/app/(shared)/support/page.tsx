import Link from "next/link";
import { newTicket } from "@/app/actions/client";
import { Field, Form } from "@/components/form";
import { Badge, PageHead, Section, Table } from "@/components/ui";
import { formatTime } from "@/lib/format";
import { requireUserPage } from "@/server/session";
import { myTickets } from "@/server/support";
export default async function Support() {
  const rows = await myTickets(await requireUserPage("/support"));
  return <><PageHead title="Help" lead="Ask us anything about your account. A person will reply here." /><Section title="New question"><Form action={newTicket} submit="Send" className="grid max-w-2xl gap-4"><Field name="subject" label="Subject" maxLength={160} /><Field name="body" label="What happened?" rows={5} hint="Please leave out Social Security, card and bank account numbers." /></Form></Section><Section title="Your questions"><Table caption="Support tickets" head={["Ticket", "Subject", "Status", "Updated"]} empty="You have not asked anything yet." rows={rows.map((t) => ({ key: t.id, cells: [<Link key="l" className="link" href={`/support/${t.id}`}>{t.ticketNumber}</Link>, t.subject, <Badge key="b" status={t.status}>{t.status === "WAITING" ? "We replied" : undefined}</Badge>, formatTime(t.updatedAt)] }))} /></Section></>;
}
