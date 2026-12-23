import { notFound } from "next/navigation";
import { PageHead } from "@/components/ui";
import { db } from "@/lib/db";
import { env, isDevLike } from "@/lib/env";
import { formatTime, one, type Query } from "@/lib/format";
/** Development and test only: shows the emails that were not sent. */
export default async function Mailbox({ searchParams }: { searchParams: Promise<Query> }) {
  if (!isDevLike() || env().EMAIL_PROVIDER !== "dev") notFound();
  const to = one(await searchParams, "to");
  const rows = await db.emailMessage.findMany({ where: to ? { toAddress: to } : {}, orderBy: { createdAt: "desc" }, take: 30 });
  return <main id="main" className="wrap py-10"><PageHead title="Development mailbox" lead="These messages were not sent to anyone." />{rows.map((m) => <article key={m.id} className="border-t border-line py-4"><h2 className="font-bold">{m.subject}</h2><p className="text-sm text-soft">{m.toAddress}, {formatTime(m.createdAt)}</p><p className="whitespace-pre-line">{m.body.split(/(https?:\/\/\S+)/).map((s, i) => (i % 2 ? <a key={i} className="link break-all" href={s}>{s}</a> : s))}</p></article>)}</main>;
}
