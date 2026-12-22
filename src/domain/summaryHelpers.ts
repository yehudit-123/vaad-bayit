import type { BuildingMonthStatusCounts, BuildingSummaryDoc, MonthStatus } from '../types';

/** Small helpers shared by the summary builders (summaries.ts) and the incremental updates (summaryDeltas.ts). */

export function emptyMonthStatusCounts(): BuildingMonthStatusCounts {
  return { paid: 0, partial: 0, unpaid: 0, expected: 0, notRelevant: 0 };
}

export function bumpStatusCount(counts: BuildingMonthStatusCounts, status: MonthStatus, delta: number) {
  if (status === 'PAID' || status === 'PREPAID') counts.paid += delta;
  else if (status === 'PARTIAL') counts.partial += delta;
  else if (status === 'EXPECTED') counts.expected += delta;
  else if (status === 'NOT_RELEVANT') counts.notRelevant += delta;
  else if (status === 'OPEN' || status === 'CLOSED') return; // not due yet: never counted as unpaid
  else counts.unpaid += delta;
}

export function clampCounts(counts: BuildingMonthStatusCounts): BuildingMonthStatusCounts {
  return {
    paid: Math.max(0, counts.paid),
    partial: Math.max(0, counts.partial),
    unpaid: Math.max(0, counts.unpaid),
    expected: Math.max(0, counts.expected),
    notRelevant: Math.max(0, counts.notRelevant)
  };
}

/**
 * Opening-balance adjustment of the committee balance (SPEC A8): + opening bank balance
 * - net flows dated before the opening date (they are already inside the opening balance).
 * Zero until the admin sets the opening balance.
 */
export function openingAdjustmentAgorot(b: Pick<BuildingSummaryDoc, 'openingBalanceAgorot' | 'preOpeningNetAgorot'>): number {
  if (b.openingBalanceAgorot === null || b.openingBalanceAgorot === undefined) return 0;
  return b.openingBalanceAgorot - (b.preOpeningNetAgorot || 0);
}
