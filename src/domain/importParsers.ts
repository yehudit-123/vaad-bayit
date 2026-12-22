/** Cell parsers and checks of the Excel import (src/domain/importValidation.ts). Pure functions. */

// Helpers for validation
export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function isValidMonthStr(monthStr: string): boolean {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthStr)) return false;
  const [year] = monthStr.split('-').map(Number);
  return year >= 2000 && year <= 2100;
}

export function isValidDateStr(dateStr: string): boolean {
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(dateStr)) return false;
  const parts = dateStr.split('-').map(Number);
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return (
    d.getFullYear() === parts[0] &&
    d.getMonth() === parts[1] - 1 &&
    d.getDate() === parts[2]
  );
}

export function normalizeDate(val: any): string | null {
  if (!val) return null;
  if (val instanceof Date) {
    const year = val.getFullYear();
    const month = String(val.getMonth() + 1).padStart(2, '0');
    const day = String(val.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const str = String(val).trim();
  // If DD/MM/YYYY
  const ddmmyyyy = str.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (ddmmyyyy) {
    const day = String(ddmmyyyy[1]).padStart(2, '0');
    const month = String(ddmmyyyy[2]).padStart(2, '0');
    const year = ddmmyyyy[3];
    return `${year}-${month}-${day}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str;
  }
  return null;
}

export function normalizeMonth(val: any): string | null {
  if (!val) return null;
  if (val instanceof Date) {
    const year = val.getFullYear();
    const month = String(val.getMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
  }
  const str = String(val).trim();
  const mmyyyy = str.match(/^(\d{1,2})[./-](\d{4})$/);
  if (mmyyyy) {
    return `${mmyyyy[2]}-${String(mmyyyy[1]).padStart(2, '0')}`;
  }
  if (/^\d{4}-\d{2}$/.test(str)) {
    return str;
  }
  return null;
}

export function parseShekelsToAgorot(val: any): number | null {
  if (val === undefined || val === null || val === '') return null;
  const num = typeof val === 'number' ? val : parseFloat(String(val).replace(/[^\d.-]/g, ''));
  if (isNaN(num)) return null;
  return Math.round(num * 100);
}

export function parseBooleanHebrew(val: any): boolean {
  if (typeof val === 'boolean') return val;
  const s = String(val || '').trim().toLowerCase();
  return s === 'כן' || s === 'true' || s === '1' || s === 'yes' || s === 'v';
}

export function parsePaymentMethod(val: any): 'BANK_TRANSFER' | 'STANDING_ORDER' | 'CREDIT_CARD' {
  const s = String(val || '').trim().toLowerCase();
  if (s.includes('הוראת קבע') || s.includes('standing') || s.includes('הו״ק') || s.includes('הוק')) return 'STANDING_ORDER';
  if (s.includes('אשראי') || s.includes('card') || s.includes('credit')) return 'CREDIT_CARD';
  return 'BANK_TRANSFER';
}

export function parseOccupancyStatus(val: any): 'OCCUPIED' | 'EMPTY' {
  const s = String(val || '').trim().toLowerCase();
  if (s.includes('ריק') || s.includes('empty') || s.includes('פנוי')) return 'EMPTY';
  return 'OCCUPIED';
}

// Check overlapping periods
export function doPeriodsOverlap(
  startA: string,
  endA: string | null | undefined,
  startB: string,
  endB: string | null | undefined
): boolean {
  const minEndA = endA || '9999-12-31';
  const minEndB = endB || '9999-12-31';
  return startA <= minEndB && startB <= minEndA;
}
