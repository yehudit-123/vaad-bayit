import type { EntranceId, PaymentMethod } from './index';

// Stage 7: Receipts & Verified Documents (Spec Section A10)
export type VerifiedDocumentType = 'RECEIPT' | 'NO_DEBT_CERTIFICATE' | 'DEBT_STATEMENT';
/** Who issued a no-debt certificate or debt statement. */
export type DocumentIssuerRole = 'ADMIN' | 'OWNER';
export type VerifiedDocumentStatus = 'VALID' | 'CANCELLED';

export interface ReceiptBreakdownItem {
  month: string;
  apartmentLabel: string;
  calculationDetail: string;
  amountAgorot: number;
}

export interface ReceiptRecord {
  id: string;
  receiptNumber: string;
  sequenceNumber: number;
  year: number;
  paymentId: string;
  ownerAccountId: string;
  accountName: string;
  ownerEmail?: string;
  apartmentIds: string[];
  apartmentsSummary: string;
  amountAgorot: number;
  paymentDate: string; // YYYY-MM-DD
  issueDate: string; // YYYY-MM-DD
  paymentMethod?: PaymentMethod;
  paymentMethodLabel: string;
  paymentReference?: string;
  breakdownRows: ReceiptBreakdownItem[];
  /** Card payments: amountAgorot is the gross the payer paid; this holds dues (net) + fee = gross. */
  cardBreakdown?: { netAgorot: number; feeAgorot: number; grossAgorot: number };
  status: VerifiedDocumentStatus;
  verificationTokenId: string;
  verificationToken?: string;
  storagePath: string;
  fileName: string;
  cancelledAt?: string;
  cancellationReason?: string;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface NoDebtCertificateRecord {
  id: string;
  certificateNumber: string;
  sequenceNumber: number;
  year: number;
  apartmentId: string;
  apartmentNumber: number;
  entrance: EntranceId;
  entranceNumber?: number;
  /** "א׳-1" as on the issue date. */
  apartmentLabel?: string;
  floor: number;
  unitsLabel?: string;
  ownerAccountId: string;
  ownerName: string;
  ownerEmail?: string;
  asOfDate: string; // YYYY-MM-DD
  issueDate: string; // YYYY-MM-DD
  balanceAsOfDateAgorot: number;
  coveredUntilMonth?: string | null;
  lastPaymentSummary?: string;
  status: VerifiedDocumentStatus;
  verificationTokenId: string;
  verificationToken?: string;
  storagePath: string;
  fileName: string;
  /** Admin email when the admin issued it (kept for older certificates). */
  createdByAdmin?: string;
  /** Email of whoever issued it (admin or owner). */
  createdBy?: string;
  issuedByRole?: DocumentIssuerRole;
  createdAt: string;
  updatedAt: string;
}

/** One open month of an apartment on a debt statement (SPEC A5: months through next month). */
export interface DebtStatementRow {
  month: string; // YYYY-MM
  requiredAgorot: number;
  paidAgorot: number;
  remainingAgorot: number;
  /** Special charges included in this month's required amount. */
  specialChargesAgorot: number;
  status: 'ARREARS' | 'PENDING_STANDING_ORDER';
}

/** A numbered debt statement ("מסמך מצב חובות", DEBT-YYYY-NNNNN): open debts exist as of the date. */
export interface DebtStatementRecord {
  id: string;
  statementNumber: string;
  sequenceNumber: number;
  year: number;
  apartmentId: string;
  apartmentNumber: number;
  entrance: EntranceId;
  entranceNumber?: number;
  /** "א׳-1" as on the issue date. */
  apartmentLabel?: string;
  floor: number;
  unitsLabel?: string;
  ownerAccountId: string;
  ownerName: string;
  ownerEmail?: string;
  asOfDate: string; // YYYY-MM-DD
  issueDate: string; // YYYY-MM-DD
  totalDebtAgorot: number;
  rows: DebtStatementRow[];
  /** Payment instructions as they were on the issue date (the PDF is rebuilt from these). */
  bankName: string;
  onlinePaymentAvailable: boolean;
  status: VerifiedDocumentStatus;
  verificationTokenId: string;
  verificationToken?: string;
  storagePath: string;
  fileName: string;
  createdBy: string;
  issuedByRole: DocumentIssuerRole;
  createdAt: string;
  updatedAt: string;
}

export interface PublicVerificationResponse {
  status: 'VALID' | 'CANCELLED' | 'NOT_FOUND';
  documentType?: VerifiedDocumentType;
  documentTypeLabel?: string;
  documentNumber?: string;
  amountAgorot?: number | null;
  date?: string; // YYYY-MM-DD
  asOfDate?: string; // YYYY-MM-DD for certificates
  cancelledAt?: string;
}
