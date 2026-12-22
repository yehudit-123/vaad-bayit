import {
  OwnerAccount,
  Apartment,
  RateRecord,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord,
  MonthStatus,
  ApartmentMonthStatus,
  AllocationResult,
  SplitUnitMonthBreakdown
} from '../types/index';
import { apartmentLabel } from './apartmentLabel';
import { apartmentMultiplierForMonth, splitMonthCharge } from './occupancy';
import { HISTORY_START_DATE, HISTORY_START_MONTH } from './historyStart';
import { evaluationEndMonth, paymentWindowOf } from './paymentWindow';

/**
 * Pure allocation and ledger engine with ZERO Firebase dependency.
 * Follows spec sections A3, A4, A5 strictly.
 * All monetary amounts are integer agorot (never floating point).
 */

export interface AllocationOptions {
  targetMonth?: string; // Current evaluation month (e.g. '2026-10')
  startMonth?: string; // History start month (default HISTORY_START_MONTH)
  endMonth?: string; // Max month to project into the future
  previousCoveredUntilMonth?: string | null;
}

// Helper: Month arithmetic (format YYYY-MM)
export function addMonths(monthStr: string, n: number): string {
  const [yearStr, monthNumStr] = monthStr.split('-');
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthNumStr, 10); // 1-12
  const totalMonths = year * 12 + (month - 1) + n;
  const newYear = Math.floor(totalMonths / 12);
  const newMonth = (totalMonths % 12) + 1;
  return `${newYear}-${String(newMonth).padStart(2, '0')}`;
}

export function compareMonths(m1: string, m2: string): number {
  return m1.localeCompare(m2);
}

export function getMonthsRange(start: string, end: string): string[] {
  if (compareMonths(start, end) > 0) return [];
  const list: string[] = [];
  let curr = start;
  while (compareMonths(curr, end) <= 0) {
    list.push(curr);
    curr = addMonths(curr, 1);
  }
  return list;
}

/**
 * Returns the effective rate in agorot for a given month.
 * Rates table has effectiveMonth (YYYY-MM). We take the latest rate where effectiveMonth <= month.
 */
export function getEffectiveRate(rates: RateRecord[], month: string): number {
  if (!rates || rates.length === 0) return 0;
  const applicable = rates
    .filter((r) => compareMonths(r.effectiveMonth, month) <= 0)
    .sort((a, b) => compareMonths(b.effectiveMonth, a.effectiveMonth));

  if (applicable.length > 0) {
    return applicable[0].amountAgorot;
  }
  // Fallback to earliest configured rate
  const sorted = [...rates].sort((a, b) => compareMonths(a.effectiveMonth, b.effectiveMonth));
  return sorted[0].amountAgorot;
}

/**
 * Monthly multiplier and per-unit charge of an apartment (SPEC A3). Thin wrapper over the shared
 * occupancy function (src/domain/occupancy.ts), kept for its existing callers.
 */
export function getSplitApartmentUnitBreakdown(
  apt: Apartment,
  month: string,
  baseRateAgorot: number,
  occupancyRecords?: OccupancyHistoryRecord[]
): { multiplier: number; unitBreakdown?: SplitUnitMonthBreakdown[] } {
  return splitMonthCharge(apt, month, baseRateAgorot, occupancyRecords);
}

/** Monthly multiplier of an apartment in a month (src/domain/occupancy.ts). */
export function getApartmentMultiplier(
  apt: Apartment,
  month: string,
  occupancyRecords?: OccupancyHistoryRecord[]
): number {
  return apartmentMultiplierForMonth(apt, month, occupancyRecords);
}

/**
 * Calculates the required monthly base charge in integer agorot.
 * Spec A3: "Half a rate is rounded up to a whole agora: ceil(rate / 2)."
 */
export function calculateBaseMonthlyCharge(rateAgorot: number, multiplier: number): number {
  if (multiplier === 1) {
    return rateAgorot;
  }
  if (multiplier === 2) {
    return rateAgorot * 2;
  }
  if (multiplier === 1.5) {
    return rateAgorot + Math.ceil(rateAgorot / 2);
  }
  // Generic multiplier: integer part + fraction rounded up
  const wholePart = Math.floor(multiplier);
  const fracPart = multiplier - wholePart;
  return rateAgorot * wholePart + Math.ceil(rateAgorot * fracPart);
}

/**
 * Checks whether a given month falls within the ownership period of an apartment for this owner account.
 * Spec A3/A4: "NOT_RELEVANT means strictly: before the ownership start date (or after ownership end date)."
 */
export function isMonthInOwnership(
  apartmentId: string,
  ownerAccountId: string,
  month: string,
  ownershipRecords?: OwnershipHistoryRecord[]
): boolean {
  if (!ownershipRecords || ownershipRecords.length === 0) {
    return true; // Default: assumed relevant
  }

  const records = ownershipRecords.filter(
    (r) => r.apartmentId === apartmentId && r.ownerAccountId === ownerAccountId
  );

  if (records.length === 0) {
    // If there are ownership records for this apartment but NONE for this ownerAccount,
    // this apartment was never owned by this account.
    const anyAptRecords = ownershipRecords.filter((r) => r.apartmentId === apartmentId);
    if (anyAptRecords.length > 0) {
      return false;
    }
    return true;
  }

  // Month starts on YYYY-MM-01 and ends on YYYY-MM-28+
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-31`;

  // Check if any ownership record overlaps this month
  for (const rec of records) {
    const recStart = typeof rec.startDate === 'string'
      ? rec.startDate.slice(0, 10)
      : (rec.startDate?.toDate ? rec.startDate.toDate().toISOString().slice(0, 10) : HISTORY_START_DATE);

    const recEnd = rec.endDate
      ? (typeof rec.endDate === 'string'
          ? rec.endDate.slice(0, 10)
          : (rec.endDate?.toDate ? rec.endDate.toDate().toISOString().slice(0, 10) : null))
      : null;

    // Check overlap: record started on or before monthEnd, and (no endDate or ended on or after monthStart)
    if (recStart <= monthEnd && (!recEnd || recEnd >= monthStart)) {
      return true;
    }
  }

  return false;
}

/**
 * Resolves the authoritative set of apartments associated with an owner account.
 * Includes apartments currently owned by this account, apartments with an ownership history
 * record for this account (so departing owners retain historical debt/statuses), and
 * falls back to ownerAccount.apartmentIds ONLY when the apartment has no other active owner.
 */
export function resolveApartmentsForOwner(
  ownerAccount: OwnerAccount,
  apartments: Apartment[],
  ownershipRecords?: OwnershipHistoryRecord[]
): Apartment[] {
  const historicalAptIds = new Set<string>();
  if (ownershipRecords && ownershipRecords.length > 0) {
    for (const r of ownershipRecords) {
      if (r.ownerAccountId === ownerAccount.id && r.apartmentId) {
        historicalAptIds.add(r.apartmentId);
      }
    }
  }

  const declaredIds = new Set(ownerAccount.apartmentIds || []);
  return apartments
    .filter((a) => {
      if (a.currentOwnerAccountId === ownerAccount.id) return true;
      if (historicalAptIds.has(a.id)) return true;
      if (declaredIds.has(a.id) && !a.currentOwnerAccountId) return true;
      return false;
    })
    .sort((a, b) => a.apartmentNumber - b.apartmentNumber);
}

/**
 * Pure Allocation Engine
 * Computes deterministic month statuses and balances per spec A4 and A5.
 */
export function computeAllocation(
  ownerAccount: OwnerAccount,
  apartments: Apartment[],
  rates: RateRecord[],
  ledgerEntries: LedgerEntry[],
  occupancyRecords?: OccupancyHistoryRecord[],
  ownershipRecords?: OwnershipHistoryRecord[],
  options?: AllocationOptions
): AllocationResult {
  const targetMonth = options?.targetMonth || '2026-10';
  const startMonth = options?.startMonth || HISTORY_START_MONTH;

  // 1. Identify owned apartments for this account using the canonical resolver
  const ownedApts = resolveApartmentsForOwner(ownerAccount, apartments, ownershipRecords);
  const ownedAptIds = new Set(ownedApts.map((a) => a.id));

  const isEntryForThisAccount = (entry: LedgerEntry): boolean => {
    if (entry.ownerAccountId) {
      return entry.ownerAccountId === ownerAccount.id;
    }
    return Boolean(entry.apartmentId && ownedAptIds.has(entry.apartmentId));
  };

  // 2. Find the maximum month we need to evaluate
  // Must include up to targetMonth, plus any future months with charge/adjustment entries
  let maxMonth = targetMonth;
  for (const entry of ledgerEntries) {
    if (!isEntryForThisAccount(entry)) continue;
    if (
      (entry.type === 'SPECIAL_CHARGE' || entry.type === 'CHARGE_ADJUSTMENT' || entry.type === 'MONTHLY_CHARGE') &&
      entry.effectiveMonth &&
      compareMonths(entry.effectiveMonth, maxMonth) > 0
    ) {
      maxMonth = entry.effectiveMonth;
    }
  }
  // Add at least 12 months into the future so prepaid credit can be projected cleanly
  if (options?.endMonth && compareMonths(options.endMonth, maxMonth) > 0) {
    maxMonth = options.endMonth;
  } else {
    maxMonth = addMonths(maxMonth, 12);
  }
  // Every month a screen can show (through the end of next year) gets an explicit status,
  // including CLOSED months beyond the 12-month payment window.
  const evalEnd = evaluationEndMonth(targetMonth);
  if (compareMonths(evalEnd, maxMonth) > 0) maxMonth = evalEnd;

  const allMonths = getMonthsRange(startMonth, maxMonth);

  // 3. Compute credit pool (confirmed payments minus refunds; cancelled payments contribute 0)
  // Spec A5: "Every payment goes into the account's pool (credit)."
  // EXPECTED and CANCELLED payments are NOT counted as paid!
  let creditPoolAgorot = 0;
  const activeExpectedPaymentMonths = new Set<string>();
  const confirmedPaymentIds = new Set<string>();

  for (const entry of ledgerEntries) {
    if (!isEntryForThisAccount(entry)) continue;
    if (entry.type === 'PAYMENT' && entry.id) {
      const st = entry.paymentStatus || entry.status;
      if (st === 'CONFIRMED' || !st) {
        confirmedPaymentIds.add(entry.id);
      }
    }
  }

  for (const entry of ledgerEntries) {
    if (!isEntryForThisAccount(entry)) continue;

    const st = entry.paymentStatus || entry.status;

    if (entry.type === 'PAYMENT') {
      if (st === 'CONFIRMED' || !st) {
        creditPoolAgorot += Math.abs(Math.round(entry.amountAgorot || 0));
      } else if (st === 'EXPECTED') {
        activeExpectedPaymentMonths.add(`${entry.apartmentId || 'all'}:${entry.effectiveMonth}`);
      }
      // If st === 'CANCELLED', contributes 0 to credit pool
    } else if (entry.type === 'PAYMENT_CANCELLATION') {
      // Server records PAYMENT_CANCELLATION with negative amountAgorot AND marks original PAYMENT as CANCELLED.
      // Only deduct here if the original PAYMENT is still counted as CONFIRMED in confirmedPaymentIds
      // (or in legacy fixtures with a positive deduction and no originalEntryId).
      if (entry.originalEntryId) {
        if (confirmedPaymentIds.has(entry.originalEntryId)) {
          creditPoolAgorot -= Math.abs(Math.round(entry.amountAgorot || 0));
        }
      } else if ((entry.amountAgorot || 0) > 0) {
        creditPoolAgorot -= Math.round(entry.amountAgorot);
      }
    } else if (entry.type === 'REFUND') {
      // Refunds always reduce the credit pool regardless of whether stored negative (server) or positive (fixtures)
      if (st !== 'CANCELLED') {
        creditPoolAgorot -= Math.abs(Math.round(entry.amountAgorot || 0));
      }
    }
  }

  // 4. Construct charge queue for all apartments across all months
  // Multi-apartment order (spec A5):
  // 1. Oldest month first across all apartments
  // 2. Within the same month, ascending apartment number
  // 3. Monthly charge before special charge / adjustments
  interface ChargeItem {
    apartmentId: string;
    apartmentNumber: number;
    month: string;
    type: 'BASE' | 'SPECIAL' | 'ADJUSTMENT';
    amountAgorot: number;
    multiplier: number;
    baseRateAgorot: number;
    specialChargesAgorot: number;
    adjustmentsAgorot: number;
    isOutsideOwnership: boolean;
    isSplit?: boolean;
    unitBreakdown?: SplitUnitMonthBreakdown[];
    entryId?: string;
  }

  const allCharges: ChargeItem[] = [];

  for (const month of allMonths) {
    for (const apt of ownedApts) {
      const inOwnership = isMonthInOwnership(apt.id, ownerAccount.id, month, ownershipRecords);

      if (!inOwnership) {
        // Record an empty/not-relevant charge item so month is tracked
        allCharges.push({
          apartmentId: apt.id,
          apartmentNumber: apt.apartmentNumber,
          month,
          type: 'BASE',
          amountAgorot: 0,
          multiplier: 1,
          baseRateAgorot: 0,
          specialChargesAgorot: 0,
          adjustmentsAgorot: 0,
          isOutsideOwnership: true,
          isSplit: Boolean(apt.isSplit)
        });
        continue;
      }

      const rate = getEffectiveRate(rates, month);
      const { multiplier: mult, unitBreakdown } = getSplitApartmentUnitBreakdown(
        apt,
        month,
        rate,
        occupancyRecords
      );
      const baseCharge = calculateBaseMonthlyCharge(rate, mult);

      // Collect special charges for this apartment & month
      const specialChargeEntries = ledgerEntries.filter(
        (e) =>
          isEntryForThisAccount(e) &&
          e.type === 'SPECIAL_CHARGE' &&
          e.effectiveMonth === month &&
          (e.apartmentId === apt.id || !e.apartmentId)
      );
      const specialChargesAgorot = specialChargeEntries.reduce((sum, e) => sum + e.amountAgorot, 0);

      // Collect charge adjustments for this apartment & month
      const adjustmentEntries = ledgerEntries.filter(
        (e) =>
          isEntryForThisAccount(e) &&
          e.type === 'CHARGE_ADJUSTMENT' &&
          e.effectiveMonth === month &&
          (e.apartmentId === apt.id || !e.apartmentId)
      );
      const adjustmentsAgorot = adjustmentEntries.reduce((sum, e) => sum + e.amountAgorot, 0);

      const totalRequired = baseCharge + specialChargesAgorot + adjustmentsAgorot;

      allCharges.push({
        apartmentId: apt.id,
        apartmentNumber: apt.apartmentNumber,
        month,
        type: 'BASE',
        amountAgorot: totalRequired,
        multiplier: mult,
        baseRateAgorot: rate,
        specialChargesAgorot,
        adjustmentsAgorot,
        isOutsideOwnership: false,
        isSplit: Boolean(unitBreakdown && unitBreakdown.length > 0),
        ...(unitBreakdown ? { unitBreakdown } : {})
      });
    }
  }

  // Sort queue by:
  // 1. month ascending
  // 2. apartmentNumber ascending
  allCharges.sort((a, b) => {
    const cmpMonth = compareMonths(a.month, b.month);
    if (cmpMonth !== 0) return cmpMonth;
    return a.apartmentNumber - b.apartmentNumber;
  });

  // 5. Allocation Step: Oldest open charge first
  let remainingCredit = creditPoolAgorot;
  let arrearsDebtAgorot = 0; // "בפיגור" — real arrears only
  let pendingStandingOrderDebtAgorot = 0; // "ממתין להוראת קבע" — months covered only by EXPECTED standing order
  let prepaidFutureAllocatedAgorot = 0; // allocated beyond the due window (OPEN / CLOSED months)
  let openForPaymentAgorot = 0; // unpaid in OPEN months
  let closedAllocatedAgorot = 0; // allocated to CLOSED months
  // An active standing order will pay next month: it is "ממתין להוראת קבע", not arrears.
  const hasActiveStandingOrder = Boolean(ownerAccount.standingOrder?.active);
  const aptStatusesMap: Record<string, ApartmentMonthStatus[]> = {};

  for (const apt of ownedApts) {
    aptStatusesMap[apt.id] = [];
  }

  for (const item of allCharges) {
    if (item.isOutsideOwnership) {
      aptStatusesMap[item.apartmentId].push({
        apartmentId: item.apartmentId,
        apartmentNumber: item.apartmentNumber,
        month: item.month,
        status: 'NOT_RELEVANT',
        requiredAmountAgorot: 0,
        allocatedAmountAgorot: 0,
        remainingDebtAgorot: 0,
        multiplier: item.multiplier,
        baseRateAgorot: 0,
        specialChargesAgorot: 0,
        adjustmentsAgorot: 0,
        isOutsideOwnership: true,
        hasExpectedPayment: false,
        ...(item.isSplit ? { isSplit: true } : {})
      });
      continue;
    }

    const required = item.amountAgorot;
    let allocated = 0;

    if (remainingCredit >= required) {
      allocated = required;
      remainingCredit -= required;
    } else if (remainingCredit > 0) {
      allocated = remainingCredit;
      remainingCredit = 0;
    } else {
      allocated = 0;
    }

    const remainingDebt = required - allocated;
    const isPastOrCurrent = compareMonths(item.month, targetMonth) <= 0;
    // SPEC A5 payment window (src/domain/paymentWindow.ts): DUE through next month, OPEN 2-12
    // months ahead, CLOSED beyond. Allocation itself is unchanged (oldest open charge first).
    const window = paymentWindowOf(item.month, targetMonth);

    const hasExpected =
      activeExpectedPaymentMonths.has(`${item.apartmentId}:${item.month}`) ||
      activeExpectedPaymentMonths.has(`all:${item.month}`);

    let status: MonthStatus;
    if (allocated >= required) {
      // Next month paid is "שולם"; "שולם מראש" only from two months ahead (SPEC A5).
      status = window === 'DUE' ? 'PAID' : 'PREPAID';
    } else if (window === 'OPEN') {
      status = 'OPEN';
    } else if (window === 'CLOSED') {
      status = 'CLOSED';
    } else if (allocated > 0) {
      status = 'PARTIAL';
    } else if (hasExpected || (hasActiveStandingOrder && !isPastOrCurrent)) {
      status = 'EXPECTED';
    } else {
      status = 'DEBT';
    }

    if (window === 'DUE') {
      if (remainingDebt > 0) {
        if (status === 'EXPECTED') {
          pendingStandingOrderDebtAgorot += remainingDebt;
        } else {
          arrearsDebtAgorot += remainingDebt;
        }
      }
    } else {
      prepaidFutureAllocatedAgorot += allocated;
      if (window === 'OPEN') openForPaymentAgorot += remainingDebt;
      else closedAllocatedAgorot += allocated;
    }

    aptStatusesMap[item.apartmentId].push({
      apartmentId: item.apartmentId,
      apartmentNumber: item.apartmentNumber,
      month: item.month,
      status,
      requiredAmountAgorot: required,
      allocatedAmountAgorot: allocated,
      remainingDebtAgorot: remainingDebt,
      multiplier: item.multiplier,
      baseRateAgorot: item.baseRateAgorot,
      specialChargesAgorot: item.specialChargesAgorot,
      adjustmentsAgorot: item.adjustmentsAgorot,
      isOutsideOwnership: false,
      hasExpectedPayment: hasExpected,
      ...(item.isSplit ? { isSplit: true } : {}),
      ...(item.unitBreakdown ? { unitBreakdown: item.unitBreakdown } : {})
    });
  }

  // 6. Compute coveredUntilMonth across the whole account
  // Covered until is the farthest consecutive month where ALL relevant apartments of the account are fully PAID or PREPAID.
  let coveredUntilMonth: string | null = null;

  for (const month of allMonths) {
    let allAptsCoveredForMonth = true;
    let anyAptRelevant = false;

    for (const apt of ownedApts) {
      const monthStatus = aptStatusesMap[apt.id].find((m) => m.month === month);
      if (!monthStatus || monthStatus.isOutsideOwnership) {
        continue;
      }
      anyAptRelevant = true;
      if (monthStatus.status !== 'PAID' && monthStatus.status !== 'PREPAID') {
        allAptsCoveredForMonth = false;
        break;
      }
    }

    if (anyAptRelevant && allAptsCoveredForMonth) {
      coveredUntilMonth = month;
    } else if (anyAptRelevant && !allAptsCoveredForMonth) {
      // First unpaid month breaks the coverage chain!
      break;
    }
  }

  // 7. Check if coverage was shortened compared to previous state
  const notificationEvents: AllocationResult['notificationEvents'] = [];
  if (
    options?.previousCoveredUntilMonth &&
    coveredUntilMonth &&
    compareMonths(coveredUntilMonth, options.previousCoveredUntilMonth) < 0
  ) {
    notificationEvents.push({
      type: 'coverage-shortened',
      ownerAccountId: ownerAccount.id,
      details: {
        previousCoveredUntilMonth: options.previousCoveredUntilMonth,
        newCoveredUntilMonth: coveredUntilMonth,
        reason: 'Rate increase, special charge or multiplier increase pulled credit from farthest prepaid months.'
      }
    });
  }

  // Total balance as of targetMonth: all credit above charges due through targetMonth
  // (future prepaid allocations + any unallocated surplus beyond endMonth) minus unpaid charges (arrears + expected).
  const totalUnpaidObligationsAgorot = arrearsDebtAgorot + pendingStandingOrderDebtAgorot;
  const totalBalanceAgorot = prepaidFutureAllocatedAgorot + remainingCredit - totalUnpaidObligationsAgorot;

  return {
    ownerAccountId: ownerAccount.id,
    totalBalanceAgorot,
    unallocatedCreditAgorot: remainingCredit,
    totalDebtAgorot: arrearsDebtAgorot,
    pendingStandingOrderDebtAgorot,
    openForPaymentAgorot,
    beyondOpenWindowCreditAgorot: closedAllocatedAgorot + remainingCredit,
    coveredUntilMonth,
    apartmentStatuses: aptStatusesMap,
    notificationEvents
  };
}
