import { addMonths } from '../../src/domain/allocation';
import { HISTORY_START_MONTH } from '../../src/domain/historyStart';
import { israelTodayIso } from './seedDates';
import { GARDEN_CLEANING_CATEGORY } from '../../src/domain/bankClassification';

/**
 * Demo expenses (pure, nothing written): realistic monthly expenses from the history start
 * (QA #19: no yearly summary rows, so the report charts show no misleading spike).
 * Every month: gardening and cleaning (one supplier, a fixed ₪2,000), public electricity and bank
 * fees; every January the
 * building insurance; a few repairs during the year. `todayIso` (YYYY-MM-DD, Asia/Jerusalem)
 * defaults to today; no expense is ever dated after it. Amounts in integer agorot.
 */
interface SeedExpense {
  id: string;
  month: string;
  date: string;
  amountAgorot: number;
  category: string;
  description: string;
  paymentMethod: 'BANK_TRANSFER' | 'STANDING_ORDER';
  isRecurring?: boolean;
  recurringExpenseId?: string;
  recordedFromBankImport: boolean;
  createdAt: string;
  createdByAdmin: string;
}

/** The building's gardening and cleaning supplier: one fixed monthly payment. */
export const SEED_GARDEN_CLEANING = {
  recurringExpenseId: 'rec_demo_garden_cleaning',
  title: 'גינון וניקיון חודשי',
  amountAgorot: 200000,
  dayOfMonth: 5
} as const;

const REPAIRS: Array<{ monthOfYear: number; amountAgorot: number; description: string }> = [
  { monthOfYear: 3, amountAgorot: 48000, description: 'תיקון נזילה בחדר המדרגות, כניסה א׳' },
  { monthOfYear: 6, amountAgorot: 78000, description: 'תיקון מנעול דלת כניסה ב׳ והחלפת תאורת חירום' },
  { monthOfYear: 9, amountAgorot: 36000, description: 'החלפת נורות וגופי תאורה בלובי' },
  { monthOfYear: 11, amountAgorot: 95000, description: 'איטום גג לקראת החורף, כניסה ג׳' }
];

export function getSeedExpenses(adminEmail: string, now: string, todayIso?: string): SeedExpense[] {
  const today = todayIso || israelTodayIso();
  const currentMonth = today.slice(0, 7);
  const out: SeedExpense[] = [];
  const base = { recordedFromBankImport: true, createdAt: now, createdByAdmin: adminEmail };

  for (let month = HISTORY_START_MONTH; month <= currentMonth; month = addMonths(month, 1)) {
    const year = Number(month.slice(0, 4));
    const monthOfYear = Number(month.slice(5, 7));
    const yearsIn = year - Number(HISTORY_START_MONTH.slice(0, 4)); // modest yearly price rise
    const key = month.replace('-', '');

    if (monthOfYear === 1) {
      out.push({ ...base, id: `exp_ins_${key}`, month, date: `${month}-08`, amountAgorot: 360000 + yearsIn * 15000, category: 'ביטוח', description: `ביטוח מבנה ורכוש משותף לשנת ${year}`, paymentMethod: 'BANK_TRANSFER' });
    }
    out.push({ ...base, id: `exp_gc_${key}`, month, date: `${month}-${String(SEED_GARDEN_CLEANING.dayOfMonth).padStart(2, '0')}`, amountAgorot: SEED_GARDEN_CLEANING.amountAgorot, category: GARDEN_CLEANING_CATEGORY, description: 'גינון וניקיון חדרי מדרגות — תשלום חודשי לספק', paymentMethod: 'BANK_TRANSFER', isRecurring: true, recurringExpenseId: SEED_GARDEN_CLEANING.recurringExpenseId });
    // Public electricity: higher in summer (air conditioning in the lobby) and in mid-winter.
    const seasonal = [7, 8].includes(monthOfYear) ? 9000 : [1, 2].includes(monthOfYear) ? 6000 : 0;
    out.push({ ...base, id: `exp_elec_${key}`, month, date: `${month}-18`, amountAgorot: 36000 + yearsIn * 1000 + seasonal + (monthOfYear % 3) * 1500, category: 'חשמל', description: 'חברת החשמל — חשמל ציבורי', paymentMethod: 'STANDING_ORDER' });
    out.push({ ...base, id: `exp_fee_${key}`, month, date: `${month}-28`, amountAgorot: 2500, category: 'עמלות בנק', description: 'עמלת ניהול חשבון', paymentMethod: 'STANDING_ORDER' });
    const repair = REPAIRS.find((r) => r.monthOfYear === monthOfYear);
    if (repair) {
      out.push({ ...base, id: `exp_repair_${key}`, month, date: `${month}-14`, amountAgorot: repair.amountAgorot + yearsIn * 2000, category: 'תיקונים ואחזקה', description: repair.description, paymentMethod: 'BANK_TRANSFER', recordedFromBankImport: false });
    }
  }

  // Never an expense dated after today.
  return out.filter((e) => e.date <= today);
}
