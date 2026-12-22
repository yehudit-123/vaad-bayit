import { isProductionEnv } from '../runtimeEnv';

/**
 * Credit card payment providers (SPEC A5, Stage 10). The system never sees card data: the owner
 * pays on the provider's hosted page, and the provider confirms through a signed webhook.
 * A real provider adapter implements PaymentProvider (see docs/PAYMENTS.md).
 */

export type PaymentIntentStatus = 'CREATED' | 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'AMOUNT_MISMATCH';
export type PaymentAmountMode = 'FULL_DEBT' | 'ONE_MONTH' | 'CUSTOM';

/** Stored in `payment_intents/{id}` BEFORE the redirect; the webhook trusts only this record. */
export interface PaymentIntent {
  id: string;
  ownerAccountId: string;
  apartmentId: string; // ledger anchor (lowest current apartment); allocation is account-level
  mode: PaymentAmountMode;
  netAgorot: number; // recorded in the ledger
  feeAgorot: number;
  grossAgorot: number; // charged by the provider
  feeRateBasisPoints: number;
  fixedFeeAgorot: number;
  currency: 'ILS';
  provider: string;
  status: PaymentIntentStatus;
  returnUrl: string;
  providerReference?: string;
  providerTransactionId?: string;
  paymentId?: string;
  failureReason?: string;
  createdByEmail: string;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePaymentPageInput {
  intent: PaymentIntent;
  /** Where the provider sends the payer back (the owner portal result page). */
  returnUrl: string;
  /** Where the provider posts the signed confirmation. */
  webhookUrl: string;
  /** The app's public base URL (for providers whose page is served by this server, i.e. the mock). */
  baseUrl: string;
}

export interface WebhookRequest {
  headers: Record<string, string | string[] | undefined>;
  rawBody: Buffer;
}

/** A verified provider event. Amounts are the GROSS amount the provider actually charged. */
export interface VerifiedPaymentEvent {
  intentId: string;
  providerTransactionId: string;
  outcome: 'SUCCEEDED' | 'FAILED';
  amountAgorot: number;
  currency: string;
  failureReason?: string;
}

export type WebhookVerification = { ok: true; event: VerifiedPaymentEvent } | { ok: false; reason: string };

export interface PaymentProvider {
  readonly id: string;
  /** Hebrew name shown to the admin and the owner. */
  readonly label: string;
  /** false for test providers: they are unusable when NODE_ENV=production, even if selected. */
  readonly productionAllowed: boolean;
  createPaymentPage(input: CreatePaymentPageInput): Promise<{ redirectUrl: string; providerReference?: string }>;
  verifyWebhook(request: WebhookRequest): Promise<WebhookVerification>;
}

const registry = new Map<string, PaymentProvider>();

export function registerPaymentProvider(provider: PaymentProvider): void {
  registry.set(provider.id, provider);
}

/** The provider, or null when unknown or not allowed in this environment (mock in production). */
export function getPaymentProvider(id: string | null | undefined): PaymentProvider | null {
  const provider = id ? registry.get(id) : undefined;
  if (!provider) return null;
  if (!provider.productionAllowed && isProductionEnv()) return null;
  return provider;
}

/** Providers the admin can choose in this environment. */
export function availablePaymentProviders(): Array<{ id: string; label: string; testOnly: boolean }> {
  return [...registry.values()]
    .filter((p) => p.productionAllowed || !isProductionEnv())
    .map((p) => ({ id: p.id, label: p.label, testOnly: !p.productionAllowed }));
}
