import type {
  Apartment,
  OwnerAccount,
  RateRecord,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord
} from '../types';
import { computeAllocation } from './allocation';

export type CreditSettlementAction = 'TRANSFER_TO_REMAINING_APARTMENT' | 'REFUND' | 'NONE';

export interface OwnershipSettlementInput {
  apartment: Apartment;
  departingOwner: OwnerAccount | null;
  allApartments: Apartment[];
  rates: RateRecord[];
  ledgerEntries: LedgerEntry[];
  occupancyRecords: OccupancyHistoryRecord[];
  ownershipRecords: OwnershipHistoryRecord[];
  transitionDate: string; // YYYY-MM-DD
}

export interface OwnershipSettlementPreview {
  totalBalanceAgorot: number;
  openDebtAgorot: number; // Stays strictly on departing owner (Spec A4)
  creditAgorot: number; // Available to refund or transfer to remaining apartment
  apartmentDebtAgorot: number; // Open debt specifically on the sold apartment
  remainingApartments: Apartment[];
  isMultiApartmentOwner: boolean;
  defaultCreditAction: CreditSettlementAction;
  allowedCreditActions: CreditSettlementAction[];
  departingEndDate: string; // YYYY-MM-DD (day before transitionDate)
  newOwnerStartDate: string; // YYYY-MM-DD
}

/**
 * Computes the day before a YYYY-MM-DD date string (UTC-safe calendar arithmetic).
 */
export function getPreviousCalendarDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day - 1));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Pure deterministic settlement computation for Ownership Change (Spec A4 & A8).
 * - Open debt stays strictly on the departing owner.
 * - Credit is either refunded via bank transfer (REFUND ledger + building expense)
 *   or, for multi-apartment owners, transferred to their remaining apartment(s).
 */
export function computeOwnershipSettlementPreview(
  input: OwnershipSettlementInput
): OwnershipSettlementPreview {
  const {
    apartment,
    departingOwner,
    allApartments,
    rates,
    ledgerEntries,
    occupancyRecords,
    ownershipRecords,
    transitionDate
  } = input;

  const targetMonth = /^\d{4}-\d{2}/.test(transitionDate)
    ? transitionDate.slice(0, 7)
    : new Date().toISOString().slice(0, 7);

  const departingEndDate = getPreviousCalendarDate(transitionDate);

  if (!departingOwner) {
    return {
      totalBalanceAgorot: 0,
      openDebtAgorot: 0,
      creditAgorot: 0,
      apartmentDebtAgorot: 0,
      remainingApartments: [],
      isMultiApartmentOwner: false,
      defaultCreditAction: 'NONE',
      allowedCreditActions: ['NONE'],
      departingEndDate,
      newOwnerStartDate: transitionDate
    };
  }

  const ownerApts = allApartments.filter(
    (a) =>
      (departingOwner.apartmentIds || []).includes(a.id) ||
      a.currentOwnerAccountId === departingOwner.id
  );
  const remainingApartments = ownerApts.filter((a) => a.id !== apartment.id);
  const isMultiApartmentOwner = remainingApartments.length > 0;

  const settlementCutoffMonth = /^\d{4}-\d{2}/.test(departingEndDate)
    ? departingEndDate.slice(0, 7)
    : targetMonth;

  // Cap the departing owner's open ownership record for the sold apartment at departingEndDate
  // so future months after sale do not consume the departing owner's credit pool.
  const effectiveOwnershipRecords: OwnershipHistoryRecord[] = ownershipRecords.map((r) => {
    if (
      r.apartmentId === apartment.id &&
      r.ownerAccountId === departingOwner.id &&
      (!r.endDate || r.endDate > departingEndDate)
    ) {
      return { ...r, endDate: departingEndDate };
    }
    return r;
  });

  const ownerEntries = ledgerEntries.filter((e) => e.ownerAccountId === departingOwner.id);
  const alloc = computeAllocation(
    departingOwner,
    ownerApts,
    rates,
    ownerEntries,
    occupancyRecords,
    effectiveOwnershipRecords,
    { targetMonth: settlementCutoffMonth }
  );

  const aptMonths = alloc.apartmentStatuses[apartment.id] || [];
  const apartmentDebtAgorot = aptMonths
    .filter((m) => m.month <= settlementCutoffMonth)
    .reduce((sum, m) => sum + Math.max(0, Math.round(m.remainingDebtAgorot || 0)), 0);

  // Any credit allocated to months strictly after settlementCutoffMonth is prepaid credit
  // that has not yet accrued and is therefore available for refund or transfer.
  let prepaidAfterCutoffAgorot = 0;
  for (const monthsList of Object.values(alloc.apartmentStatuses)) {
    for (const m of monthsList) {
      if (m.month > settlementCutoffMonth && m.allocatedAmountAgorot > 0) {
        prepaidAfterCutoffAgorot += Math.round(m.allocatedAmountAgorot);
      }
    }
  }

  const openDebtAgorot = Math.max(0, Math.round(alloc.totalDebtAgorot));
  const creditAgorot = Math.max(
    0,
    Math.round(alloc.unallocatedCreditAgorot) + prepaidAfterCutoffAgorot
  );
  const totalBalanceAgorot = creditAgorot - openDebtAgorot;

  let allowedCreditActions: CreditSettlementAction[] = ['NONE'];
  let defaultCreditAction: CreditSettlementAction = 'NONE';

  if (creditAgorot > 0) {
    if (isMultiApartmentOwner) {
      allowedCreditActions = ['TRANSFER_TO_REMAINING_APARTMENT', 'REFUND'];
      defaultCreditAction = 'TRANSFER_TO_REMAINING_APARTMENT';
    } else {
      allowedCreditActions = ['REFUND'];
      defaultCreditAction = 'REFUND';
    }
  }

  return {
    totalBalanceAgorot,
    openDebtAgorot,
    creditAgorot,
    apartmentDebtAgorot,
    remainingApartments,
    isMultiApartmentOwner,
    defaultCreditAction,
    allowedCreditActions,
    departingEndDate,
    newOwnerStartDate: transitionDate
  };
}

/**
 * Pure helper for Dashboard Hero Dual-Balance Reconciliation.
 * Compares the last imported bank closing balance against the computed system balance.
 */
export function computeBankReconciliationDiff(
  systemBalanceAgorot: number,
  bankClosingBalanceAgorot: number | null | undefined
): {
  hasBankBalance: boolean;
  systemBalanceAgorot: number;
  bankClosingBalanceAgorot: number | null;
  differenceAgorot: number;
  isMatched: boolean;
} {
  const sys = Math.round(systemBalanceAgorot || 0);
  if (bankClosingBalanceAgorot === null || bankClosingBalanceAgorot === undefined) {
    return {
      hasBankBalance: false,
      systemBalanceAgorot: sys,
      bankClosingBalanceAgorot: null,
      differenceAgorot: 0,
      isMatched: true
    };
  }
  const bank = Math.round(bankClosingBalanceAgorot);
  const diff = sys - bank;
  return {
    hasBankBalance: true,
    systemBalanceAgorot: sys,
    bankClosingBalanceAgorot: bank,
    differenceAgorot: diff,
    isMatched: diff === 0
  };
}
