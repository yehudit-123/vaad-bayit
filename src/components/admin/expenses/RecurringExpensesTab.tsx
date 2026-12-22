import React, { useMemo, useState } from 'react';
import {
  Repeat,
  Plus,
  Pencil,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  AlertCircle
} from 'lucide-react';
import {
  BuildingExpense,
  RecurringExpense,
  RecurringExpenseAlert
} from '../../../types';
import { evaluateRecurringExpenseAlerts } from '../../../domain/expensesAndBudget';
import { GARDEN_CLEANING_CATEGORY } from '../../../domain/bankClassification';
import { authApiFetch } from '../../../utils/apiClient';
import { formatAgorot } from '../../../utils/money';
import { Card } from '../../common/Card';
import { Button } from '../../common/Button';
import { Modal } from '../../common/Modal';
import { EmptyState } from '../../common/EmptyState';
import { plainHebrewError } from '../../../utils/errorMessages';

export interface RecurringExpensesTabProps {
  recurringExpenses: RecurringExpense[];
  expenses: BuildingExpense[];
  expenseCategories: string[];
  currentMonth: string;
  onChanged: () => void;
}

export const RecurringExpensesTab: React.FC<RecurringExpensesTabProps> = ({
  recurringExpenses,
  expenses,
  expenseCategories,
  currentMonth,
  onChanged
}) => {
  const [inspectMonth, setInspectMonth] = useState(currentMonth);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<RecurringExpense | null>(null);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(GARDEN_CLEANING_CATEGORY);
  const [amountShekels, setAmountShekels] = useState('');
  const [expectedDay, setExpectedDay] = useState('10');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const alerts: RecurringExpenseAlert[] = useMemo(
    () => evaluateRecurringExpenseAlerts(recurringExpenses, expenses, inspectMonth),
    [recurringExpenses, expenses, inspectMonth]
  );

  const alertById = useMemo(() => {
    const map = new Map<string, RecurringExpenseAlert>();
    alerts.forEach((a) => map.set(a.recurring.id, a));
    return map;
  }, [alerts]);

  const missingAlerts = useMemo(
    () => alerts.filter((a) => a.status === 'MISSING_ALERT'),
    [alerts]
  );

  const totalMonthlyRecurringAgorot = useMemo(
    () =>
      recurringExpenses
        .filter((r) => r.active !== false)
        .reduce((sum, r) => sum + r.expectedAmountAgorot, 0),
    [recurringExpenses]
  );

  const openCreateModal = () => {
    setEditing(null);
    setTitle('');
    setCategory(expenseCategories.includes(GARDEN_CLEANING_CATEGORY) ? GARDEN_CLEANING_CATEGORY : expenseCategories[0] || 'אחר');
    setAmountShekels('');
    setExpectedDay('10');
    setActive(true);
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (rec: RecurringExpense) => {
    setEditing(rec);
    setTitle(rec.title);
    setCategory(rec.category);
    setAmountShekels((rec.expectedAmountAgorot / 100).toFixed(2));
    setExpectedDay(String(rec.expectedDayOfMonth || 10));
    setActive(rec.active !== false);
    setError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsedShekels = Number(amountShekels);
    const dayNum = Math.round(Number(expectedDay));

    if (!title.trim()) {
      setError('יש להזין שם להוצאה הקבועה (למשל גינון וניקיון)');
      return;
    }
    if (!Number.isFinite(parsedShekels) || parsedShekels <= 0) {
      setError('יש להזין סכום צפוי חיובי בשקלים');
      return;
    }
    if (!Number.isFinite(dayNum) || dayNum < 1 || dayNum > 28) {
      setError('יום החיוב בחודש חייב להיות בין 1 ל-28');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        category,
        expectedAmountAgorot: Math.round(parsedShekels * 100),
        expectedDayOfMonth: dayNum,
        active
      };
      if (editing) {
        await authApiFetch(`/api/recurring-expenses/${editing.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      } else {
        await authApiFetch('/api/recurring-expenses', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      }
      setModalOpen(false);
      onChanged();
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בשמירת ההוצאה הקבועה'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (rec: RecurringExpense) => {
    try {
      await authApiFetch(`/api/recurring-expenses/${rec.id}`, { method: 'DELETE' });
      onChanged();
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה במחיקת ההוצאה הקבועה'));
    }
  };

  const renderStatus = (alert?: RecurringExpenseAlert, isActive?: boolean) => {
    if (!isActive) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sand-500">
          <Clock className="w-4 h-4" />
          מושבתת
        </span>
      );
    }
    if (!alert) return null;

    switch (alert.status) {
      case 'FOUND_IN_BANK':
        return (
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-success-700">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              נמצאה בבנק ({alert.actualDate} · {formatAgorot(alert.actualAmountAgorot || 0)})
            </span>
          </div>
        );
      case 'MISSING_ALERT':
        return (
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-danger-700">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              חסרה בשורות הבנק של {inspectMonth}
              {alert.matchedExpenseId ? ' (נרשמה ידנית בלבד)' : ''}
            </span>
          </div>
        );
      case 'MANUAL_ONLY':
        return (
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-accent-700">
            <Info className="w-4 h-4 shrink-0" />
            <span>נרשמה ידנית (טרם נמצאה בדף הבנק)</span>
          </div>
        );
      default:
        return (
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700">
            <Clock className="w-4 h-4 shrink-0" />
            <span>צפויה ביום {alert.recurring.expectedDayOfMonth} לחודש</span>
          </div>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Missing-from-bank alert banner */}
      {missingAlerts.length > 0 && (
        <div className="p-4 sm:p-5 rounded-3xl bg-accent-50 border border-accent-200 flex items-start gap-3.5">
          <div className="w-10 h-10 motif-arched bg-accent-600 text-white flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h4 className="font-heading font-bold text-base text-accent-950">
              {missingAlerts.length} הוצאות קבועות לא נמצאו בשורות הבנק לחודש {inspectMonth}
            </h4>
            <p className="text-sm text-accent-900">
              {missingAlerts
                .map(
                  (a) =>
                    `${a.recurring.title} (צפי ${formatAgorot(a.recurring.expectedAmountAgorot)} ביום ${a.recurring.expectedDayOfMonth})`
                )
                .join(' · ')}
            </p>
          </div>
        </div>
      )}

      <Card
        title="הוצאות קבועות ומעקב התאמה לבנק"
        subtitle={`סה״כ צפי קבוע חודשי: ${formatAgorot(totalMonthlyRecurringAgorot)} (משמש גם לחישוב התקציב השנתי)`}
        action={
          <div className="flex items-center gap-2.5 flex-wrap">
            <label className="flex items-center gap-2 text-xs font-semibold text-sand-600">
              <span>בדיקת חודש:</span>
              <input
                type="month"
                value={inspectMonth}
                onChange={(e) => setInspectMonth(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-sand-200 bg-white text-sm font-medium focus:outline-none focus:ring-2 focus:ring-brand-600"
              />
            </label>
            <Button
              variant="primary"
              size="sm"
              icon={<Plus className="w-4 h-4" />}
              onClick={openCreateModal}
            >
              הגדרת הוצאה קבועה
            </Button>
          </div>
        }
      >
        {recurringExpenses.length === 0 ? (
          <EmptyState
            icon={<Repeat className="w-8 h-8 text-brand-700" />}
            title="טרם הוגדרו הוצאות קבועות"
            description="הגדירו הוצאות קבועות כמו גינון וניקיון או חשמל עם סכום צפוי ויום חיוב בחודש כדי לקבל התראה אוטומטית כשהן חסרות בדף הבנק."
            action={
              <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={openCreateModal}>
                הוספת הוצאה קבועה ראשונה
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="sticky-first w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-sand-200 text-xs font-bold text-sand-500">
                  <th className="py-3 px-3">שם ההוצאה</th>
                  <th className="py-3 px-3">סוג הוצאה</th>
                  <th className="py-3 px-3 text-center">יום צפוי בחודש</th>
                  <th className="py-3 px-3 text-left">סכום חודשי צפוי</th>
                  <th className="py-3 px-3">סטטוס בחודש {inspectMonth}</th>
                  <th className="py-3 px-3 text-center">פעולות</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sand-100 text-sm">
                {recurringExpenses.map((rec) => {
                  const alert = alertById.get(rec.id);
                  const isMissing = alert?.status === 'MISSING_ALERT';
                  return (
                    <tr
                      key={rec.id}
                      className={`transition-colors ${
                        isMissing ? 'bg-danger-50/50 hover:bg-danger-50' : 'hover:bg-brand-50/40'
                      }`}
                    >
                      <td className="py-3.5 px-3 font-bold text-sand-900">{rec.title}</td>
                      <td className="py-3.5 px-3 text-brand-900 font-semibold">{rec.category}</td>
                      <td className="py-3.5 px-3 text-center tabular-nums font-medium text-sand-700">
                        {rec.expectedDayOfMonth} לחודש
                      </td>
                      <td className="py-3.5 px-3 text-left font-heading font-bold text-sand-900 tabular-nums">
                        {formatAgorot(rec.expectedAmountAgorot)}
                      </td>
                      <td className="py-3.5 px-3">{renderStatus(alert, rec.active !== false)}</td>
                      <td className="py-3.5 px-3">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(rec)}
                            className="p-2 rounded-lg text-sand-500 hover:text-brand-700 hover:bg-brand-50 transition cursor-pointer"
                            title="עריכה"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(rec)}
                            className="p-2 rounded-lg text-sand-500 hover:text-danger-600 hover:bg-danger-50 transition cursor-pointer"
                            title="מחיקה"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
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

      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'עריכת הוצאה קבועה' : 'הגדרת הוצאה קבועה חדשה'}
        description="הוצאות קבועות נבדקות אוטומטית מול שורות דף הבנק ומתעדכנות בתקציב השנתי."
        maxWidth="md"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {error && (
            <div className="flex items-center gap-2 p-3 rounded-xl bg-danger-50 border border-danger-200 text-danger-800 text-sm">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-sm font-semibold text-sand-700 mb-1.5">
              שם ההוצאה הקבועה *
            </label>
            <input
              aria-label="שם ההוצאה הקבועה"
              type="text"
              required
              placeholder="למשל: גינון וניקיון חודשי"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-sand-300 text-base focus:outline-none focus:ring-2 focus:ring-brand-600"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-sand-700 mb-1.5">
              סוג הוצאה (רשימה משותפת) *
            </label>
            <select
              aria-label="סוג הוצאה (רשימה משותפת)"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-sand-300 text-base bg-white focus:outline-none focus:ring-2 focus:ring-brand-600"
            >
              {expenseCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-semibold text-sand-700 mb-1.5">
                סכום חודשי צפוי (₪) *
              </label>
              <input
                aria-label="סכום חודשי צפוי (₪)"
                type="number"
                step="0.01"
                min="1"
                required
                value={amountShekels}
                onChange={(e) => setAmountShekels(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-sand-300 text-base tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-600"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-sand-700 mb-1.5">
                יום צפוי בחודש (1-28) *
              </label>
              <input
                aria-label="יום צפוי בחודש (1-28)"
                type="number"
                min="1"
                max="28"
                required
                value={expectedDay}
                onChange={(e) => setExpectedDay(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-sand-300 text-base tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-600"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="w-5 h-5 rounded border-sand-300 text-brand-700 focus:ring-brand-600"
            />
            <span className="text-sm font-semibold text-sand-700">
              הוצאה פעילה (כלולה בהתראות ובתקציב השנתי)
            </span>
          </label>

          <div className="dialog-actions flex items-center justify-end gap-3 pt-3 border-t border-sand-100">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              ביטול
            </Button>
            <Button type="submit" variant="primary" isLoading={saving}>
              {editing ? 'שמירת שינויים' : 'הוספת הגדרה'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
