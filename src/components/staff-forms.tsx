"use client";
import { useState } from "react";
import { askDocuments, review } from "@/app/actions/admin";
import { Field, Form, Submit } from "./form";

type Opt = { value: string; label: string };
export function RequestDocuments({ clientId, applicationId, categories }: { clientId: string; applicationId?: string; categories: Opt[] }) {
  const [rows, setRows] = useState([1]);
  return (
    <Form action={askDocuments} hidden={{ clientId, ...(applicationId ? { applicationId } : {}) }} submit="Send request" className="grid gap-4" onDone={(s) => s.ok && setRows([Date.now()])}>
      {rows.map((id, i) => (
        <fieldset key={id} className="grid items-end gap-3 sm:grid-cols-[1fr_1.4fr_6rem_auto]"><legend className="sr-only">Document {i + 1}</legend>
          <Field name="category" label="Type" options={categories} /><Field name="label" label="What to send" placeholder="Most recent 3 months" /><Field name="minFiles" label="Files" type="number" defaultValue={1} />
          {rows.length > 1 && <button type="button" className="btn btn-quiet btn-small mb-1" onClick={() => setRows((r) => r.filter((x) => x !== id))}>Remove<span className="sr-only"> document {i + 1}</span></button>}
        </fieldset>
      ))}
      <div><button type="button" className="btn btn-quiet btn-small" onClick={() => setRows((r) => [...r, Date.now()])}>Add another document</button></div>
      <div className="grid gap-4 sm:grid-cols-[1fr_12rem]"><Field name="instructions" label="Instructions for the customer" rows={2} required={false} /><Field name="dueOn" label="Needed by" type="date" required={false} /></div>
    </Form>
  );
}
export const ReviewForm = ({ id }: { id: string }) => (
  <Form action={review} hidden={{ id }} className="flex flex-wrap items-end gap-2"><Field name="note" label="Reason if not accepted (the customer sees it)" required={false} /><Submit small name="decision" value="VERIFIED">Verify</Submit><Submit small tone="quiet" name="decision" value="EXPIRED">Out of date</Submit><Submit small tone="danger" name="decision" value="REJECTED">Reject</Submit></Form>
);
