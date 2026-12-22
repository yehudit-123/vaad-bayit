import { adminDb } from '../firebase';
import { getPaymentProvider, registerPaymentProvider, type PaymentProvider } from './provider';
import { mockPaymentProvider } from './mockProvider';
import { isValidFeeSettings, type CardFeeSettings } from '../../../src/domain/cardFees';

registerPaymentProvider(mockPaymentProvider);

/** `payment_config/settings` (server-only). Changed only by the admin with a TOTP session. */
export const PAYMENT_SETTINGS_REF = () => adminDb.collection('payment_config').doc('settings');

export interface PaymentSettings extends CardFeeSettings {
  enabled: boolean;
  provider: string | null;
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_PAYMENT_SETTINGS: PaymentSettings = { enabled: false, provider: null, feeRateBasisPoints: 0, fixedFeeAgorot: 0 };

export function normalizePaymentSettings(data: any): PaymentSettings {
  const s: PaymentSettings = {
    enabled: data?.enabled === true,
    provider: typeof data?.provider === 'string' && data.provider ? data.provider : null,
    feeRateBasisPoints: Number(data?.feeRateBasisPoints ?? 0),
    fixedFeeAgorot: Number(data?.fixedFeeAgorot ?? 0),
    updatedAt: data?.updatedAt,
    updatedBy: data?.updatedBy
  };
  if (!isValidFeeSettings(s)) return { ...s, enabled: false, feeRateBasisPoints: 0, fixedFeeAgorot: 0 };
  return s;
}

export async function loadPaymentSettings(): Promise<PaymentSettings> {
  const snap = await PAYMENT_SETTINGS_REF().get();
  return snap.exists ? normalizePaymentSettings(snap.data()) : { ...DEFAULT_PAYMENT_SETTINGS };
}

/**
 * Online payment is usable only when enabled AND the selected provider is allowed in this
 * environment (a test provider selected in production counts as "off").
 */
export function activeProvider(settings: PaymentSettings): PaymentProvider | null {
  if (!settings.enabled) return null;
  return getPaymentProvider(settings.provider);
}
