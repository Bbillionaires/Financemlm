import { saveMemberPage } from "@/app/actions/member";
import { Field, Form } from "@/components/form";
import { PageHead } from "@/components/ui";
import { env } from "@/lib/env";
import { memberFile } from "@/server/member-page";
export default async function Settings() {
  const { member: m, link } = await memberFile();
  return <><PageHead title="My page" lead={<>This is what visitors see at <a className="link" href={link}>{link}</a>.</>} /><Form action={saveMemberPage} submit="Save changes" keep className="grid max-w-xl gap-4"><Field name="displayName" label="Name" defaultValue={m.displayName} /><Field name="publicSlug" label="Page address" hint={`${new URL(env().APP_URL).host}/m/… If you change it, links and QR codes you already shared will stop working.`} defaultValue={m.publicSlug} /><Field name="contactEmail" label="Public email" type="email" defaultValue={m.contactEmail} /><Field name="contactPhone" label="Public phone" type="tel" required={false} defaultValue={m.contactPhone ?? ""} /><Field name="bio" label="Short introduction" rows={4} maxLength={600} required={false} hint="No promises about approval, rates or earnings." defaultValue={m.bio ?? ""} /></Form></>;
}
