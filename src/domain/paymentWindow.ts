import type { MonthStatus } from '../types';
import { addMonths, compareMonths } from './allocation';
import { HISTORY_START_YEAR } from './historyStart';

/**
 * Payment window (SPEC A5): the ONE place that decides, for a month, whether an unpaid charge is
 * debt, open for payment, or closed. Allocation uses it to assign month statuses and debt totals;
 * every screen, report, reminder, certificate and payment limit reads those stored results.
 *
 *   current month and NEXT month  -> DUE     unpaid = debt ("בפיגור", or "ממתין להוראת קבע")
 *   2 .. 12 months ahead          -> OPEN    unpaid = "פתוח לתשלום" (may be prepaid, not debt)
 *   13+ months ahead              -> CLOSED  unpaid = "סגור לתשלום" (cannot be paid)
 *   past months                   -> DUE
 */
export const DUE_MONTHS_AHEAD = 1; // every owner must be paid one month ahead
export const OPEN_MONTHS_AHEAD = 12; // payable in advance up to 12 months ahead

export type PaymentWindow = 'DUE' | 'OPEN' | 'CLOSED';

/** Last month counted as debt: the next month. */
export function lastDueMonth(currentMonth: string): string {
  return addMonths(currentMonth, DUE_MONTHS_AHEAD);
}

/** Last month that can be paid in advance: 12 months ahead. */
export function lastOpenMonth(currentMonth: string): string {
  return addMonths(currentMonth, OPEN_MONTHS_AHEAD);
}

export function paymentWindowOf(month: string, currentMonth: string): PaymentWindow {
  if (compareMonths(month, lastDueMonth(currentMonth)) <= 0) return 'DUE';
  if (compareMonths(month, lastOpenMonth(currentMonth)) <= 0) return 'OPEN';
  return 'CLOSED';
}

/** Statuses that are debt (arrears). EXPECTED is debt waiting for a standing order. */
export function isArrearsStatus(status: MonthStatus): boolean {
  return status === 'DEBT' || status === 'PARTIAL';
}

export function isDebtStatus(status: MonthStatus): boolean {
  return isArrearsStatus(status) || status === 'EXPECTED';
}

/**
 * Status of a fully paid month (SPEC A5): inside the due window (past, current and NEXT month)
 * it is "שולם" (PAID); "שולם מראש" (PREPAID) only from two months ahead onward (OPEN / CLOSED).
 */
export function coveredStatusFor(month: string, currentMonth: string): 'PAID' | 'PREPAID' {
  return paymentWindowOf(month, currentMonth) === 'DUE' ? 'PAID' : 'PREPAID';
}

export function isCoveredStatus(status: MonthStatus): boolean {
  return status === 'PAID' || status === 'PREPAID';
}

/**
 * Status of a month that has no allocation row (e.g. outside the evaluated range): the window
 * decides; inside the due window a missing row means nothing is owed there (not relevant).
 */
export function statusForMissingMonth(month: string, currentMonth: string): MonthStatus {
  const w = paymentWindowOf(month, currentMonth);
  return w === 'CLOSED' ? 'CLOSED' : w === 'OPEN' ? 'OPEN' : 'NOT_RELEVANT';
}

/** The furthest month the allocation evaluates: 12 months ahead and the whole of next year. */
export function evaluationEndMonth(currentMonth: string): string {
  const endOfNextYear = `${Number(currentMonth.slice(0, 4)) + 1}-12`;
  const open = lastOpenMonth(currentMonth);
  return compareMonths(endOfNextYear, open) > 0 ? endOfNextYear : open;
}

/** The current month (YYYY-MM) in Asia/Jerusalem (SPEC A1), for screens that pass "now". */
export function israelMonthOf(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit' }).formatToParts(now);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  return `${y}-${m}`;
}

/**
 * Years a month grid may show: from the history start year up to next year. Later years would be
 * entirely closed (nothing can be paid there yet), earlier ones have no history.
 */
export function viewableYearRange(currentMonth: string): { minYear: number; maxYear: number } {
  return { minYear: HISTORY_START_YEAR, maxYear: Number(currentMonth.slice(0, 4)) + 1 };
}

export function clampViewableYear(year: number, currentMonth: string): number {
  const { minYear, maxYear } = viewableYearRange(currentMonth);
  return Math.min(maxYear, Math.max(minYear, year));
}

/**
 * Status shown in a month grid cell: the stored allocation status when the summary has a row for
 * the month; otherwise the payment window decides (a summary computed earlier may end before a
 * month that is now viewable: such a month is open or closed, never "not relevant").
 */
export function gridMonthStatus(
  stored: { status: MonthStatus; isOutsideOwnership?: boolean } | null | undefined,
  month: string,
  currentMonth: string
): MonthStatus {
  if (stored) return stored.isOutsideOwnership ? 'NOT_RELEVANT' : stored.status;
  return statusForMissingMonth(month, currentMonth);
}
