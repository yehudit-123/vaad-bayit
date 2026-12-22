import React from 'react';
import { Receipt, ArrowRight } from 'lucide-react';
import type { LedgerEntry } from '../../types';
import { formatGregorianDate } from '../../utils/date';
import { PaidAmount } from './PaidAmount';

const METHOD_LABEL: Record<string, string> = {
  BANK_TRANSFER: 'העברה בנקאית',
  STANDING_ORDER: 'הוראת קבע'
};

/**
 * Owner home on a wide screen: the latest payments (from the portal's recent ledger entries), with
 * a link to the full payments screen. Display only; the payments screen keeps the full history.
 */
export const OwnerRecentPayments: React.FC<{ ledgerEntries: LedgerEntry[]; onShowAll: () => void; limit?: number }> = ({
  ledgerEntries,
  onShowAll,
  limit = 5
}) => {
  const payments = ledgerEntries
    .filter((e) => e.type === 'PAYMENT')
    .sort((a, b) => String(b.date || b.createdAt || '').localeCompare(String(a.date || a.createdAt || '')))
    .slice(0, limit);

  return (
    <section className="bg-white rounded-3xl p-5 border border-sand-200/80 shadow-xs space-y-3" data-testid="owner-recent-payments" dir="rtl">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-heading text-lg font-extrabold text-sand-900 flex items-center gap-2">
          <Receipt className="w-5 h-5 text-brand-700" />
          <span>תשלומים אחרונים</span>
        </h3>
        <button
          type="button"
          onClick={onShowAll}
          className="min-h-[44px] px-2 text-xs font-bold text-brand-700 hover:text-brand-800 flex items-center gap-1 cursor-pointer"
        >
          <span>לכל התשלומים</span>
          <ArrowRight className="w-3.5 h-3.5 rotate-180" />
        </button>
      </div>
      {payments.length === 0 ? (
        <p className="text-sm text-sand-500 p-4 bg-sand-50 rounded-2xl text-center">טרם נרשמו תשלומים.</p>
      ) : (
        <ul className="divide-y divide-sand-100 border border-sand-200 rounded-2xl overflow-hidden">
          {payments.map((p) => {
            const cancelled = p.paymentStatus === 'CANCELLED';
            return (
              <li key={p.id} className={`p-3 flex items-center justify-between gap-3 ${cancelled ? 'bg-danger-50/40' : 'bg-white'}`}>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-sand-900 flex items-center gap-2">
                    <span>{METHOD_LABEL[p.paymentMethod || ''] || 'כרטיס אשראי'}</span>
                    {cancelled && (
                      <span className="text-[12px] font-bold text-danger-700 bg-danger-100 px-2 py-0.5 rounded-full border border-danger-200">בוטל</span>
                    )}
                  </div>
                  <div className="text-xs text-sand-500">{formatGregorianDate(p.date || p.createdAt)}</div>
                </div>
                <span className={`shrink-0 tabular-nums font-bold text-sm ${cancelled ? 'text-danger-600 line-through' : 'text-success-800'}`}>
                  <PaidAmount entry={p} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
