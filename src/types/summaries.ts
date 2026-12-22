import type { ApartmentMonthStatus, EntranceId, LedgerEntry, MonthStatus, OccupancyHistoryRecord, SplitUnit } from './index';

export interface OwnerApartmentBreakdown {
  apartmentId: string;
  apartmentNumber: number;
  entrance: EntranceId;
  entranceNumber?: number;
  floor: number;
  isSplit: boolean;
  splitEffectiveMonth?: string | null;
  /** This month's multiplier, computed by src/domain/occupancy.ts when the summary is built. */
  currentMultiplier: number;
  units?: SplitUnit[];
  /** The apartment's occupancy records (split apartments only), so the owner portal reads the same source. */
  occupancyRecords?: OccupancyHistoryRecord[];
  isCurrentOwner?: boolean;
  debtAgorot: number; // Real arrears ("בפיגור") only
  pendingStandingOrderDebtAgorot?: number;
  coveredUntilMonth: string | null;
  currentMonthStatus: MonthStatus;
  nextMonthStatus: MonthStatus;
  currentMonthRequiredAgorot: number;
  currentMonthAllocatedAgorot: number;
}

export interface OwnerSummaryRecentPayment {
  id: string;
  date: string;
  effectiveMonth: string;
  apartmentId: string;
  amountAgorot: number;
  type: LedgerEntry['type'];
  paymentStatus?: LedgerEntry['paymentStatus'];
  paymentMethod?: LedgerEntry['paymentMethod'];
  paymentReference?: string;
  description?: string;
  cancellationReason?: string;
  receiptId?: string;
  receiptNumber?: string;
  receiptStatus?: 'VALID' | 'CANCELLED';
}

export interface OwnerAccountSummary {
  ownerAccountId: string;
  ownerName: string;
  apartmentIds: string[];
  apartmentNumbers: number[];
  /** Display labels ("א׳-1"), sorted by entrance then number. */
  apartmentLabels?: string[];
  isMultipleApartments: boolean;
  totalBalanceAgorot: number;
  totalDebtAgorot: number; // Real arrears ("בפיגור") only: unpaid months through NEXT month
  pendingStandingOrderDebtAgorot: number; // "ממתין להוראת קבע"
  openForPaymentAgorot?: number; // unpaid in OPEN months (2-12 months ahead): the most that can still be prepaid
  beyondOpenWindowCreditAgorot?: number; // credit beyond 12 months ahead (CLOSED months or unallocated)
  unallocatedCreditAgorot: number;
  sharedCreditBalanceAgorot: number;
  coveredUntilMonth: string | null;
  confirmedPaymentsNetAgorot: number;
  expectedPendingCount: number;
  expectedPendingAgorot: number;
  currentMonthCollectedAgorot: number;
  earliestOwnershipStartMonth: string;
  monthStatusesByYear: Record<string, Record<string, ApartmentMonthStatus[]>>;
  apartmentsBreakdown: OwnerApartmentBreakdown[];
  recentPayments: OwnerSummaryRecentPayment[];
  archived?: boolean;
  updatedAt: string;
}

export interface BuildingMonthStatusCounts {
  paid: number;
  partial: number;
  unpaid: number;
  expected: number;
  notRelevant: number;
}

export interface BuildingArrearsItem {
  ownerAccountId: string;
  ownerName: string;
  apartmentIds: string[];
  apartmentNumbers: number[];
  apartmentLabels?: string[];
  debtAgorot: number;
  coveredUntilMonth: string | null;
}

export interface BuildingSummaryDoc {
  id: 'main';
  currentMonth: string;
  nextMonth: string;
  committeeBalanceAgorot: number; // opening bank balance + net flows dated on/after its date
  openingBalanceAgorot?: number | null; // "יתרת פתיחה בבנק" (null until set by the admin)
  openingBalanceDate?: string; // YYYY-MM-DD
  preOpeningNetAgorot?: number; // net flows dated before the opening date (already inside the opening balance)
  ledgerNetAgorot: number;
  nonRefundExpensesTotalAgorot: number;
  totalDebtAgorot: number; // Real arrears ("בפיגור") only
  apartmentsWithDebtCount: number;
  pendingStandingOrderDebtAgorot: number; // "ממתין להוראת קבע"
  pendingStandingOrderApartmentsCount: number;
  totalApartments: number;
  totalUnits: number;
  totalOwners: number;
  currentMonthExpectedAgorot: number;
  currentMonthCollectedAgorot: number;
  currentMonthProgressPct: number;
  nextMonthExpectedAgorot: number;
  currentMonthCounts: BuildingMonthStatusCounts;
  nextMonthCounts: BuildingMonthStatusCounts;
  arrears: BuildingArrearsItem[];
  expectedPendingCount: number;
  expectedPendingAgorot: number;
  latestBankImport: {
    id: string;
    dateRangeStart: string;
    dateRangeEnd: string;
    closingBalanceAgorot: number | null; // null when the statement had no closing balance
    createdAt: string;
  } | null;
  updatedAt: string;
}

export interface SystemSetupStatusDoc {
  id: 'setup_status';
  initialized: boolean;
  buildingName: string;
  entrancesCount: number;
  apartmentsCount: number;
  unitsCount: number;
  ownersCount: number;
  ledgerEntriesCount?: number;
  summariesBuiltAt?: string;
  lastSeededAt?: string;
  seededAt?: string;
  seededBy?: string;
  updatedAt: string;
}
