import { AcceptList } from "@/components/agreements";
import { More, Note, PageHead, Prose, Section } from "@/components/ui";
import { formatDay } from "@/lib/format";
import { AGREEMENT_CODES, currentAgreement, myAcceptances, outstandingAgreements } from "@/server/content";
import { memberPage } from "@/server/session";
export default async function Training() {
  const a = await memberPage();
  const [pending, done, current] = await Promise.all([outstandingAgreements(a), myAcceptances(a), Promise.all(AGREEMENT_CODES.map((c) => currentAgreement(c)))]);
  const when = new Map(done.map((d) => [d.agreementId, d.acceptedAt]));
  return <><PageHead title="Agreements and training" />{pending.length ? <AcceptList items={pending} /> : <Note tone="good">You are up to date.</Note>}<Section title="Current versions"><div className="grid gap-3">{current.filter((x) => x && when.has(x.id)).map((x) => <More key={x!.id} summary={`${x!.title}, accepted ${formatDay(when.get(x!.id))}`}><Prose text={x!.body} /></More>)}</div></Section></>;
}
