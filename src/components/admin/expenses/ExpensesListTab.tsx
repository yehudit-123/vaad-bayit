import React, { useMemo, useState } from 'react';
import {
  Search,
  Plus,
  FileText,
  Pencil,
  Trash2,
  Landmark,
  Receipt,
  Calendar,
  Filter
} from 'lucide-react';
import { BuildingExpense } from '../../../types';
import { resolveExpenseMonth } from '../../../domain/expensesAndBudget';
import { formatAgorot } from '../../../utils/money';
import { Card } from '../../common/Card';
import { StatTile } from '../../common/StatTile';
import { Button } from '../../common/Button';
import { EmptyState } from '../../common/EmptyState';

export interface ExpensesListTabProps {
  expenses: BuildingExpense[];
  expenseCategories: string[];
  currentMonth: string;
  onAddExpense: () => void;
  onEditExpense: (expense: BuildingExpense) => void;
  onDeleteExpense: (expense: BuildingExpense) => void;
  onPreviewInvoice: (expense: BuildingExpense) => void;
}

export const ExpensesListTab: React.FC<ExpensesListTabProps> = ({
  expenses,
  expenseCategories,
  currentMonth,
  onAddExpense,
  onEditExpense,
  onDeleteExpense,
  onPreviewInvoice
}) => {
  const [searchText, setSearchText] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'BANK' | 'MANUAL'>('ALL');
  const [invoiceFilter, setInvoiceFilter] = useState<'ALL' | 'WITH' | 'WITHOUT'>('ALL');

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    expenses.forEach((e) => {
      const m = resolveExpenseMonth(e);
      if (m) set.add(m);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [expenses]);

  const filteredExpenses = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return expenses.filter((exp) => {
      if (selectedCategory !== 'ALL' && exp.category !== selectedCategory) return false;
      if (selectedMonth !== 'ALL' && resolveExpenseMonth(exp) !== selectedMonth) return false;
      if (sourceFilter === 'BANK' && !exp.recordedFromBankImport) return false;
      if (sourceFilter === 'MANUAL' && exp.recordedFromBankImport) return false;
      if (invoiceFilter === 'WITH' && !exp.invoiceUrl) return false;
      if (invoiceFilter === 'WITHOUT' && exp.invoiceUrl) return false;

      if (q) {
        const hay = `${exp.description} ${exp.category} ${exp.supplierName || ''} ${exp.paymentReference || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [expenses, searchText, selectedCategory, selectedMonth, sourceFilter, invoiceFilter]);

  const stats = useMemo(() => {
    const filteredTotal = filteredExpenses.reduce((sum, e) => sum + e.amountAgorot, 0);
    const thisMonthTotal = expenses
      .filter((e) => resolveExpenseMonth(e) === currentMonth)
      .reduce((sum, e) => sum + e.amountAgorot, 0);
    const withInvoices = expenses.filter((e) => Boolean(e.invoiceUrl)).length;
    const bankCount = expenses.filter((e) => Boolean(e.recordedFromBankImport)).length;
    return { filteredTotal, thisMonthTotal, withInvoices, bankCount };
  }, [filteredExpenses, expenses, currentMonth]);

  const hasActiveFilters =
    searchText.trim() !== '' ||
    selectedCategory !== 'ALL' ||
    selectedMonth !== 'ALL' ||
    sourceFilter !== 'ALL' ||
    invoiceFilter !== 'ALL';

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile
          title="סה״כ הוצאות מסוננות"
          value={<span className="tabular-nums">{formatAgorot(stats.filteredTotal)}</span>}
          subtitle={`${filteredExpenses.length} תנועות מוצגות`}
          icon={<Receipt className="w-5 h-5" />}
          variant="brand"
        />
        <StatTile
          title={`הוצאות חודש ${currentMonth}`}
          value={<span className="tabular-nums">{formatAgorot(stats.thisMonthTotal)}</span>}
          subtitle="בפועל החודש (בנק + ידני)"
          icon={<Calendar className="w-5 h-5" />}
          variant="accent"
        />
        <StatTile
          title="תנועות מדפי בנק"
          value={<span className="tabular-nums">{stats.bankCount}</span>}
          subtitle={`מתוך ${expenses.length} הוצאות סה״כ`}
          icon={<Landmark className="w-5 h-5" />}
          variant="info"
        />
        <StatTile
          title="חשבוניות מצורפות"
          value={<span className="tabular-nums">{stats.withInvoices}</span>}
          subtitle="שמורות ב-Cloud Storage"
          icon={<FileText className="w-5 h-5" />}
          variant="neutral"
        />
      </div>

      {/* Filters + List Card */}
      <Card
        title="רשימת הוצאות הבניין"
        subtitle="סינון לפי תאריך, סוג הוצאה (רשימה משותפת עם ייבוא הבנק), מקור וחשבונית"
        action={
          <Button
            variant="primary"
            size="sm"
            icon={<Plus className="w-4 h-4" />}
            onClick={onAddExpense}
          >
            הוספת הוצאה ידנית
          </Button>
        }
      >
        {/* Filter Controls */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-3 pb-5 mb-5 border-b border-sand-100">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-sand-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="חיפוש הוצאות"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="חיפוש לפי תיאור, סוג הוצאה או אסמכתא..."
              className="w-full pr-10 pl-3.5 py-2.5 rounded-xl border border-sand-200 bg-sand-50/70 focus:bg-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-600"
            />
          </div>

          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="px-3 py-2.5 rounded-xl border border-sand-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-600"
            aria-label="סינון לפי סוג הוצאה"
          >
            <option value="ALL">כל סוגי ההוצאה</option>
            {expenseCategories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="px-3 py-2.5 rounded-xl border border-sand-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-600"
            aria-label="סינון לפי חודש"
          >
            <option value="ALL">כל החודשים</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          {/* QA #14: the two filters get their own column and wrap instead of being cut off. */}
          <div className="flex flex-wrap gap-2 lg:col-span-2 min-w-0">
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value as any)}
              className="flex-1 min-w-[8.5rem] px-2.5 py-2.5 rounded-xl border border-sand-200 bg-white text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-600"
              aria-label="סינון לפי מקור"
            >
              <option value="ALL">כל המקורות</option>
              <option value="BANK">יובא מהבנק</option>
              <option value="MANUAL">רישום ידני</option>
            </select>
            <select
              value={invoiceFilter}
              onChange={(e) => setInvoiceFilter(e.target.value as any)}
              className="flex-1 min-w-[8.5rem] px-2.5 py-2.5 rounded-xl border border-sand-200 bg-white text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-600"
              aria-label="סינון לפי חשבונית"
            >
              <option value="ALL">חשבונית: הכל</option>
              <option value="WITH">עם חשבונית</option>
              <option value="WITHOUT">ללא חשבונית</option>
            </select>
          </div>
        </div>

        {hasActiveFilters && (
          <div className="flex items-center justify-between mb-4 text-xs text-sand-600">
            <span className="inline-flex items-center gap-1.5">
              <Filter className="w-3.5 h-3.5 text-brand-700" />
              מציג {filteredExpenses.length} מתוך {expenses.length} הוצאות
            </span>
            <button
              type="button"
              onClick={() => {
                setSearchText('');
                setSelectedCategory('ALL');
                setSelectedMonth('ALL');
                setSourceFilter('ALL');
                setInvoiceFilter('ALL');
              }}
              className="font-bold text-brand-700 hover:underline cursor-pointer"
            >
              איפוס סינון
            </button>
          </div>
        )}

        {filteredExpenses.length === 0 ? (
          <EmptyState
            icon={<Receipt className="w-8 h-8 text-brand-700" />}
            title={expenses.length === 0 ? 'טרם נרשמו הוצאות בבניין' : 'אין הוצאות התואמות לסינון'}
            description={
              expenses.length === 0
                ? 'ניתן להוסיף הוצאה ידנית עם חשבונית סרוקה או לייבא תנועות מדף החשבון של הבנק.'
                : 'נסו לשנות או לאפס את מסנני החיפוש.'
            }
            action={
              expenses.length === 0 ? (
                <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={onAddExpense}>
                  הוספת הוצאה ראשונה
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="sticky-first w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-sand-200 text-xs font-bold text-sand-500">
                  <th className="py-3 px-3">תאריך</th>
                  <th className="py-3 px-3">סוג הוצאה</th>
                  <th className="py-3 px-3">תיאור</th>
                  <th className="py-3 px-3">מקור</th>
                  <th className="py-3 px-3">חשבונית</th>
                  <th className="py-3 px-3 text-left">סכום</th>
                  <th className="py-3 px-3 text-center">פעולות</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sand-100 text-sm">
                {filteredExpenses.map((exp) => (
                  <tr key={exp.id} className="hover:bg-brand-50/40 transition-colors">
                    <td className="py-3.5 px-3 whitespace-nowrap font-medium text-sand-700 tabular-nums">
                      {exp.date || `${exp.month}-01`}
                    </td>
                    <td className="py-3.5 px-3 whitespace-nowrap font-semibold text-brand-900">
                      {exp.category}
                    </td>
                    <td className="py-3.5 px-3 min-w-[200px]">
                      <p className="text-sand-900 font-medium">{exp.description}</p>
                      {(exp.paymentReference || exp.supplierName) && (
                        <p className="text-xs text-sand-500 mt-0.5">
                          {[exp.supplierName, exp.paymentReference ? `אסמכתא: ${exp.paymentReference}` : '']
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                    </td>
                    <td className="py-3.5 px-3 whitespace-nowrap text-xs text-sand-600">
                      {exp.recordedFromBankImport
                        ? 'ייבוא בנק'
                        : exp.relatedRefundEntryId
                          ? 'החזר לדייר'
                          : 'רישום ידני'}
                    </td>
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      {exp.invoiceUrl ? (
                        <button
                          type="button"
                          onClick={() => onPreviewInvoice(exp)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-brand-800 bg-brand-50 hover:bg-brand-100 border border-brand-200 transition cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>צפייה</span>
                        </button>
                      ) : (
                        <span className="text-xs text-sand-500">—</span>
                      )}
                    </td>
                    <td className="py-3.5 px-3 whitespace-nowrap text-left font-heading font-bold text-sand-900 tabular-nums">
                      {formatAgorot(exp.amountAgorot)}
                    </td>
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => onEditExpense(exp)}
                          className="p-2 rounded-lg text-sand-500 hover:text-brand-700 hover:bg-brand-50 transition cursor-pointer"
                          title="עריכת הוצאה"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteExpense(exp)}
                          className="p-2 rounded-lg text-sand-500 hover:text-danger-600 hover:bg-danger-50 transition cursor-pointer"
                          title="מחיקת הוצאה"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
};
