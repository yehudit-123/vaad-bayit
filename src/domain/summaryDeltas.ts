import type { BuildingExpense, BuildingMonthStatusCounts, BuildingSummaryDoc, OwnerAccountSummary } from '../types';
import { bumpStatusCount, clampCounts, openingAdjustmentAgorot } from './summaryHelpers';

/**
 * O(1) incremental update to building_summary/main inside the exact same Firestore
 * transaction as an owner's ledger write — zero extra reads of other owners!
 */
export function applyOwnerSummaryDeltaToBuildingSummary(
  prevBuilding: BuildingSummaryDoc,
  prevOwner: OwnerAccountSummary | null,
  nextOwner: OwnerAccountSummary,
  nowIso = new Date().toISOString()
): BuildingSummaryDoc {
  const countPendingSoApts = (owner: OwnerAccountSummary | null): number => {
    if (!owner || !(owner.pendingStandingOrderDebtAgorot > 0)) return 0;
    const cnt = (owner.apartmentsBreakdown || []).filter(
      (a) => a.isCurrentOwner !== false && (a.pendingStandingOrderDebtAgorot || 0) > 0
    ).length;
    return cnt > 0 ? cnt : Math.max(1, owner.apartmentIds.length);
  };

  const prevNet = prevOwner?.confirmedPaymentsNetAgorot || 0;
  const prevDebt = prevOwner?.totalDebtAgorot || 0;
  const prevDebtApts = prevOwner && prevOwner.totalDebtAgorot > 0 ? Math.max(1, prevOwner.apartmentIds.length) : 0;
  const prevPendingSoDebt = prevOwner?.pendingStandingOrderDebtAgorot || 0;
  const prevPendingSoApts = countPendingSoApts(prevOwner);
  const prevCollected = prevOwner?.currentMonthCollectedAgorot || 0;
  const prevExpCount = prevOwner?.expectedPendingCount || 0;
  const prevExpAgorot = prevOwner?.expectedPendingAgorot || 0;

  const nextDebtApts = nextOwner.totalDebtAgorot > 0 ? Math.max(1, nextOwner.apartmentIds.length) : 0;
  const nextPendingSoDebt = nextOwner.pendingStandingOrderDebtAgorot || 0;
  const nextPendingSoApts = countPendingSoApts(nextOwner);

  const ledgerNetAgorot = prevBuilding.ledgerNetAgorot - prevNet + nextOwner.confirmedPaymentsNetAgorot;
  const committeeBalanceAgorot =
    ledgerNetAgorot - prevBuilding.nonRefundExpensesTotalAgorot + openingAdjustmentAgorot(prevBuilding);
  const totalDebtAgorot = Math.max(0, prevBuilding.totalDebtAgorot - prevDebt + nextOwner.totalDebtAgorot);
  const apartmentsWithDebtCount = Math.max(0, prevBuilding.apartmentsWithDebtCount - prevDebtApts + nextDebtApts);
  const pendingStandingOrderDebtAgorot = Math.max(
    0,
    (prevBuilding.pendingStandingOrderDebtAgorot || 0) - prevPendingSoDebt + nextPendingSoDebt
  );
  const pendingStandingOrderApartmentsCount = Math.max(
    0,
    (prevBuilding.pendingStandingOrderApartmentsCount || 0) - prevPendingSoApts + nextPendingSoApts
  );
  const currentMonthCollectedAgorot = Math.max(
    0,
    prevBuilding.currentMonthCollectedAgorot - prevCollected + nextOwner.currentMonthCollectedAgorot
  );
  const expectedPendingCount = Math.max(
    0,
    prevBuilding.expectedPendingCount - prevExpCount + nextOwner.expectedPendingCount
  );
  const expectedPendingAgorot = Math.max(
    0,
    prevBuilding.expectedPendingAgorot - prevExpAgorot + nextOwner.expectedPendingAgorot
  );

  const currentMonthCounts: BuildingMonthStatusCounts = { ...prevBuilding.currentMonthCounts };
  const nextMonthCounts: BuildingMonthStatusCounts = { ...prevBuilding.nextMonthCounts };

  if (prevOwner) {
    for (const apt of prevOwner.apartmentsBreakdown) {
      if (apt.isCurrentOwner === false) continue;
      bumpStatusCount(currentMonthCounts, apt.currentMonthStatus, -1);
      bumpStatusCount(nextMonthCounts, apt.nextMonthStatus, -1);
    }
  }
  for (const apt of nextOwner.apartmentsBreakdown) {
    if (apt.isCurrentOwner === false) continue;
    bumpStatusCount(currentMonthCounts, apt.currentMonthStatus, 1);
    bumpStatusCount(nextMonthCounts, apt.nextMonthStatus, 1);
  }

  const arrears = prevBuilding.arrears.filter((a) => a.ownerAccountId !== nextOwner.ownerAccountId);
  if (nextOwner.totalDebtAgorot > 0) {
    arrears.push({
      ownerAccountId: nextOwner.ownerAccountId,
      ownerName: nextOwner.ownerName,
      apartmentIds: nextOwner.apartmentIds,
      apartmentNumbers: nextOwner.apartmentNumbers,
      apartmentLabels: nextOwner.apartmentLabels,
      debtAgorot: nextOwner.totalDebtAgorot,
      coveredUntilMonth: nextOwner.coveredUntilMonth
    });
  }
  arrears.sort((a, b) => b.debtAgorot - a.debtAgorot);

  const currentMonthProgressPct =
    prevBuilding.currentMonthExpectedAgorot > 0
      ? Math.min(100, Math.round((currentMonthCollectedAgorot / prevBuilding.currentMonthExpectedAgorot) * 100))
      : 0;

  return {
    ...prevBuilding,
    committeeBalanceAgorot,
    ledgerNetAgorot,
    totalDebtAgorot,
    apartmentsWithDebtCount,
    pendingStandingOrderDebtAgorot,
    pendingStandingOrderApartmentsCount,
    currentMonthCollectedAgorot,
    currentMonthProgressPct,
    currentMonthCounts: clampCounts(currentMonthCounts),
    nextMonthCounts: clampCounts(nextMonthCounts),
    arrears,
    expectedPendingCount,
    expectedPendingAgorot,
    updatedAt: nowIso
  };
}

/**
 * O(1) update to building_summary/main when a non-refund expense is added, edited, or deleted.
 */
export function applyExpenseDeltaToBuildingSummary(
  prevBuilding: BuildingSummaryDoc,
  deltaNonRefundExpensesAgorot: number,
  nowIso = new Date().toISOString()
): BuildingSummaryDoc {
  const nonRefundExpensesTotalAgorot = Math.max(
    0,
    prevBuilding.nonRefundExpensesTotalAgorot + Math.round(deltaNonRefundExpensesAgorot)
  );
  return {
    ...prevBuilding,
    nonRefundExpensesTotalAgorot,
    committeeBalanceAgorot:
      prevBuilding.ledgerNetAgorot - nonRefundExpensesTotalAgorot + openingAdjustmentAgorot(prevBuilding),
    updatedAt: nowIso
  };
}
