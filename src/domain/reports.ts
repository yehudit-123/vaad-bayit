/**
 * Stage 9 report builders (SPEC A11) — pure functions over the monthly aggregates and the
 * precomputed owner summaries. No ledger scans, integer agorot only.
 * Month statuses are never computed here: they are read from owner_summaries (allocation output).
 */
import type { Apartment, ApartmentMonthStatus, LedgerEntry, OwnerAccountSummary } from '../types';
import { monthNetAgorot, specialChargeIdOf, type MonthlyAggregate } from './monthlyAggregates';
import { isArrearsStatus, lastDueMonth } from './paymentWindow';
import { compareApartments, apartmentLabel, sortApartments, labelForInternalNumber, ENTRANCE_ORDER, resolveEntrance } from './apartmentLabel';

export const REFUNDS_LABEL = 'החזרים לדיירים';

export interface ReportFilters {
  fromMonth: string; // YYYY-MM
  toMonth: string; // YYYY-MM
  entrance?: string;
  apartmentId?: string;
  category?: string;
}

/** Apartment ids selected by the entrance / apartment filters (null = whole building). */
export function selectedApartmentIds(apartments: Apartment[], filters: Pick<ReportFilters, 'entrance' | 'apartmentId'>): Set<string> | null {
  if (filters.apartmentId) return new Set([filters.apartmentId]);
  if (filters.entrance) return new Set(apartments.filter((a) => a.entrance === filters.entrance).map((a) => a.id));
  return null;
}

function sumFor(record: Record<string, number>, ids: Set<string> | null): number {
  if (!ids) return Object.values(record || {}).reduce((s, v) => s + v, 0);
  let total = 0;
  for (const id of ids) total += record?.[id] || 0;
  return total;
}

// ---------------------------------------------------------------------------
// Income and expenses
// ---------------------------------------------------------------------------
export interface IncomeExpenseRow {
  month: string;
  incomeAgorot: number;
  chargesAgorot: number; // monthly + special + adjustments charged in the month (accrual, informational)
  refundsAgorot: number;
  expensesAgorot: number;
  netAgorot: number;
}

export interface IncomeExpenseReport {
  rows: IncomeExpenseRow[];
  totals: Omit<IncomeExpenseRow, 'month'>;
  /** Expenses and refunds belong to the whole building; with an entrance/apartment filter only income and charges are filtered. */
  buildingLevelExpenses: boolean;
}

export function buildIncomeExpenseReport(aggregates: MonthlyAggregate[], apartments: Apartment[], filters: ReportFilters): IncomeExpenseReport {
  const ids = selectedApartmentIds(apartments, filters);
  const rows: IncomeExpenseRow[] = [];
  for (const agg of aggregates) {
    if (agg.month < filters.fromMonth || agg.month > filters.toMonth) continue;
    const incomeAgorot = ids ? sumFor(agg.incomeByApartment, ids) : agg.incomeAgorot;
    let chargesAgorot = 0;
    for (const [aptId, c] of Object.entries(agg.chargesByApartment || {})) {
      if (ids && !ids.has(aptId)) continue;
      chargesAgorot += c.monthlyAgorot + c.specialAgorot + c.adjustmentsAgorot;
    }
    const expensesAgorot = filters.category ? agg.expensesByCategory?.[filters.category] || 0 : agg.expensesAgorot;
    const refundsAgorot = filters.category && filters.category !== REFUNDS_LABEL ? 0 : agg.refundsAgorot;
    rows.push({
      month: agg.month,
      incomeAgorot,
      chargesAgorot,
      refundsAgorot,
      expensesAgorot,
      netAgorot: incomeAgorot - refundsAgorot - expensesAgorot
    });
  }
  const totals = rows.reduce(
    (t, r) => ({
      incomeAgorot: t.incomeAgorot + r.incomeAgorot,
      chargesAgorot: t.chargesAgorot + r.chargesAgorot,
      refundsAgorot: t.refundsAgorot + r.refundsAgorot,
      expensesAgorot: t.expensesAgorot + r.expensesAgorot,
      netAgorot: t.netAgorot + r.netAgorot
    }),
    { incomeAgorot: 0, chargesAgorot: 0, refundsAgorot: 0, expensesAgorot: 0, netAgorot: 0 }
  );
  return { rows, totals, buildingLevelExpenses: Boolean(filters.entrance || filters.apartmentId) };
}

// ---------------------------------------------------------------------------
// Expenses by type
// ---------------------------------------------------------------------------
export interface ExpenseTypeRow {
  category: string;
  amountAgorot: number;
  sharePct: number; // 0-100, one decimal
}

export function buildExpensesByTypeReport(aggregates: MonthlyAggregate[], filters: ReportFilters): { rows: ExpenseTypeRow[]; totalAgorot: number } {
  const byCategory = new Map<string, number>();
  for (const agg of aggregates) {
    if (agg.month < filters.fromMonth || agg.month > filters.toMonth) continue;
    for (const [cat, amount] of Object.entries(agg.expensesByCategory || {})) {
      byCategory.set(cat, (byCategory.get(cat) || 0) + amount);
    }
    if (agg.refundsAgorot) byCategory.set(REFUNDS_LABEL, (byCategory.get(REFUNDS_LABEL) || 0) + agg.refundsAgorot);
  }
  if (filters.category) {
    for (const key of [...byCategory.keys()]) if (key !== filters.category) byCategory.delete(key);
  }
  const totalAgorot = [...byCategory.values()].reduce((s, v) => s + v, 0);
  const rows = [...byCategory.entries()]
    .filter(([, amount]) => amount !== 0)
    .map(([category, amountAgorot]) => ({
      category,
      amountAgorot,
      sharePct: totalAgorot > 0 ? Math.round((amountAgorot / totalAgorot) * 1000) / 10 : 0
    }))
    .sort((a, b) => b.amountAgorot - a.amountAgorot || a.category.localeCompare(b.category, 'he'));
  return { rows, totalAgorot };
}

// ---------------------------------------------------------------------------
// Debtors ("בפיגור" and "ממתין להוראת קבע" separately)
// ---------------------------------------------------------------------------
export interface DebtorRow {
  ownerAccountId: string;
  ownerName: string;
  apartmentNumbers: number[];
  /** "א׳-1" labels, sorted by entrance then number. */
  apartmentLabels: string[];
  entrances: string[];
  arrearsAgorot: number; // "בפיגור"
  monthsInArrears: number;
  pendingStandingOrderAgorot: number; // "ממתין להוראת קבע"
  coveredUntilMonth: string | null;
  /** In the per-entrance sections: other entrances where the account also has apartments. */
  otherEntrances?: string[];
}

/** The debtors report for one entrance (SPEC A3: a section per entrance). */
export interface DebtorsEntranceSection {
  entrance: string;
  arrears: DebtorRow[];
  pendingStandingOrders: DebtorRow[];
  totals: { arrearsAgorot: number; pendingStandingOrderAgorot: number };
}

/**
 * Months in arrears: stored status DEBT or PARTIAL across the owner's current apartments. The
 * payment window (src/domain/paymentWindow.ts) puts these only up to next month; OPEN and CLOSED
 * future months are never arrears. `currentMonth` is kept for callers; statuses decide.
 */
export function countMonthsInArrears(summary: OwnerAccountSummary, currentMonth: string): number {
  const current = new Set(
    (summary.apartmentsBreakdown || []).filter((a) => a.isCurrentOwner !== false).map((a) => a.apartmentId)
  );
  const months = new Set<string>();
  for (const byApt of Object.values(summary.monthStatusesByYear || {})) {
    for (const [aptId, statuses] of Object.entries(byApt || {})) {
      if (current.size > 0 && !current.has(aptId)) continue;
      for (const ms of statuses || []) {
        if (!ms.isOutsideOwnership && isArrearsStatus(ms.status) && (ms.remainingDebtAgorot ?? 1) > 0 && ms.month <= lastDueMonth(currentMonth)) {
          months.add(ms.month);
        }
      }
    }
  }
  return months.size;
}

export function buildDebtorsReport(
  summaries: OwnerAccountSummary[],
  apartments: Apartment[],
  filters: Pick<ReportFilters, 'entrance' | 'apartmentId'>,
  currentMonth: string,
  sortBy: 'amount' | 'months' = 'amount'
): {
  arrears: DebtorRow[];
  pendingStandingOrders: DebtorRow[];
  totals: { arrearsAgorot: number; pendingStandingOrderAgorot: number };
  byEntrance: DebtorsEntranceSection[];
} {
  const ids = selectedApartmentIds(apartments, filters);
  const aptById = new Map(apartments.map((a) => [a.id, a]));
  const rows: DebtorRow[] = [];
  const entranceRows: Array<DebtorRow & { entrance: string }> = [];
  for (const s of summaries) {
    const breakdown = (s.apartmentsBreakdown || []).filter((a) => a.isCurrentOwner !== false && (!ids || ids.has(a.apartmentId)));
    if (ids && breakdown.length === 0) continue;
    const arrearsAgorot = ids ? breakdown.reduce((t, a) => t + (a.debtAgorot || 0), 0) : s.totalDebtAgorot || 0;
    const pendingStandingOrderAgorot = ids
      ? breakdown.reduce((t, a) => t + (a.pendingStandingOrderDebtAgorot || 0), 0)
      : s.pendingStandingOrderDebtAgorot || 0;
    if (arrearsAgorot <= 0 && pendingStandingOrderAgorot <= 0) continue;
    const row: DebtorRow = {
      ownerAccountId: s.ownerAccountId,
      ownerName: s.ownerName,
      apartmentNumbers: (breakdown.length ? breakdown.map((a) => a.apartmentNumber) : s.apartmentNumbers).slice().sort((a, b) => a - b),
      apartmentLabels: breakdown.length
        ? sortApartments(breakdown.map((a) => ({ ...a, ...(aptById.get(a.apartmentId) || {}) }))).map((a) => apartmentLabel(a))
        : s.apartmentLabels || s.apartmentNumbers.slice().sort((a, b) => a - b).map((n) => labelForInternalNumber(n)),
      entrances: [...new Set(breakdown.map((a) => aptById.get(a.apartmentId)?.entrance || a.entrance).filter(Boolean) as string[])],
      arrearsAgorot,
      monthsInArrears: arrearsAgorot > 0 ? countMonthsInArrears(s, currentMonth) : 0,
      pendingStandingOrderAgorot,
      coveredUntilMonth: s.coveredUntilMonth
    };
    rows.push(row);

    // Per-entrance rows: an account with apartments in several entrances appears in each of them,
    // with the amounts of its apartments there (the per-apartment breakdown of the summary).
    const merged = breakdown.map((a) => ({ ...a, ...(aptById.get(a.apartmentId) || {}) }));
    const entrances = ENTRANCE_ORDER.filter((e) => merged.some((a) => resolveEntrance(a) === e));
    if (entrances.length <= 1) {
      const entrance = entrances[0] || (s.apartmentNumbers[0] ? resolveEntrance({ apartmentNumber: s.apartmentNumbers[0] }) : 'א');
      entranceRows.push({ ...row, entrance, entrances: [entrance], otherEntrances: [] });
    } else {
      for (const entrance of entrances) {
        const here = sortApartments(merged.filter((a) => resolveEntrance(a) === entrance));
        const hereArrears = here.reduce((t, a) => t + (a.debtAgorot || 0), 0);
        const herePending = here.reduce((t, a) => t + (a.pendingStandingOrderDebtAgorot || 0), 0);
        if (hereArrears <= 0 && herePending <= 0) continue;
        entranceRows.push({
          ...row,
          entrance,
          apartmentNumbers: here.map((a) => a.apartmentNumber),
          apartmentLabels: here.map((a) => apartmentLabel(a)),
          entrances: [entrance],
          arrearsAgorot: hereArrears,
          monthsInArrears: hereArrears > 0 ? row.monthsInArrears : 0,
          pendingStandingOrderAgorot: herePending,
          otherEntrances: entrances.filter((e) => e !== entrance)
        });
      }
    }
  }
  const sorter = (key: 'arrearsAgorot' | 'pendingStandingOrderAgorot') => (a: DebtorRow, b: DebtorRow) =>
    sortBy === 'months' && key === 'arrearsAgorot'
      ? b.monthsInArrears - a.monthsInArrears || b.arrearsAgorot - a.arrearsAgorot
      : b[key] - a[key] || a.apartmentNumbers[0] - b.apartmentNumbers[0];
  const arrears = rows.filter((r) => r.arrearsAgorot > 0).sort(sorter('arrearsAgorot'));
  const pendingStandingOrders = rows.filter((r) => r.pendingStandingOrderAgorot > 0).sort(sorter('pendingStandingOrderAgorot'));
  const byEntrance: DebtorsEntranceSection[] = ENTRANCE_ORDER.map((entrance) => {
    const here = entranceRows.filter((r) => r.entrance === entrance).map(({ entrance: _e, ...r }) => r);
    const a = here.filter((r) => r.arrearsAgorot > 0).sort(sorter('arrearsAgorot'));
    const p = here.filter((r) => r.pendingStandingOrderAgorot > 0).sort(sorter('pendingStandingOrderAgorot'));
    return {
      entrance,
      arrears: a,
      pendingStandingOrders: p,
      totals: {
        arrearsAgorot: a.reduce((t, r) => t + r.arrearsAgorot, 0),
        pendingStandingOrderAgorot: p.reduce((t, r) => t + r.pendingStandingOrderAgorot, 0)
      }
    };
  }).filter((g) => g.arrears.length > 0 || g.pendingStandingOrders.length > 0);
  return {
    arrears,
    pendingStandingOrders,
    totals: {
      arrearsAgorot: arrears.reduce((t, r) => t + r.arrearsAgorot, 0),
      pendingStandingOrderAgorot: pendingStandingOrders.reduce((t, r) => t + r.pendingStandingOrderAgorot, 0)
    },
    byEntrance
  };
}

// ---------------------------------------------------------------------------
// Special charges and their collection status
// ---------------------------------------------------------------------------
export interface SpecialChargeDoc {
  id: string;
  name: string;
  effectiveMonth: string;
  amountAgorotPerApartment: number;
  createdAt?: string;
}

export interface SpecialChargeApartmentRow {
  apartmentId: string;
  apartmentNumber: number;
  entrance?: string;
  entranceNumber?: number;
  apartmentLabel: string;
  chargedAgorot: number;
  collectedAgorot: number;
  status: 'PAID' | 'PARTIAL' | 'UNPAID';
}

export interface SpecialChargeReportRow {
  chargeId: string;
  name: string;
  effectiveMonth: string;
  chargedAgorot: number;
  collectedAgorot: number;
  outstandingAgorot: number;
  paidCount: number;
  partialCount: number;
  unpaidCount: number;
  apartments: SpecialChargeApartmentRow[];
}

function findMonthStatus(summary: OwnerAccountSummary | undefined, aptId: string, month: string): ApartmentMonthStatus | undefined {
  const byApt = summary?.monthStatusesByYear?.[month.slice(0, 4)];
  return byApt?.[aptId]?.find((ms) => ms.month === month);
}

/**
 * Collection of each special charge, derived from the allocation result stored in owner_summaries:
 * within a month the allocation covers the base charge first, then special charges, then
 * adjustments (SPEC A5). Several special charges in the same apartment-month are covered in
 * the order they were created.
 */
export function buildSpecialChargesReport(
  charges: SpecialChargeDoc[],
  specialEntries: LedgerEntry[],
  summaries: OwnerAccountSummary[],
  apartments: Apartment[],
  filters: ReportFilters
): SpecialChargeReportRow[] {
  const ids = selectedApartmentIds(apartments, filters);
  const aptById = new Map(apartments.map((a) => [a.id, a]));
  const summaryByOwner = new Map(summaries.map((s) => [s.ownerAccountId, s]));
  const chargeById = new Map(charges.map((c) => [c.id, c]));
  const order = (id: string) => String(chargeById.get(id)?.createdAt || id);

  // Group entries by apartment-month to split the covered special amount between charges.
  const groups = new Map<string, LedgerEntry[]>();
  for (const e of specialEntries) {
    if (e.type !== 'SPECIAL_CHARGE') continue;
    const key = `${e.apartmentId}|${e.effectiveMonth}`;
    groups.set(key, [...(groups.get(key) || []), e]);
  }
  const collectedByEntry = new Map<string, number>();
  for (const list of groups.values()) {
    const sample = list[0];
    const ms = findMonthStatus(summaryByOwner.get(sample.ownerAccountId), sample.apartmentId, sample.effectiveMonth);
    let coveredSpecial = 0;
    if (ms) {
      const base = ms.requiredAmountAgorot - ms.specialChargesAgorot - ms.adjustmentsAgorot;
      coveredSpecial = Math.max(0, Math.min(ms.specialChargesAgorot, ms.allocatedAmountAgorot - base));
    }
    list.sort((a, b) => order(specialChargeIdOf(a as any) || '').localeCompare(order(specialChargeIdOf(b as any) || '')));
    for (const e of list) {
      const amount = Math.max(0, Math.round(e.amountAgorot));
      const covered = Math.min(amount, coveredSpecial);
      coveredSpecial -= covered;
      collectedByEntry.set(e.id, covered);
    }
  }

  const rows: SpecialChargeReportRow[] = [];
  for (const charge of charges) {
    if (charge.effectiveMonth < filters.fromMonth || charge.effectiveMonth > filters.toMonth) continue;
    const entries = specialEntries.filter(
      (e) => e.type === 'SPECIAL_CHARGE' && specialChargeIdOf(e as any) === charge.id && (!ids || ids.has(e.apartmentId))
    );
    const aptRows: SpecialChargeApartmentRow[] = entries
      .map((e) => {
        const chargedAgorot = Math.max(0, Math.round(e.amountAgorot));
        const collectedAgorot = collectedByEntry.get(e.id) || 0;
        return {
          apartmentId: e.apartmentId,
          apartmentNumber: aptById.get(e.apartmentId)?.apartmentNumber || 0,
          entrance: aptById.get(e.apartmentId)?.entrance,
          entranceNumber: aptById.get(e.apartmentId)?.entranceNumber,
          apartmentLabel: aptById.get(e.apartmentId) ? apartmentLabel(aptById.get(e.apartmentId)!) : e.apartmentId,
          chargedAgorot,
          collectedAgorot,
          status: (collectedAgorot >= chargedAgorot ? 'PAID' : collectedAgorot > 0 ? 'PARTIAL' : 'UNPAID') as SpecialChargeApartmentRow['status']
        };
      })
      .sort(compareApartments);
    const chargedAgorot = aptRows.reduce((t, r) => t + r.chargedAgorot, 0);
    const collectedAgorot = aptRows.reduce((t, r) => t + r.collectedAgorot, 0);
    rows.push({
      chargeId: charge.id,
      name: charge.name,
      effectiveMonth: charge.effectiveMonth,
      chargedAgorot,
      collectedAgorot,
      outstandingAgorot: chargedAgorot - collectedAgorot,
      paidCount: aptRows.filter((r) => r.status === 'PAID').length,
      partialCount: aptRows.filter((r) => r.status === 'PARTIAL').length,
      unpaidCount: aptRows.filter((r) => r.status === 'UNPAID').length,
      apartments: aptRows
    });
  }
  return rows.sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth) || a.name.localeCompare(b.name, 'he'));
}

// ---------------------------------------------------------------------------
// Anonymous monthly report (no names, no account ids, no apartment numbers)
// ---------------------------------------------------------------------------
export interface AnonymousMonthlyReport {
  month: string;
  incomeAgorot: number;
  refundsAgorot: number;
  expensesAgorot: number;
  expensesByType: ExpenseTypeRow[];
  netAgorot: number;
  closingBalanceAgorot: number; // committee (system) balance at the end of the month
}

export function buildAnonymousMonthlyReport(agg: MonthlyAggregate, closingBalanceAgorot: number): AnonymousMonthlyReport {
  const { rows } = buildExpensesByTypeReport([agg], { fromMonth: agg.month, toMonth: agg.month });
  return {
    month: agg.month,
    incomeAgorot: agg.incomeAgorot,
    refundsAgorot: agg.refundsAgorot,
    expensesAgorot: agg.expensesAgorot,
    expensesByType: rows,
    netAgorot: monthNetAgorot(agg),
    closingBalanceAgorot
  };
}
