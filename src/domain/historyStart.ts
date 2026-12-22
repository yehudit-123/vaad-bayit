import { apartmentLabel } from './apartmentLabel';
/**
 * The first month of the system history (SPEC A3). This is the single place that defines it:
 * the import template and validation, the allocation default, the opening bank balance default
 * date, the demo seed and the year pickers all derive from it.
 */
export const HISTORY_START_MONTH = emulatorHistoryStartOverride() || '2026-01';

/**
 * Volume testing only (scripts/seed-volume.ts, npm run perf:reads): an earlier history start, so
 * the emulator can hold years of data. Honoured ONLY in development on the emulators: on the
 * server when FIRESTORE_EMULATOR_HOST is set and NODE_ENV is not production
 * (VAAD_HISTORY_START_OVERRIDE), in the browser only in a development build on the emulators
 * (VITE_HISTORY_START_OVERRIDE, passed on by server.ts). Never stored in the app's settings;
 * a production build and the live database always use 2026-01.
 */
function emulatorHistoryStartOverride(): string {
  let value = '';
  try {
    const env = (import.meta as any).env;
    if (env && env.DEV && env.VITE_DATA_MODE === 'emulators') value = String(env.VITE_HISTORY_START_OVERRIDE || '');
  } catch {
    /* not a Vite build */
  }
  if (!value && typeof process !== 'undefined' && process.env) {
    const p = process.env;
    if (p.FIRESTORE_EMULATOR_HOST && p.NODE_ENV !== 'production' && !p.VAAD_ALLOW_LIVE_DB) value = String(p.VAAD_HISTORY_START_OVERRIDE || '');
  }
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value < '2026-01' ? value : '';
}
export const HISTORY_START_DATE = `${HISTORY_START_MONTH}-01`;
export const HISTORY_START_YEAR = Number(HISTORY_START_MONTH.slice(0, 4));

const HEBREW_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

/** "ינואר 2026" */
export const HISTORY_START_LABEL = `${HEBREW_MONTHS[Number(HISTORY_START_MONTH.slice(5, 7)) - 1]} ${HISTORY_START_YEAR}`;

/** True when a YYYY-MM or YYYY-MM-DD value falls before the history start. */
export function isBeforeHistoryStart(value: string): boolean {
  return String(value).slice(0, 7) < HISTORY_START_MONTH;
}

/** Hebrew error for a date or month earlier than the history start. */
export function beforeHistoryStartMessage(fieldLabel: string, value: string): string {
  return `${fieldLabel} "${value}" קודם לתחילת היסטוריית המערכת (${HISTORY_START_LABEL}). ניתן לייבא נתונים מ-${HISTORY_START_MONTH} ואילך.`;
}

/** Years from the history start up to `toYear`, newest first (for year pickers). */
export function historyYears(toYear: number): number[] {
  const years: number[] = [];
  for (let y = toYear; y >= HISTORY_START_YEAR; y--) years.push(y);
  return years;
}

interface ImportDates {
  ownershipPeriods?: Array<{ apartmentNumber?: number; startDate?: string; endDate?: string | null }>;
  ratesHistory?: Array<{ effectiveMonth?: string }>;
  paymentsHistory?: Array<{ apartmentNumber?: number; effectiveMonth?: string; paymentDate?: string }>;
  specialCharges?: Array<{ name?: string; effectiveMonth?: string }>;
  splitOccupancy?: Array<{ apartmentNumber?: number; startDate?: string; endDate?: string | null }>;
}

/**
 * Server-side check of validated import data (the browser validation is not trusted):
 * returns one Hebrew message per value earlier than the history start.
 */
export function importDatesBeforeHistoryStart(data: ImportDates): string[] {
  const out: string[] = [];
  const check = (label: string, value: string | null | undefined) => {
    if (value && isBeforeHistoryStart(value)) out.push(beforeHistoryStartMessage(label, value));
  };
  for (const p of data.ownershipPeriods || []) {
    check(`תקופת בעלות בדירה ${apartmentLabel(p)}: תאריך התחלה`, p.startDate);
    check(`תקופת בעלות בדירה ${apartmentLabel(p)}: תאריך סיום`, p.endDate);
  }
  for (const r of data.ratesHistory || []) check('תעריף: חודש תחולה', r.effectiveMonth);
  for (const p of data.paymentsHistory || []) {
    check(`תשלום בדירה ${apartmentLabel(p)}: חודש תחולה`, p.effectiveMonth);
    check(`תשלום בדירה ${apartmentLabel(p)}: תאריך תשלום`, p.paymentDate);
  }
  for (const s of data.specialCharges || []) check(`חיוב מיוחד "${s.name}": חודש תחולה`, s.effectiveMonth);
  for (const s of data.splitOccupancy || []) {
    check(`תפוסה בדירה ${apartmentLabel(s)}: תאריך התחלה`, s.startDate);
    check(`תפוסה בדירה ${apartmentLabel(s)}: תאריך סיום`, s.endDate);
  }
  return out;
}
