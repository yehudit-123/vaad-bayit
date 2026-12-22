import React from 'react';
import { GitFork, X } from 'lucide-react';
import type { AllocationResult, Apartment, LedgerEntry, MonthStatus, OccupancyHistoryRecord, SplitUnitMonthBreakdown } from '../../types';
import { unitLetterOf } from '../../domain/apartmentLabel';
import { getApartmentMultiplier } from '../../domain/allocation';
import { formatAgorot } from '../../utils/money';
import { formatGregorianDate, formatCoveredUntilDual } from '../../utils/date';
import { AptLabel } from '../common/AptLabel';
import { StatusBadge } from '../common/StatusBadge';
import { ReceiptActionButton, type IssuedReceiptSummary } from '../common/ReceiptActionButton';
import { PaidAmount } from './PaidAmount';
import { DIAGONAL_STRIPE_BG } from './OwnerMonthCard';

export type MonthDetailEntry = LedgerEntry & {
  allocatedToMonthAgorot?: number;
};

/**
 * Owner portal payments screen (OwnerPaymentsScreen): one month's details — per-apartment charges,
 * split-unit breakdown and the payments allocated to or cancelled in that month (fetched on demand).
 */
export const OwnerMonthDetailsModal: React.FC<{
  month: string;
  apartments: Apartment[];
  allocation: AllocationResult | null;
  occupancyRecords: OccupancyHistoryRecord[];
  resolveAptUnitBreakdown: (
    apt: Apartment,
    monthStr: string,
    statusObj?: { status: MonthStatus; baseRateAgorot?: number; unitBreakdown?: SplitUnitMonthBreakdown[] }
  ) => SplitUnitMonthBreakdown[] | undefined;
  loading: boolean;
  payments: MonthDetailEntry[];
  onClose: () => void;
  onReceiptIssued: (paymentId: string, receipt: IssuedReceiptSummary) => void;
  onOpenPdf: (url: string, fileName: string, title: string) => void;
}> = ({ month, apartments, allocation, occupancyRecords, resolveAptUnitBreakdown, loading, payments, onClose, onReceiptIssued, onOpenPdf }) => (
  <div
    className="fixed inset-0 z-50 bg-brand-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
    dir="rtl" role="dialog" aria-modal="true"
    data-testid="owner-month-details-modal"
  >
    <div className="bg-white rounded-3xl max-w-xl w-full p-4 sm:p-7 shadow-2xl space-y-5 animate-in fade-in duration-200 max-h-[calc(100dvh-1rem)] sm:max-h-[90vh] overflow-y-auto overscroll-contain">
      {/* Modal Header */}
      <div className="flex items-center justify-between border-b border-sand-100 pb-4">
        <div>
          <h3 className="text-xl font-black text-sand-900">
            פירוט חודש {month}
          </h3>
          <p className="text-xs text-sand-500">
            {formatCoveredUntilDual(month)?.gregorian} •{' '}
            {formatCoveredUntilDual(month)?.hebrew}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onClose()}
          className="w-9 h-9 rounded-full bg-sand-100 hover:bg-sand-200 text-sand-700 flex items-center justify-center cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Per Apartment Breakdown */}
      <div className="space-y-4">
        {apartments.map((apt) => {
          const aptStatuses = allocation?.apartmentStatuses?.[apt.id] || [];
          const status = aptStatuses.find((s) => s.month === month);
          const unitBreakdown = resolveAptUnitBreakdown(apt, month, status);
          const bothEmpty =
            unitBreakdown &&
            unitBreakdown.length === 2 &&
            unitBreakdown.every((u) => u.occupancyStatus === 'EMPTY');

          return (
            <div
              key={apt.id}
              className="p-4 bg-sand-50 border border-sand-200 rounded-2xl space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="min-w-8 h-8 px-1.5 rounded-lg bg-brand-700 text-white font-bold flex items-center justify-center text-xs">
                    <AptLabel apt={apt} />
                  </div>
                  <div>
                    <span className="font-bold text-sand-900 text-sm">
                      דירה <AptLabel apt={apt} />
                    </span>
                    <span className="text-xs text-sand-500 block">
                      קומה {apt.floor} • מכפיל x{status?.multiplier || getApartmentMultiplier(apt, month, occupancyRecords)}
                    </span>
                  </div>
                </div>

                <StatusBadge status={status?.status || 'NOT_RELEVANT'} size="sm" />
              </div>

              {/* Authoritative per-unit breakdown for split apartments */}
              {unitBreakdown && unitBreakdown.length === 2 && (
                <div className="p-3 bg-white border border-sand-200 rounded-xl text-xs space-y-2">
                  <div className="font-bold text-sand-900 flex items-center gap-1.5">
                    <GitFork className="w-3.5 h-3.5 text-brand-700" />
                    <span>פירוט חיוב לפי יחידות (דירה מפוצלת):</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {unitBreakdown.map((u, unitIdx) => {
                      const statusLabel = u.isTransitionHalf
                        ? 'חודש מעבר (חצי תעריף)'
                        : u.occupancyStatus === 'EMPTY'
                        ? 'ריקה'
                        : 'מאוכלסת';
                      return (
                        <div
                          key={u.unitId}
                          className={`p-2.5 rounded-lg border flex items-center justify-between gap-2 ${
                            u.striped
                              ? `${DIAGONAL_STRIPE_BG} bg-sand-50 border-sand-300`
                              : u.isTransitionHalf
                              ? 'bg-accent-50/70 border-accent-200'
                              : 'bg-sand-50 border-sand-200'
                          }`}
                        >
                          <div>
                            <div className="font-bold text-sand-900">
                              יחידה <AptLabel apt={apt} unit={unitLetterOf({ id: u.unitId, letter: u.unitLabel }, unitIdx)} />
                            </div>
                            <div className="text-[12px] text-sand-600">{statusLabel}</div>
                          </div>
                          <div className="tabular-nums font-black text-sand-900">
                            {formatAgorot(u.chargeAgorot)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {bothEmpty && (
                    <p className="text-[12px] text-sand-600">
                      שתי היחידות ריקות בחודש זה — חיוב מינימלי של תעריף דירה אחת ({formatAgorot(unitBreakdown[0].chargeAgorot)} ביחידה א׳ ו-₪0 ביחידה ב׳).
                    </p>
                  )}
                </div>
              )}

              {/* Charges & Payments Breakdown */}
              <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-sand-200/60">
                <div>
                  <span className="text-sand-500">תעריף בסיס:</span>{' '}
                  <span className="tabular-nums font-bold text-sand-800">
                    {formatAgorot(status?.baseRateAgorot || 14000)}
                  </span>
                </div>
                <div>
                  <span className="text-sand-500">חיוב נדרש:</span>{' '}
                  <span className="tabular-nums font-bold text-sand-800">
                    {formatAgorot(status?.requiredAmountAgorot || 0)}
                  </span>
                </div>
                <div>
                  <span className="text-sand-500">הוקצה ושולם:</span>{' '}
                  <span className="tabular-nums font-bold text-success-700">
                    {formatAgorot(status?.allocatedAmountAgorot || 0)}
                  </span>
                </div>
                <div>
                  <span className="text-sand-500">חוב נותר:</span>{' '}
                  <span className="tabular-nums font-bold text-danger-700">
                    {formatAgorot(status?.remainingDebtAgorot || 0)}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Relevant Ledger Payments allocated to or cancelled in this month (fetched on demand) */}
      <div className="space-y-2 pt-2 border-t border-sand-100">
        <h4 className="text-xs font-bold text-sand-700">תשלומים שהוקצו או בוטלו בחודש זה:</h4>
        {loading ? (
          <div className="text-xs text-sand-500 p-3 bg-sand-50 rounded-xl text-center">
            טוען פירוט תנועות לחודש זה...
          </div>
        ) : payments.length === 0 ? (
          <div className="text-xs text-sand-500 p-3 bg-sand-50 rounded-xl text-center">
            לא נמצאו תשלומים שהוקצו לחודש זה.
          </div>
        ) : (
          payments.map((e) => {
            const isCancelled = e.paymentStatus === 'CANCELLED';
            return (
              <div
                key={e.id}
                className={`p-3 border rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                  isCancelled
                    ? 'bg-danger-50/70 border-danger-200'
                    : 'bg-brand-50/50 border-brand-200'
                }`}
              >
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`font-bold ${isCancelled ? 'text-danger-900' : 'text-brand-950'}`}>
                      תשלום ב
                      {e.paymentMethod === 'BANK_TRANSFER'
                        ? 'העברה בנקאית'
                        : e.paymentMethod === 'STANDING_ORDER'
                        ? 'הוראת קבע'
                        : 'אשראי'}
                    </span>
                    {isCancelled && (
                      <span className="text-[12px] font-bold text-danger-800 bg-danger-100 px-2 py-0.5 rounded-full border border-danger-300">
                        בוטל
                      </span>
                    )}
                    {!isCancelled && typeof e.allocatedToMonthAgorot === 'number' && e.allocatedToMonthAgorot > 0 && (
                      <span className="text-[12px] font-bold text-success-800 bg-success-100 px-2 py-0.5 rounded-full border border-success-200">
                        הוקצה לחודש זה: {formatAgorot(e.allocatedToMonthAgorot)}
                      </span>
                    )}
                  </div>
                  <span className="block text-[12px] text-sand-500 mt-0.5">
                    תאריך תשלום: {formatGregorianDate(e.date || e.createdAt)}
                    {e.paymentReference ? ` • אסמכתא: ${e.paymentReference}` : ''}
                  </span>
                  {isCancelled && e.cancellationReason && (
                    <span className="block text-[12px] font-semibold text-danger-700 mt-0.5">
                      סיבת ביטול: {e.cancellationReason}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2.5">
                  <span
                    className={`tabular-nums font-bold text-sm ${
                      isCancelled ? 'text-danger-600 line-through' : 'text-success-800'
                    }`}
                  >
                    <PaidAmount entry={e} />
                  </span>
                  <ReceiptActionButton
                    paymentId={e.id}
                    paymentStatus={e.paymentStatus}
                    receiptId={e.receiptId}
                    receiptNumber={e.receiptNumber}
                    receiptStatus={e.receiptStatus}
                    onReceiptIssued={onReceiptIssued}
                    onOpenPdf={onOpenPdf}
                    compact
                  />
                </div>
              </div>
            );
          })
        )}
      </div>

      <button
        type="button"
        onClick={() => onClose()}
        className="w-full py-3 bg-sand-100 hover:bg-sand-200 text-sand-800 font-bold rounded-2xl cursor-pointer transition-all text-sm"
      >
        סגור פירוט
      </button>
    </div>
  </div>
);
