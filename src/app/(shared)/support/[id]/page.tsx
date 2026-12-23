import { answerTicket, finishTicket } from "@/app/actions/client";
import { Field, Form } from "@/components/form";
import { Thread } from "@/components/thread";
import { Badge, PageHead } from "@/components/ui";
import { formatTime } from "@/lib/format";
import { orNotFound, requireUserPage } from "@/server/session";
import { getTicket } from "@/server/support";
export default async function Ticket({ params }: { params: Promise<{ id: string }> }) {
  const a = await requireUserPage("/support"), t = await orNotFound(getTicket(a, (await params).id)), mine = t.openedBy === a.userId;
  return <><PageHead back={mine ? { href: "/support", label: "help" } : { href: "/admin/support", label: "support" }} title={t.subject} lead={<>{t.ticketNumber} from {t.openedByName} <Badge status={t.status} /></>} /><Thread items={t.messages.map((m) => ({ id: m.id, who: m.author, mine: m.authorId === a.userId, body: m.body, at: formatTime(m.createdAt) }))} />{t.status !== "CLOSED" && <div className="mt-6 grid max-w-2xl gap-4"><Form action={answerTicket} hidden={{ id: t.id }} submit="Send reply"><Field name="body" label="Reply" rows={4} /></Form><Form action={finishTicket} hidden={{ id: t.id }} submit="Close ticket" tone="quiet" small /></div>}</>;
}
