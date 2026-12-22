/** Types of the Excel import validation (src/domain/importValidation.ts). */
import type { PhoneType } from '../types';

export interface ValidationIssue {
  sheet: string;
  rowNumber: number;
  field: string;
  message: string;
  value?: any;
  isBlocking: boolean;
}

export interface RawOwnerAccountRow {
  accountName?: any;
  apartmentNumbers?: any;
  authEmail1?: any;
  authFullName1?: any;
  authRelationship1?: any;
  authEmail2?: any;
  authFullName2?: any;
  authRelationship2?: any;
  phones?: any;
  /** "סמארטפון" / "טלפון כשר או קווי" */
  phoneType?: any;
  /** Older templates only (read as a fallback for phoneType). */
  preferredChannel?: any;
  /** Older templates only (read as a fallback for phoneType). */
  kosherPhone?: any;
  standingOrderActive?: any;
  standingOrderAmountShekels?: any;
  standingOrderDay?: any;
}

export interface RawOwnershipPeriodRow {
  apartmentNumber?: any;
  ownerName?: any;
  startDate?: any;
  endDate?: any;
  notes?: any;
}

export interface RawRateHistoryRow {
  effectiveMonth?: any;
  amountShekels?: any;
  reason?: any;
}

export interface RawPaymentHistoryRow {
  apartmentNumber?: any;
  ownerName?: any;
  effectiveMonth?: any;
  amountShekels?: any;
  paymentDate?: any;
  paymentMethod?: any;
  reference?: any;
  notes?: any;
}

export interface RawSpecialChargeRow {
  name?: any;
  effectiveMonth?: any;
  amountShekels?: any;
  reason?: any;
  targetApartments?: any;
}

export interface RawSplitOccupancyRow {
  apartmentNumber?: any;
  unitId?: any;
  unitName?: any;
  status?: any;
  startDate?: any;
  endDate?: any;
  notes?: any;
}

export interface RawImportSheets {
  ownerAccounts?: RawOwnerAccountRow[];
  ownershipPeriods?: RawOwnershipPeriodRow[];
  ratesHistory?: RawRateHistoryRow[];
  paymentsHistory?: RawPaymentHistoryRow[];
  specialCharges?: RawSpecialChargeRow[];
  splitOccupancy?: RawSplitOccupancyRow[];
}

export interface ValidatedOwnerAccount {
  name: string;
  apartmentNumbers: number[];
  authorizedUsers: Array<{ email: string; fullName: string; relationship: string }>;
  /** Display form ("050-0000001"); the first one gets the notifications. */
  phones: string[];
  phoneType: PhoneType;
  standingOrder?: {
    active: boolean;
    amountAgorot: number;
    dayOfMonth: number;
  };
}

export interface ValidatedOwnershipPeriod {
  apartmentNumber: number;
  ownerName: string;
  startDate: string; // YYYY-MM-DD
  endDate?: string | null; // YYYY-MM-DD
  notes?: string;
}

export interface ValidatedRateHistory {
  effectiveMonth: string; // YYYY-MM
  amountAgorot: number;
  reason: string;
}

export interface ValidatedPaymentHistory {
  apartmentNumber: number;
  ownerName?: string;
  effectiveMonth: string; // YYYY-MM
  amountAgorot: number;
  paymentDate: string; // YYYY-MM-DD
  paymentMethod: 'BANK_TRANSFER' | 'STANDING_ORDER' | 'CREDIT_CARD';
  reference: string;
  notes: string;
}

export interface ValidatedSpecialCharge {
  name: string;
  effectiveMonth: string; // YYYY-MM
  amountAgorotPerApartment: number;
  reason: string;
  targetApartments?: number[]; // empty = all
}

export interface ValidatedSplitOccupancy {
  apartmentNumber: number;
  unitId: string;
  unitName: string;
  status: 'OCCUPIED' | 'EMPTY';
  startDate: string; // YYYY-MM-DD
  endDate?: string | null; // YYYY-MM-DD
  notes?: string;
}

export interface ValidationReport {
  hasBlockingErrors: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  validCounts: {
    ownerAccounts: number;
    ownershipPeriods: number;
    ratesHistory: number;
    paymentsHistory: number;
    specialCharges: number;
    splitOccupancy: number;
    total: number;
  };
  validatedData: {
    ownerAccounts: ValidatedOwnerAccount[];
    ownershipPeriods: ValidatedOwnershipPeriod[];
    ratesHistory: ValidatedRateHistory[];
    paymentsHistory: ValidatedPaymentHistory[];
    specialCharges: ValidatedSpecialCharge[];
    splitOccupancy: ValidatedSplitOccupancy[];
  };
}
