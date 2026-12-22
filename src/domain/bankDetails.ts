/**
 * The committee's bank account (building settings): shown to owners under "איך משלמים" and on
 * the debt statement. Branch and account number are optional until the admin enters them.
 */
export interface BankDetails {
  bankName: string;
  bankBranch?: string;
  bankAccountNumber?: string;
  bankAccountName?: string;
}

export const DEFAULT_BANK_NAME = 'מזרחי-טפחות';

const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function bankDetailsFrom(data: any): BankDetails {
  const out: BankDetails = { bankName: clean(data?.bankName) || DEFAULT_BANK_NAME };
  if (clean(data?.bankBranch)) out.bankBranch = clean(data.bankBranch);
  if (clean(data?.bankAccountNumber)) out.bankAccountNumber = clean(data.bankAccountNumber);
  if (clean(data?.bankAccountName)) out.bankAccountName = clean(data.bankAccountName);
  return out;
}

/** A Hebrew error sentence, or null when the values are valid (empty = not set). */
export function validateBankDetails(d: { bankBranch?: string; bankAccountNumber?: string; bankAccountName?: string }): string | null {
  if (d.bankBranch && !/^\d{1,4}$/.test(d.bankBranch)) return 'מספר הסניף צריך להכיל עד 4 ספרות.';
  if (d.bankAccountNumber && !/^\d[\d-]{2,19}$/.test(d.bankAccountNumber)) return 'מספר החשבון צריך להכיל ספרות בלבד (מותר מקף), עד 20 תווים.';
  if (d.bankAccountName && d.bankAccountName.length > 80) return 'שם בעל החשבון ארוך מדי (עד 80 תווים).';
  return null;
}

/** One line for documents, e.g. "בנק מזרחי-טפחות, סניף 123, חשבון 456789". */
export function bankDetailsLine(d: BankDetails): string {
  return [`בנק ${d.bankName}`, d.bankBranch ? `סניף ${d.bankBranch}` : '', d.bankAccountNumber ? `חשבון ${d.bankAccountNumber}` : '']
    .filter(Boolean)
    .join(', ');
}
