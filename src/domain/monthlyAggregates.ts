/**
 * Monthly report aggregates (Stage 9, SPEC A11) — pure, deterministic, integer agorot only.
 *
 * One document per calendar month (`report_months/{YYYY-MM}`) holds everything the reports
 * need, so no report scans the ledger. Every ledger or expense write applies
 * contribution(after) - contribution(before) in the same Firestore transaction; a full
 * rebuild sums the contributions of all entries, so both paths agree by construction.
 *
 * Accounting basis (cash): a confirmed payment is income in the month of its payment date;
 * a cancelled payment (status CANCELLED) and an EXPECTED standing order contribute nothing;
 * a refund (ledger REFUND entry) reduces the cash of its month; non-refund expenses are
 * expenses of their month. Expense documents created for a refund are ignored here because
 * the REFUND ledger entry already counts. This is exactly the rule of building_summary:
 * balance = confirmed payments - refunds - non-refund expenses.
 * Charges (monthly, special, adjustments) are recorded per apartment in their effective
 * month (accrual information for the reports, not cash).
 */
import type { BuildingExpense, LedgerEntry } from '../types';
import { resolveExpenseMonth } from './expensesAndBudget';

export interface ApartmentChargeTotals {
  monthlyAgorot: number;
  specialAgorot: number;
  adjustmentsAgorot: number;
}

export interface MonthlyAggregate {
  month: string; // YYYY-MM
  incomeAgorot: number; // confirmed payments (cash)
  paymentsCount: number;
  refundsAgorot: number; // refunds paid out (cash)
  expensesAgorot: number; // non-refund expenses (cash)
  expensesByCategory: Record<string, number>;
  incomeByApartment: Record<string, number>;
  chargesByApartment: Record<string, ApartmentChargeTotals>;
  specialChargesById: Record<string, number>; // amount charged per special charge (accrual)
  dailyNetAgorot: Record<string, number>; // 'DD' -> income - refunds - expenses on that day
  updatedAt?: string;
}

const MONTH_RE = /^\d{4}-\d{2}$/;

export function emptyMonthlyAggregate(month: string): MonthlyAggregate {
  return {
    month,
    incomeAgorot: 0,
    paymentsCount: 0,
    refundsAgorot: 0,
    expensesAgorot: 0,
    expensesByCategory: {},
    incomeByApartment: {},
    chargesByApartment: {},
    specialChargesById: {},
    dailyNetAgorot: {}
  };
}

function toAgorot(value: unknown): number {
  const n = Math.round(Number(value) || 0);
  return Number.isFinite(n) ? n : 0;
}

/** Month and day of a cash movement: its date when present, else the 1st of its month. */
function cashMonthAndDay(date: string | undefined, fallbackMonth: string): { month: string; day: string } | null {
  if (date && /^\d{4}-\d{2}-\d{2}/.test(date)) {
    return { month: date.slice(0, 7), day: date.slice(8, 10) };
  }
  if (fallbackMonth && MONTH_RE.test(fallbackMonth)) return { month: fallbackMonth, day: '01' };
  return null;
}

/** Special charge id of a SPECIAL_CHARGE ledger entry (explicit field, or `sc-{chargeId}-{apartmentId}`). */
export function specialChargeIdOf(entry: Pick<LedgerEntry, 'id' | 'apartmentId'> & { specialChargeId?: string }): string | null {
  if (entry.specialChargeId) return entry.specialChargeId;
  const suffix = `-${entry.apartmentId}`;
  if (entry.id?.startsWith('sc-') && entry.id.endsWith(suffix)) {
    const id = entry.id.slice(3, entry.id.length - suffix.length);
    return id || null;
  }
  return null;
}

/** A partial aggregate for one month (same shape, only the touched fields set). */
export type MonthlyDelta = MonthlyAggregate;

function deltaFor(map: Map<string, MonthlyDelta>, month: string): MonthlyDelta {
  let d = map.get(month);
  if (!d) {
    d = emptyMonthlyAggregate(month);
    map.set(month, d);
  }
  return d;
}

function addTo(record: Record<string, number>, key: string, amount: number): void {
  record[key] = (record[key] || 0) + amount;
}

/** Contribution of one ledger entry, keyed by month. */
export function ledgerContribution(entry: LedgerEntry | null, into = new Map<string, MonthlyDelta>()): Map<string, MonthlyDelta> {
  if (!entry) return into;
  const status = entry.paymentStatus || entry.status;
  const amount = Math.abs(toAgorot(entry.amountAgorot));

  if (entry.type === 'PAYMENT' || entry.type === 'REFUND') {
    if (status === 'CANCELLED' || status === 'EXPECTED') return into;
    const when = cashMonthAndDay(entry.date, entry.effectiveMonth);
    if (!when) return into;
    const d = deltaFor(into, when.month);
    if (entry.type === 'PAYMENT') {
      d.incomeAgorot += amount;
      d.paymentsCount += 1;
      if (entry.apartmentId) addTo(d.incomeByApartment, entry.apartmentId, amount);
      addTo(d.dailyNetAgorot, when.day, amount);
    } else {
      d.refundsAgorot += amount;
      addTo(d.dailyNetAgorot, when.day, -amount);
    }
    return into;
  }

  if (entry.type === 'MONTHLY_CHARGE' || entry.type === 'SPECIAL_CHARGE' || entry.type === 'CHARGE_ADJUSTMENT') {
    if (!MONTH_RE.test(entry.effectiveMonth || '') || !entry.apartmentId) return into;
    const d = deltaFor(into, entry.effectiveMonth);
    const signed = toAgorot(entry.amountAgorot);
    const charges = (d.chargesByApartment[entry.apartmentId] ||= { monthlyAgorot: 0, specialAgorot: 0, adjustmentsAgorot: 0 });
    if (entry.type === 'MONTHLY_CHARGE') charges.monthlyAgorot += signed;
    else if (entry.type === 'CHARGE_ADJUSTMENT') charges.adjustmentsAgorot += signed;
    else {
      charges.specialAgorot += signed;
      const chargeId = specialChargeIdOf(entry as any);
      if (chargeId) addTo(d.specialChargesById, chargeId, signed);
    }
  }
  // PAYMENT_CANCELLATION entries are markers only: the cancelled PAYMENT carries the effect.
  return into;
}

/** Contribution of one expense document, keyed by month (refund expenses are ignored). */
export function expenseContribution(
  expense: BuildingExpense | null,
  into = new Map<string, MonthlyDelta>()
): Map<string, MonthlyDelta> {
  if (!expense || expense.relatedRefundEntryId) return into;
  const month = resolveExpenseMonth(expense);
  if (!MONTH_RE.test(month)) return into;
  const amount = Math.abs(toAgorot(expense.amountAgorot));
  const d = deltaFor(into, month);
  const day = expense.date && expense.date.slice(0, 7) === month ? expense.date.slice(8, 10) : '01';
  d.expensesAgorot += amount;
  addTo(d.expensesByCategory, expense.category || 'אחר', amount);
  addTo(d.dailyNetAgorot, day, -amount);
  return into;
}

function addRecord(target: Record<string, number>, source: Record<string, number>, sign: 1 | -1): void {
  for (const [key, value] of Object.entries(source)) {
    const next = (target[key] || 0) + sign * value;
    if (next === 0) delete target[key];
    else target[key] = next;
  }
}

/** target += sign * delta (mutates and returns target); zero entries are removed from maps. */
export function applyDelta(target: MonthlyAggregate, delta: MonthlyDelta, sign: 1 | -1 = 1): MonthlyAggregate {
  target.incomeAgorot += sign * delta.incomeAgorot;
  target.paymentsCount += sign * delta.paymentsCount;
  target.refundsAgorot += sign * delta.refundsAgorot;
  target.expensesAgorot += sign * delta.expensesAgorot;
  addRecord(target.expensesByCategory, delta.expensesByCategory, sign);
  addRecord(target.incomeByApartment, delta.incomeByApartment, sign);
  addRecord(target.specialChargesById, delta.specialChargesById, sign);
  addRecord(target.dailyNetAgorot, delta.dailyNetAgorot, sign);
  for (const [apt, charges] of Object.entries(delta.chargesByApartment)) {
    const t = (target.chargesByApartment[apt] ||= { monthlyAgorot: 0, specialAgorot: 0, adjustmentsAgorot: 0 });
    t.monthlyAgorot += sign * charges.monthlyAgorot;
    t.specialAgorot += sign * charges.specialAgorot;
    t.adjustmentsAgorot += sign * charges.adjustmentsAgorot;
    if (!t.monthlyAgorot && !t.specialAgorot && !t.adjustmentsAgorot) delete target.chargesByApartment[apt];
  }
  return target;
}

export interface LedgerChange {
  before: LedgerEntry | null;
  after: LedgerEntry | null;
}

export interface ExpenseChange {
  before: BuildingExpense | null;
  after: BuildingExpense | null;
}

/** Net per-month delta of a set of changes: contribution(after) - contribution(before). */
export function deltasForChanges(ledger: LedgerChange[] = [], expenses: ExpenseChange[] = []): Map<string, MonthlyDelta> {
  const plus = new Map<string, MonthlyDelta>();
  const minus = new Map<string, MonthlyDelta>();
  for (const c of ledger) {
    ledgerContribution(c.after, plus);
    ledgerContribution(c.before, minus);
  }
  for (const c of expenses) {
    expenseContribution(c.after, plus);
    expenseContribution(c.before, minus);
  }
  const result = new Map<string, MonthlyDelta>();
  for (const [month, d] of plus) applyDelta(deltaFor(result, month), d, 1);
  for (const [month, d] of minus) applyDelta(deltaFor(result, month), d, -1);
  return result;
}

/** Full computation from all ledger entries and expenses (backfill / consistency check). */
export function buildMonthlyAggregates(ledger: LedgerEntry[], expenses: BuildingExpense[]): Map<string, MonthlyAggregate> {
  const map = new Map<string, MonthlyAggregate>();
  for (const e of ledger) ledgerContribution(e, map);
  for (const x of expenses) expenseContribution(x, map);
  return map;
}

/** Cash net (income - refunds - expenses) of an aggregate. */
export function monthNetAgorot(agg: Pick<MonthlyAggregate, 'incomeAgorot' | 'refundsAgorot' | 'expensesAgorot'>): number {
  return agg.incomeAgorot - agg.refundsAgorot - agg.expensesAgorot;
}

/**
 * Net cash flow dated strictly before `date` (YYYY-MM-DD), from monthly aggregates.
 * Used for the opening balance (flows before the opening date are already in it) and for
 * the system balance on a given date.
 */
export function netFlowBefore(aggregates: MonthlyAggregate[], date: string): number {
  const month = date.slice(0, 7);
  const day = date.slice(8, 10);
  let total = 0;
  for (const agg of aggregates) {
    if (agg.month < month) total += monthNetAgorot(agg);
    else if (agg.month === month) {
      for (const [d, v] of Object.entries(agg.dailyNetAgorot || {})) if (d < day) total += v;
    }
  }
  return total;
}

/** Net cash flow dated on or before `date` (inclusive). */
export function netFlowThrough(aggregates: MonthlyAggregate[], date: string): number {
  const month = date.slice(0, 7);
  const day = date.slice(8, 10);
  let total = 0;
  for (const agg of aggregates) {
    if (agg.month < month) total += monthNetAgorot(agg);
    else if (agg.month === month) {
      for (const [d, v] of Object.entries(agg.dailyNetAgorot || {})) if (d <= day) total += v;
    }
  }
  return total;
}

/** Normalized comparison form (sorted keys, zero entries dropped) for consistency checks. */
export function normalizeAggregate(agg: MonthlyAggregate): string {
  const sortRec = (r: Record<string, any>) =>
    Object.fromEntries(Object.entries(r || {}).filter(([, v]) => v !== 0).sort(([a], [b]) => a.localeCompare(b)));
  const charges = Object.fromEntries(
    Object.entries(agg.chargesByApartment || {})
      .filter(([, c]) => c.monthlyAgorot || c.specialAgorot || c.adjustmentsAgorot)
      .sort(([a], [b]) => a.localeCompare(b))
  );
  return JSON.stringify({
    month: agg.month,
    incomeAgorot: agg.incomeAgorot,
    paymentsCount: agg.paymentsCount,
    refundsAgorot: agg.refundsAgorot,
    expensesAgorot: agg.expensesAgorot,
    expensesByCategory: sortRec(agg.expensesByCategory),
    incomeByApartment: sortRec(agg.incomeByApartment),
    chargesByApartment: charges,
    specialChargesById: sortRec(agg.specialChargesById),
    dailyNetAgorot: sortRec(agg.dailyNetAgorot)
  });
}

export interface MonthOutflow {
  month: string;
  expensesAgorot: number; // non-refund expenses
  refundsAgorot: number; // refunds paid to owners (also recorded as building expenses)
  totalAgorot: number; // what the reports show as "הוצאות והחזרים"
}

/**
 * Money paid out per month of a year, from the monthly report aggregates: the same figures as the
 * income and expense report ("סה״כ הוצאות והחזרים"). Months without an aggregate are zero.
 */
export function yearOutflows(aggregates: MonthlyAggregate[], year: number): { months: MonthOutflow[]; totalAgorot: number } {
  const byMonth = new Map(aggregates.map((a) => [a.month, a]));
  const months: MonthOutflow[] = [];
  for (let i = 1; i <= 12; i++) {
    const month = `${year}-${String(i).padStart(2, '0')}`;
    const a = byMonth.get(month);
    const expensesAgorot = toAgorot(a?.expensesAgorot);
    const refundsAgorot = toAgorot(a?.refundsAgorot);
    months.push({ month, expensesAgorot, refundsAgorot, totalAgorot: expensesAgorot + refundsAgorot });
  }
  return { months, totalAgorot: months.reduce((sum, m) => sum + m.totalAgorot, 0) };
}
