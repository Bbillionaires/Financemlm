import "server-only";
import { randomUUID } from "node:crypto";
import { sign, verifySignature } from "@/lib/crypto";
import { env } from "@/lib/env";
import type { BillingAdapter, BillingEvent, EventTransaction, RemoteState } from "./types";

/** Imaginary processor for local use. It holds no card data and its only output is signed webhooks. */
export const demoAdapter: BillingAdapter = {
  provider: "DEMO", environment: "demo",
  configured: () => env().APP_MODE === "sandbox",
  createPlan: async (p) => `demo_plan_${p.id}`,
  createCheckout: async (i) => ({ url: `/demo-checkout/${i.subscriptionId}`, checkoutRef: `demo_checkout_${i.subscriptionId}` }),
  retrieve: async () => { throw new Error("demo events carry their own state"); },
  cancel: async () => undefined,
  changePlan: async () => ({}),
  refund: async () => undefined,
  verifyWebhook: async (raw, headers) => {
    const s = headers.get("x-demo-signature");
    if (!s || !verifySignature("demo-webhook", raw, s)) return null;
    const b = JSON.parse(raw) as Record<string, never> & { eventId: string; type: string; occurredAt: string; externalId?: string; checkoutRef?: string; state?: { status: RemoteState["status"]; periodEnd: string | null; cancelAtPeriodEnd: boolean }; transaction?: Omit<EventTransaction, "amountCents"> & { amountCents: string } };
    return {
      eventId: b.eventId, type: b.type, occurredAt: new Date(b.occurredAt), externalId: b.externalId, checkoutRef: b.checkoutRef,
      state: b.state && { ...b.state, periodEnd: b.state.periodEnd ? new Date(b.state.periodEnd) : null },
      transaction: b.transaction && { ...b.transaction, amountCents: BigInt(b.transaction.amountCents) },
    };
  },
};

export function demoWebhook(e: Omit<BillingEvent, "eventId" | "occurredAt"> & { eventId?: string; occurredAt?: Date }) {
  const raw = JSON.stringify({ ...e, eventId: e.eventId ?? randomUUID(), occurredAt: e.occurredAt ?? new Date() }, (_k, v) => (typeof v === "bigint" ? String(v) : v));
  return { raw, headers: new Headers({ "x-demo-signature": sign("demo-webhook", raw) }) };
}
