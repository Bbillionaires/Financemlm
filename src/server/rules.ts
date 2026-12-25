import "server-only";
import { z } from "zod";
import { db, type Tx } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { audit } from "./audit";
import { requirePermission, type Actor } from "./actor";

/** Configurable business rules with provisional defaults. See docs/DECISIONS.md. */
export const RULES = {
  attributionWindowDays: { schema: z.number().int().min(1).max(365), default: 30, description: "Days a referral link visit is remembered before the customer registers" },
  attributionLifetimeDays: { schema: z.number().int().min(1).max(3650), default: 365, description: "Days a registered customer's new applications stay attributed to the member" },
  minimumPayoutCents: { schema: z.number().int().min(0).max(100_000_00), default: 200_00, description: "Smallest payable balance, in cents" },
  finalPayoutFromDays: { schema: z.number().int().min(0).max(365), default: 90, description: "Days after a member leaves before a balance under the smallest payout can be paid" },
  finalPayoutByDays: { schema: z.number().int().min(1).max(730), default: 180, description: "Days after a member leaves by which that balance must be paid" },
  maxUploadMb: { schema: z.number().int().min(1).max(100), default: 25, description: "Largest single upload, in megabytes" },
  documentRequestLinkDays: { schema: z.number().int().min(1).max(60), default: 14, description: "Days a secure document request link stays valid" },
  documentReminderDays: { schema: z.number().int().min(1).max(30), default: 3, description: "Days between document request reminders" },
  billingGraceDays: { schema: z.number().int().min(0).max(60), default: 7, description: "Days a past-due subscription keeps its features" },
  documentRetentionDays: { schema: z.number().int().min(30).max(3650), default: 2555, description: "Days deleted-from-vault files are kept when linked to a submission" },
} as const;

export type RuleKey = keyof typeof RULES;

export async function rule(key: RuleKey, tx: Tx = db): Promise<number> {
  const row = await tx.businessRule.findUnique({ where: { key } });
  const parsed = RULES[key].schema.safeParse(row?.value);
  return parsed.success ? parsed.data : RULES[key].default;
}

export async function listRules() {
  const rows = new Map((await db.businessRule.findMany()).map((r) => [r.key, r]));
  return (Object.keys(RULES) as RuleKey[]).map((key) => ({
    key, description: RULES[key].description,
    value: Number(rows.get(key)?.value ?? RULES[key].default), provisional: rows.get(key)?.provisional ?? true,
  }));
}

export async function setRule(actor: Actor, key: string, value: number, confirmed: boolean) {
  requirePermission(actor, "settings.manage");
  if (!(key in RULES)) throw new AppError("Unknown rule.");
  const def = RULES[key as RuleKey];
  const parsed = def.schema.safeParse(value);
  if (!parsed.success) throw new AppError(`Value out of range: ${parsed.error.issues[0]?.message}`);
  await db.$transaction(async (tx) => {
    const before = await rule(key as RuleKey, tx);
    const from = key === "finalPayoutFromDays" ? parsed.data : await rule("finalPayoutFromDays", tx), by = key === "finalPayoutByDays" ? parsed.data : await rule("finalPayoutByDays", tx);
    if (from >= by) throw new AppError("The first day for a final payout must come before the last day.");
    await tx.businessRule.upsert({
      where: { key }, create: { key, value: parsed.data, description: def.description, provisional: !confirmed },
      update: { value: parsed.data, provisional: !confirmed },
    });
    await audit(tx, actor, "settings.rule_changed", "BusinessRule", key, { before, after: parsed.data, confirmed });
  });
}
