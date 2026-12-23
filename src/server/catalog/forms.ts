import { z } from "zod";
import { parseCents } from "@/lib/money";

const condition = z.object({ field: z.string(), equals: z.union([z.string(), z.boolean()]) });
export type Condition = z.infer<typeof condition>;

/** Fields that must be collected on a provider-hosted step instead. Enforced when a schema is saved. */
const FORBIDDEN_FIELD = /ssn|social.?security|routing|account.?(no|num)|card.?(no|num)|cvv|cvc|password|\bpin\b|diagnos|medical.?record/i;

export const fieldSchema = z.object({
  name: z.string().regex(/^[a-z][a-zA-Z0-9]{0,40}$/),
  label: z.string().min(1).max(160),
  type: z.enum(["text", "textarea", "integer", "money", "select", "date", "boolean"]),
  required: z.boolean().default(false),
  help: z.string().max(300).optional(),
  options: z.array(z.string().max(80)).max(40).optional(),
  showIf: condition.optional(),
});
export type FormField = z.infer<typeof fieldSchema>;

export const formDefinition = z.array(fieldSchema).min(1).max(60).superRefine((fields, ctx) => {
  const names = new Set<string>();
  fields.forEach((f, i) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", path: [i], message: `${f.name}: ${message}` });
    if (names.has(f.name)) issue("duplicate field name");
    if (FORBIDDEN_FIELD.test(f.name) || FORBIDDEN_FIELD.test(f.label)) issue("collects data that belongs on a provider-hosted step");
    if (f.type === "select" && !f.options?.length) issue("select needs options");
    if (f.showIf && !names.has(f.showIf.field)) issue("condition must refer to an earlier field");
    names.add(f.name);
  });
});

export type Answers = Record<string, string | boolean>;

export const conditionMet = (c: Condition | null | undefined, answers: Answers) =>
  !c || (typeof c.equals === "boolean" ? Boolean(answers[c.field]) === c.equals : answers[c.field] === c.equals);

/**
 * Keeps only fields that belong to the schema and are currently visible. `strict` also enforces required fields;
 * drafts are saved without it so that a customer can stop and resume.
 */
export function validateAnswers(fields: FormField[], input: Record<string, unknown>, strict: boolean) {
  const answers: Answers = {};
  const errors: Record<string, string> = {};
  for (const f of fields) {
    if (!conditionMet(f.showIf, answers)) continue;
    const raw = input[f.name];
    if (f.type === "boolean") {
      answers[f.name] = raw === true || raw === "on" || raw === "true";
      if (strict && f.required && !answers[f.name]) errors[f.name] = "This must be confirmed.";
      continue;
    }
    const value = typeof raw === "string" ? raw.trim() : "";
    if (!value) {
      if (strict && f.required) errors[f.name] = "This is required.";
      continue;
    }
    if (value.length > 2000) errors[f.name] = "Please shorten this answer.";
    else if (/\b\d{3}-\d{2}-\d{4}\b/.test(value)) errors[f.name] = "Please do not enter a Social Security number here.";
    else if (f.type === "integer" && !/^\d{1,7}$/.test(value)) errors[f.name] = "Enter a whole number.";
    else if (f.type === "money" && (parseCents(value) ?? -1n) < 0n) errors[f.name] = "Enter a dollar amount.";
    else if (f.type === "date" && !(/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)))) errors[f.name] = "Enter a valid date.";
    else if (f.type === "select" && !f.options?.includes(value)) errors[f.name] = "Choose one of the options.";
    else answers[f.name] = value;
  }
  return { answers, errors, ok: Object.keys(errors).length === 0 };
}
