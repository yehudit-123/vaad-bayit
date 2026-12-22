import React from 'react';
import { Receipt } from 'lucide-react';
import type { LedgerEntry } from '../../types';
import { formatGregorianDate } from '../../utils/date';
import { ReceiptActionButton, type IssuedReceiptSummary } from '../common/ReceiptActionButton';
import { PaidAmount } from './PaidAmount';

/** Owner portal payments screen: the selected year's payments, each with its verified receipt action. */
export const OwnerYearPaymentsList: React.FC<{
  selectedYear: number;
  loading: boolean;
  /** The selected year's payments from the server (paged, newest month first). */
  paymentsHistory: LedgerEntry[];
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  ledgerEntries: LedgerEntry[];
  onReceiptIssued: (paymentId: string, receipt: IssuedReceiptSummary) => void;
  onOpenPdf: (url: string, fileName: string, title: string) => void;
}> = ({ selectedYear, loading, paymentsHistory, hasMore, loadingMore, onLoadMore, ledgerEntries, onReceiptIssued, onOpenPdf }) => (
  <div className="bg-white rounded-3xl p-6 border border-sand-200/80 shadow-xs space-y-4">
    <div className="flex items-center justify-between gap-2">
      <div>
        <h3 className="text-lg font-bold text-sand-900 flex items-center gap-2">
          <Receipt className="w-5 h-5 text-brand-700" />
          <span>תשלומים וקבלות מאומתות ({selectedYear})</span>
        </h3>
        <p className="text-xs text-sand-500">
          ניתן להוריד קבלה רשמית לכל תשלום שאושר, או להפיק קבלה לפי דרישה עבור תשלומים היסטוריים
        </p>
      </div>
    </div>

    {loading ? (
      <div className="text-xs text-sand-500 py-6 text-center">טוען רשימת תשלומים וקבלות...</div>
    ) : (
      (() => {
        // The server already filtered the history by year; the portal entries are only a fallback.
        const yearPayments =
          paymentsHistory.length > 0
            ? paymentsHistory
            : ledgerEntries.filter(
                (p) => p.type === 'PAYMENT' && String(p.effectiveMonth || p.date || '').startsWith(String(selectedYear))
              );
        if (yearPayments.length === 0) {
          return (
            <div className="text-xs text-sand-500 p-5 bg-sand-50 rounded-2xl text-center">
              לא נמצאו תשלומים רשומים בשנת {selectedYear}.
            </div>
          );
        }
        return (
          <div className="divide-y divide-sand-100 border border-sand-200 rounded-2xl overflow-hidden">
            {yearPayments.map((p) => {
              const isCancelled = p.paymentStatus === 'CANCELLED';
              return (
                <div
                  key={p.id}
                  className={`p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    isCancelled ? 'bg-danger-50/40' : 'bg-white hover:bg-sand-50/70'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-sm text-sand-900">
                        {p.paymentMethod === 'BANK_TRANSFER'
                          ? 'העברה בנקאית'
                          : p.paymentMethod === 'STANDING_ORDER'
                          ? 'הוראת קבע'
                          : 'כרטיס אשראי'}
                      </span>
                      {isCancelled && (
                        <span className="text-[12px] font-bold text-danger-700 bg-danger-100 px-2 py-0.5 rounded-full border border-danger-200">
                          בוטל
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-sand-500 mt-0.5">
                      תאריך: {formatGregorianDate(p.date || p.createdAt)}
                      {p.paymentReference ? ` • אסמכתא: ${p.paymentReference}` : ''}
                    </p>
                    {isCancelled && p.cancellationReason && (
                      <p className="text-xs text-danger-700 font-semibold mt-0.5">
                        סיבת ביטול: {p.cancellationReason}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                    <span
                      className={`tabular-nums font-bold text-sm ${
                        isCancelled ? 'text-danger-600 line-through' : 'text-success-800'
                      }`}
                    >
                      <PaidAmount entry={p} />
                    </span>
                    <ReceiptActionButton
                      paymentId={p.id}
                      paymentStatus={p.paymentStatus}
                      receiptId={p.receiptId}
                      receiptNumber={p.receiptNumber}
                      receiptStatus={p.receiptStatus}
                      onReceiptIssued={onReceiptIssued}
                      onOpenPdf={onOpenPdf}
                      compact
                    />
                  </div>
                </div>
              );
            })}
          </div>
        );
      })()
    )}

    {!loading && hasMore && onLoadMore && (
      <div className="flex justify-center pt-1">
        <button
          type="button"
          onClick={onLoadMore}
          disabled={loadingMore}
          data-testid="owner-payments-load-more"
          className="min-h-[44px] px-5 rounded-full border border-brand-700 text-brand-800 font-bold text-sm hover:bg-brand-50 cursor-pointer disabled:opacity-60 disabled:cursor-wait"
        >
          {loadingMore ? 'טוען...' : 'טען עוד (50 נוספים)'}
        </button>
      </div>
    )}
  </div>
);
