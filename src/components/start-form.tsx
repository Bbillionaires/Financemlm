"use client";
import { useState } from "react";
import { startApplicationAction } from "@/app/actions/client";
import { Field, Form } from "./form";
type P = { code: string; name: string; business: boolean; states: { value: string; label: string }[]; range: string; disclosure: string };
export function StartForm({ products, businesses, initial }: { products: P[]; businesses: { id: string; legalName: string }[]; initial?: string }) {
  const [code, setCode] = useState(initial ?? ""), [business, setBusiness] = useState(businesses[0]?.id ?? "NEW");
  const p = products.find((x) => x.code === code);
  return (
    <Form action={startApplicationAction} submit="Continue" keep>
      <Field name="productCode" label="Type of funding" options={products.map((x) => ({ value: x.code, label: x.name }))} defaultValue={initial} onChange={setCode} />
      {p && <>
        <Field key={code} name="state" label={p.business ? "State where the business operates" : "State where you live"} options={p.states} defaultValue={p.states.length === 1 ? p.states[0]!.value : undefined} hint={p.states.length === 1 ? `This type is only open in ${p.states[0]!.label}.` : undefined} />
        <Field name="amount" label="Amount you need" inputMode="decimal" hint={p.range} />
        {p.business && <>
          {businesses.length > 0 && <Field name="businessId" label="Business" options={[...businesses.map((b) => ({ value: b.id, label: b.legalName })), { value: "NEW", label: "Another business" }]} defaultValue={businesses[0]!.id} onChange={setBusiness} />}
          {(business === "NEW" || !businesses.length) && <div className="grid gap-4 sm:grid-cols-2"><Field name="legalName" label="Legal business name" autoComplete="organization" /><Field name="entityType" label="Business type" options={["LLC", "Corporation", "Partnership", "Sole proprietor", "Nonprofit", "Other"]} /></div>}
        </>}
        <p className="rounded-md bg-wash p-4 text-sm">{p.disclosure}</p>
      </>}
    </Form>
  );
}
