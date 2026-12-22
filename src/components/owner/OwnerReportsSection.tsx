import React, { useEffect, useState } from 'react';
import { FileDown, FileText } from 'lucide-react';
import { authApiFetch } from '../../utils/apiClient';
import { downloadServerFile } from '../../utils/downloadFile';
import { formatAgorot } from '../../utils/money';
import { Button } from '../common/Button';
import { ErrorState } from '../common/ErrorState';
import { HISTORY_START_MONTH } from '../../domain/historyStart';
import { plainHebrewError } from '../../utils/errorMessages';

/**
 * Owner portal (transparency area): published anonymous monthly reports and the owner's own
 * payments/receipts report as PDF. The server scopes everything to the caller's own account.
 */
const monthLabel = (m: string) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;
const thisMonth = () => new Date().toISOString().slice(0, 7);

export const OwnerReportsSection: React.FC<{ ownerAccountId: string }> = ({ ownerAccountId }) => {
  const [reports, setReports] = useState<any[]>([]);
  const [fromMonth, setFromMonth] = useState(`${thisMonth().slice(0, 4)}-01`);
  const [toMonth, setToMonth] = useState(thisMonth());
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    authApiFetch<{ reports: any[] }>('/api/owner/monthly-reports')
      .then((r) => setReports(r.reports || []))
      .catch(() => setReports([]));
  }, []);

  const download = async (key: string, endpoint: string) => {
    setBusy(key);
    setError(null);
    try {
      await downloadServerFile(endpoint);
    } catch (e: any) {
      setError(plainHebrewError(e, 'הפעולה לא הושלמה. נסו שוב בעוד רגע.'));
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="space-y-5">
      <section className="bg-white rounded-3xl border border-sand-200 p-5 space-y-3 shadow-xs">
        <h3 className="font-heading text-lg font-bold text-sand-900 flex items-center gap-2"><FileText className="w-5 h-5 text-brand-700" />דוח התשלומים שלי</h3>
        <p className="text-sm text-sand-600">התשלומים והקבלות של החשבון שלך בתקופה שתבחרו, כקובץ PDF.</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm font-medium text-sand-800 space-y-1">מחודש
            <input type="month" min={HISTORY_START_MONTH} className="block min-h-[44px] rounded-xl border border-sand-300 px-3" value={fromMonth} onChange={(e) => setFromMonth(e.target.value)} />
          </label>
          <label className="text-sm font-medium text-sand-800 space-y-1">עד חודש
            <input type="month" min={HISTORY_START_MONTH} className="block min-h-[44px] rounded-xl border border-sand-300 px-3" value={toMonth} onChange={(e) => setToMonth(e.target.value)} />
          </label>
          <Button
            variant="primary"
            icon={<FileDown className="w-4 h-4" />}
            isLoading={busy === 'personal'}
            onClick={() =>
              download(
                'personal',
                `/api/owner/personal-report?ownerAccountId=${encodeURIComponent(ownerAccountId)}&fromMonth=${fromMonth}&toMonth=${toMonth}`
              )
            }
          >
            הורדת הדוח (PDF)
          </Button>
        </div>
        {error && <ErrorState message={error} />}
      </section>

      <section className="bg-white rounded-3xl border border-sand-200 p-5 space-y-3 shadow-xs">
        <h3 className="font-heading text-lg font-bold text-sand-900">דוחות חודשיים של הוועד</h3>
        <p className="text-sm text-sand-600">הכנסות, הוצאות לפי סוג ויתרת הקופה. הדוחות אנונימיים ואינם כוללים שמות.</p>
        <ul className="divide-y divide-sand-100">
          {reports.map((r) => (
            <li key={r.month} className="py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm">
                <div className="font-semibold text-sand-900">{monthLabel(r.month)}</div>
                <div className="text-sand-600">
                  הכנסות <span className="tabular-nums" dir="ltr">{formatAgorot(r.report.incomeAgorot)}</span> · הוצאות{' '}
                  <span className="tabular-nums" dir="ltr">{formatAgorot(r.report.expensesAgorot + r.report.refundsAgorot)}</span> · יתרה{' '}
                  <span className="tabular-nums" dir="ltr">{formatAgorot(r.report.closingBalanceAgorot)}</span>
                </div>
              </div>
              <Button variant="secondary" size="sm" icon={<FileDown className="w-4 h-4" />} isLoading={busy === r.month}
                onClick={() => download(r.month, `/api/owner/monthly-reports/${r.month}/file`)}>
                PDF
              </Button>
            </li>
          ))}
          {reports.length === 0 && <li className="py-3 text-sm text-sand-500">טרם פורסמו דוחות חודשיים.</li>}
        </ul>
      </section>
    </div>
  );
};
