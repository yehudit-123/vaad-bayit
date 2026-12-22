import React, { useEffect, useState } from 'react';
import { X, PlusCircle, ExternalLink } from 'lucide-react';
import { authApiFetch } from '../../../utils/apiClient';
import { formatAgorot } from '../../../utils/money';
import { formatGregorianDate } from '../../../utils/date';
import { paymentMethodToHebrew } from '../../../domain/verifiedDocuments';
import type { MonthMovement } from '../../../domain/monthMovements';
import type { OwnerAccount } from '../../../types';
import { Button } from '../../common/Button';

/** The month's movements (payments and expenses, by date), reloaded when the data changes. */
export function useMonthMovements(month: string | null): { movements: MonthMovement[]; loaded: boolean; error: string | null } {
  const [state, setState] = useState<{ month: string | null; movements: MonthMovement[]; error: string | null }>({ month: null, movements: [], error: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const onRefreshed = () => setTick((t) => t + 1);
    window.addEventListener('app:data-refreshed', onRefreshed);
    return () => window.removeEventListener('app:data-refreshed', onRefreshed);
  }, []);

  useEffect(() => {
    if (!month) return;
    let cancelled = false;
    authApiFetch<{ success: boolean; movements: MonthMovement[] }>(`/api/admin/reports/month-movements?month=${encodeURIComponent(month)}`)
      .then((res) => {
        if (!cancelled) setState({ month, movements: res?.movements || [], error: null });
      })
      .catch(() => {
        if (!cancelled) setState({ month, movements: [], error: 'לא הצלחנו לטעון את תנועות החודש. נסו שוב בעוד רגע.' });
      });
    return () => {
      cancelled = true;
    };
  }, [month, tick]);

  return { movements: state.month === month ? state.movements : [], loaded: state.month === month, error: state.month === month ? state.error : null };
}

interface MonthMovementsPanelProps {
  month: string;
  /** One day (YYYY-MM-DD), or null for the whole month. */
  day: string | null;
  movements: MonthMovement[];
  loaded: boolean;
  error: string | null;
  owners: OwnerAccount[];
  onClose: () => void;
  onRecordPayment: () => void;
  onAddExpense: () => void;
  onOpenOwner: (ownerId: string) => void;
}

const PAGE = 50;

/** Side panel: the month's (or one day's) payments and expenses, each with its date. */
export const MonthMovementsPanel: React.FC<MonthMovementsPanelProps> = ({
  month, day, movements, loaded, error, owners, onClose, onRecordPayment, onAddExpense, onOpenOwner
}) => {
  const [visible, setVisible] = useState(PAGE);
  useEffect(() => setVisible(PAGE), [month, day]);
  const rows = day ? movements.filter((m) => m.date === day) : movements;
  const income = rows.filter((m) => m.kind === 'PAYMENT').reduce((s, m) => s + m.amountAgorot, 0);
  const outflow = rows.filter((m) => m.kind === 'EXPENSE').reduce((s, m) => s + m.amountAgorot, 0);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-brand-900/50 backdrop-blur-xs" dir="rtl" role="dialog" aria-modal="true">
      <div className="w-full max-w-md bg-white h-full shadow-2xl p-4 sm:p-6 overflow-y-auto overscroll-contain space-y-6 flex flex-col justify-between" data-testid="month-movements-panel">
        <div className="space-y-5">
          <div className="flex items-center justify-between pb-4 border-b border-sand-200">
            <div>
              <h3 className="font-heading text-lg font-bold text-sand-900">
                {day ? `תנועות יום ${formatGregorianDate(day)}` : `תנועות החודש ${month}`}
              </h3>
              <p className="text-xs text-sand-500">
                {day ? 'תשלומים והוצאות שנרשמו בתאריך זה' : 'כל התשלומים וההוצאות של החודש, לפי תאריך'}
              </p>
            </div>
            <button type="button" onClick={onClose} title="סגירה" className="p-2 rounded-full hover:bg-sand-100 text-sand-500 cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Button variant="primary" size="sm" onClick={onRecordPayment} icon={<PlusCircle className="w-4 h-4" />}>
              רישום תשלום
            </Button>
            <Button variant="secondary" size="sm" onClick={onAddExpense}>
              הוספת הוצאה
            </Button>
          </div>

          {loaded && !error && rows.length > 0 && (
            <div className="grid grid-cols-2 gap-2 text-xs font-bold" data-testid="month-movements-totals">
              <div className="p-2.5 rounded-xl bg-success-50 border border-success-200 text-success-900">הכנסות: {formatAgorot(income)}</div>
              <div className="p-2.5 rounded-xl bg-danger-50 border border-danger-200 text-danger-900">הוצאות: {formatAgorot(outflow)}</div>
            </div>
          )}

          <div className="space-y-3">
            {!loaded ? (
              <p className="text-center text-sm text-sand-500 py-8">טוען תנועות...</p>
            ) : error ? (
              <p className="text-center text-sm font-semibold text-danger-800 bg-danger-50 border border-danger-200 rounded-2xl py-6 px-3">{error}</p>
            ) : rows.length === 0 ? (
              <div className="text-center py-10 bg-sand-50 rounded-2xl border border-sand-200">
                <p className="text-sm font-semibold text-sand-600">{day ? 'אין תנועות כספיות בתאריך זה' : 'אין תנועות כספיות בחודש זה'}</p>
              </div>
            ) : (
              rows.slice(0, visible).map((m) => {
                const owner = m.ownerAccountId ? owners.find((o) => o.id === m.ownerAccountId) : undefined;
                const isPayment = m.kind === 'PAYMENT';
                return (
                  <div key={`${m.kind}-${m.id}`} className="p-3.5 bg-sand-50 rounded-2xl border border-sand-200 space-y-2 shadow-2xs" data-movement-date={m.date} data-movement-kind={m.kind}>
                    <div className="flex justify-between items-start gap-3">
                      <div className="min-w-0">
                        <p className="text-[12px] font-bold text-sand-500">{formatGregorianDate(m.date)}</p>
                        <p className="font-heading font-bold text-sm text-sand-900">
                          {isPayment ? owner?.name || 'תשלום דייר' : m.description}
                        </p>
                        <p className="text-xs text-sand-500">
                          {isPayment
                            ? `${m.description} • עבור חודש ${m.effectiveMonth || '—'} • ${paymentMethodToHebrew(m.paymentMethod)}`
                            : `הוצאה${m.category ? ` • ${m.category}` : ''}`}
                        </p>
                      </div>
                      <span className={`font-heading font-extrabold text-sm shrink-0 ${isPayment ? 'text-success-800' : 'text-danger-800'}`} dir="ltr">
                        {isPayment ? '+' : '-'}{formatAgorot(m.amountAgorot)}
                      </span>
                    </div>
                    {isPayment && owner && (
                      <div className="pt-2 border-t border-sand-200/60 flex justify-end text-xs">
                        <button type="button" onClick={() => onOpenOwner(owner.id)} className="text-brand-700 hover:text-brand-900 font-bold flex items-center gap-1 cursor-pointer">
                          <span>כרטיס בעלים</span>
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
            {loaded && rows.length > visible && (
              <button type="button" onClick={() => setVisible((v) => v + PAGE)} className="w-full min-h-[44px] rounded-full border border-brand-700 text-brand-800 font-bold text-sm cursor-pointer">
                טען עוד (מוצגות {visible} מתוך {rows.length})
              </button>
            )}
          </div>
        </div>

        <Button variant="secondary" onClick={onClose} className="w-full">
          סגירת פאנל
        </Button>
      </div>
    </div>
  );
};
