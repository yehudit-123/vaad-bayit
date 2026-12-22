/**
 * Credit card fee gross-up (SPEC A5): the committee must receive the exact net amount, so the
 * owner pays gross = ceil(net / (1 - feeRate) + fixedFee). All values are integers: amounts in
 * agorot and the rate in basis points (1.5% = 150), so the result is exact (no floating point).
 */
export interface CardFeeSettings {
  feeRateBasisPoints: number; // 0..1999 (under 20%)
  fixedFeeAgorot: number; // >= 0
}

export interface CardCharge {
  netAgorot: number;
  feeAgorot: number;
  grossAgorot: number;
}

export const MAX_FEE_RATE_BASIS_POINTS = 1999;
export const MAX_FIXED_FEE_AGOROT = 10_000; // ₪100
/** Smallest card payment (₪1). */
export const MIN_CARD_NET_AGOROT = 100;
/** Absolute ceiling for one card payment (₪20,000), whatever the account's debt. */
export const MAX_CARD_NET_AGOROT = 2_000_000;

export function isValidFeeSettings(s: CardFeeSettings): boolean {
  return (
    Number.isInteger(s.feeRateBasisPoints) && s.feeRateBasisPoints >= 0 && s.feeRateBasisPoints <= MAX_FEE_RATE_BASIS_POINTS &&
    Number.isInteger(s.fixedFeeAgorot) && s.fixedFeeAgorot >= 0 && s.fixedFeeAgorot <= MAX_FIXED_FEE_AGOROT
  );
}

/** gross = ceil(net * 10000 / (10000 - bp)) + fixedFee; fee = gross - net. */
export function computeCardCharge(netAgorot: number, settings: CardFeeSettings): CardCharge {
  if (!Number.isInteger(netAgorot) || netAgorot <= 0) throw new Error('net amount must be a positive integer (agorot)');
  if (!isValidFeeSettings(settings)) throw new Error('invalid card fee settings');
  const numerator = BigInt(netAgorot) * 10000n;
  const denominator = BigInt(10000 - settings.feeRateBasisPoints);
  const grossBeforeFixed = Number((numerator + denominator - 1n) / denominator);
  const grossAgorot = grossBeforeFixed + settings.fixedFeeAgorot;
  return { netAgorot, feeAgorot: grossAgorot - netAgorot, grossAgorot };
}

/** "1.5" or 1.5 (percent, up to 2 decimals) -> 150 basis points; null when invalid. */
export function percentToBasisPoints(percent: unknown): number | null {
  const text = String(percent ?? '').trim();
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(text)) return null;
  const [whole, frac = ''] = text.split('.');
  const bp = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return bp <= MAX_FEE_RATE_BASIS_POINTS ? bp : null;
}

export function basisPointsToPercentText(bp: number): string {
  const whole = Math.floor(bp / 100);
  const frac = bp % 100;
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, '0').replace(/0$/, '')}`;
}

/**
 * The highest net amount an owner may pay by card (SPEC A5): everything payable now, i.e. the debt
 * through next month plus the unpaid OPEN months up to 12 months ahead (payableNowAgorot), never
 * above MAX_CARD_NET_AGOROT. CLOSED months can therefore never be paid. May be below
 * MIN_CARD_NET_AGOROT (nothing payable).
 */
export function maxCardNetAgorot(payableNowAgorot: number): number {
  return Math.min(MAX_CARD_NET_AGOROT, Math.max(0, Math.round(payableNowAgorot)));
}

/** Net / fee / gross of one card payment, stored on the ledger entry and the receipt. */
export type CardAmounts = CardCharge;

const defaultShekels = (agorot: number) => {
  const abs = Math.abs(Math.round(agorot));
  return `₪${Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(abs % 100).padStart(2, '0')}`;
};

/**
 * The payer-facing breakdown of a card payment (receipt, result page, payment history,
 * notification): "דמי ועד ₪X + עמלת סליקה ₪Y = סה״כ ₪Z". The committee's books use the net only.
 */
export function cardBreakdownText(c: CardAmounts, formatShekels: (agorot: number) => string = defaultShekels): string {
  return `דמי ועד ${formatShekels(c.netAgorot)} + עמלת סליקה ${formatShekels(c.feeAgorot)} = סה״כ ${formatShekels(c.grossAgorot)}`;
}

/** The card amounts of a ledger payment, or null for a non-card payment. */
export function cardAmountsOf(entry: { amountAgorot?: number; cardPayment?: { netAgorot?: number; feeAgorot: number; grossAgorot: number } }): CardAmounts | null {
  const c = entry.cardPayment;
  if (!c || !Number.isInteger(c.grossAgorot) || !Number.isInteger(c.feeAgorot)) return null;
  const netAgorot = Number.isInteger(c.netAgorot) ? (c.netAgorot as number) : Math.round(entry.amountAgorot || 0);
  return { netAgorot, feeAgorot: c.feeAgorot, grossAgorot: c.grossAgorot };
}

/** What the payer paid: gross for card payments, the ledger amount otherwise. */
export function paidByPayerAgorot(entry: { amountAgorot?: number; cardPayment?: { netAgorot?: number; feeAgorot: number; grossAgorot: number } }): number {
  return cardAmountsOf(entry)?.grossAgorot ?? Math.round(entry.amountAgorot || 0);
}
