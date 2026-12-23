import type { ReactNode } from "react";
import { Badge, Empty, Figures, Note, PageHead, Section } from "@/components/ui";
import { formatDay } from "@/lib/format";
import { downline } from "@/server/members";
import { memberFile } from "@/server/member-page";
type Node = Awaited<ReturnType<typeof downline>>[number];
export default async function Team() {
  const { actor, member, features } = await memberFile();
  const nodes = await downline(actor);
  const children = Map.groupBy(nodes, (n) => n.sponsorId);
  const branch = (id: string): ReactNode => children.get(id)?.length ? <ul className="ml-2 border-l-2 border-line pl-4">{children.get(id)!.map((n: Node) => <li key={n.id} className="py-1.5"><strong>{n.displayName}</strong> <span className="text-sm text-soft">{n.memberNumber}, joined {formatDay(n.joined)}</span> {n.status !== "ACTIVE" && <Badge status={n.status} />}{branch(n.id)}</li>)}</ul> : null;
  return (
    <>
      <PageHead title="Team" lead="People who joined through you, up to three levels. You never see their customers." />
      <Note>Nobody is paid for recruiting. Joining is free, and a team only matters if its members refer real customers.</Note>
      {features.includes("TEAM_ANALYTICS") && nodes.length > 0 && <Figures items={[...[1, 2, 3].map((l) => ({ label: `Level ${l}`, value: nodes.filter((n) => n.level === l).length })), { label: "Active", value: nodes.filter((n) => n.status === "ACTIVE").length }]} />}
      <Section title={member.displayName}>{nodes.length ? branch(member.id) : <Empty>Nobody has joined through you yet.</Empty>}</Section>
    </>
  );
}
