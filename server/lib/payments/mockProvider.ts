import crypto from 'crypto';
import { getEncryptionKey } from '../security';
import { isProductionEnv } from '../runtimeEnv';
import type { PaymentProvider, VerifiedPaymentEvent, WebhookRequest, WebhookVerification } from './provider';

/**
 * Test-only provider with a fake hosted page served by this server (success / failure buttons).
 * It is unusable in production: the registry hides it, every method refuses, and the mock page
 * routes return 404 when NODE_ENV=production.
 */
export const MOCK_PROVIDER_ID = 'mock';
export const MOCK_SIGNATURE_HEADER = 'x-mock-signature';

function mockWebhookKey(): Buffer {
  // Derived from the server secret (no extra env variable for a test provider).
  return Buffer.from(crypto.hkdfSync('sha256', getEncryptionKey(), Buffer.from('vaad-mock-payment-webhook'), Buffer.from('v1'), 32));
}

export function signMockWebhook(rawBody: Buffer | string): string {
  return crypto.createHmac('sha256', mockWebhookKey()).update(rawBody).digest('hex');
}

export function assertMockAllowed(): void {
  if (isProductionEnv()) throw new Error('The mock payment provider is disabled in production.');
}

/** The signed event the fake hosted page sends when the tester clicks success or failure. */
export function buildMockWebhook(event: VerifiedPaymentEvent): { rawBody: Buffer; signature: string } {
  assertMockAllowed();
  const rawBody = Buffer.from(JSON.stringify(event));
  return { rawBody, signature: signMockWebhook(rawBody) };
}

function headerValue(headers: WebhookRequest['headers'], name: string): string {
  const v = headers[name] ?? headers[name.toLowerCase()];
  return Array.isArray(v) ? v[0] || '' : v || '';
}

export const mockPaymentProvider: PaymentProvider = {
  id: MOCK_PROVIDER_ID,
  label: 'ספק בדיקה (לא לשימוש אמיתי)',
  productionAllowed: false,

  async createPaymentPage({ intent, baseUrl }) {
    assertMockAllowed();
    return {
      redirectUrl: `${baseUrl}/api/payments/mock/checkout/${encodeURIComponent(intent.id)}`,
      providerReference: `mock_page_${intent.id}`
    };
  },

  async verifyWebhook(request): Promise<WebhookVerification> {
    if (isProductionEnv()) return { ok: false, reason: 'mock provider disabled in production' };
    const signature = headerValue(request.headers, MOCK_SIGNATURE_HEADER);
    const expected = signMockWebhook(request.rawBody);
    const a = Buffer.from(signature, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: 'bad signature' };
    let body: any;
    try {
      body = JSON.parse(request.rawBody.toString('utf8'));
    } catch {
      return { ok: false, reason: 'invalid JSON' };
    }
    if (
      typeof body?.intentId !== 'string' || typeof body?.providerTransactionId !== 'string' ||
      (body?.outcome !== 'SUCCEEDED' && body?.outcome !== 'FAILED') || !Number.isInteger(body?.amountAgorot)
    ) {
      return { ok: false, reason: 'invalid payload' };
    }
    return {
      ok: true,
      event: {
        intentId: body.intentId,
        providerTransactionId: body.providerTransactionId,
        outcome: body.outcome,
        amountAgorot: body.amountAgorot,
        currency: String(body.currency || 'ILS'),
        failureReason: body.failureReason ? String(body.failureReason).slice(0, 200) : undefined
      }
    };
  }
};
