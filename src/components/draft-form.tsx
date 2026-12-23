"use client";
import { useState } from "react";
import { lookUpVin, saveOrSubmit } from "@/app/actions/client";
import { conditionMet, type Answers, type FormField } from "@/server/catalog/forms";
import { Check, Field, Form, Submit } from "./form";

export function DraftForm({ id, fields, initial, consent }: { id: string; fields: FormField[]; initial: Answers; consent: string }) {
  const [values, setValues] = useState<Answers>(initial);
  const set = (name: string) => (v: string | boolean) => setValues((s) => ({ ...s, [name]: v }));
  return (
    <Form action={saveOrSubmit} hidden={{ id }} keep className="grid max-w-2xl gap-5">
      {fields.filter((f) => conditionMet(f.showIf, values)).map((f) => {
        const v = initial[f.name];
        if (f.type === "boolean") return <Check key={f.name} name={f.name} label={f.label} hint={f.help} defaultChecked={v === true} onChange={set(f.name)} />;
        const text = typeof v === "string" ? v : undefined;
        return (
          <div key={f.name}>
            <Field name={f.name} label={f.label} required={f.required} hint={f.help} defaultValue={text} onChange={set(f.name)} rows={f.type === "textarea" ? 3 : undefined} type={f.type === "date" ? "date" : "text"}
              inputMode={f.type === "integer" ? "numeric" : f.type === "money" ? "decimal" : undefined} options={f.type === "select" ? f.options : undefined} maxLength={f.type === "select" ? undefined : 2000} />
            {f.name === "vin" && <VinLookup vin={String(values.vin ?? "")} />}
          </div>
        );
      })}
      <div className="rounded-md bg-wash p-4"><Check name="consent" label={consent} /></div>
      <div className="flex flex-wrap gap-3"><Submit name="intent" value="submit">Submit application</Submit><Submit name="intent" value="save" tone="quiet">Save and finish later</Submit></div>
    </Form>
  );
}
function VinLookup({ vin }: { vin: string }) {
  const [out, setOut] = useState<{ text: string; bad?: boolean }>(), [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    const r = await lookUpVin(vin);
    setBusy(false);
    setOut(r.vehicle ? { text: `${[r.vehicle.year, r.vehicle.make, r.vehicle.model].filter(Boolean).join(" ")}${r.vehicle.bodyClass ? `, ${r.vehicle.bodyClass}` : ""}. ${r.vehicle.warning ?? ""}` } : { text: r.error ?? "", bad: true });
  };
  return <div className="mt-2 flex flex-wrap items-center gap-3"><button type="button" className="btn btn-quiet btn-small" disabled={busy || !vin} onClick={run}>{busy ? "Looking up…" : "Check vehicle"}</button><p role="status" className={out?.bad ? "text-bad" : ""}>{out?.text}</p></div>;
}
