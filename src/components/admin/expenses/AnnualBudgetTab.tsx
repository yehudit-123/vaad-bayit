import React, { useEffect, useMemo, useState } from 'react';
import {
  TrendingUp,
  TrendingDown,
  Wallet,
  Scale,
  AlertTriangle,
  CheckCircle2,
  Info,
  Calendar
} from 'lucide-react';
import {
  Apartment,
  BuildingExpense,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnerAccountSummary,
  RateRecord,
  RecurringExpense
} from '../../../types';
import { computeAnnualBudget } from '../../../domain/expensesAndBudget';
import { formatAgorot } from '../../../utils/money';
import { Card } from '../../common/Card';
import { StatTile } from '../../common/StatTile';
import { HISTORY_START_YEAR } from '../../../domain/historyStart';

export interface AnnualBudgetTabProps {
  apartments: Apartment[];
  rates: RateRecord[];
  occupancyRecords: OccupancyHistoryRecord[];
  ledgerEntries: LedgerEntry[];
  ownerSummaries?: OwnerAccountSummary[];
  expenses: BuildingExpense[];
  recurringExpenses: RecurringExpense[];
  expenseCategories: string[];
  currentMonth: string;
  /** Called with the selected year (the parent reads that year's expenses). */
  onYearChange?: (year: number) => void;
}

const HEBREW_MONTH_NAMES = [
  'ינואר',
  'פברואר',
  'מרץ',
  'אפריל',
  'מאי',
  'יוני',
  'יולי',
  'אוגוסט',
  'ספטמבר',
  'אוקטובר',
  'נובמבר',
  'דצמבר'
];

export const AnnualBudgetTab: React.FC<AnnualBudgetTabProps> = ({
  apartments,
  rates,
  occupancyRecords,
  ledgerEntries,
  ownerSummaries,
  expenses,
  recurringExpenses,
  expenseCategories,
  currentMonth,
  onYearChange
}) => {
  const defaultYear = parseInt(currentMonth.slice(0, 4), 10) || new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(defaultYear);
  // The parent reads the expenses of the selected year (and the trailing 12 months) only.
  useEffect(() => {
    onYearChange?.(selectedYear);
  }, [selectedYear, onYearChange]);

  const yearOptions = useMemo(() => {
    const years: number[] = [];
    for (let y = defaultYear + 1; y >= HISTORY_START_YEAR; y--) {
      years.push(y);
    }
    return years;
  }, [defaultYear]);

  const budget = useMemo(
    () =>
      computeAnnualBudget({
        year: selectedYear,
        apartments,
        rates,
        occupancyRecords,
        ledgerEntries,
        ownerSummaries,
        expenses,
        recurringExpenses,
        expenseCategories,
        referenceMonth: currentMonth
      }),
    [
      selectedYear,
      apartments,
      rates,
      occupancyRecords,
      ledgerEntries,
      ownerSummaries,
      expenses,
      recurringExpenses,
      expenseCategories,
      currentMonth
    ]
  );

  const expenseUtilizationPct =
    budget.totals.expectedExpensesAgorot > 0
      ? Math.round((budget.totals.actualExpensesAgorot / budget.totals.expectedExpensesAgorot) * 100)
      : 0;

  const incomeCollectionPct =
    budget.totals.expectedIncomeAgorot > 0
      ? Math.round((budget.totals.actualIncomeAgorot / budget.totals.expectedIncomeAgorot) * 100)
      : 0;

  const maxMonthlyBarAgorot = useMemo(() => {
    let maxVal = 100;
    budget.monthlyRows.forEach((r) => {
      maxVal = Math.max(
        maxVal,
        r.expectedIncomeAgorot,
        r.actualIncomeAgorot,
        r.expectedExpensesAgorot,
        r.actualExpensesAgorot
      );
    });
    return maxVal;
  }, [budget.monthlyRows]);

  return (
    <div className="space-y-6">
      {/* Header Controls & Automatic Calculation Formula */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-3xl border border-sand-200 shadow-soft">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 motif-arched bg-brand-700 text-white flex items-center justify-center shrink-0">
            <Info className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 className="font-heading font-bold text-base text-sand-900">
              תקציב שנתי אוטומטי לשנת {selectedYear}
            </h3>
            <p className="text-xs sm:text-sm text-sand-600 leading-relaxed">
              <strong>הכנסות צפויות</strong> = תעריף חודשי × סכום מכפילי כל הדירות ·{' '}
              <strong>הוצאות צפויות</strong> = הוצאות קבועות ({formatAgorot(Math.round(budget.totals.expectedRecurringAgorot / 12))}/חודש) + ממוצע הוצאות משתנות ב-12 החודשים ({budget.trailingWindowStart} עד {budget.trailingWindowEnd}: {formatAgorot(Math.round(budget.totals.expectedVariableAgorot / 12))}/חודש).
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Calendar className="w-4 h-4 text-brand-700" />
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
            aria-label="בחירת שנת תקציב"
            className="px-4 py-2 rounded-full border border-sand-300 bg-white font-heading font-bold text-sm text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                שנת {y}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Annual KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile
          title="הכנסות שנתיות (בפועל מול צפי)"
          value={<span className="tabular-nums">{formatAgorot(budget.totals.actualIncomeAgorot)}</span>}
          subtitle={`צפי שנתי: ${formatAgorot(budget.totals.expectedIncomeAgorot)} (${incomeCollectionPct}%)`}
          icon={<TrendingUp className="w-5 h-5" />}
          variant="brand"
        />
        <StatTile
          title="הוצאות שנתיות (בפועל מול צפי)"
          value={<span className="tabular-nums">{formatAgorot(budget.totals.actualExpensesAgorot)}</span>}
          subtitle={`צפי שנתי: ${formatAgorot(budget.totals.expectedExpensesAgorot)} (${expenseUtilizationPct}%)`}
          icon={<TrendingDown className="w-5 h-5" />}
          variant={expenseUtilizationPct > 100 ? 'danger' : 'accent'}
        />
        <StatTile
          title="מאזן שנתי בפועל"
          value={<span className="tabular-nums">{formatAgorot(budget.totals.actualNetAgorot)}</span>}
          subtitle={`מאזן צפוי: ${formatAgorot(budget.totals.expectedNetAgorot)}`}
          icon={<Scale className="w-5 h-5" />}
          variant={budget.totals.actualNetAgorot >= 0 ? 'info' : 'danger'}
        />
        <StatTile
          title="הרכב צפי הוצאות שנתי"
          value={<span className="tabular-nums">{formatAgorot(budget.totals.expectedExpensesAgorot)}</span>}
          subtitle={`קבועות ${formatAgorot(budget.totals.expectedRecurringAgorot)} · משתנות ${formatAgorot(budget.totals.expectedVariableAgorot)}`}
          icon={<Wallet className="w-5 h-5" />}
          variant="neutral"
        />
      </div>

      {/* Visual 12-Month Arched Bar Chart (Actual vs Expected Expenses) */}
      <Card
        title={`השוואה חודשית — בפועל מול צפי (${selectedYear})`}
        subtitle="עמודות מקושתות לפי חודש: צפי הוצאות מול הוצאות בפועל והכנסות בפועל"
      >
        <div className="h-56 flex items-end justify-between gap-2 pt-4 pb-2 px-1 overflow-x-auto">
          {budget.monthlyRows.map((row, idx) => {
            const expExpectedH = Math.max(4, Math.round((row.expectedExpensesAgorot / maxMonthlyBarAgorot) * 92));
            const expActualH = Math.max(
              row.actualExpensesAgorot > 0 ? 4 : 0,
              Math.round((row.actualExpensesAgorot / maxMonthlyBarAgorot) * 92)
            );
            const incActualH = Math.max(
              row.actualIncomeAgorot > 0 ? 4 : 0,
              Math.round((row.actualIncomeAgorot / maxMonthlyBarAgorot) * 92)
            );
            const isOver = row.actualExpensesAgorot > row.expectedExpensesAgorot && row.expectedExpensesAgorot > 0;

            return (
              <div key={row.month} className="flex-1 min-w-[44px] flex flex-col items-center gap-2 h-full justify-end">
                <div className="w-full flex items-end justify-center gap-1 h-40">
                  <div
                    className="w-2.5 sm:w-3 bg-brand-600 motif-arched-sm transition-all"
                    style={{ height: `${incActualH}%` }}
                    title={`הכנסות בפועל: ${formatAgorot(row.actualIncomeAgorot)}`}
                  />
                  <div
                    className="w-2.5 sm:w-3 bg-sand-200 motif-arched-sm transition-all"
                    style={{ height: `${expExpectedH}%` }}
                    title={`צפי הוצאות: ${formatAgorot(row.expectedExpensesAgorot)}`}
                  />
                  <div
                    className={`w-2.5 sm:w-3 motif-arched-sm transition-all ${
                      isOver ? 'bg-danger-500' : 'bg-accent-500'
                    }`}
                    style={{ height: `${expActualH}%` }}
                    title={`הוצאות בפועל: ${formatAgorot(row.actualExpensesAgorot)}`}
                  />
                </div>
                <span className="font-heading font-bold text-[12px] text-sand-600 whitespace-nowrap">
                  {HEBREW_MONTH_NAMES[idx]}
                </span>
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-5 pt-3 border-t border-sand-100 text-xs text-sand-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 motif-arched-sm bg-brand-600" />
            הכנסות בפועל
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 motif-arched-sm bg-sand-200" />
            צפי הוצאות
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 motif-arched-sm bg-accent-500" />
            הוצאות בפועל (במסגרת הצפי)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 motif-arched-sm bg-danger-500" />
            חריגה מצפי הוצאות
          </span>
        </div>
      </Card>

      {/* Table 1: Actual vs Expected by Month */}
      <Card
        title={`פירוט חודשי — הכנסות והוצאות בפועל מול צפי (${selectedYear})`}
        subtitle="הכנסות צפויות לפי תעריף × מכפילי דירות; הוצאות צפויות = קבועות + ממוצע משתנות"
      >
        <div className="overflow-x-auto">
          <table className="sticky-first w-full text-right border-collapse text-sm">
            <thead>
              <tr className="border-b border-sand-200 text-xs font-bold text-sand-500">
                <th className="py-3 px-3">חודש</th>
                <th className="py-3 px-3 text-left">הכנסה צפויה</th>
                <th className="py-3 px-3 text-left">הכנסה בפועל</th>
                <th className="py-3 px-3 text-left">הוצאה צפויה</th>
                <th className="py-3 px-3 text-left">הוצאה בפועל</th>
                <th className="py-3 px-3 text-left">הפרש הוצאות</th>
                <th className="py-3 px-3 text-left">מאזן בפועל</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sand-100">
              {budget.monthlyRows.map((row, idx) => {
                const isCurrent = row.month === currentMonth;
                const overExpense = row.expenseVarianceAgorot < 0;
                return (
                  <tr
                    key={row.month}
                    className={isCurrent ? 'bg-brand-50/70 font-semibold' : 'hover:bg-sand-50'}
                  >
                    <td className="py-3 px-3 whitespace-nowrap text-sand-900">
                      {HEBREW_MONTH_NAMES[idx]} {selectedYear}
                      {isCurrent && <span className="text-xs text-brand-700 mr-1.5">· נוכחי</span>}
                    </td>
                    <td className="py-3 px-3 text-left tabular-nums text-sand-600">
                      {formatAgorot(row.expectedIncomeAgorot)}
                    </td>
                    <td className="py-3 px-3 text-left tabular-nums font-semibold text-brand-900">
                      {formatAgorot(row.actualIncomeAgorot)}
                    </td>
                    <td className="py-3 px-3 text-left tabular-nums text-sand-600">
                      {formatAgorot(row.expectedExpensesAgorot)}
                    </td>
                    <td className="py-3 px-3 text-left tabular-nums font-semibold text-sand-900">
                      {formatAgorot(row.actualExpensesAgorot)}
                    </td>
                    <td
                      className={`py-3 px-3 text-left tabular-nums font-bold ${
                        overExpense ? 'text-danger-700' : 'text-success-700'
                      }`}
                    >
                      {row.expenseVarianceAgorot >= 0 ? '+' : ''}
                      {formatAgorot(row.expenseVarianceAgorot)}
                    </td>
                    <td
                      className={`py-3 px-3 text-left tabular-nums font-heading font-bold ${
                        row.actualNetAgorot >= 0 ? 'text-brand-800' : 'text-danger-700'
                      }`}
                    >
                      {formatAgorot(row.actualNetAgorot)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-sand-200 bg-sand-50 font-heading font-bold text-sand-900">
                <td className="py-3.5 px-3">סה״כ שנתי</td>
                <td className="py-3.5 px-3 text-left tabular-nums">
                  {formatAgorot(budget.totals.expectedIncomeAgorot)}
                </td>
                <td className="py-3.5 px-3 text-left tabular-nums text-brand-900">
                  {formatAgorot(budget.totals.actualIncomeAgorot)}
                </td>
                <td className="py-3.5 px-3 text-left tabular-nums">
                  {formatAgorot(budget.totals.expectedExpensesAgorot)}
                </td>
                <td className="py-3.5 px-3 text-left tabular-nums">
                  {formatAgorot(budget.totals.actualExpensesAgorot)}
                </td>
                <td
                  className={`py-3.5 px-3 text-left tabular-nums ${
                    budget.totals.expectedExpensesAgorot - budget.totals.actualExpensesAgorot < 0
                      ? 'text-danger-700'
                      : 'text-success-700'
                  }`}
                >
                  {formatAgorot(
                    budget.totals.expectedExpensesAgorot - budget.totals.actualExpensesAgorot
                  )}
                </td>
                <td className="py-3.5 px-3 text-left tabular-nums text-brand-900">
                  {formatAgorot(budget.totals.actualNetAgorot)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {/* Table 2: Actual vs Expected by Expense Type */}
      <Card
        title={`פירוט לפי סוג הוצאה — בפועל מול צפי (${selectedYear})`}
        subtitle="מבוסס על רשימת סוגי ההוצאה המשותפת עם ייבוא הבנק"
      >
        {budget.categoryRows.length === 0 ? (
          <p className="text-sm text-sand-500 py-6 text-center">
            טרם הוגדרו הוצאות קבועות או הוצאות בשנת {selectedYear}. הוסיפו הוצאות או הגדרות קבועות כדי לראות פילוח לפי סוג.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="sticky-first w-full text-right border-collapse text-sm">
              <thead>
                <tr className="border-b border-sand-200 text-xs font-bold text-sand-500">
                  <th className="py-3 px-3">סוג הוצאה</th>
                  <th className="py-3 px-3">בסיס חישוב</th>
                  <th className="py-3 px-3 text-left">צפי חודשי</th>
                  <th className="py-3 px-3 text-left">צפי שנתי</th>
                  <th className="py-3 px-3 text-left">בפועל ב-{selectedYear}</th>
                  <th className="py-3 px-3 text-left">הפרש</th>
                  <th className="py-3 px-3">עמידה בתקציב</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sand-100">
                {budget.categoryRows.map((row) => {
                  const isOver = row.actualAnnualAgorot > row.expectedAnnualAgorot && row.expectedAnnualAgorot > 0;
                  const barPct = Math.min(100, row.utilizationPct);
                  return (
                    <tr key={row.category} className="hover:bg-brand-50/30">
                      <td className="py-3.5 px-3 font-bold text-sand-900">{row.category}</td>
                      <td className="py-3.5 px-3 text-xs text-sand-600">
                        {row.kind === 'RECURRING' ? 'הוצאה קבועה' : 'ממוצע משתנה (12 ח׳)'}
                      </td>
                      <td className="py-3.5 px-3 text-left tabular-nums text-sand-600">
                        {formatAgorot(row.expectedMonthlyAgorot)}
                      </td>
                      <td className="py-3.5 px-3 text-left tabular-nums text-sand-700 font-medium">
                        {formatAgorot(row.expectedAnnualAgorot)}
                      </td>
                      <td className="py-3.5 px-3 text-left tabular-nums font-heading font-bold text-sand-900">
                        {formatAgorot(row.actualAnnualAgorot)}
                      </td>
                      <td
                        className={`py-3.5 px-3 text-left tabular-nums font-bold ${
                          row.varianceAgorot < 0 ? 'text-danger-700' : 'text-success-700'
                        }`}
                      >
                        {row.varianceAgorot >= 0 ? '+' : ''}
                        {formatAgorot(row.varianceAgorot)}
                      </td>
                      <td className="py-3.5 px-3 min-w-[170px]">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs font-semibold">
                            <span
                              className={`inline-flex items-center gap-1 ${
                                isOver ? 'text-danger-700' : 'text-success-700'
                              }`}
                            >
                              {isOver ? (
                                <AlertTriangle className="w-3.5 h-3.5" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              )}
                              <span>{isOver ? 'חריגה' : 'במסגרת הצפי'}</span>
                            </span>
                            <span className="tabular-nums text-sand-600">{row.utilizationPct}%</span>
                          </div>
                          <div className="w-full h-2 bg-sand-100 rounded-full overflow-hidden">
                            <div
                              className={`h-2 rounded-full ${isOver ? 'bg-danger-500' : 'bg-brand-600'}`}
                              style={{ width: `${barPct}%` }}
                            />
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
};
