import Link from "next/link";
import { readAll } from "@/app/actions/client";
import { Form } from "@/components/form";
import { Empty, PageHead, Pager } from "@/components/ui";
import { formatTime, pageOf, type Query } from "@/lib/format";
import { requireUserPage } from "@/server/session";
import { myNotifications } from "@/server/support";
export default async function Notifications({ searchParams }: { searchParams: Promise<Query> }) {
  const a = await requireUserPage("/notifications"), page = pageOf(await searchParams), { rows, total } = await myNotifications(a, page);
  return <><PageHead title="Notices">{rows.some((r) => !r.readAt) && <Form action={readAll} submit="Mark all as read" tone="quiet" small />}</PageHead>{rows.length ? <ul className="divide-y divide-line border-y border-line">{rows.map((n) => <li key={n.id} className="py-3"><p className={n.readAt ? "" : "font-bold"}>{n.href ? <Link className="link" href={n.href}>{n.title}</Link> : n.title}{!n.readAt && <span className="ml-2 text-sm text-accent">New</span>}</p><p>{n.body}</p><time className="text-sm text-soft">{formatTime(n.createdAt)}</time></li>)}</ul> : <Empty>Nothing yet. Updates about your account will appear here.</Empty>}<Pager page={page} total={total} path="/notifications" /></>;
}
