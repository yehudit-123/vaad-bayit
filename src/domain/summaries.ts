import {
  computeAllocation,
  calculateBaseMonthlyCharge,
  getApartmentMultiplier,
  getEffectiveRate,
  addMonths,
  resolveApartmentsForOwner
} from './allocation';
import { apartmentLabel, compareApartments, sortApartments, resolveEntrance, resolveEntranceNumber } from './apartmentLabel';
import type {
  AllocationResult,
  Apartment,
  ApartmentMonthStatus,
  BuildingArrearsItem,
  BuildingExpense,
  BuildingMonthStatusCounts,
  BuildingSummaryDoc,
  LedgerEntry,
  MonthStatus,
  OccupancyHistoryRecord,
  OwnerAccount,
  OwnerAccountSummary,
  OwnerApartmentBreakdown,
  OwnerSummaryRecentPayment,
  OwnershipHistoryRecord,
  RateRecord
} from '../types';
import { HISTORY_START_MONTH } from './historyStart';
import { coveredStatusFor, isArrearsStatus } from './paymentWindow';
import { bumpStatusCount, clampCounts, emptyMonthStatusCounts, openingAdjustmentAgorot } from './summaryHelpers';

// Split for size; every name stays importable from this module.
export { emptyMonthStatusCounts, openingAdjustmentAgorot } from './summaryHelpers';
export { applyOwnerSummaryDeltaToBuildingSummary, applyExpenseDeltaToBuildingSummary } from './summaryDeltas';

/**
 * Combines per-apartment MonthStatus rows for a multi-apartment owner into a single
 * authoritative status for a given month, preserving all 6 MonthStatus states.
 */
export function combineOwnerMonthStatuses(
  statuses: ApartmentMonthStatus[],
  month: string,
  currentMonth: string
): MonthStatus {
  const relevant = statuses.filter(
    (s) => !s.isOutsideOwnership && s.status !== 'NOT_RELEVANT'
  );
  if (relevant.length === 0) return 'NOT_RELEVANT';

  const allPaid = relevant.every((s) => s.status === 'PAID' || s.status === 'PREPAID');
  if (allPaid) {
    return coveredStatusFor(month, currentMonth);
  }
  // Beyond the due window (same window for every apartment of the month): open or closed, never debt.
  if (relevant.some((s) => s.status === 'OPEN')) return 'OPEN';
  if (relevant.some((s) => s.status === 'CLOSED')) return 'CLOSED';

  const anyPaidOrPartial = relevant.some(
    (s) => s.status === 'PAID' || s.status === 'PREPAID' || s.status === 'PARTIAL'
  );
  if (anyPaidOrPartial) return 'PARTIAL';

  const anyExpected = relevant.some((s) => s.status === 'EXPECTED');
  const anyDebt = relevant.some((s) => s.status === 'DEBT');
  if (anyExpected && !anyDebt) return 'EXPECTED';

  return 'DEBT';
}

/**
 * Computes net confirmed cash contribution of an owner's ledger entries
 * (confirmed PAYMENT minus REFUND, ignoring CANCELLED and EXPECTED).
 */

export function computeConfirmedLedgerNetAgorot(entries: LedgerEntry[]): number {
  let net = 0;
  for (const e of entries) {
    const st = e.paymentStatus || e.status;
    if (st === 'CANCELLED' || st === 'EXPECTED') continue;
    if (e.type === 'PAYMENT') net += Math.abs(Math.round(e.amountAgorot || 0));
    else if (e.type === 'REFUND') net -= Math.abs(Math.round(e.amountAgorot || 0));
  }
  return net;
}

/**
 * Builds the precomputed OwnerAccountSummary document for a single owner account.
 * Includes full month statuses grouped by year, per-apartment breakdown, covered-until,
 * debt/balance, and last 15 recent payment/refund/cancellation items.
 */
export function buildOwnerAccountSummary(params: {
  owner: OwnerAccount;
  ownerApartments: Apartment[];
  rates: RateRecord[];
  ownerLedger: LedgerEntry[];
  occupancyRecords: OccupancyHistoryRecord[];
  ownershipRecords: OwnershipHistoryRecord[];
  currentMonth: string;
  nextMonth?: string;
  nowIso?: string;
}): OwnerAccountSummary {
  const {
    owner,
    ownerApartments,
    rates,
    ownerLedger,
    occupancyRecords,
    ownershipRecords,
    currentMonth
  } = params;
  const nextMonth = params.nextMonth || addMonths(currentMonth, 1);
  const nowIso = params.nowIso || new Date().toISOString();
  const currentYear = Number(currentMonth.slice(0, 4)) || new Date().getFullYear();
  const endMonth = `${Math.max(currentYear + 1, 2026)}-12`;

  const resolvedApartments = resolveApartmentsForOwner(owner, ownerApartments, ownershipRecords);

  const alloc = computeAllocation(
    owner,
    resolvedApartments,
    rates,
    ownerLedger,
    occupancyRecords,
    ownershipRecords,
    { targetMonth: currentMonth, startMonth: HISTORY_START_MONTH, endMonth }
  );

  const monthStatusesByYear: Record<string, Record<string, ApartmentMonthStatus[]>> = {};
  for (const [aptId, statuses] of Object.entries(alloc.apartmentStatuses)) {
    for (const ms of statuses) {
      const year = ms.month.slice(0, 4);
      if (!monthStatusesByYear[year]) monthStatusesByYear[year] = {};
      if (!monthStatusesByYear[year][aptId]) monthStatusesByYear[year][aptId] = [];
      monthStatusesByYear[year][aptId].push(ms);
    }
  }

  let currentMonthCollectedAgorot = 0;
  const apartmentsBreakdown: OwnerApartmentBreakdown[] = resolvedApartments
    .slice()
    .sort(compareApartments)
    .map((apt) => {
      const statuses = alloc.apartmentStatuses[apt.id] || [];
      const currMs = statuses.find((s) => s.month === currentMonth);
      const nextMs = statuses.find((s) => s.month === nextMonth);
      let aptDebt = 0;
      let aptPendingStandingOrderDebt = 0;
      let aptCovered: string | null = null;
      let coverageChainBroken = false;

      for (const s of statuses) {
        // Debt comes from the statuses (payment window: through next month), never from dates here.
        if (!s.isOutsideOwnership && s.remainingDebtAgorot > 0) {
          if (s.status === 'EXPECTED') {
            aptPendingStandingOrderDebt += s.remainingDebtAgorot;
          } else if (isArrearsStatus(s.status)) {
            aptDebt += s.remainingDebtAgorot;
          }
        }
        if (!coverageChainBroken && !s.isOutsideOwnership) {
          if (s.status === 'PAID' || s.status === 'PREPAID') {
            aptCovered = s.month;
          } else {
            coverageChainBroken = true;
          }
        }
      }
      if (currMs) {
        currentMonthCollectedAgorot += currMs.allocatedAmountAgorot;
      }

      const isCurrentOwner = !apt.currentOwnerAccountId || apt.currentOwnerAccountId === owner.id;

      return {
        apartmentId: apt.id,
        apartmentNumber: apt.apartmentNumber,
        entrance: resolveEntrance(apt),
        entranceNumber: resolveEntranceNumber(apt),
        floor: apt.floor,
        isSplit: Boolean(apt.isSplit),
        splitEffectiveMonth: apt.splitEffectiveMonth || null,
        currentMultiplier: getApartmentMultiplier(apt, currentMonth, occupancyRecords),
        units: (apt.units || undefined)?.map(({ currentOccupancyStatus: _legacy, ...u }) => u),
        occupancyRecords: apt.isSplit
          ? (occupancyRecords || []).filter((r) => r.apartmentId === apt.id)
          : undefined,
        isCurrentOwner,
        debtAgorot: aptDebt,
        pendingStandingOrderDebtAgorot: aptPendingStandingOrderDebt,
        coveredUntilMonth: aptCovered,
        currentMonthStatus: currMs?.status || 'DEBT',
        nextMonthStatus: nextMs?.status || 'DEBT',
        currentMonthRequiredAgorot: currMs?.requiredAmountAgorot || 0,
        currentMonthAllocatedAgorot: currMs?.allocatedAmountAgorot || 0
      };
    });

  let expectedPendingCount = 0;
  let expectedPendingAgorot = 0;
  for (const e of ownerLedger) {
    if (e.type === 'PAYMENT' && (e.paymentStatus === 'EXPECTED' || e.status === 'EXPECTED')) {
      expectedPendingCount++;
      expectedPendingAgorot += Math.abs(Math.round(e.amountAgorot || 0));
    }
  }

  let earliestOwnershipStartMonth = '2099-12';
  for (const r of ownershipRecords) {
    if (r.ownerAccountId !== owner.id) continue;
    const s = typeof r.startDate === 'string' ? r.startDate.substring(0, 7) : HISTORY_START_MONTH;
    if (s < earliestOwnershipStartMonth) earliestOwnershipStartMonth = s;
  }
  if (earliestOwnershipStartMonth === '2099-12') earliestOwnershipStartMonth = HISTORY_START_MONTH;

  const recentPayments: OwnerSummaryRecentPayment[] = ownerLedger
    .filter((e) => e.type === 'PAYMENT' || e.type === 'REFUND' || e.type === 'PAYMENT_CANCELLATION')
    .slice()
    .sort((a, b) => String(b.date || b.createdAt || '').localeCompare(String(a.date || a.createdAt || '')))
    .slice(0, 15)
    .map((e) => ({
      id: e.id,
      date: String(e.date || (typeof e.createdAt === 'string' ? e.createdAt.slice(0, 10) : '')),
      effectiveMonth: e.effectiveMonth || '',
      apartmentId: e.apartmentId || '',
      amountAgorot: Math.round(e.amountAgorot || 0),
      type: e.type,
      paymentStatus: e.paymentStatus,
      paymentMethod: e.paymentMethod,
      paymentReference: e.paymentReference,
      description: e.description,
      ...(e.cancellationReason ? { cancellationReason: e.cancellationReason } : {}),
      ...(e.receiptId ? { receiptId: e.receiptId } : {}),
      ...(e.receiptNumber ? { receiptNumber: e.receiptNumber } : {}),
      ...(e.receiptStatus ? { receiptStatus: e.receiptStatus } : {})
    }));

  const apartmentIds = resolvedApartments.map((a) => a.id);
  const apartmentNumbers = resolvedApartments.map((a) => a.apartmentNumber).sort((a, b) => a - b);
  const apartmentLabels = sortApartments(resolvedApartments).map((a) => apartmentLabel(a));

  return {
    ownerAccountId: owner.id,
    ownerName: owner.name,
    apartmentIds,
    apartmentNumbers,
    apartmentLabels,
    isMultipleApartments: apartmentIds.length > 1 || Boolean(owner.isMultipleApartments),
    totalBalanceAgorot: alloc.totalBalanceAgorot,
    totalDebtAgorot: alloc.totalDebtAgorot,
    pendingStandingOrderDebtAgorot: alloc.pendingStandingOrderDebtAgorot,
    openForPaymentAgorot: alloc.openForPaymentAgorot,
    beyondOpenWindowCreditAgorot: alloc.beyondOpenWindowCreditAgorot,
    unallocatedCreditAgorot: alloc.unallocatedCreditAgorot,
    sharedCreditBalanceAgorot: alloc.totalBalanceAgorot,
    coveredUntilMonth: alloc.coveredUntilMonth,
    confirmedPaymentsNetAgorot: computeConfirmedLedgerNetAgorot(ownerLedger),
    expectedPendingCount,
    expectedPendingAgorot,
    currentMonthCollectedAgorot,
    earliestOwnershipStartMonth,
    monthStatusesByYear,
    apartmentsBreakdown,
    recentPayments,
    archived: Boolean(owner.archived),
    updatedAt: nowIso
  };
}

/**
 * Reconstructs an AllocationResult directly from a precomputed OwnerAccountSummary
 * so existing UI components work with zero full-ledger reads.
 */
export function ownerSummaryToAllocationResult(
  summary: OwnerAccountSummary,
  yearFilter?: string
): AllocationResult {
  const apartmentStatuses: Record<string, ApartmentMonthStatus[]> = {};
  const years = yearFilter
    ? [yearFilter]
    : Object.keys(summary.monthStatusesByYear || {}).sort();

  for (const year of years) {
    const byApt = summary.monthStatusesByYear?.[year] || {};
    for (const [aptId, list] of Object.entries(byApt)) {
      if (!apartmentStatuses[aptId]) apartmentStatuses[aptId] = [];
      apartmentStatuses[aptId].push(...list);
    }
  }

  for (const aptId of Object.keys(apartmentStatuses)) {
    apartmentStatuses[aptId].sort((a, b) => a.month.localeCompare(b.month));
  }

  return {
    ownerAccountId: summary.ownerAccountId,
    totalBalanceAgorot: summary.totalBalanceAgorot,
    unallocatedCreditAgorot: summary.unallocatedCreditAgorot,
    totalDebtAgorot: summary.totalDebtAgorot,
    pendingStandingOrderDebtAgorot: summary.pendingStandingOrderDebtAgorot || 0,
    openForPaymentAgorot: summary.openForPaymentAgorot || 0,
    beyondOpenWindowCreditAgorot: summary.beyondOpenWindowCreditAgorot || 0,
    coveredUntilMonth: summary.coveredUntilMonth,
    apartmentStatuses,
    notificationEvents: []
  };
}

/**
 * Builds the single building_summary/main document from all owner summaries,
 * apartments, rates, occupancy, expenses, and latest bank import.
 */
export function buildBuildingSummary(params: {
  ownerSummaries: OwnerAccountSummary[];
  apartments: Apartment[];
  rates: RateRecord[];
  occupancyRecords: OccupancyHistoryRecord[];
  expenses: BuildingExpense[];
  latestBankImport: BuildingSummaryDoc['latestBankImport'];
  currentMonth: string;
  nextMonth?: string;
  nowIso?: string;
  opening?: { amountAgorot: number | null; date: string; preOpeningNetAgorot: number };
}): BuildingSummaryDoc {
  const {
    ownerSummaries,
    apartments,
    rates,
    occupancyRecords,
    expenses,
    latestBankImport,
    currentMonth
  } = params;
  const nextMonth = params.nextMonth || addMonths(currentMonth, 1);
  const nowIso = params.nowIso || new Date().toISOString();

  let currentMonthExpectedAgorot = 0;
  let nextMonthExpectedAgorot = 0;
  let totalUnits = 0;

  for (const apt of apartments) {
    totalUnits += apt.isSplit ? Math.max(2, apt.units?.length || 2) : 1;
    const currMult = getApartmentMultiplier(apt, currentMonth, occupancyRecords);
    currentMonthExpectedAgorot += calculateBaseMonthlyCharge(getEffectiveRate(rates, currentMonth), currMult);
    const nextMult = getApartmentMultiplier(apt, nextMonth, occupancyRecords);
    nextMonthExpectedAgorot += calculateBaseMonthlyCharge(getEffectiveRate(rates, nextMonth), nextMult);
  }

  let ledgerNetAgorot = 0;
  let totalDebtAgorot = 0; // Real arrears ("בפיגור") only
  let apartmentsWithDebtCount = 0;
  let pendingStandingOrderDebtAgorot = 0; // "ממתין להוראת קבע"
  let pendingStandingOrderApartmentsCount = 0;
  let currentMonthCollectedAgorot = 0;
  let expectedPendingCount = 0;
  let expectedPendingAgorot = 0;
  const currentMonthCounts = emptyMonthStatusCounts();
  const nextMonthCounts = emptyMonthStatusCounts();
  const arrears: BuildingArrearsItem[] = [];

  for (const s of ownerSummaries) {
    ledgerNetAgorot += s.confirmedPaymentsNetAgorot;
    currentMonthCollectedAgorot += s.currentMonthCollectedAgorot;
    expectedPendingCount += s.expectedPendingCount;
    expectedPendingAgorot += s.expectedPendingAgorot;

    if (s.totalDebtAgorot > 0) {
      totalDebtAgorot += s.totalDebtAgorot;
      apartmentsWithDebtCount += Math.max(1, s.apartmentIds.length);
      arrears.push({
        ownerAccountId: s.ownerAccountId,
        ownerName: s.ownerName,
        apartmentIds: s.apartmentIds,
        apartmentNumbers: s.apartmentNumbers,
        apartmentLabels: s.apartmentLabels,
        debtAgorot: s.totalDebtAgorot,
        coveredUntilMonth: s.coveredUntilMonth
      });
    }

    const ownerPendingSoDebt = s.pendingStandingOrderDebtAgorot || 0;
    if (ownerPendingSoDebt > 0) {
      pendingStandingOrderDebtAgorot += ownerPendingSoDebt;
      const pendingApts = s.apartmentsBreakdown.filter(
        (a) => a.isCurrentOwner !== false && (a.pendingStandingOrderDebtAgorot || 0) > 0
      ).length;
      pendingStandingOrderApartmentsCount += pendingApts > 0 ? pendingApts : Math.max(1, s.apartmentIds.length);
    }

    for (const apt of s.apartmentsBreakdown) {
      if (apt.isCurrentOwner === false) continue;
      bumpStatusCount(currentMonthCounts, apt.currentMonthStatus, 1);
      bumpStatusCount(nextMonthCounts, apt.nextMonthStatus, 1);
    }
  }

  arrears.sort((a, b) => b.debtAgorot - a.debtAgorot);

  const nonRefundExpensesTotalAgorot = expenses.reduce(
    (sum, exp) => (exp.relatedRefundEntryId ? sum : sum + Math.round(exp.amountAgorot || 0)),
    0
  );

  const openingFields = {
    openingBalanceAgorot: params.opening?.amountAgorot ?? null,
    openingBalanceDate: params.opening?.date,
    preOpeningNetAgorot: params.opening?.amountAgorot === null || params.opening?.amountAgorot === undefined
      ? 0
      : params.opening.preOpeningNetAgorot
  };
  const committeeBalanceAgorot = ledgerNetAgorot - nonRefundExpensesTotalAgorot + openingAdjustmentAgorot(openingFields);
  const currentMonthProgressPct =
    currentMonthExpectedAgorot > 0
      ? Math.min(100, Math.round((currentMonthCollectedAgorot / currentMonthExpectedAgorot) * 100))
      : 0;

  return {
    id: 'main',
    currentMonth,
    nextMonth,
    committeeBalanceAgorot,
    ...openingFields,
    ledgerNetAgorot,
    nonRefundExpensesTotalAgorot,
    totalDebtAgorot,
    apartmentsWithDebtCount,
    pendingStandingOrderDebtAgorot,
    pendingStandingOrderApartmentsCount,
    totalApartments: apartments.length,
    totalUnits,
    totalOwners: ownerSummaries.length,
    currentMonthExpectedAgorot,
    currentMonthCollectedAgorot,
    currentMonthProgressPct,
    nextMonthExpectedAgorot,
    currentMonthCounts: clampCounts(currentMonthCounts),
    nextMonthCounts: clampCounts(nextMonthCounts),
    arrears,
    expectedPendingCount,
    expectedPendingAgorot,
    latestBankImport,
    updatedAt: nowIso
  };
}
