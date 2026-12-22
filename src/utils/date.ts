import { HDate } from '@hebcal/core';

export const TIMEZONE = 'Asia/Jerusalem';

/**
 * Returns Gregorian date string formatted for Israeli locale
 */
export function formatGregorianDate(date: Date | string | number | null | undefined): string {
  if (!date) return '';
  const d = typeof date === 'object' && 'toDate' in (date as any) ? (date as any).toDate() : new Date(date);
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('he-IL', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
}

/**
 * Returns Gregorian date with time
 */
export function formatGregorianDateTime(date: Date | string | number | null | undefined): string {
  if (!date) return '';
  const d = typeof date === 'object' && 'toDate' in (date as any) ? (date as any).toDate() : new Date(date);
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('he-IL', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(d);
}

/**
 * Returns Hebrew date string (e.g., "כ״א בתשרי תשפ״ז") using @hebcal/core
 */
export function formatHebrewDate(date: Date | string | number | null | undefined): string {
  if (!date) return '';
  try {
    const d = typeof date === 'object' && 'toDate' in (date as any) ? (date as any).toDate() : new Date(date);
    if (isNaN(d.getTime())) return '';
    const hdate = new HDate(d);
    return hdate.renderGematriya(true);
  } catch (e) {
    return '';
  }
}

/**
 * Combined Gregorian and Hebrew date for header displays
 */
export function getDualDateDisplay(date: Date = new Date()): { gregorian: string; hebrew: string } {
  return {
    gregorian: formatGregorianDate(date),
    hebrew: formatHebrewDate(date)
  };
}

/**
 * Format YYYY-MM into Hebrew month display, e.g. "אוגוסט 2026"
 */
export function formatMonthYearHebrew(monthStr: string): string {
  if (!monthStr || !monthStr.includes('-')) return monthStr;
  const [yearStr, mStr] = monthStr.split('-');
  const monthNum = parseInt(mStr, 10);
  const year = parseInt(yearStr, 10);
  const date = new Date(year, monthNum - 1, 1);
  return new Intl.DateTimeFormat('he-IL', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: 'long'
  }).format(date);
}

/**
 * Format covered until month into dual Gregorian & Hebrew date
 * e.g. "אוגוסט 2026 (אב תשפ״ו)"
 */
export function formatCoveredUntilDual(monthStr: string | null | undefined): { gregorian: string; hebrew: string } | null {
  if (!monthStr || !monthStr.includes('-')) return null;
  try {
    const [yearStr, mStr] = monthStr.split('-');
    const monthNum = parseInt(mStr, 10);
    const year = parseInt(yearStr, 10);
    const date = new Date(year, monthNum - 1, 15);
    const gregorian = new Intl.DateTimeFormat('he-IL', {
      timeZone: TIMEZONE,
      year: 'numeric',
      month: 'long'
    }).format(date);
    const hdate = new HDate(date);
    const hebrew = `${hdate.renderGematriya(true).split(' ').slice(1).join(' ')}`;
    return { gregorian, hebrew: hebrew || hdate.renderGematriya(true) };
  } catch (e) {
    return null;
  }
}

