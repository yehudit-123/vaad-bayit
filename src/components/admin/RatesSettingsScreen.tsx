import React, { useState } from 'react';
import { RateRecord } from '../../types';
import { Card } from '../common/Card';
import { Button } from '../common/Button';
import { Chip } from '../common/Chip';
import { Input } from '../common/Input';
import { SlidersHorizontal, Plus, AlertCircle, CheckCircle2, History } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../utils/apiClient';
import { HISTORY_START_LABEL, HISTORY_START_MONTH } from '../../domain/historyStart';
import { plainHebrewError } from '../../utils/errorMessages';

export interface RatesSettingsScreenProps {
  rates: RateRecord[];
  onRefreshData?: () => void;
}

export const RatesSettingsScreen: React.FC<RatesSettingsScreenProps> = ({
  rates,
  onRefreshData
}) => {
  const { currentUser, triggerReAuth } = useAuth();
  const [effectiveMonth, setEffectiveMonth] = useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() + 1);
    return d.toISOString().slice(0, 7);
  });
  const [amountShekels, setAmountShekels] = useState('140');
  const [reason, setReason] = useState('עדכון תעריף דמי ועד חודשי');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Sorted rates history (descending by effective month)
  const sortedRates = [...rates].sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth));
  const activeRate = sortedRates[0];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);

    const val = parseFloat(amountShekels);
    if (isNaN(val) || val <= 0) {
      setStatusMsg({ type: 'error', text: 'יש להזין סכום תעריף חיובי בש״ח' });
      return;
    }

    const executeSetRate = async () => {
      setIsSubmitting(true);
      try {
        await apiFetch('/api/ledger/set-rate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            effectiveMonth,
            amountAgorot: Math.round(val * 100),
            reason,
            adminEmail: currentUser?.email,
            adminUid: currentUser?.uid
          })
        });

        setStatusMsg({
          type: 'success',
          text: `תעריף עודכן בהצלחה ל-₪${val.toFixed(2)} החל מחודש ${effectiveMonth}!`
        });
        if (onRefreshData) onRefreshData();
      } catch (err: any) {
        setStatusMsg({ type: 'error', text: plainHebrewError(err, 'שגיאה בעדכון תעריף') });
      } finally {
        setIsSubmitting(false);
      }
    };

    triggerReAuth('עדכון תעריף דמי ועד חודשי', () => {
      executeSetRate();
    });
  };

  return (
    <div className="space-y-6 max-w-4xl mx-auto py-2" dir="rtl">
      {/* QA #20: page title like every other screen */}
      <div>
        <h1 className="text-2xl font-bold text-sand-900 flex items-center gap-2.5">
          <SlidersHorizontal className="w-6 h-6 text-brand-700" />
          <span>תעריפים</span>
        </h1>
        <p className="text-sm text-sand-600 mt-1">
          תעריף דמי הוועד החודשי לדירה, היסטוריית שינויי התעריף ועדכון תעריף מחודש מסוים.
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Active Rate Card */}
        <Card
          className="border-brand-100 bg-gradient-to-b from-brand-50/50 to-white"
          title="תעריף פעיל נוכחי"
          subtitle="סכום בסיס חודשי לדירה רגילה"
        >
          <div className="space-y-2 py-2">
            <span className="font-heading text-4xl font-extrabold text-brand-900 block">
              ₪{activeRate ? (activeRate.amountAgorot / 100).toFixed(2) : '140.00'}
            </span>
            <p className="text-xs text-sand-500 font-medium">
              בתוקף מחודש {activeRate?.effectiveMonth || HISTORY_START_MONTH}
            </p>
            <p className="text-xs text-brand-800 font-semibold pt-2">
              דירה מפוצלת עם שתי יחידות מאוכלסות: ₪
              {activeRate ? ((activeRate.amountAgorot * 2) / 100).toFixed(2) : '280.00'} (מכפיל x2)
            </p>
          </div>
        </Card>

        {/* Update Rate Form */}
        <Card
          className="md:col-span-2"
          title="עדכון תעריף חדש"
          subtitle="שינוי תעריף נרשם ביומן הפעולות ומייצר התראות לדיירים במידה וקיים קיצור כיסוי"
        >
          <form onSubmit={handleSubmit} className="space-y-4">
            {statusMsg && (
              <div
                className={`p-3.5 rounded-2xl text-xs font-bold flex items-center gap-2 ${
                  statusMsg.type === 'success'
                    ? 'bg-success-50 text-success-800 border border-success-200'
                    : 'bg-danger-50 text-danger-800 border border-danger-200'
                }`}
              >
                {statusMsg.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-success-600" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 text-danger-600" />
                )}
                <span>{statusMsg.text}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-sand-700 mb-1">
                  תעריף חודשי חדש (₪)
                </label>
                <div className="relative">
                  <input
                    aria-label="תעריף חודשי חדש (₪)"
                    type="number"
                    step="0.01"
                    min="1"
                    value={amountShekels}
                    onChange={(e) => setAmountShekels(e.target.value)}
                    className="w-full pl-8 pr-3.5 py-2.5 bg-white border border-sand-300 rounded-xl text-base font-heading font-bold focus:outline-none focus:ring-2 focus:ring-brand-700"
                    required
                  />
                  <span className="absolute left-3 top-2.5 text-sand-500 font-bold">₪</span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-sand-700 mb-1">
                  חודש תחולה (YYYY-MM)
                </label>
                <input
                  aria-label="חודש תחולה (YYYY-MM)"
                  type="month"
                  value={effectiveMonth}
                  onChange={(e) => setEffectiveMonth(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-white border border-sand-300 rounded-xl text-base font-heading focus:outline-none focus:ring-2 focus:ring-brand-700"
                  required
                />
              </div>
            </div>

            <Input
              label="סיבת עדכון התעריף (תוצג לדיירים ביומן)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="למשל: עליית מחירי תחזוקת מעליות וגינון"
            />

            <div className="flex justify-end pt-2">
              <Button
                type="submit"
                variant="primary"
                isLoading={isSubmitting}
                icon={<SlidersHorizontal className="w-4 h-4" />}
              >
                שמור תעריף חדש
              </Button>
            </div>
          </form>
        </Card>
      </div>

      {/* Rate History Table */}
      <Card title="היסטוריית תעריפי ועד הבית" subtitle={`כל התעריפים שהוגדרו מאז ${HISTORY_START_LABEL}`}>
        <div className="overflow-x-auto">
          <table className="sticky-first w-full text-right text-xs">
            <thead>
              <tr className="bg-sand-100 border-b border-sand-200 text-sand-700 font-heading">
                <th className="p-3">חודש תחולה</th>
                <th className="p-3">תעריף דירה רגילה</th>
                <th className="p-3">תעריף מפוצלת (x2)</th>
                <th className="p-3">סיבה</th>
                <th className="p-3">אושר ע״י</th>
              </tr>
            </thead>
            <tbody>
              {sortedRates.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-sand-500">
                    טרם הוגדרו תעריפים בהיסטוריה
                  </td>
                </tr>
              ) : (
                sortedRates.map((r, i) => (
                  <tr key={r.id || r.effectiveMonth} className="border-b border-sand-100 hover:bg-sand-50">
                    <td className="p-3 font-heading font-bold text-sand-900">
                      {r.effectiveMonth} {i === 0 && <Chip variant="brand" size="sm">פעיל</Chip>}
                    </td>
                    <td className="p-3 font-heading font-extrabold text-brand-900">
                      ₪{(r.amountAgorot / 100).toFixed(2)}
                    </td>
                    <td className="p-3 font-heading font-bold text-sand-700">
                      ₪{((r.amountAgorot * 2) / 100).toFixed(2)}
                    </td>
                    <td className="p-3 text-sand-600">
                      {r.reason || '—'}
                    </td>
                    <td className="p-3 text-sand-500">
                      {r.approvedByAdmin || 'מנהל המערכת'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};
