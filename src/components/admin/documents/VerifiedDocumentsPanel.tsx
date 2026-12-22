import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Receipt,
  FileCheck2,
  RefreshCw,
  Download,
  AlertCircle,
  Ban,
  ShieldCheck,
  Search,
  FileWarning
} from 'lucide-react';
import { apartmentLabel, apartmentMatchesQuery, textMentionsApartment } from '../../../domain/apartmentLabel';
import { AptLabel } from '../../common/AptLabel';
import { authApiFetch } from '../../../utils/apiClient';
import { formatAgorot } from '../../../utils/money';
import { Button } from '../../common/Button';
import { InvoicePreviewModal } from '../expenses/InvoicePreviewModal';
import type { DebtStatementRecord, NoDebtCertificateRecord, ReceiptRecord } from '../../../types';
import { DebtStatementsTable } from './DebtStatementsTable';
import { plainHebrewError } from '../../../utils/errorMessages';

/** Counts shown on the certificates and statements tabs before their lists are loaded. */
export interface VerifiedSectionCounts {
  certificates: number;
  statements: number;
}

type LazyTab = 'certificates' | 'statements';

export const VerifiedDocumentsPanel: React.FC<{ counts?: VerifiedSectionCounts | null }> = ({ counts }) => {
  const [subTab, setSubTab] = useState<'receipts' | 'certificates' | 'statements'>('receipts');
  const [receipts, setReceipts] = useState<ReceiptRecord[]>([]);
  const [certificates, setCertificates] = useState<NoDebtCertificateRecord[]>([]);
  const [statements, setStatements] = useState<DebtStatementRecord[]>([]);
  // Certificates and statements are read when their tab is first opened (receipts open first).
  const loadedRef = useRef<Record<LazyTab, boolean>>({ certificates: false, statements: false });
  const [loaded, setLoaded] = useState<Record<LazyTab, boolean>>({ certificates: false, statements: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [queryText, setQueryText] = useState('');
  const [previewTarget, setPreviewTarget] = useState<{
    url: string;
    fileName: string;
    title: string;
  } | null>(null);

  const loadData = useCallback(async (tabs: Array<'receipts' | LazyTab>) => {
    setLoading(true);
    setError(null);
    try {
      await Promise.all(tabs.map(async (tab) => {
        if (tab === 'receipts') {
          const recRes = await authApiFetch<{ success: boolean; receipts: ReceiptRecord[] }>('/api/receipts?limit=100');
          if (recRes?.success) setReceipts(recRes.receipts || []);
        } else if (tab === 'certificates') {
          const certRes = await authApiFetch<{ success: boolean; certificates: NoDebtCertificateRecord[] }>('/api/certificates');
          if (certRes?.success) setCertificates(certRes.certificates || []);
        } else {
          const stRes = await authApiFetch<{ success: boolean; statements: DebtStatementRecord[] }>('/api/debt-statements');
          if (stRes?.success) setStatements(stRes.statements || []);
        }
        if (tab !== 'receipts') {
          loadedRef.current[tab] = true;
          setLoaded((prev) => ({ ...prev, [tab]: true }));
        }
      }));
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בטעינת קבלות ואישורים.'));
    } finally {
      setLoading(false);
    }
  }, []);

  /** Receipts and every list already opened (refresh button, data refreshed elsewhere). */
  const reloadOpened = useCallback(
    () => loadData(['receipts', ...(['certificates', 'statements'] as LazyTab[]).filter((t) => loadedRef.current[t])]),
    [loadData]
  );

  useEffect(() => {
    void loadData(['receipts']);
    const onRefreshed = () => void reloadOpened();
    window.addEventListener('app:data-refreshed', onRefreshed);
    return () => window.removeEventListener('app:data-refreshed', onRefreshed);
  }, [loadData, reloadOpened]);

  useEffect(() => {
    if (subTab !== 'receipts' && !loadedRef.current[subTab]) void loadData([subTab]);
  }, [subTab, loadData]);

  const certificatesCount = loaded.certificates || !counts ? certificates.length : counts.certificates;
  const statementsCount = loaded.statements || !counts ? statements.length : counts.statements;

  const q = queryText.trim().toLowerCase();

  const filteredReceipts = receipts.filter((r) => {
    if (!q) return true;
    if (textMentionsApartment(r.apartmentsSummary || '', q)) return true;
    const hay = `${r.receiptNumber} ${r.accountName} ${r.apartmentsSummary} ${r.paymentReference || ''} ${r.paymentDate}`.toLowerCase();
    return hay.includes(q);
  });

  const filteredCertificates = certificates.filter((c) => {
    if (!q) return true;
    if (apartmentMatchesQuery(c, q)) return true;
    const hay = `${c.certificateNumber} ${c.ownerName} דירה ${c.apartmentLabel || apartmentLabel(c)} ${c.asOfDate}`.toLowerCase();
    return hay.includes(q);
  });

  return (
    <div className="space-y-5" dir="rtl">
      <div className="bg-white rounded-3xl p-5 border border-sand-200/80 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('receipts')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
              subTab === 'receipts'
                ? 'bg-brand-700 text-white shadow-xs'
                : 'bg-sand-100 text-sand-700 hover:bg-sand-200'
            }`}
          >
            <Receipt className="w-4 h-4" />
            <span>קבלות ({receipts.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('certificates')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
              subTab === 'certificates'
                ? 'bg-brand-700 text-white shadow-xs'
                : 'bg-sand-100 text-sand-700 hover:bg-sand-200'
            }`}
          >
            <FileCheck2 className="w-4 h-4" />
            <span>אישורי היעדר חובות ({certificatesCount})</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('statements')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
              subTab === 'statements'
                ? 'bg-brand-700 text-white shadow-xs'
                : 'bg-sand-100 text-sand-700 hover:bg-sand-200'
            }`}
          >
            <FileWarning className="w-4 h-4" />
            <span>מסמכי מצב חובות ({statementsCount})</span>
          </button>
        </div>

        <div className="flex items-center gap-2 flex-1 md:max-w-md">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-sand-500 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="חיפוש מסמכים מאומתים"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="חיפוש לפי מספר מסמך, שם, דירה (למשל א1), אסמכתא או תאריך..."
              className="w-full pr-9 pl-3 py-2 rounded-xl border border-sand-300 bg-white text-xs font-medium text-sand-800 focus:outline-none focus:ring-2 focus:ring-brand-600"
            />
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => void reloadOpened()}
            disabled={loading}
            icon={<RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />}
          >
            רענון
          </Button>
        </div>
      </div>

      {error && (
        <div className="p-4 bg-danger-50 border border-danger-200 rounded-2xl text-xs font-semibold text-danger-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {subTab === 'receipts' ? (
        <div className="bg-white rounded-3xl border border-sand-200/80 shadow-xs overflow-hidden">
          {loading ? (
            <div className="p-10 text-center text-xs text-sand-500">טוען רשימת קבלות...</div>
          ) : filteredReceipts.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Receipt className="w-8 h-8 text-sand-300 mx-auto" />
              <p className="text-sm font-bold text-sand-700">טרם הופקו קבלות מאומתות</p>
              <p className="text-xs text-sand-500">
                כל תשלום מאושר חדש (ידני, יבוא בנק או אישור הו״ק) מפיק קבלה אוטומטית. עבור תשלומים היסטוריים ניתן להפיק קבלה מכרטיס בעל הדירה.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="stack-table w-full text-right text-xs">
                <thead className="bg-sand-100/80 text-sand-700 font-heading border-b border-sand-200">
                  <tr>
                    <th className="p-3.5 font-bold">מס׳ קבלה</th>
                    <th className="p-3.5 font-bold">תאריך תשלום</th>
                    <th className="p-3.5 font-bold">שם חשבון</th>
                    <th className="p-3.5 font-bold">דירות</th>
                    <th className="p-3.5 font-bold">אמצעי תשלום</th>
                    <th className="p-3.5 font-bold">סכום</th>
                    <th className="p-3.5 font-bold">סטטוס אימות</th>
                    <th className="p-3.5 font-bold text-left">קובץ PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sand-100">
                  {filteredReceipts.map((r) => (
                    <tr key={r.id} className="hover:bg-sand-50/70">
                      <td data-label="מס׳ קבלה" className="p-3.5 font-heading font-bold text-sand-900" dir="ltr">
                        {r.receiptNumber}
                      </td>
                      <td data-label="תאריך תשלום" className="p-3.5 font-mono text-sand-600">{r.paymentDate}</td>
                      <td data-label="שם חשבון" className="p-3.5 font-bold text-sand-900">{r.accountName}</td>
                      <td data-label="דירות" className="p-3.5 text-sand-600 max-w-[200px] truncate">{r.apartmentsSummary}</td>
                      <td data-label="אמצעי תשלום" className="p-3.5 text-sand-600">
                        {r.paymentMethodLabel}
                        {r.paymentReference ? ` (${r.paymentReference})` : ''}
                      </td>
                      <td data-label="סכום" className="p-3.5 font-heading font-bold text-success-800">
                        {formatAgorot(r.amountAgorot)}
                      </td>
                      <td data-label="סטטוס אימות" className="p-3.5">
                        {r.status === 'CANCELLED' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-danger-50 text-danger-800 border border-danger-200 font-bold text-[12px]">
                            <Ban className="w-3 h-3" />
                            מבוטלת
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-success-50 text-success-800 border border-success-200 font-bold text-[12px]">
                            <ShieldCheck className="w-3 h-3" />
                            תקפה (QR)
                          </span>
                        )}
                      </td>
                      <td data-label="קובץ PDF" className="p-3.5 text-left">
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewTarget({
                              url: `/api/receipts/${encodeURIComponent(r.id)}/pdf`,
                              fileName: r.fileName || `receipt-${r.receiptNumber}.pdf`,
                              title: `קבלה מס׳ ${r.receiptNumber}`
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-700 hover:bg-brand-600 text-white font-bold transition cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>צפייה / הורדה</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : subTab === 'statements' ? (
        <DebtStatementsTable
          statements={statements}
          query={q}
          loading={loading}
          onOpen={(st) =>
            setPreviewTarget({
              url: `/api/debt-statements/${encodeURIComponent(st.id)}/file`,
              fileName: st.fileName || `debt-statement-${st.statementNumber}.pdf`,
              title: `מסמך מצב חובות ${st.statementNumber}`
            })
          }
        />
      ) : (
        <div className="bg-white rounded-3xl border border-sand-200/80 shadow-xs overflow-hidden">
          {loading ? (
            <div className="p-10 text-center text-xs text-sand-500">טוען אישורי היעדר חובות...</div>
          ) : filteredCertificates.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <FileCheck2 className="w-8 h-8 text-sand-300 mx-auto" />
              <p className="text-sm font-bold text-sand-700">טרם הופקו אישורי היעדר חובות</p>
              <p className="text-xs text-sand-500">
                ניתן להפיק אישור היעדר חובות מתוך כרטיס בעל הדירה (תחת ״דיירים״) עבור כל דירה שאין לה חוב פתוח נכון לתאריך החתך.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="stack-table w-full text-right text-xs">
                <thead className="bg-sand-100/80 text-sand-700 font-heading border-b border-sand-200">
                  <tr>
                    <th className="p-3.5 font-bold">מס׳ אישור</th>
                    <th className="p-3.5 font-bold">דירה</th>
                    <th className="p-3.5 font-bold">בעל דירה</th>
                    <th className="p-3.5 font-bold">נכון לתאריך</th>
                    <th className="p-3.5 font-bold">תאריך הפקה</th>
                    <th className="p-3.5 font-bold">יתרה לתאריך</th>
                    <th className="p-3.5 font-bold">הופק ע״י</th>
                    <th className="p-3.5 font-bold text-left">קובץ PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sand-100">
                  {filteredCertificates.map((c) => (
                    <tr key={c.id} className="hover:bg-sand-50/70">
                      <td data-label="מס׳ אישור" className="p-3.5 font-heading font-bold text-sand-900" dir="ltr">
                        {c.certificateNumber}
                      </td>
                      <td data-label="דירה" className="p-3.5 font-bold text-brand-900">
                        דירה <AptLabel apt={c} />
                      </td>
                      <td data-label="בעל דירה" className="p-3.5 font-semibold text-sand-900">{c.ownerName}</td>
                      <td data-label="נכון לתאריך" className="p-3.5 font-mono text-sand-700">{c.asOfDate}</td>
                      <td data-label="תאריך הפקה" className="p-3.5 font-mono text-sand-500">{c.issueDate}</td>
                      <td data-label="יתרה לתאריך" className="p-3.5 font-heading font-bold text-success-800">
                        {formatAgorot(c.balanceAsOfDateAgorot || 0)}
                      </td>
                      <td data-label="הופק ע״י" className="p-3.5 text-sand-600">{c.issuedByRole === 'OWNER' ? 'בעל הדירה (פורטל)' : 'מנהל'}</td>
                      <td data-label="קובץ PDF" className="p-3.5 text-left">
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewTarget({
                              url: `/api/certificates/${encodeURIComponent(c.id)}/pdf`,
                              fileName: c.fileName || `no-debt-${c.certificateNumber}.pdf`,
                              title: `אישור היעדר חובות ${c.certificateNumber}`
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-700 hover:bg-brand-600 text-white font-bold transition cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>צפייה / הורדה</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <InvoicePreviewModal
        isOpen={Boolean(previewTarget)}
        onClose={() => setPreviewTarget(null)}
        invoiceUrl={previewTarget?.url || null}
        invoiceFileName={previewTarget?.fileName}
        title={previewTarget?.title || 'צפייה במסמך מאומת'}
      />
    </div>
  );
};
