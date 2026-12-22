import React, { useEffect, useMemo, useState } from 'react';
import { X, GitFork, PlusCircle, Building2 } from 'lucide-react';
import {
  Apartment,
  ApartmentMonthStatus,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnerAccount,
  SplitUnitMonthBreakdown
} from '../../types';
import { unitLetterOf } from '../../domain/apartmentLabel';
import { AptLabel } from './AptLabel';
import { getSplitApartmentUnitBreakdown } from '../../domain/allocation';
import { authApiFetch } from '../../utils/apiClient';
import { formatAgorot } from '../../utils/money';
import { formatCoveredUntilDual, formatGregorianDate } from '../../utils/date';
import { StatusBadge } from './StatusBadge';
import { Button } from './Button';

type MonthDetailEntry = LedgerEntry & {
  allocatedToMonthAgorot?: number;
};

export interface ApartmentMonthDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  apartment: Apartment | null;
  owner: OwnerAccount | null;
  month: string | null;
  monthStatus: ApartmentMonthStatus | null;
  occupancyRecords?: OccupancyHistoryRecord[];
  onRecordPayment?: (ownerId?: string, apartmentId?: string, suggestedAmountILS?: number) => void;
}

const DIAGONAL_STRIPE_BG =
  'bg-[repeating-linear-gradient(135deg,rgba(122,106,88,0.16)_0px,rgba(122,106,88,0.16)_5px,transparent_5px,transparent_10px)]';

export const ApartmentMonthDetailsModal: React.FC<ApartmentMonthDetailsModalProps> = ({
  isOpen,
  onClose,
  apartment,
  owner,
  month,
  monthStatus,
  occupancyRecords = [],
  onRecordPayment
}) => {
  const [entries, setEntries] = useState<MonthDetailEntry[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen || !owner?.id || !month || !apartment?.id) {
      setEntries([]);
      return;
    }
    let active = true;
    setLoading(true);
    authApiFetch<{ success: boolean; entries: MonthDetailEntry[] }>(
      `/api/owner/month-details?ownerAccountId=${encodeURIComponent(owner.id)}&month=${encodeURIComponent(month)}&apartmentId=${encodeURIComponent(apartment.id)}`
    )
      .then((res) => {
        if (active && res?.success && Array.isArray(res.entries)) {
          setEntries(res.entries);
        }
      })
      .catch(() => {
        if (active) setEntries([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, owner?.id, month, apartment?.id]);

  const unitBreakdown: SplitUnitMonthBreakdown[] | undefined = useMemo(() => {
    if (!apartment || !month) return undefined;
    if (monthStatus?.unitBreakdown && monthStatus.unitBreakdown.length === 2) {
      return monthStatus.unitBreakdown;
    }
    if (apartment.isSplit) {
      return getSplitApartmentUnitBreakdown(
        apartment,
        month,
        monthStatus?.baseRateAgorot || 14000,
        occupancyRecords
      ).unitBreakdown;
    }
    return undefined;
  }, [apartment, month, monthStatus, occupancyRecords]);

  if (!isOpen || !apartment || !month) return null;

  const dualMonth = formatCoveredUntilDual(month);
  const bothEmpty =
    unitBreakdown &&
    unitBreakdown.length === 2 &&
    unitBreakdown.every((u) => u.occupancyStatus === 'EMPTY');
  const suggestedAmountILS =
    (monthStatus?.remainingDebtAgorot && monthStatus.remainingDebtAgorot > 0
      ? monthStatus.remainingDebtAgorot
      : monthStatus?.requiredAmountAgorot || 0) / 100;

  return (
    <div
      className="fixed inset-0 z-50 bg-brand-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
      dir="rtl" role="dialog" aria-modal="true"
      data-testid="apartment-month-details-modal"
    >
      <div className="bg-white rounded-3xl max-w-xl w-full p-4 sm:p-6 shadow-2xl space-y-5 max-h-[calc(100dvh-1rem)] sm:max-h-[90vh] overflow-y-auto overscroll-contain">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-sand-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="min-w-10 h-10 px-1.5 rounded-xl bg-brand-700 text-white font-heading font-extrabold text-sm flex items-center justify-center shrink-0">
              <AptLabel apt={apartment} />
            </div>
            <div>
              <h3 className="text-lg font-black text-sand-900">
                דירה <AptLabel apt={apartment} /> · {month}
              </h3>
              <p className="text-xs text-sand-500">
                {owner?.name || 'בעלים לא שויך'}
                {dualMonth ? ` · ${dualMonth.gregorian} (${dualMonth.hebrew})` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <StatusBadge status={monthStatus?.status || 'NOT_RELEVANT'} size="sm" />
            <button
              type="button"
              onClick={onClose}
              aria-label="סגור פירוט חודש"
              className="w-8 h-8 rounded-full bg-sand-100 hover:bg-sand-200 text-sand-700 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Per-Unit Breakdown for Split Apartments */}
        {unitBreakdown && unitBreakdown.length === 2 && (
          <div
            className="p-4 bg-sand-50 border border-sand-200 rounded-2xl space-y-3"
            data-testid="split-unit-breakdown-section"
          >
            <div className="flex items-center justify-between text-xs">
              <div className="font-bold text-sand-900 flex items-center gap-1.5">
                <GitFork className="w-4 h-4 text-brand-700" />
                <span>פירוט חיוב לפי יחידות (דירה מפוצלת)</span>
              </div>
              <span className="font-heading font-bold text-sand-600">
                מכפיל x{monthStatus?.multiplier ?? (unitBreakdown.reduce((s, u) => s + u.chargeAgorot, 0) / Math.max(1, monthStatus?.baseRateAgorot || 14000))}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {unitBreakdown.map((u, unitIdx) => {
                const statusLabel = u.isTransitionHalf
                  ? 'חודש מעבר (חצי תעריף)'
                  : u.occupancyStatus === 'EMPTY'
                  ? 'יחידה ריקה'
                  : 'יחידה מאוכלסת';

                return (
                  <div
                    key={u.unitId}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-2 ${
                      u.striped
                        ? `${DIAGONAL_STRIPE_BG} bg-sand-50 border-sand-300`
                        : u.isTransitionHalf
                        ? 'bg-accent-50/70 border-accent-200'
                        : 'bg-white border-sand-200'
                    }`}
                  >
                    <div>
                      <div className="font-heading font-extrabold text-sm text-sand-900">
                        יחידה <AptLabel apt={apartment} unit={unitLetterOf({ id: u.unitId, letter: u.unitLabel }, unitIdx)} />
                      </div>
                      <div className="text-[12px] font-semibold text-sand-600 mt-0.5">
                        {statusLabel}
                      </div>
                    </div>
                    <div className="font-heading font-black text-base text-sand-900 tabular-nums">
                      {formatAgorot(u.chargeAgorot)}
                    </div>
                  </div>
                );
              })}
            </div>

            {bothEmpty && (
              <p className="text-[12px] text-sand-600 bg-white/80 p-2 rounded-lg border border-sand-200">
                שתי היחידות ריקות בחודש זה — לפי תקנון הבניין דירה ריקה משלמת תעריף דירה אחת ({formatAgorot(unitBreakdown[0].chargeAgorot)} ביחידה א׳ ו-₪0 ביחידה ב׳).
              </p>
            )}
          </div>
        )}

        {/* Apartment Financial Summary */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div className="p-3 bg-sand-50 rounded-xl border border-sand-200">
            <span className="text-sand-500 block">תעריף בסיס</span>
            <span className="font-heading font-bold text-sand-900 text-sm tabular-nums">
              {formatAgorot(monthStatus?.baseRateAgorot || 14000)}
            </span>
          </div>
          <div className="p-3 bg-sand-50 rounded-xl border border-sand-200">
            <span className="text-sand-500 block">חיוב נדרש</span>
            <span className="font-heading font-bold text-sand-900 text-sm tabular-nums">
              {formatAgorot(monthStatus?.requiredAmountAgorot || 0)}
            </span>
          </div>
          <div className="p-3 bg-success-50/70 rounded-xl border border-success-200">
            <span className="text-success-800 block">שולם לחודש</span>
            <span className="font-heading font-extrabold text-success-900 text-sm tabular-nums">
              {formatAgorot(monthStatus?.allocatedAmountAgorot || 0)}
            </span>
          </div>
          <div className="p-3 bg-danger-50/70 rounded-xl border border-danger-200">
            <span className="text-danger-800 block">יתרת חוב</span>
            <span className="font-heading font-extrabold text-danger-900 text-sm tabular-nums">
              {formatAgorot(monthStatus?.remainingDebtAgorot || 0)}
            </span>
          </div>
        </div>

        {/* Allocated / Cancelled Payments */}
        <div className="space-y-2 pt-2 border-t border-sand-100">
          <h4 className="text-xs font-bold text-sand-700 flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5 text-brand-700" />
            <span>תנועות ותשלומים שהוקצו או בוטלו בחודש זה:</span>
          </h4>
          {loading ? (
            <div className="text-xs text-sand-500 p-3 bg-sand-50 rounded-xl text-center">
              טוען פירוט תנועות לחודש זה...
            </div>
          ) : entries.length === 0 ? (
            <div className="text-xs text-sand-500 p-3 bg-sand-50 rounded-xl text-center">
              לא נמצאו תנועות משויכות לחודש זה.
            </div>
          ) : (
            <div className="space-y-2">
              {entries.map((e) => {
                const isCancelled = e.paymentStatus === 'CANCELLED';
                const isExpected = e.paymentStatus === 'EXPECTED';
                return (
                  <div
                    key={e.id}
                    className={`p-3 border rounded-xl flex items-center justify-between gap-2 text-xs ${
                      isCancelled
                        ? 'bg-danger-50/70 border-danger-200'
                        : isExpected
                        ? 'bg-brand-50/60 border-brand-300 border-dashed'
                        : 'bg-brand-50/40 border-brand-200'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-sand-900">
                          {e.description || (e.type === 'PAYMENT' ? 'תשלום דמי ועד' : e.type)}
                        </span>
                        {isCancelled && (
                          <span className="text-[12px] font-bold text-danger-800 bg-danger-100 px-2 py-0.5 rounded-full border border-danger-300">
                            בוטל
                          </span>
                        )}
                        {isExpected && (
                          <span className="text-[12px] font-bold text-brand-800 bg-brand-100 px-2 py-0.5 rounded-full border border-brand-300">
                            ממתין להוראת קבע
                          </span>
                        )}
                        {!isCancelled && typeof e.allocatedToMonthAgorot === 'number' && e.allocatedToMonthAgorot > 0 && (
                          <span className="text-[12px] font-bold text-success-800 bg-success-100 px-2 py-0.5 rounded-full border border-success-200">
                            הוקצה לחודש: {formatAgorot(e.allocatedToMonthAgorot)}
                          </span>
                        )}
                      </div>
                      <p className="text-[12px] text-sand-500 mt-0.5">
                        תאריך: {formatGregorianDate(e.date || e.createdAt)}
                        {e.paymentReference ? ` · אסמכתא: ${e.paymentReference}` : ''}
                      </p>
                      {isCancelled && e.cancellationReason && (
                        <p className="text-[12px] font-semibold text-danger-700 mt-0.5">
                          סיבת ביטול: {e.cancellationReason}
                        </p>
                      )}
                    </div>
                    <span
                      className={`font-heading font-extrabold text-sm tabular-nums shrink-0 ${
                        isCancelled ? 'text-danger-600 line-through' : 'text-success-800'
                      }`}
                    >
                      {formatAgorot(e.amountAgorot)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-2 pt-3 border-t border-sand-100">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            סגור
          </Button>
          {onRecordPayment && owner && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              icon={<PlusCircle className="w-4 h-4" />}
              onClick={() => {
                onClose();
                onRecordPayment(owner.id, apartment.id, suggestedAmountILS > 0 ? suggestedAmountILS : undefined);
              }}
            >
              רישום תשלום
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};
