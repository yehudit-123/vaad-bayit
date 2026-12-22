/**
 * Debt statement ("מסמך מצב חובות", DEBT-YYYY-NNNNN): the document an apartment gets instead of a
 * no-debt certificate when it has open debt. The debt and its months come from
 * evaluateNoDebtEligibility (one rule for both documents, SPEC A5: debt includes next month).
 */
import { formatPdfDate, formatPdfMonth, formatPdfShekels } from './hebrewBidi';
import type { DebtStatementRow } from '../types';
import { apartmentLabel, unitsLabel } from './apartmentLabel';

export const OWNER_DAILY_DOCUMENT_LIMIT = 5;

export const OWNER_DAILY_LIMIT_MESSAGE =
  'הגעת למגבלה היומית: ניתן להפיק עד 5 מסמכי מצב חוב ביום. אפשר להפיק מסמך נוסף מחר.';

export const DEBT_ROW_STATUS_LABELS: Record<DebtStatementRow['status'], string> = {
  ARREARS: 'בפיגור',
  PENDING_STANDING_ORDER: 'ממתין להוראת קבע'
};

export function formatDebtStatementNumber(sequenceNumber: number, year: number): string {
  const safeSeq = Math.max(1, Math.floor(sequenceNumber));
  return `DEBT-${year}-${String(safeSeq).padStart(5, '0')}`;
}

/** Month cell: the month name, plus the special charge it includes. */
export function debtRowMonthLabel(row: DebtStatementRow): string {
  const month = formatPdfMonth(row.month);
  return row.specialChargesAgorot > 0
    ? `${month} (כולל חיוב מיוחד ${formatPdfShekels(row.specialChargesAgorot)})`
    : month;
}

/** The fixed texts of the statement: they always say that open debts exist. */
export function debtStatementTexts(p: {
  asOfDateIso: string;
  apartmentNumber: number;
  entrance: string;
  entranceNumber?: number;
  apartmentLabel?: string;
  floor: number;
  unitsLabel?: string;
  ownerName: string;
  totalDebtAgorot: number;
  buildingName: string;
  bankName: string;
  onlinePaymentAvailable: boolean;
}) {
  const asOf = formatPdfDate(p.asOfDateIso);
  const total = formatPdfShekels(p.totalDebtAgorot);
  const label = p.apartmentLabel || apartmentLabel(p);
  return {
    badge: 'קיים חוב פתוח',
    declaration: `הננו מאשרים בזאת כי נכון לתאריך ${asOf} קיימים חובות פתוחים לוועד הבית בגין דירה ${label} (קומה ${p.floor}${p.unitsLabel ? ` · ${p.unitsLabel}` : ''}) בבעלות ${p.ownerName}, בסך כולל של ${total}. פירוט החודשים הפתוחים מופיע בטבלה שלהלן.`,
    notCertificate: `מסמך זה אינו אישור היעדר חובות. הוא מעיד כי נכון לתאריך ${asOf} קיימים חובות פתוחים לוועד הבית. חובות הכוללים את החודש הבא נחשבים חוב לפי כללי הוועד.`,
    bankTransfer: `העברה בנקאית לחשבון ${p.buildingName} בבנק ${p.bankName}. יש לציין בהעברה את מספר הדירה (דירה ${label}).`,
    onlinePayment: p.onlinePaymentAvailable ? 'ניתן לשלם גם בתשלום מקוון בכרטיס אשראי דרך פורטל הדיירים של ועד הבית.' : null
  };
}
