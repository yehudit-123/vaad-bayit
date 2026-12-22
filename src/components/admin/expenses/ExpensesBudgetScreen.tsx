import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Receipt, Repeat, PieChart, RefreshCw } from 'lucide-react';
import {
  Apartment,
  BuildingExpense,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnerAccountSummary,
  RateRecord,
  RecurringExpense
} from '../../../types';
import { DEFAULT_EXPENSE_CATEGORIES } from '../../../domain/bankClassification';
import { evaluateRecurringExpenseAlerts } from '../../../domain/expensesAndBudget';
import { apiFetch, authApiFetch } from '../../../utils/apiClient';
import { Tabs } from '../../common/Tabs';
import { Button } from '../../common/Button';
import { LoadingSkeleton } from '../../common/LoadingSkeleton';
import { ErrorState } from '../../common/ErrorState';
import { ExpensesListTab } from './ExpensesListTab';
import { RecurringExpensesTab } from './RecurringExpensesTab';
import { AnnualBudgetTab } from './AnnualBudgetTab';
import { clearArchiveDocuments } from '../../../utils/documentsArchiveCache';
import { useBudgetExpenses } from './useBudgetExpenses';
import { ExpenseFormModal } from './ExpenseFormModal';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import { plainHebrewError } from '../../../utils/errorMessages';

export interface ExpensesBudgetScreenProps {
  apartments: Apartment[];
  rates: RateRecord[];
  occupancyRecords: OccupancyHistoryRecord[];
  ledgerEntries: LedgerEntry[];
  ownerSummaries?: OwnerAccountSummary[];
  onDataChanged?: () => void;
}

export const ExpensesBudgetScreen: React.FC<ExpensesBudgetScreenProps> = ({
  apartments,
  rates,
  occupancyRecords,
  ledgerEntries,
  ownerSummaries,
  onDataChanged
}) => {
  const currentMonth = useMemo(() => new Date().toISOString().slice(0, 7), []);
  const [activeTab, setActiveTab] = useState<'list' | 'recurring' | 'budget'>('list');

  const [expenses, setExpenses] = useState<BuildingExpense[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // The annual budget reads only the months it shows (useBudgetExpenses), for the selected year.
  const [budgetYear, setBudgetYear] = useState<number>(() => parseInt(currentMonth.slice(0, 4), 10) || new Date().getFullYear());

  const { expenses: budgetExpenses, reset: resetBudgetExpenses } = useBudgetExpenses(activeTab === 'budget', currentMonth, budgetYear, expenses);

  const [recurringExpenses, setRecurringExpenses] = useState<RecurringExpense[]>([]);
  const [expenseCategories, setExpenseCategories] = useState<string[]>(DEFAULT_EXPENSE_CATEGORIES);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<BuildingExpense | null>(null);
  const [previewExpense, setPreviewExpense] = useState<BuildingExpense | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    resetBudgetExpenses();
    try {
      const [expRes, recRes, catRes] = await Promise.all([
        authApiFetch<{
          success: boolean;
          expenses: BuildingExpense[];
          hasMore?: boolean;
          nextCursor?: string | null;
        }>('/api/expenses?pageSize=50'),
        authApiFetch<{
          success: boolean;
          recurringExpenses: RecurringExpense[];
        }>(`/api/recurring-expenses?month=${currentMonth}`),
        apiFetch<{
          success: boolean;
          expenseCategories: string[];
          incomeCategories?: string[];
        }>('/api/bank/categories')
      ]);

      setExpenses(expRes.expenses || []);
      setHasMore(Boolean(expRes.hasMore));
      setNextCursor(expRes.nextCursor || null);
      setRecurringExpenses(recRes.recurringExpenses || []);
      if (Array.isArray(catRes.expenseCategories) && catRes.expenseCategories.length > 0) {
        setExpenseCategories(catRes.expenseCategories);
      }
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בטעינת נתוני הוצאות ותקציב'));
    } finally {
      setLoading(false);
    }
  }, [currentMonth]);

  const loadMoreExpenses = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const expRes = await authApiFetch<{
        success: boolean;
        expenses: BuildingExpense[];
        hasMore?: boolean;
        nextCursor?: string | null;
      }>(`/api/expenses?pageSize=50&cursor=${encodeURIComponent(nextCursor)}`);

      setExpenses((prev) => {
        const seen = new Set(prev.map((e) => e.id));
        const merged = [...prev];
        for (const item of expRes.expenses || []) {
          if (!seen.has(item.id)) merged.push(item);
        }
        return merged;
      });
      setHasMore(Boolean(expRes.hasMore));
      setNextCursor(expRes.nextCursor || null);
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בטעינת הוצאות נוספות'));
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);


  const missingRecurringCount = useMemo(() => {
    const alerts = evaluateRecurringExpenseAlerts(recurringExpenses, expenses, currentMonth);
    return alerts.filter((a) => a.status === 'MISSING_ALERT').length;
  }, [recurringExpenses, expenses, currentMonth]);

  const handleSavedExpense = () => {
    clearArchiveDocuments();
    loadAll();
    onDataChanged?.();
  };

  const handleDeleteExpense = async (expense: BuildingExpense) => {
    try {
      await authApiFetch(`/api/expenses/${expense.id}`, { method: 'DELETE' });
      clearArchiveDocuments();
      loadAll();
      onDataChanged?.();
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה במחיקת ההוצאה'));
    }
  };

  if (loading && expenses.length === 0 && recurringExpenses.length === 0) {
    return <LoadingSkeleton type="table" />;
  }

  if (error && expenses.length === 0) {
    return <ErrorState message={error} onRetry={loadAll} />;
  }

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-heading text-2xl font-extrabold text-sand-900">
            הוצאות הבניין ותקציב שנתי
          </h2>
          <p className="text-sm text-sand-500 mt-0.5">
            ניהול הוצאות שוטפות וחשבוניות בענן, מעקב הוצאות קבועות מול הבנק, ותקציב שנתי אוטומטי
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          icon={<RefreshCw className="w-4 h-4" />}
          onClick={loadAll}
        >
          רענון נתונים
        </Button>
      </div>

      {error && (
        <div className="p-3.5 rounded-2xl bg-danger-50 border border-danger-200 text-danger-800 text-sm">
          {error}
        </div>
      )}

      <Tabs
        activeTab={activeTab}
        onChange={(id) => setActiveTab(id as 'list' | 'recurring' | 'budget')}
        tabs={[
          {
            id: 'list',
            label: 'רשימת הוצאות',
            icon: <Receipt className="w-4 h-4" />
          },
          {
            id: 'recurring',
            label: 'הוצאות קבועות והתראות',
            icon: <Repeat className="w-4 h-4" />,
            badge:
              missingRecurringCount > 0 ? (
                <span className="px-1.5 py-0.5 text-[12px] font-bold rounded-full bg-danger-500 text-white">
                  {missingRecurringCount}
                </span>
              ) : undefined
          },
          {
            id: 'budget',
            label: 'תקציב שנתי',
            icon: <PieChart className="w-4 h-4" />
          }
        ]}
      />

      {activeTab === 'list' && (
        <div className="space-y-4">
          <ExpensesListTab
            expenses={expenses}
            expenseCategories={expenseCategories}
            currentMonth={currentMonth}
            onAddExpense={() => {
              setEditingExpense(null);
              setFormOpen(true);
            }}
            onEditExpense={(exp) => {
              setEditingExpense(exp);
              setFormOpen(true);
            }}
            onDeleteExpense={handleDeleteExpense}
            onPreviewInvoice={(exp) => setPreviewExpense(exp)}
          />
          {hasMore && nextCursor && (
            <div className="flex justify-center">
              <Button
                variant="outline"
                size="sm"
                onClick={loadMoreExpenses}
                disabled={loadingMore}
                icon={<RefreshCw className={`w-4 h-4 ${loadingMore ? 'animate-spin' : ''}`} />}
              >
                {loadingMore ? 'טוען הוצאות נוספות...' : 'טען 50 הוצאות נוספות'}
              </Button>
            </div>
          )}
        </div>
      )}

      {activeTab === 'recurring' && (
        <RecurringExpensesTab
          recurringExpenses={recurringExpenses}
          expenses={expenses}
          expenseCategories={expenseCategories}
          currentMonth={currentMonth}
          onChanged={() => {
            clearArchiveDocuments();
            loadAll();
            onDataChanged?.();
          }}
        />
      )}

      {activeTab === 'budget' && (
        <AnnualBudgetTab
          apartments={apartments}
          rates={rates}
          occupancyRecords={occupancyRecords}
          ledgerEntries={ledgerEntries}
          ownerSummaries={ownerSummaries}
          expenses={budgetExpenses ?? expenses}
          recurringExpenses={recurringExpenses}
          expenseCategories={expenseCategories}
          currentMonth={currentMonth}
          onYearChange={setBudgetYear}
        />
      )}

      <ExpenseFormModal
        isOpen={formOpen}
        onClose={() => setFormOpen(false)}
        editingExpense={editingExpense}
        expenseCategories={expenseCategories}
        onCategoryAdded={(cats) => setExpenseCategories(cats)}
        onSaved={handleSavedExpense}
      />

      <InvoicePreviewModal
        isOpen={Boolean(previewExpense)}
        onClose={() => setPreviewExpense(null)}
        invoiceUrl={previewExpense?.invoiceUrl || null}
        invoiceFileName={previewExpense?.invoiceFileName}
        title={
          previewExpense
            ? `חשבונית: ${previewExpense.category} — ${previewExpense.description}`
            : 'צפייה בחשבונית'
        }
      />
    </div>
  );
};
