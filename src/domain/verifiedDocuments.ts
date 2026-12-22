import { computeAllocation, addMonths } from './allocation';
import { formatPdfShekels } from './hebrewBidi';
import type {
  Apartment,
  DebtStatementRecord,
  DebtStatementRow,
  LedgerEntry,
  NoDebtCertificateRecord,
  OccupancyHistoryRecord,
  OwnerAccount,
  OwnershipHistoryRecord,
  PaymentMethod,
  PublicVerificationResponse,
  RateRecord,
  ReceiptBreakdownItem,
  ReceiptRecord
} from '../types';
import { apartmentLabel, compareApartments, unitsLabel } from './apartmentLabel';
import { HISTORY_START_MONTH } from './historyStart';
import { isDebtStatus, lastDueMonth } from './paymentWindow';

export const RECEIPT_NON_TAX_NOTICE = 'קבלה זו אינה חשבונית מס';

export function formatReceiptNumber(sequenceNumber: number, year: number): string {
  const safeSeq = Math.max(1, Math.floor(sequenceNumber));
  return `REC-${year}-${String(safeSeq).padStart(5, '0')}`;
}

export function formatCertificateNumber(sequenceNumber: number, year: number): string {
  const safeSeq = Math.max(1, Math.floor(sequenceNumber));
  return `CERT-${year}-${String(safeSeq).padStart(5, '0')}`;
}

export function paymentMethodToHebrew(method?: PaymentMethod | string): string {
  switch (method) {
    case 'BANK_TRANSFER':
      return 'העברה בנקאית';
    case 'STANDING_ORDER':
      return 'הוראת קבע';
    case 'CREDIT_CARD':
      return 'כרטיס אשראי';
    default:
      return 'תשלום ועד בית';
  }
}

export function formatApartmentUnitsLabel(apt: Apartment): string {
  if (apt.isSplit && apt.units && apt.units.length > 0) {
    return `דירה ${apartmentLabel(apt)} (${unitsLabel(apt)})`;
  }
  return `דירה ${apartmentLabel(apt)}`;
}

export function formatApartmentsSummary(apartments: Apartment[]): string {
  if (!apartments || apartments.length === 0) return '—';
  const sorted = apartments.slice().sort(compareApartments);
  return sorted
    .map((apt) => {
      const base = formatApartmentUnitsLabel(apt);
      return `${base} · כניסה ${apt.entrance}`;
    })
    .join(' | ');
}

function entrySortKey(e: LedgerEntry): string {
  const d = String(e.date || (typeof e.createdAt === 'string' ? e.createdAt.slice(0, 10) : '') || e.effectiveMonth || '');
  return `${d}|${String(e.createdAt || '')}|${e.id}`;
}

function getEntryDateIso(e: LedgerEntry): string {
  if (e.date && /^\d{4}-\d{2}-\d{2}/.test(e.date)) return e.date.slice(0, 10);
  if (typeof e.createdAt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(e.createdAt)) {
    return e.createdAt.slice(0, 10);
  }
  if (e.effectiveMonth && /^\d{4}-\d{2}$/.test(e.effectiveMonth)) {
    return `${e.effectiveMonth}-01`;
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Computes the exact per-month, per-apartment breakdown covered by a specific confirmed payment
 * by comparing allocation before vs. after applying this payment (chronologically among confirmed entries).
 */
export function computePaymentMonthsBreakdown(params: {
  payment: LedgerEntry;
  owner: OwnerAccount;
  ownerApartments: Apartment[];
  rates: RateRecord[];
  ownerLedger: LedgerEntry[];
  occupancyRecords: OccupancyHistoryRecord[];
  ownershipRecords: OwnershipHistoryRecord[];
}): ReceiptBreakdownItem[] {
  const {
    payment,
    owner,
    ownerApartments,
    rates,
    ownerLedger,
    occupancyRecords,
    ownershipRecords
  } = params;

  const paymentAmount = Math.abs(Math.round(payment.amountAgorot || 0));
  const resolvedApts = ownerApartments.slice().sort(compareApartments);
  if (paymentAmount <= 0 || resolvedApts.length === 0) {
    return [
      {
        month: getEntryDateIso(payment).slice(0, 7),
        apartmentLabel: formatApartmentsSummary(resolvedApts),
        calculationDetail: payment.description || 'תשלום דמי ועד בית',
        amountAgorot: paymentAmount
      }
    ];
  }

  const targetKey = entrySortKey(payment);
  const paymentMonth = getEntryDateIso(payment).slice(0, 7);
  const currentYear = Math.max(Number(paymentMonth.slice(0, 4)) || new Date().getFullYear(), new Date().getFullYear());
  // Allow enough horizon for multi-year advance payments (e.g. 24 months ahead)
  const endMonth = addMonths(`${currentYear}-12`, 24);

  // Include all charges/adjustments + all confirmed payments/refunds chronologically up to (and excluding/including) this payment.
  // Skip PAYMENT_CANCELLATION entries since CANCELLED payments are already excluded here.
  const entriesBefore: LedgerEntry[] = [];
  const entriesAfter: LedgerEntry[] = [];

  for (const e of ownerLedger) {
    if (e.id === payment.id) {
      entriesAfter.push({ ...e, paymentStatus: 'CONFIRMED', status: 'CONFIRMED' });
      continue;
    }

    if (e.type === 'PAYMENT_CANCELLATION') continue;

    const st = e.paymentStatus || e.status;
    if (e.type === 'PAYMENT') {
      if (st !== 'CONFIRMED' && st !== undefined) continue;
      if (entrySortKey(e) < targetKey) {
        entriesBefore.push(e);
        entriesAfter.push(e);
      }
    } else if (e.type === 'REFUND') {
      if (st === 'CANCELLED') continue;
      if (entrySortKey(e) < targetKey) {
        entriesBefore.push(e);
        entriesAfter.push(e);
      }
    } else {
      // Charges & adjustments apply across the timeline
      entriesBefore.push(e);
      entriesAfter.push(e);
    }
  }

  // Ensure target payment is present in entriesAfter even if not yet persisted in ownerLedger array
  if (!entriesAfter.some((e) => e.id === payment.id)) {
    entriesAfter.push({ ...payment, paymentStatus: 'CONFIRMED', status: 'CONFIRMED' });
  }

  const allocBefore = computeAllocation(
    owner,
    resolvedApts,
    rates,
    entriesBefore,
    occupancyRecords,
    ownershipRecords,
    { targetMonth: paymentMonth, startMonth: HISTORY_START_MONTH, endMonth }
  );

  const allocAfter = computeAllocation(
    owner,
    resolvedApts,
    rates,
    entriesAfter,
    occupancyRecords,
    ownershipRecords,
    { targetMonth: paymentMonth, startMonth: HISTORY_START_MONTH, endMonth }
  );

  const aptById = new Map(ownerApartments.map((a) => [a.id, a]));
  const rows: ReceiptBreakdownItem[] = [];
  let sumAllocated = 0;

  const sortedAptIds = ownerApartments
    .slice()
    .sort(compareApartments)
    .map((a) => a.id);

  // Collect all month diffs grouped chronologically by month, then apartment
  const diffEntries: Array<{
    month: string;
    aptNumber: number;
    row: ReceiptBreakdownItem;
  }> = [];

  for (const aptId of sortedAptIds) {
    const apt = aptById.get(aptId);
    if (!apt) continue;
    const beforeList = allocBefore.apartmentStatuses[aptId] || [];
    const afterList = allocAfter.apartmentStatuses[aptId] || [];
    const beforeByMonth = new Map(beforeList.map((m) => [m.month, m]));

    for (const afterMs of afterList) {
      const beforeMs = beforeByMonth.get(afterMs.month);
      const beforeAlloc = beforeMs ? beforeMs.allocatedAmountAgorot : 0;
      const delta = afterMs.allocatedAmountAgorot - beforeAlloc;
      if (delta <= 0) continue;

      sumAllocated += delta;
      const multStr =
        afterMs.multiplier !== 1 ? `מכפיל ×${afterMs.multiplier}` : 'מכפיל ×1';
      const specialNote =
        afterMs.specialChargesAgorot > 0
          ? ` + חיוב מיוחד ${formatPdfShekels(afterMs.specialChargesAgorot)}`
          : '';
      const partialNote =
        delta < afterMs.requiredAmountAgorot
          ? afterMs.remainingDebtAgorot === 0
            ? ' (השלמת יתרה)'
            : ' (תשלום חלקי)'
          : '';

      diffEntries.push({
        month: afterMs.month,
        aptNumber: apt.apartmentNumber,
        row: {
          month: afterMs.month,
          apartmentLabel: formatApartmentUnitsLabel(apt),
          calculationDetail: `${multStr} · תעריף ${formatPdfShekels(afterMs.baseRateAgorot)}${specialNote}${partialNote}`,
          amountAgorot: delta
        }
      });
    }
  }

  diffEntries.sort((a, b) => {
    const cmp = a.month.localeCompare(b.month);
    return cmp !== 0 ? cmp : a.aptNumber - b.aptNumber;
  });

  for (const item of diffEntries) {
    rows.push(item.row);
  }

  const remainder = paymentAmount - sumAllocated;
  if (remainder > 0) {
    rows.push({
      month: 'יתרת זכות לחודשים עתידיים',
      apartmentLabel:
        ownerApartments.length === 1
          ? formatApartmentUnitsLabel(ownerApartments[0])
          : `חשבון משותף (${ownerApartments.map((a) => `דירה ${apartmentLabel(a)}`).join(', ')})`,
      calculationDetail: 'זיכוי צבור בחשבון הבעלים לחודשים הבאים',
      amountAgorot: remainder
    });
  }

  if (rows.length === 0) {
    rows.push({
      month: paymentMonth,
      apartmentLabel: formatApartmentsSummary(ownerApartments),
      calculationDetail: payment.description || 'תשלום דמי ועד בית',
      amountAgorot: paymentAmount
    });
  }

  return rows;
}

export interface NoDebtEligibilityResult {
  eligible: boolean;
  asOfDateIso: string;
  asOfMonth: string;
  apartmentDebtAgorot: number;
  accountTotalDebtAgorot: number;
  accountBalanceAgorot: number;
  coveredUntilMonth: string | null;
  lastPaymentSummary?: string;
  reason?: string;
  /** The apartment's open months (the debt above, month by month): the rows of a debt statement. */
  debtMonths: DebtStatementRow[];
}

/**
 * Evaluates whether a specific apartment has ZERO debt as of a chosen date (YYYY-MM-DD).
 * Strictly filters payments/refunds/charges to dates <= asOfDateIso and months <= asOfMonth.
 */
export function evaluateNoDebtEligibility(params: {
  apartment: Apartment;
  owner: OwnerAccount;
  ownerApartments: Apartment[];
  rates: RateRecord[];
  ownerLedger: LedgerEntry[];
  occupancyRecords: OccupancyHistoryRecord[];
  ownershipRecords: OwnershipHistoryRecord[];
  asOfDateIso: string;
}): NoDebtEligibilityResult {
  const {
    apartment,
    owner,
    ownerApartments,
    rates,
    ownerLedger,
    occupancyRecords,
    ownershipRecords,
    asOfDateIso
  } = params;

  const asOfMonth = asOfDateIso.slice(0, 7);
  const asOfYear = Number(asOfMonth.slice(0, 4)) || new Date().getFullYear();
  const endMonth = `${Math.max(asOfYear + 2, 2027)}-12`;

  // Only include payments/refunds dated on or before asOfDateIso, and charges/adjustments up to asOfMonth
  const ledgerAsOf = ownerLedger.filter((e) => {
    const st = e.paymentStatus || e.status;
    if (st === 'CANCELLED') return false;
    if (e.type === 'PAYMENT' || e.type === 'REFUND') {
      if (st === 'EXPECTED') return false;
      return getEntryDateIso(e) <= asOfDateIso;
    }
    // Charges through the due window (next month) count; later months are not debt.
    return (e.effectiveMonth || HISTORY_START_MONTH) <= lastDueMonth(asOfMonth);
  });

  const alloc = computeAllocation(
    owner,
    ownerApartments,
    rates,
    ledgerAsOf,
    occupancyRecords,
    ownershipRecords,
    { targetMonth: asOfMonth, startMonth: HISTORY_START_MONTH, endMonth }
  );

  const aptStatuses = alloc.apartmentStatuses[apartment.id] || [];
  let apartmentDebtAgorot = 0;
  let coveredUntilMonth: string | null = null;
  const debtMonths: DebtStatementRow[] = [];

  for (const ms of aptStatuses) {
    // SPEC A5 payment window: debt = unpaid months through NEXT month (arrears or pending
    // standing order). OPEN / CLOSED future months never block a no-debt certificate.
    if (!ms.isOutsideOwnership && isDebtStatus(ms.status) && ms.remainingDebtAgorot > 0) {
      apartmentDebtAgorot += ms.remainingDebtAgorot;
      debtMonths.push({
        month: ms.month,
        requiredAgorot: ms.requiredAmountAgorot,
        paidAgorot: ms.allocatedAmountAgorot,
        remainingAgorot: ms.remainingDebtAgorot,
        specialChargesAgorot: ms.specialChargesAgorot || 0,
        status: ms.status === 'EXPECTED' ? 'PENDING_STANDING_ORDER' : 'ARREARS'
      });
    }
    if (ms.status === 'PAID' || ms.status === 'PREPAID') {
      if (!coveredUntilMonth || ms.month > coveredUntilMonth) {
        coveredUntilMonth = ms.month;
      }
    }
  }

  // Last confirmed payment on or before asOfDateIso
  const confirmedPayments = ledgerAsOf
    .filter((e) => e.type === 'PAYMENT' && (e.paymentStatus === 'CONFIRMED' || e.status === 'CONFIRMED'))
    .sort((a, b) => getEntryDateIso(b).localeCompare(getEntryDateIso(a)));

  let lastPaymentSummary: string | undefined;
  if (confirmedPayments.length > 0) {
    const lp = confirmedPayments[0];
    const d = getEntryDateIso(lp);
    const parts = d.split('-');
    const dateFmt = parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : d;
    lastPaymentSummary = `${formatPdfShekels(lp.amountAgorot)} בתאריך ${dateFmt}`;
  }

  const eligible = apartmentDebtAgorot === 0;
  return {
    eligible,
    asOfDateIso,
    asOfMonth,
    apartmentDebtAgorot,
    accountTotalDebtAgorot: alloc.totalDebtAgorot,
    accountBalanceAgorot: alloc.totalBalanceAgorot,
    coveredUntilMonth,
    lastPaymentSummary,
    debtMonths: debtMonths.sort((a, b) => a.month.localeCompare(b.month)),
    reason: eligible
      ? undefined
      : `לא ניתן להפיק אישור היעדר חובות: לדירה ${apartmentLabel(apartment)} קיים חוב פתוח בסך ${formatPdfShekels(apartmentDebtAgorot)} נכון לתאריך ${asOfDateIso}.`
  };
}

/**
 * Produces a strictly PII-free payload for the public /verify/:token endpoint.
 * NEVER includes owner names, emails, phone numbers, IDs, or apartment numbers.
 */
export function buildPublicVerificationPayload(
  record:
    | ({ kind: 'RECEIPT' } & Pick<
        ReceiptRecord,
        'status' | 'receiptNumber' | 'amountAgorot' | 'paymentDate' | 'issueDate' | 'cancelledAt'
      >)
    | ({ kind: 'NO_DEBT_CERTIFICATE' } & Pick<
        NoDebtCertificateRecord,
        'status' | 'certificateNumber' | 'balanceAsOfDateAgorot' | 'asOfDate' | 'issueDate'
      >)
    | ({ kind: 'DEBT_STATEMENT' } & Pick<
        DebtStatementRecord,
        'status' | 'statementNumber' | 'totalDebtAgorot' | 'asOfDate' | 'issueDate'
      >)
    | null
): PublicVerificationResponse {
  if (!record) {
    return { status: 'NOT_FOUND' };
  }

  if (record.kind === 'RECEIPT') {
    return {
      status: record.status === 'CANCELLED' ? 'CANCELLED' : 'VALID',
      documentType: 'RECEIPT',
      documentTypeLabel: 'קבלה על תשלום דמי ועד בית',
      documentNumber: record.receiptNumber,
      amountAgorot: Math.round(record.amountAgorot || 0),
      date: record.paymentDate || record.issueDate,
      ...(record.status === 'CANCELLED' && record.cancelledAt
        ? { cancelledAt: record.cancelledAt }
        : {})
    };
  }

  if (record.kind === 'DEBT_STATEMENT') {
    // Same level of detail as a certificate: type, number, amount, issue date and as-of date.
    return {
      status: record.status === 'CANCELLED' ? 'CANCELLED' : 'VALID',
      documentType: 'DEBT_STATEMENT',
      documentTypeLabel: 'מסמך מצב חובות',
      documentNumber: record.statementNumber,
      amountAgorot: Math.round(record.totalDebtAgorot || 0),
      date: record.issueDate,
      asOfDate: record.asOfDate
    };
  }

  return {
    status: record.status === 'CANCELLED' ? 'CANCELLED' : 'VALID',
    documentType: 'NO_DEBT_CERTIFICATE',
    documentTypeLabel: 'אישור היעדר חובות',
    documentNumber: record.certificateNumber,
    amountAgorot: Math.round(record.balanceAsOfDateAgorot || 0),
    date: record.issueDate,
    asOfDate: record.asOfDate
  };
}
