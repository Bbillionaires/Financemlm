"use client";
import Link from "next/link";
import { useState } from "react";
import { openCustomerProfile, registerCustomer, registerReferrer } from "@/app/actions/auth";
import { stateOptions } from "./options";
import { Check, Field, Form } from "./form";
import { Turnstile } from "./turnstile";

export type Bot = { siteKey?: string; nonce?: string };

const Password = () => <Field name="password" label="Password" type="password" autoComplete="new-password" hint="At least 12 characters. A few unrelated words work well." />;
const Agree = ({ member }: { member?: boolean }) => <Check name="agree" label={<>I have read and accept the <Link className="link" href="/legal/terms" target="_blank">terms</Link>{member ? ", " : " and "}<Link className="link" href="/legal/privacy" target="_blank">privacy notice</Link>{member && <> and <Link className="link" href="/legal/member-agreement" target="_blank">member agreement</Link></>}.</>} />;

export function CustomerFields() {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2"><Field name="firstName" label="First name" autoComplete="given-name" /><Field name="lastName" label="Last name" autoComplete="family-name" /></div>
      <div className="grid gap-4 sm:grid-cols-2"><Field name="state" label="State" options={stateOptions} autoComplete="address-level1" /><Field name="city" label="City" required={false} autoComplete="address-level2" /></div>
      <Field name="phone" label="Phone" type="tel" inputMode="tel" required={false} autoComplete="tel" />
    </>
  );
}
export function CustomerForm({ siteKey, nonce }: Bot) {
  const [n, setN] = useState(0);
  return <Form action={registerCustomer} submit="Create account" onDone={(s) => setN(s.at)}><CustomerFields /><Field name="email" label="Email" type="email" autoComplete="email" /><Password /><Agree />{siteKey && <Turnstile siteKey={siteKey} nonce={nonce} attempt={n} />}</Form>;
}
export const ProfileForm = ({ next }: { next?: string }) => <Form action={openCustomerProfile} submit="Continue" hidden={next ? { next } : {}}><CustomerFields /><Agree /></Form>;

export function MemberForm({ siteKey, nonce, sponsor, host }: Bot & { sponsor?: string; host: string }) {
  const [n, setN] = useState(0), [kind, setKind] = useState("INDIVIDUAL");
  return (
    <Form action={registerReferrer} submit="Join free" onDone={(s) => setN(s.at)}>
      <Field name="displayName" label="Name on your page" autoComplete="name" />
      <Field name="publicSlug" label="Your page address" hint={`${host}/m/your-name. Lowercase letters, numbers and dashes.`} maxLength={40} autoComplete="off" />
      <Field name="entityType" label="You are joining as" options={[{ value: "INDIVIDUAL", label: "An individual" }, { value: "BUSINESS", label: "A business" }]} defaultValue="INDIVIDUAL" onChange={setKind} />
      {kind === "BUSINESS" && <Field name="businessName" label="Business name" autoComplete="organization" />}
      <Field name="contactPhone" label="Phone on your page" type="tel" required={false} autoComplete="tel" />
      <Field name="sponsorNumber" label="Sponsor's member number" required={false} hint={sponsor ? `Leave blank to join under ${sponsor}, whose link you followed.` : "Only if a member introduced you, for example MEM-000123."} />
      <Field name="email" label="Email" type="email" autoComplete="email" /><Password /><Agree member />{siteKey && <Turnstile siteKey={siteKey} nonce={nonce} attempt={n} />}
    </Form>
  );
}
