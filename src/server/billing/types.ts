import type { BillingProvider, SubscriptionStatus } from "@/generated/prisma/enums";

export type RemoteState = { status: SubscriptionStatus; periodEnd: Date | null; cancelAtPeriodEnd: boolean };
export type EventTransaction = { externalId: string; kind: "PAYMENT" | "REFUND" | "CHARGEBACK" | "FAILED"; amountCents: bigint; relatedId?: string };
export type BillingEvent = {
  eventId: string; type: string; occurredAt: Date;
  externalId?: string; checkoutRef?: string;
  /** Present only when the provider's event is itself authoritative (demo). Otherwise state is fetched. */
  state?: RemoteState;
  paymentFailed?: boolean;
  transaction?: EventTransaction;
};
export type PlanInput = { id: string; name: string; priceCents: bigint };
export type CheckoutInput = { subscriptionId: string; plan: PlanInput; planRef: string; returnUrl: string; cancelUrl: string };

export interface BillingAdapter {
  provider: BillingProvider;
  environment: string;
  configured(): boolean;
  /** Creates the recurring plan with the provider once and returns its id. */
  createPlan(plan: PlanInput): Promise<string>;
  createCheckout(i: CheckoutInput): Promise<{ url: string; checkoutRef: string; externalId?: string }>;
  retrieve(externalId: string): Promise<RemoteState>;
  cancel(externalId: string): Promise<void>;
  /** Some providers need the member to approve the new price. */
  changePlan(externalId: string, planRef: string, urls: { returnUrl: string; cancelUrl: string }): Promise<{ approvalUrl?: string }>;
  refund(transactionId: string, amountCents: bigint, idempotencyKey: string): Promise<void>;
  /** Null means the signature is not valid. */
  verifyWebhook(raw: string, headers: Headers): Promise<BillingEvent | null>;
  /** Fills in details that need an API call, such as which subscription a payment belongs to. */
  enrich?(event: BillingEvent): Promise<BillingEvent>;
}
