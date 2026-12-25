import { leave, saveMemberPage } from "@/app/actions/member";
import { Check, Field, Form } from "@/components/form";
import { LeftNote } from "@/components/left";
import { PageHead, Section } from "@/components/ui";
import { formatCents } from "@/lib/money";
import { env } from "@/lib/env";
import { rule } from "@/server/rules";
import { memberFile } from "@/server/member-page";
export default async function Settings() {
  const { member: m, link } = await memberFile();
  if (m.status === "LEFT" && m.leftAt) return <><PageHead title="My page" lead="Your page is offline." /><LeftNote leftAt={m.leftAt} /></>;
  const [minimum, from, by] = await Promise.all([rule("minimumPayoutCents"), rule("finalPayoutFromDays"), rule("finalPayoutByDays")]), smallest = formatCents(BigInt(minimum), { whole: true });
  return <><PageHead title="My page" lead={<>This is what visitors see at <a className="link" href={link}>{link}</a>.</>} /><Form action={saveMemberPage} submit="Save changes" keep className="grid max-w-xl gap-4"><Field name="displayName" label="Name" defaultValue={m.displayName} /><Field name="publicSlug" label="Page address" hint={`${new URL(env().APP_URL).host}/m/… If you change it, links and QR codes you already shared will stop working.`} defaultValue={m.publicSlug} /><Field name="contactEmail" label="Public email" type="email" defaultValue={m.contactEmail} /><Field name="contactPhone" label="Public phone" type="tel" required={false} defaultValue={m.contactPhone ?? ""} /><Field name="bio" label="Short introduction" rows={4} maxLength={600} required={false} hint="No promises about approval, rates or earnings." defaultValue={m.bio ?? ""} /></Form>
    {m.status === "ACTIVE" && <div className="mt-12"><Section title="End my membership">
      <ul className="mb-4 max-w-2xl list-disc space-y-1 pl-5"><li>Your page goes offline, and new applications are not credited to you.</li><li>A paid package stops renewing.</li><li>Applications already submitted can still earn you a commission.</li><li>A balance of {smallest} or more is paid in the next payout. A balance under {smallest} is paid between {from} and {by} days after you leave.</li><li>We can only pay you after your legal name and tax form are verified. Start that under Commissions.</li></ul>
      <Form action={leave} submit="End my membership" tone="danger" className="grid max-w-2xl gap-3" confirm="End your membership now?"><Check name="agree" label="I want to end my membership" /></Form>
    </Section></div>}
  </>;
}
