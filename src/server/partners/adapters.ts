import "server-only";
import type { SubmissionStatus } from "@/generated/prisma/enums";
import { sha256, sign, verifySignature } from "@/lib/crypto";

export type Capabilities = { apiSubmit: boolean; statusPolling: boolean; webhooks: boolean; cancel: boolean };
export type SubmissionPayload = { mappingVersion: string; applicationNumber: string; amountCents: string; [key: string]: unknown };
export type StatusUpdate = { eventId: string; externalRef: string; status: SubmissionStatus; note?: string };

/** What every destination must describe. Optional members exist only when the partner truly supports them. */
export interface PartnerAdapter {
  kind: "manual" | "mock" | "stub";
  capabilities: Capabilities;
  mappingVersion: string;
  /** Partner-specific checks beyond the configured product, state and amount limits. */
  validateEligibility(input: { amountCents: bigint; answers: Record<string, unknown> }): string[];
  prepareSubmission(input: Record<string, unknown> & { applicationNumber: string; amountCents: string }): SubmissionPayload;
  submit?(input: { payload: SubmissionPayload; idempotencyKey: string; credential: string | null }): Promise<{ externalRef: string }>;
  getStatus?(externalRef: string): Promise<SubmissionStatus>;
  receiveWebhook?(rawBody: string, signature: string | null): StatusUpdate | null;
  cancel?(externalRef: string): Promise<void>;
}

const NONE: Capabilities = { apiSubmit: false, statusPolling: false, webhooks: false, cancel: false };

/** A person enters the package in the partner's own authorized portal, then records the reference. Used for DAC. */
const manual: PartnerAdapter = {
  kind: "manual", capabilities: NONE, mappingVersion: "manual-1",
  validateEligibility: () => [],
  prepareSubmission: (i) => ({ ...i, mappingVersion: "manual-1" }),
};

/** Deterministic stand-in for an API partner. Makes no network calls. */
const mock: PartnerAdapter = {
  kind: "mock", capabilities: { apiSubmit: true, statusPolling: true, webhooks: true, cancel: true }, mappingVersion: "mock-1",
  validateEligibility: ({ answers }) => (Number(answers.monthsInBusiness ?? 99) < 6 ? ["Needs at least 6 months in business"] : []),
  prepareSubmission: (i) => ({ ...i, mappingVersion: "mock-1" }),
  // The reference is derived from the idempotency key, so a retried request returns the same application.
  submit: async ({ idempotencyKey }) => ({ externalRef: `MOCK-${sha256(idempotencyKey).slice(0, 10).toUpperCase()}` }),
  getStatus: async () => "PENDING",
  receiveWebhook: (raw, signature) => {
    if (!signature || !verifySignature("partner-webhook:mock", raw, signature)) return null;
    const b = JSON.parse(raw) as StatusUpdate;
    return { eventId: String(b.eventId), externalRef: String(b.externalRef), status: b.status, note: b.note };
  },
  cancel: async () => undefined,
};

/** A candidate with no agreement or documented API. Can be described in the catalog but never routed to. */
const stub: PartnerAdapter = {
  kind: "stub", capabilities: NONE, mappingVersion: "none",
  validateEligibility: () => ["No integration or manual process has been agreed with this partner"],
  prepareSubmission: () => { throw new Error("stub partners cannot receive submissions"); },
};

const ADAPTERS: Record<string, PartnerAdapter> = { manual, mock, stub };
export const adapterFor = (kind: string): PartnerAdapter => ADAPTERS[kind] ?? stub;
export const signMockWebhook = (raw: string) => sign("partner-webhook:mock", raw);
