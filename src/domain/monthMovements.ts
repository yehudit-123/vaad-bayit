/**
 * The money movements of one calendar month, by date (calendar "פירוט תנועות החודש"):
 * confirmed owner payments dated in the month and building expenses of the month
 * (refunds are recorded as expenses too). Cancelled and expected (standing order not yet
 * arrived) payments are not movements. Amounts in integer agorot.
 */
import type { BuildingExpense, LedgerEntry } from '../types';

export interface MonthMovement {
  id: string;
  kind: 'PAYMENT' | 'EXPENSE';
  date: string; // YYYY-MM-DD
  amountAgorot: number; // always positive; kind gives the direction
  ownerAccountId?: string;
  apartmentId?: string;
  effectiveMonth?: string;
  paymentMethod?: string;
  description: string;
  category?: string;
}

export function isValidMonth(month: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
}

export function lastDayOfMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

export function buildMonthMovements(month: string, ledger: LedgerEntry[], expenses: BuildingExpense[]): MonthMovement[] {
  const out: MonthMovement[] = [];
  for (const e of ledger) {
    if (e.type !== 'PAYMENT') continue;
    const st = e.paymentStatus || e.status;
    if (st && st !== 'CONFIRMED') continue;
    const date = String(e.date || '').slice(0, 10);
    if (!date.startsWith(`${month}-`)) continue;
    out.push({
      id: e.id,
      kind: 'PAYMENT',
      date,
      amountAgorot: Math.abs(Math.round(e.amountAgorot || 0)),
      ownerAccountId: e.ownerAccountId,
      apartmentId: e.apartmentId,
      effectiveMonth: e.effectiveMonth,
      paymentMethod: e.paymentMethod,
      description: e.description || 'תשלום דמי ועד'
    });
  }
  for (const x of expenses) {
    const date = String(x.date || `${x.month}-01`).slice(0, 10);
    if (!date.startsWith(`${month}-`) && x.month !== month) continue;
    out.push({
      id: x.id,
      kind: 'EXPENSE',
      date: date.startsWith(`${month}-`) ? date : `${month}-01`,
      amountAgorot: Math.abs(Math.round(x.amountAgorot || 0)),
      ownerAccountId: x.relatedOwnerAccountId,
      paymentMethod: x.paymentMethod,
      description: x.description || x.category || 'הוצאה',
      category: x.category
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
}

/** Income and outflow per day of the month. */
export function movementTotalsByDay(movements: MonthMovement[]): Record<string, { incomeAgorot: number; expensesAgorot: number; count: number }> {
  const out: Record<string, { incomeAgorot: number; expensesAgorot: number; count: number }> = {};
  for (const m of movements) {
    const t = (out[m.date] ||= { incomeAgorot: 0, expensesAgorot: 0, count: 0 });
    if (m.kind === 'PAYMENT') t.incomeAgorot += m.amountAgorot;
    else t.expensesAgorot += m.amountAgorot;
    t.count += 1;
  }
  return out;
}
