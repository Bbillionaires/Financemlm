import "server-only";
import { SubmissionStatus } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { dateOf, one, pick, STATES, type Query } from "@/lib/format";
import type { ReportFilter } from "./reports";

export const SUBMISSION_STATUSES = Object.values(SubmissionStatus);
/** `to` is inclusive on screen, so the query uses the start of the following day. */
export function reportFilter(q: Query): ReportFilter {
  const to = dateOf(q, "to");
  return { product: one(q, "product"), member: one(q, "member"), state: pick(one(q, "state")?.toUpperCase(), Object.keys(STATES)), partner: one(q, "partner"), status: pick(one(q, "status"), SUBMISSION_STATUSES), from: dateOf(q, "from"), to: to && new Date(to.getTime() + 86_400_000), received: pick(one(q, "received"), ["yes", "no"]) };
}
export const productOptions = async () => (await db.product.findMany({ orderBy: { sortOrder: "asc" }, select: { code: true, name: true } })).map((p) => ({ value: p.code, label: p.name }));
export const partnerOptions = async () => (await db.partner.findMany({ orderBy: { name: "asc" }, select: { code: true, name: true } })).map((p) => ({ value: p.code, label: p.name }));
export const stateFilter = Object.entries(STATES).map(([value, label]) => ({ value, label }));
