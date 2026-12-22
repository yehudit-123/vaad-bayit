import type { OwnerAccountSummary } from '../types';
import { OPEN_MONTHS_AHEAD } from './paymentWindow';

/**
 * Prepayment limit (SPEC A5): an owner may prepay at most 12 months ahead. The payment window
 * (src/domain/paymentWindow.ts) makes this exact: months up to next month are due, months 2-12
 * ahead are OPEN (payable in advance), later months are CLOSED. The allocation stores how much is
 * still unpaid in the OPEN months and how much credit already lies beyond them.
 * Card payments are capped at debt + open months; money that has already arrived (manual
 * payments, bank imports, standing orders) is always recorded, and the admin gets a warning when
 * any of it lies beyond the 12 months.
 */
export const MAX_PREPAID_MONTHS = OPEN_MONTHS_AHEAD;

type SummaryLike = Pick<
  OwnerAccountSummary,
  | 'totalBalanceAgorot'
  | 'totalDebtAgorot'
  | 'pendingStandingOrderDebtAgorot'
  | 'openForPaymentAgorot'
  | 'beyondOpenWindowCreditAgorot'
  | 'apartmentsBreakdown'
  | 'monthStatusesByYear'
>;

/**
 * The account's monthly charge in the given month: the base charge (rate x multiplier) of each
 * apartment the account currently owns, without special charges and adjustments.
 */
export function accountMonthlyChargeAgorot(summary: SummaryLike | null | undefined, month: string): number {
  if (!summary) return 0;
  let total = 0;
  for (const apt of summary.apartmentsBreakdown || []) {
    if (apt.isCurrentOwner === false) continue;
    const ms = summary.monthStatusesByYear?.[month.slice(0, 4)]?.[apt.apartmentId]?.find((s) => s.month === month);
    const base = ms
      ? (ms.requiredAmountAgorot || 0) - (ms.specialChargesAgorot || 0) - (ms.adjustmentsAgorot || 0)
      : apt.currentMonthRequiredAgorot || 0;
    total += Math.max(0, Math.round(base));
  }
  return total;
}

/** Credit beyond the due window (next month): open months already covered plus anything beyond. */
export function prepaidCreditAgorot(summary: SummaryLike | null | undefined): number {
  if (!summary) return 0;
  const credit = (summary.totalBalanceAgorot || 0) + (summary.totalDebtAgorot || 0) + (summary.pendingStandingOrderDebtAgorot || 0);
  return Math.max(0, Math.round(credit));
}

/** Everything still payable now: debt through next month (arrears + pending standing order) + the open months. */
export function payableNowAgorot(summary: SummaryLike | null | undefined): number {
  if (!summary) return 0;
  return Math.max(0, Math.round((summary.totalDebtAgorot || 0) + (summary.pendingStandingOrderDebtAgorot || 0) + (summary.openForPaymentAgorot || 0)));
}

/** Credit beyond 12 months ahead (only money that already arrived can get there). */
export function beyondLimitCreditAgorot(summary: SummaryLike | null | undefined): number {
  return Math.max(0, Math.round(summary?.beyondOpenWindowCreditAgorot || 0));
}

const shekels = (agorot: number) => `₪${(Math.round(agorot) / 100).toFixed(2)}`;

/** The admin's Hebrew warning when money that already arrived lies beyond 12 months ahead. */
export function prepaymentWarningText(ownerName: string, beyondCredit: number, monthlyCharge: number): string | null {
  if (beyondCredit <= 0) return null;
  const months = monthlyCharge > 0 ? ` (כ-${Math.max(1, Math.round(beyondCredit / monthlyCharge))} חודשים)` : '';
  return (
    `שימו לב: לחשבון "${ownerName}" יש עכשיו זכות של ${shekels(beyondCredit)}${months} מעבר ל-${MAX_PREPAID_MONTHS} החודשים שמותר לשלם מראש. ` +
    `התשלום נרשם כי הכסף כבר התקבל; מומלץ לבדוק עם הבעלים אם להחזיר את העודף.`
  );
}
