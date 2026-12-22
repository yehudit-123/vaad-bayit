import {
  Apartment,
  BuildingExpense,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnerAccountSummary,
  RateRecord,
  RecurringExpense,
  RecurringExpenseAlert
} from '../types';
import {
  addMonths,
  calculateBaseMonthlyCharge,
  getApartmentMultiplier,
  getEffectiveRate
} from './allocation';

export interface MonthlyBudgetRow {
  month: string; // YYYY-MM
  expectedIncomeAgorot: number;
  actualIncomeAgorot: number;
  incomeVarianceAgorot: number;
  expectedRecurringAgorot: number;
  expectedVariableAgorot: number;
  expectedExpensesAgorot: number;
  actualExpensesAgorot: number;
  expenseVarianceAgorot: number; // expected - actual (positive = under budget / savings)
  expectedNetAgorot: number;
  actualNetAgorot: number;
}

export interface CategoryBudgetRow {
  category: string;
  kind: 'RECURRING' | 'VARIABLE';
  expectedMonthlyAgorot: number;
  expectedAnnualAgorot: number;
  actualAnnualAgorot: number;
  varianceAgorot: number; // expectedAnnual - actualAnnual (positive = under budget)
  utilizationPct: number;
  monthlyActuals: Record<string, number>; // YYYY-MM -> agorot
}

export interface AnnualBudgetResult {
  year: number;
  referenceMonth: string; // YYYY-MM
  trailingWindowStart: string; // YYYY-MM
  trailingWindowEnd: string; // YYYY-MM
  trailingMonthsCount: number;
  monthlyRows: MonthlyBudgetRow[];
  categoryRows: CategoryBudgetRow[];
  totals: {
    expectedIncomeAgorot: number;
    actualIncomeAgorot: number;
    expectedRecurringAgorot: number;
    expectedVariableAgorot: number;
    expectedExpensesAgorot: number;
    actualExpensesAgorot: number;
    expectedNetAgorot: number;
    actualNetAgorot: number;
  };
}

export interface UpcomingRecurringItem {
  recurring: RecurringExpense;
  dueDate: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  alreadyPaid: boolean;
}

/**
 * Resolves the YYYY-MM month key for any BuildingExpense (works for both
 * manual expenses and Stage 5 bank-imported expenses that may only set `date`).
 */
export function resolveExpenseMonth(exp: Pick<BuildingExpense, 'month' | 'date'>): string {
  if (exp.month && /^\d{4}-\d{2}$/.test(exp.month)) {
    return exp.month;
  }
  if (exp.date && exp.date.length >= 7) {
    return exp.date.slice(0, 7);
  }
  return '';
}

/**
 * Checks whether an expense matches a recurring expense definition.
 * Matches by explicit recurringExpenseId OR same category/keyword within reasonable amount tolerance.
 */
function matchesRecurringExpense(rec: RecurringExpense, exp: BuildingExpense): boolean {
  if (exp.recurringExpenseId && exp.recurringExpenseId === rec.id) {
    return true;
  }

  const sameCategory =
    (exp.category || '').trim().toLowerCase() === (rec.category || '').trim().toLowerCase();

  const desc = `${exp.description || ''} ${exp.supplierName || ''}`.toLowerCase();
  const titleWords = (rec.title || '')
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  const supplierMatch = rec.supplierName
    ? desc.includes(rec.supplierName.trim().toLowerCase())
    : false;
  const titleMatch = titleWords.some((w) => desc.includes(w));

  if (!sameCategory && !supplierMatch && !titleMatch) {
    return false;
  }

  // If amount is defined, allow +/- 35% variance (covers minor price adjustments/VAT)
  if (rec.expectedAmountAgorot > 0 && exp.amountAgorot > 0) {
    const ratio = exp.amountAgorot / rec.expectedAmountAgorot;
    if (ratio >= 0.65 && ratio <= 1.35) {
      return true;
    }
    // If exact supplier or title matches in same category, still count as match
    if (sameCategory && (supplierMatch || titleMatch)) {
      return true;
    }
    return false;
  }

  return sameCategory || supplierMatch || titleMatch;
}

/**
 * Evaluates active recurring expenses against a target month's expenses.
 * Triggers MISSING_ALERT whenever an active recurring expense is NOT found among
 * the month's imported bank rows after its expected day of month (or for any past month).
 */
export function evaluateRecurringExpenseAlerts(
  recurringExpenses: RecurringExpense[],
  expenses: BuildingExpense[],
  targetMonth: string,
  todayIso?: string
): RecurringExpenseAlert[] {
  const effectiveToday = todayIso || new Date().toISOString().slice(0, 10);
  const todayMonth = effectiveToday.slice(0, 7);
  const todayDay = parseInt(effectiveToday.slice(8, 10), 10) || 1;

  const monthExpenses = expenses.filter((e) => resolveExpenseMonth(e) === targetMonth);
  const bankExpenses = monthExpenses.filter((e) => Boolean(e.recordedFromBankImport));
  const manualExpenses = monthExpenses.filter((e) => !e.recordedFromBankImport);

  const isPastMonth = targetMonth < todayMonth;
  const isFutureMonth = targetMonth > todayMonth;

  return recurringExpenses
    .filter((r) => r.active !== false)
    .map((rec) => {
      const bankMatch = bankExpenses.find((e) => matchesRecurringExpense(rec, e));
      if (bankMatch) {
        return {
          recurring: rec,
          month: targetMonth,
          status: 'FOUND_IN_BANK',
          matchedExpenseId: bankMatch.id,
          actualAmountAgorot: bankMatch.amountAgorot,
          actualDate: bankMatch.date || `${targetMonth}-01`,
          varianceAgorot: rec.expectedAmountAgorot - bankMatch.amountAgorot
        };
      }

      const manualMatch = manualExpenses.find((e) => matchesRecurringExpense(rec, e));
      const duePassed = isPastMonth || (!isFutureMonth && todayDay >= (rec.expectedDayOfMonth || 1));

      if (duePassed) {
        return {
          recurring: rec,
          month: targetMonth,
          status: 'MISSING_ALERT',
          matchedExpenseId: manualMatch?.id,
          actualAmountAgorot: manualMatch?.amountAgorot,
          actualDate: manualMatch?.date,
          varianceAgorot: manualMatch
            ? rec.expectedAmountAgorot - manualMatch.amountAgorot
            : undefined
        };
      }

      if (manualMatch) {
        return {
          recurring: rec,
          month: targetMonth,
          status: 'MANUAL_ONLY',
          matchedExpenseId: manualMatch.id,
          actualAmountAgorot: manualMatch.amountAgorot,
          actualDate: manualMatch.date,
          varianceAgorot: rec.expectedAmountAgorot - manualMatch.amountAgorot
        };
      }

      return {
        recurring: rec,
        month: targetMonth,
        status: 'UPCOMING'
      };
    });
}

/**
 * Returns upcoming recurring expense due dates within the next 30 days.
 */
export function getUpcomingRecurringItems(
  recurringExpenses: RecurringExpense[],
  expenses: BuildingExpense[],
  todayIso?: string
): UpcomingRecurringItem[] {
  const effectiveToday = todayIso || new Date().toISOString().slice(0, 10);
  const currMonth = effectiveToday.slice(0, 7);
  const nextMonth = addMonths(currMonth, 1);
  const todayDay = parseInt(effectiveToday.slice(8, 10), 10) || 1;

  const items: UpcomingRecurringItem[] = [];
  const active = recurringExpenses.filter((r) => r.active !== false);

  for (const rec of active) {
    const day = Math.min(28, Math.max(1, Math.round(rec.expectedDayOfMonth || 1)));
    const dayStr = String(day).padStart(2, '0');
    const targetMonth = day >= todayDay ? currMonth : nextMonth;
    const dueDate = `${targetMonth}-${dayStr}`;

    const alreadyPaid = expenses.some(
      (e) => resolveExpenseMonth(e) === targetMonth && matchesRecurringExpense(rec, e)
    );

    items.push({
      recurring: rec,
      dueDate,
      month: targetMonth,
      alreadyPaid
    });
  }

  return items.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

/**
 * Computes the automatic annual budget:
 * - Expected income per month = sum(effectiveRate(month) * multiplier(apt, month)) across all apartments
 * - Expected expenses per month = sum(active recurring expenses) + trailing 12-month monthly average of variable expenses
 * - Actual vs expected by month (12 months) and by expense type (shared categories list)
 * Uses strictly integer agorot arithmetic.
 */
export function computeAnnualBudget(params: {
  year: number;
  apartments: Apartment[];
  rates: RateRecord[];
  occupancyRecords: OccupancyHistoryRecord[];
  ledgerEntries: LedgerEntry[];
  ownerSummaries?: OwnerAccountSummary[];
  expenses: BuildingExpense[];
  recurringExpenses: RecurringExpense[];
  expenseCategories: string[];
  referenceMonth?: string; // YYYY-MM (defaults to current month)
}): AnnualBudgetResult {
  const {
    year,
    apartments,
    rates,
    occupancyRecords,
    ledgerEntries,
    ownerSummaries,
    expenses,
    recurringExpenses,
    expenseCategories
  } = params;

  const referenceMonth = params.referenceMonth || new Date().toISOString().slice(0, 7);
  const trailingWindowEnd = referenceMonth;
  const trailingWindowStart = addMonths(referenceMonth, -11);

  const monthsOfYear: string[] = [];
  for (let m = 1; m <= 12; m++) {
    monthsOfYear.push(`${year}-${String(m).padStart(2, '0')}`);
  }

  // 1. Active recurring expectations grouped by category
  const activeRecurring = recurringExpenses.filter((r) => r.active !== false);
  const recurringByCategory = new Map<string, number>();
  let totalExpectedRecurringMonthlyAgorot = 0;

  for (const rec of activeRecurring) {
    const cat = rec.category || 'אחר';
    const amt = Math.round(rec.expectedAmountAgorot || 0);
    recurringByCategory.set(cat, (recurringByCategory.get(cat) || 0) + amt);
    totalExpectedRecurringMonthlyAgorot += amt;
  }

  // 2. Trailing 12-month variable expenses grouped by category
  // Exclude expenses belonging to active recurring categories (or flagged isRecurring) to prevent double-counting
  const variableTrailingByCategory = new Map<string, number>();
  for (const exp of expenses) {
    const expMonth = resolveExpenseMonth(exp);
    if (!expMonth || expMonth < trailingWindowStart || expMonth > trailingWindowEnd) {
      continue;
    }
    const cat = exp.category || 'אחר';
    const isCoveredByRecurring =
      Boolean(exp.isRecurring) ||
      Boolean(exp.recurringExpenseId) ||
      recurringByCategory.has(cat);

    if (isCoveredByRecurring) {
      continue;
    }

    const amt = Math.round(exp.amountAgorot || 0);
    variableTrailingByCategory.set(cat, (variableTrailingByCategory.get(cat) || 0) + amt);
  }

  const variableExpectedMonthlyByCategory = new Map<string, number>();
  let totalExpectedVariableMonthlyAgorot = 0;
  for (const [cat, sum12m] of variableTrailingByCategory.entries()) {
    const monthlyAvg = Math.round(sum12m / 12);
    variableExpectedMonthlyByCategory.set(cat, monthlyAvg);
    totalExpectedVariableMonthlyAgorot += monthlyAvg;
  }

  const totalExpectedExpensesMonthlyAgorot =
    totalExpectedRecurringMonthlyAgorot + totalExpectedVariableMonthlyAgorot;

  // 3. Index actual income & actual expenses for target year
  const actualIncomeByMonth = new Map<string, number>();
  if (ledgerEntries.length > 0) {
    for (const entry of ledgerEntries) {
      const status = entry.paymentStatus || entry.status;
      if (status === 'CANCELLED' || status === 'EXPECTED') continue;
      const entryMonth =
        entry.effectiveMonth || (entry.date ? entry.date.slice(0, 7) : '');
      if (!entryMonth.startsWith(`${year}-`)) continue;

      if (entry.type === 'PAYMENT') {
        actualIncomeByMonth.set(
          entryMonth,
          (actualIncomeByMonth.get(entryMonth) || 0) + Math.round(entry.amountAgorot || 0)
        );
      } else if (entry.type === 'REFUND') {
        actualIncomeByMonth.set(
          entryMonth,
          (actualIncomeByMonth.get(entryMonth) || 0) - Math.round(entry.amountAgorot || 0)
        );
      }
    }
  } else if (ownerSummaries && ownerSummaries.length > 0) {
    const yearKey = String(year);
    for (const summary of ownerSummaries) {
      const byApt = summary.monthStatusesByYear?.[yearKey] || {};
      for (const statuses of Object.values(byApt)) {
        for (const ms of statuses) {
          if (ms.allocatedAmountAgorot > 0) {
            actualIncomeByMonth.set(
              ms.month,
              (actualIncomeByMonth.get(ms.month) || 0) + Math.round(ms.allocatedAmountAgorot)
            );
          }
        }
      }
    }
  }

  const actualExpensesByMonth = new Map<string, number>();
  const actualExpensesByCategoryAndMonth = new Map<string, Map<string, number>>();
  const actualExpensesByCategoryYear = new Map<string, number>();

  for (const exp of expenses) {
    const expMonth = resolveExpenseMonth(exp);
    if (!expMonth.startsWith(`${year}-`)) continue;
    const cat = exp.category || 'אחר';
    const amt = Math.round(exp.amountAgorot || 0);

    actualExpensesByMonth.set(expMonth, (actualExpensesByMonth.get(expMonth) || 0) + amt);
    actualExpensesByCategoryYear.set(cat, (actualExpensesByCategoryYear.get(cat) || 0) + amt);

    if (!actualExpensesByCategoryAndMonth.has(cat)) {
      actualExpensesByCategoryAndMonth.set(cat, new Map());
    }
    const catMap = actualExpensesByCategoryAndMonth.get(cat)!;
    catMap.set(expMonth, (catMap.get(expMonth) || 0) + amt);
  }

  // 4. Build 12 monthly rows
  const monthlyRows: MonthlyBudgetRow[] = monthsOfYear.map((month) => {
    const rate = getEffectiveRate(rates, month);
    let expectedIncomeAgorot = 0;
    for (const apt of apartments) {
      const multiplier = getApartmentMultiplier(apt, month, occupancyRecords);
      expectedIncomeAgorot += calculateBaseMonthlyCharge(rate, multiplier);
    }

    const actualIncomeAgorot = actualIncomeByMonth.get(month) || 0;
    const actualExpensesAgorot = actualExpensesByMonth.get(month) || 0;

    return {
      month,
      expectedIncomeAgorot,
      actualIncomeAgorot,
      incomeVarianceAgorot: actualIncomeAgorot - expectedIncomeAgorot,
      expectedRecurringAgorot: totalExpectedRecurringMonthlyAgorot,
      expectedVariableAgorot: totalExpectedVariableMonthlyAgorot,
      expectedExpensesAgorot: totalExpectedExpensesMonthlyAgorot,
      actualExpensesAgorot,
      expenseVarianceAgorot: totalExpectedExpensesMonthlyAgorot - actualExpensesAgorot,
      expectedNetAgorot: expectedIncomeAgorot - totalExpectedExpensesMonthlyAgorot,
      actualNetAgorot: actualIncomeAgorot - actualExpensesAgorot
    };
  });

  // 5. Build category breakdown rows (union of shared categories + any observed categories)
  const allCategoriesSet = new Set<string>([
    ...expenseCategories,
    ...recurringByCategory.keys(),
    ...variableExpectedMonthlyByCategory.keys(),
    ...actualExpensesByCategoryYear.keys()
  ]);

  const categoryRows: CategoryBudgetRow[] = Array.from(allCategoriesSet)
    .map((category) => {
      const isRecurring = recurringByCategory.has(category);
      const expectedMonthlyAgorot = isRecurring
        ? recurringByCategory.get(category) || 0
        : variableExpectedMonthlyByCategory.get(category) || 0;
      const expectedAnnualAgorot = expectedMonthlyAgorot * 12;
      const actualAnnualAgorot = actualExpensesByCategoryYear.get(category) || 0;
      const varianceAgorot = expectedAnnualAgorot - actualAnnualAgorot;
      const utilizationPct =
        expectedAnnualAgorot > 0
          ? Math.round((actualAnnualAgorot / expectedAnnualAgorot) * 100)
          : actualAnnualAgorot > 0
            ? 100
            : 0;

      const monthlyActuals: Record<string, number> = {};
      const catMonthMap = actualExpensesByCategoryAndMonth.get(category);
      for (const m of monthsOfYear) {
        monthlyActuals[m] = catMonthMap?.get(m) || 0;
      }

      return {
        category,
        kind: isRecurring ? ('RECURRING' as const) : ('VARIABLE' as const),
        expectedMonthlyAgorot,
        expectedAnnualAgorot,
        actualAnnualAgorot,
        varianceAgorot,
        utilizationPct,
        monthlyActuals
      };
    })
    .filter((row) => row.expectedAnnualAgorot > 0 || row.actualAnnualAgorot > 0)
    .sort((a, b) => b.expectedAnnualAgorot + b.actualAnnualAgorot - (a.expectedAnnualAgorot + a.actualAnnualAgorot));

  // 6. Annual totals
  const totals = monthlyRows.reduce(
    (acc, row) => ({
      expectedIncomeAgorot: acc.expectedIncomeAgorot + row.expectedIncomeAgorot,
      actualIncomeAgorot: acc.actualIncomeAgorot + row.actualIncomeAgorot,
      expectedRecurringAgorot: acc.expectedRecurringAgorot + row.expectedRecurringAgorot,
      expectedVariableAgorot: acc.expectedVariableAgorot + row.expectedVariableAgorot,
      expectedExpensesAgorot: acc.expectedExpensesAgorot + row.expectedExpensesAgorot,
      actualExpensesAgorot: acc.actualExpensesAgorot + row.actualExpensesAgorot,
      expectedNetAgorot: acc.expectedNetAgorot + row.expectedNetAgorot,
      actualNetAgorot: acc.actualNetAgorot + row.actualNetAgorot
    }),
    {
      expectedIncomeAgorot: 0,
      actualIncomeAgorot: 0,
      expectedRecurringAgorot: 0,
      expectedVariableAgorot: 0,
      expectedExpensesAgorot: 0,
      actualExpensesAgorot: 0,
      expectedNetAgorot: 0,
      actualNetAgorot: 0
    }
  );

  return {
    year,
    referenceMonth,
    trailingWindowStart,
    trailingWindowEnd,
    trailingMonthsCount: 12,
    monthlyRows,
    categoryRows,
    totals
  };
}
