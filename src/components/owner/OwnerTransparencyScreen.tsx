import React, { useState, useEffect } from 'react';
import {
  FileText,
  Printer,
  TrendingUp,
  Receipt,
  Lock,
  FolderOpen,
  ExternalLink,
  ShieldCheck
} from 'lucide-react';
import { apartmentLabel } from '../../domain/apartmentLabel';
import {
  OwnerAccount,
  Apartment,
  LedgerEntry,
  TransparencyReportSummary,
  BuildingDocument,
  DocumentFolder
} from '../../types';
import { formatAgorot } from '../../utils/money';
import { formatGregorianDate } from '../../utils/date';
import { fetchOwnerPaymentsHistory, loadMoreOwnerPayments, patchCachedOwnerPayment, type OwnerPaymentsHistory } from '../../utils/ownerPaymentsHistory';
import { InvoicePreviewModal } from '../admin/expenses/InvoicePreviewModal';
import { ReceiptActionButton, type IssuedReceiptSummary } from '../common/ReceiptActionButton';
import { OwnerReportsSection } from './OwnerReportsSection';
import { HISTORY_START_YEAR, historyYears } from '../../domain/historyStart';
import { BuildingNameText } from '../common/BuildingNameText';

const FOLDER_LABELS_HE: Record<DocumentFolder, string> = {
  invoices: 'חשבוניות',
  insurance: 'ביטוח',
  protocols: 'פרוטוקולים',
  other: 'מסמכי ועד'
};


interface OwnerTransparencyScreenProps {
  ownerAccount: OwnerAccount;
  apartments: Apartment[];
  ledgerEntries: LedgerEntry[];
  transparencyEnabled: boolean;
  transparencySummary?: TransparencyReportSummary | null;
  sharedDocuments?: BuildingDocument[];
}

export const OwnerTransparencyScreen: React.FC<OwnerTransparencyScreenProps> = ({
  ownerAccount,
  apartments,
  ledgerEntries,
  transparencyEnabled,
  transparencySummary,
  sharedDocuments = []
}) => {
  const [reportFilterYear, setReportFilterYear] = useState<string>('all');
  // Payments come from the server 50 at a time (project rule); the totals come with the first page
  // and always cover the whole selection.
  const [previewFile, setPreviewFile] = useState<{ url: string; fileName?: string; title: string } | null>(null);
  const [history, setHistory] = useState<OwnerPaymentsHistory | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadedPayments = history?.payments || [];

  useEffect(() => {
    if (!ownerAccount?.id) return;
    let active = true;
    setHistory(null);
    fetchOwnerPaymentsHistory(ownerAccount.id, reportFilterYear)
      .then((h) => {
        if (active) setHistory(h);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [ownerAccount?.id, reportFilterYear]);

  const handleLoadMore = () => {
    if (!ownerAccount?.id) return;
    setLoadingMore(true);
    loadMoreOwnerPayments(ownerAccount.id, reportFilterYear)
      .then(setHistory)
      .catch(() => {})
      .finally(() => setLoadingMore(false));
  };

  const handleReceiptIssued = (paymentId: string, receipt: IssuedReceiptSummary) => {
    if (ownerAccount?.id) {
      patchCachedOwnerPayment(ownerAccount.id, paymentId, { receiptId: receipt.id, receiptNumber: receipt.receiptNumber, receiptStatus: receipt.status });
    }
    setHistory((prev) =>
      prev && {
        ...prev,
        payments: prev.payments.map((p) =>
          p.id === paymentId
            ? { ...p, receiptId: receipt.id, receiptNumber: receipt.receiptNumber, receiptStatus: receipt.status }
            : p
        )
      }
    );
  };

  // Personal payments history
  const sourceEntries = loadedPayments.length > 0 ? loadedPayments : ledgerEntries;
  const confirmedPayments = sourceEntries
    .filter((e) => e.type === 'PAYMENT' && (e.paymentStatus === 'CONFIRMED' || e.status === 'CONFIRMED'))
    .sort((a, b) => (b.effectiveMonth || '').localeCompare(a.effectiveMonth || ''));

  const filteredPayments = reportFilterYear === 'all'
    ? confirmedPayments
    : confirmedPayments.filter((p) => (p.effectiveMonth || '').startsWith(reportFilterYear));

  // Totals of the whole selection from the server; the sums of the loaded rows only as a fallback.
  const totals = history?.totals;
  const totalPaidAgorot = totals ? totals.amountAgorot : filteredPayments.reduce((sum, p) => sum + p.amountAgorot, 0);
  const totalPaymentsCount = totals ? totals.count : filteredPayments.length;
  const issuedReceiptsCount = totals ? totals.receiptsIssued : confirmedPayments.filter((p) => Boolean(p.receiptId)).length;

  if (!transparencyEnabled) {
    return (
      <div className="bg-white rounded-3xl p-12 border border-sand-200 text-center max-w-lg mx-auto space-y-4 shadow-xs" dir="rtl">
        <div className="w-16 h-16 rounded-full bg-sand-100 text-sand-500 flex items-center justify-center mx-auto">
          <Lock className="w-8 h-8" />
        </div>
        <h3 className="text-xl font-bold text-sand-800">אזור השקיפות אינו פעיל כעת</h3>
        <p className="text-sm text-sand-500 leading-relaxed">
          ניהול ועד הבית טרם הפעיל את אזור השקיפות הציבורי עבור <BuildingNameText />.
          כאשר ניהול הוועד יאפשר זאת בהגדרות המבנה, יוצגו כאן דוחות ההכנסות וההוצאות החודשיים.
        </p>
      </div>
    );
  }

  const handlePrintReport = () => {
    window.print();
  };

  return (
    /* Wide screens: the building overview and the shared documents side by side, the personal
       report and the receipts note across the width. */
    <div className="space-y-6 max-w-4xl mx-auto pb-12 lg:max-w-none lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-6 lg:items-start" dir="rtl">
      {/* Header */}
      <div className="lg:col-span-2 bg-white rounded-3xl p-6 border border-sand-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black text-sand-900 flex items-center gap-2">
            <FileText className="w-6 h-6 text-brand-700" />
            <span>אזור שקיפות ודוחות כספיים</span>
          </h2>
          <p className="text-sm text-sand-500">
            תמונת מצב כספית אנונימית של הבניין ודוח תשלומים אישי מאומת
          </p>
        </div>

        <button
          type="button"
          onClick={handlePrintReport}
          className="min-h-[44px] px-5 rounded-xl bg-sand-100 hover:bg-sand-200 text-sand-800 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-all self-start sm:self-auto"
        >
          <Printer className="w-4 h-4 text-sand-600" />
          <span>הדפסת דוח תשלומים</span>
        </button>
      </div>

      {/* 1. Monthly Building Financial Overview (Anonymous) */}
      <div className="lg:row-start-2 lg:col-start-1 lg:self-stretch bg-white rounded-3xl p-6 border border-sand-200/80 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-sand-900 flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-brand-700" />
            <span>תמונת מצב קופת הוועד (אנונימי)</span>
          </h3>
          <span className="text-xs text-sand-500">מעודכן לחודש שוטף</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-4 bg-brand-50/70 border border-brand-200 rounded-2xl">
            <div className="text-xs text-brand-800 font-bold">הכנסות דמי ועד החודש</div>
            <div className="text-2xl font-black tabular-nums text-brand-950 mt-1">
              {formatAgorot(transparencySummary?.incomeThisMonthAgorot ?? 0)}
            </div>
            <div className="text-[12px] text-brand-700 mt-1">21 דירות (25 יחידות)</div>
          </div>

          <div className="p-4 bg-accent-50/70 border border-accent-200 rounded-2xl">
            <div className="text-xs text-accent-800 font-bold">הוצאות שוטפות החודש</div>
            <div className="text-2xl font-black tabular-nums text-accent-950 mt-1">
              {formatAgorot(transparencySummary?.expensesThisMonthAgorot ?? 0)}
            </div>
            <div className="text-[12px] text-accent-700 mt-1">גינון וניקיון, חשמל</div>
          </div>

          <div className="p-4 bg-brand-50/70 border border-brand-200 rounded-2xl">
            <div className="text-xs text-brand-800 font-bold">יתרת ועד הבית (מזרחי-טפחות)</div>
            <div className="text-2xl font-black tabular-nums text-brand-950 mt-1">
              {formatAgorot(transparencySummary?.committeeBalanceAgorot ?? transparencySummary?.totalReserveAgorot ?? 0)}
            </div>
            <div className="text-[12px] text-brand-700 mt-1"><BuildingNameText committee /></div>
          </div>

          <div
            className="p-4 bg-danger-50/70 border border-danger-200 rounded-2xl"
            data-testid="transparency-debt-card"
          >
            <div className="text-xs text-danger-800 font-bold">חוב פתוח (בפיגור)</div>
            <div className="text-2xl font-black tabular-nums text-danger-950 mt-1">
              {formatAgorot(transparencySummary?.totalDebtAgorot ?? 0)}
            </div>
            <div className="text-[12px] mt-1.5 pt-1 border-t border-danger-200/70 space-y-0.5">
              <div className="flex items-center justify-between gap-2 text-danger-900 font-bold">
                <span>בפיגור:</span>
                <span className="tabular-nums">
                  {formatAgorot(transparencySummary?.totalDebtAgorot ?? 0)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-brand-800 font-semibold">
                <span>ממתין להוראת קבע:</span>
                <span className="tabular-nums">
                  {formatAgorot(transparencySummary?.pendingStandingOrderDebtAgorot ?? 0)}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Personal Payment Report (Implemented now per spec) */}
      <div className="lg:col-span-2 lg:row-start-3 bg-white rounded-3xl p-6 sm:p-8 border border-sand-200/80 shadow-xs space-y-5 print:border-none print:shadow-none">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-sand-100 pb-4">
          <div>
            <h3 className="text-xl font-black text-sand-900">
              דוח תשלומים אישי – {ownerAccount.name}
            </h3>
            <p className="text-xs text-sand-500">
              דירות בבעלותך: {apartments.map((a) => `דירה ${apartmentLabel(a)}`).join(', ')}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs font-bold text-sand-500">סינון שנה:</label>
            <select
              aria-label="סינון שנה"
              value={reportFilterYear}
              onChange={(e) => setReportFilterYear(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-sand-300 bg-white text-xs font-bold text-sand-800 focus:outline-none focus:ring-2 focus:ring-brand-600 cursor-pointer"
            >
              <option value="all">כל השנים (מ-{HISTORY_START_YEAR})</option>
              {historyYears(2026).map((y) => <option key={y} value={String(y)}>{y}</option>)}
            </select>
          </div>
        </div>

        {/* Payments Summary Bar */}
        <div className="p-4 bg-sand-50 rounded-2xl flex items-center justify-between">
          <span className="text-sm font-bold text-sand-700">
            סה״כ תשלומים שנקלטו בתקופה הנבחרת: ({totalPaymentsCount} תשלומים)
          </span>
          <span className="text-xl font-black tabular-nums text-brand-800">
            {formatAgorot(totalPaidAgorot)}
          </span>
        </div>

        {/* Payments Table */}
        {filteredPayments.length === 0 ? (
          <div className="text-center p-8 text-sand-500 text-sm">
            לא נמצאו תנועות תשלום בשנה זו.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead>
                <tr className="border-b border-sand-200 text-xs font-bold text-sand-500">
                  <th className="py-2.5 px-3">תאריך קליטה</th>
                  <th className="py-2.5 px-3">חודש דמי ועד</th>
                  <th className="py-2.5 px-3">אמצעי תשלום</th>
                  <th className="py-2.5 px-3">אסמכתא</th>
                  <th className="py-2.5 px-3 text-left">סכום</th>
                  <th className="py-2.5 px-3 text-left print:hidden">קבלה</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sand-100">
                {filteredPayments.map((p) => (
                  <tr key={p.id} className="hover:bg-sand-50/60 transition-all">
                    <td className="py-3 px-3 text-sand-600 tabular-nums text-xs">
                      {formatGregorianDate(p.date || p.createdAt)}
                    </td>
                    <td className="py-3 px-3 font-bold text-sand-900">
                      {p.effectiveMonth}
                    </td>
                    <td className="py-3 px-3 text-sand-600 text-xs">
                      {p.paymentMethod === 'BANK_TRANSFER'
                        ? 'העברה בנקאית'
                        : p.paymentMethod === 'STANDING_ORDER'
                        ? 'הוראת קבע'
                        : 'כרטיס אשראי'}
                    </td>
                    <td className="py-3 px-3 tabular-nums text-xs text-sand-500">
                      {p.paymentReference || '—'}
                    </td>
                    <td className="py-3 px-3 tabular-nums font-bold text-success-800 text-left">
                      {formatAgorot(p.amountAgorot)}
                    </td>
                    <td className="py-3 px-3 text-left print:hidden">
                      <ReceiptActionButton
                        paymentId={p.id}
                        paymentStatus={p.paymentStatus}
                        receiptId={p.receiptId}
                        receiptNumber={p.receiptNumber}
                        receiptStatus={p.receiptStatus}
                        onReceiptIssued={handleReceiptIssued}
                        onOpenPdf={(url, fileName, title) => setPreviewFile({ url, fileName, title })}
                        compact
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {/* Paged lists (over 50) keep the count line, also once every page is loaded. */}
            {(history?.nextCursor || filteredPayments.length < totalPaymentsCount || totalPaymentsCount > 50) && (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-4 print:hidden">
                <span className="text-xs font-bold text-sand-500" data-testid="owner-payments-shown">
                  מוצגים {filteredPayments.length} מתוך {totalPaymentsCount} תשלומים
                </span>
                {history?.nextCursor && (
                  <button
                    type="button"
                    onClick={handleLoadMore}
                    disabled={loadingMore}
                    data-testid="owner-payments-load-more"
                    className="min-h-[44px] px-5 rounded-full border border-brand-700 text-brand-800 font-bold text-sm hover:bg-brand-50 cursor-pointer disabled:opacity-60 disabled:cursor-wait"
                  >
                    {loadingMore ? 'טוען...' : 'טען עוד (50 נוספים)'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 3. Shared Building Documents (only documents explicitly shared by Admin) */}
      <div className="lg:row-start-2 lg:col-start-2 lg:self-stretch bg-white rounded-3xl p-6 border border-sand-200/80 shadow-xs space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold text-sand-900 flex items-center gap-2">
              <FolderOpen className="w-5 h-5 text-brand-700" />
              <span>מסמכי ועד משותפים</span>
            </h3>
            <p className="text-xs text-sand-500 mt-0.5">
              פרוטוקולים, פוליסות ביטוח וחשבוניות שוועד הבית שיתף לצפיית הדיירים
            </p>
          </div>
          <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-brand-50 text-brand-800 border border-brand-200">
            {sharedDocuments.length} מסמכים
          </span>
        </div>

        {sharedDocuments.length === 0 ? (
          <div className="p-6 text-center rounded-2xl bg-sand-50 border border-sand-200 text-xs text-sand-500">
            ועד הבית טרם שיתף מסמכים באזור השקיפות.
          </div>
        ) : (
          <div className="divide-y divide-sand-100 border border-sand-200 rounded-2xl overflow-hidden">
            {sharedDocuments.map((doc) => (
              <div
                key={doc.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-sand-50/70 transition"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-brand-50 border border-brand-200 text-brand-800 flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-sand-900 text-sm">{doc.title}</div>
                    <div className="text-xs text-sand-500 flex flex-wrap items-center gap-2 mt-0.5">
                      <span className="px-2 py-0.5 rounded-full bg-sand-100 text-sand-700 font-semibold text-[12px]">
                        {FOLDER_LABELS_HE[doc.folder] || 'מסמך'}
                      </span>
                      {doc.date && (
                        <span className="tabular-nums">{formatGregorianDate(doc.date)}</span>
                      )}
                      {doc.notes && <span className="truncate">{doc.notes}</span>}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    setPreviewFile({
                      url: doc.fileUrl,
                      fileName: doc.fileName,
                      title: doc.title || 'צפייה במסמך'
                    })
                  }
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-700 hover:bg-brand-600 text-white text-xs font-bold transition cursor-pointer shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>צפייה / הורדה</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 4. Digital Verified Receipts Status Banner */}
      <div className="lg:col-span-2 lg:row-start-4 bg-white rounded-3xl p-5 border border-success-200 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-success-50 border border-success-200 text-success-700 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h4 className="font-bold text-sand-900 text-sm">קבלות דיגיטליות מאומתות (PDF + QR)</h4>
            <p className="text-xs text-sand-500">
              כל קבלה כוללת מספר רץ, חתימה קריפטוגרפית וקוד QR לאימות תוקף ללא חשיפת פרטים אישיים. לחצו על ״קבלה״ או ״הפק קבלה״ בכל שורה בדוח למעלה.
            </p>
          </div>
        </div>
        <span className="text-xs font-bold text-success-800 bg-success-50 px-3 py-1 rounded-full border border-success-200 shrink-0">
          {issuedReceiptsCount} קבלות הופקו
        </span>
      </div>

      <OwnerReportsSection ownerAccountId={ownerAccount.id} />

      <InvoicePreviewModal
        isOpen={Boolean(previewFile)}
        onClose={() => setPreviewFile(null)}
        invoiceUrl={previewFile?.url || null}
        invoiceFileName={previewFile?.fileName}
        title={previewFile?.title || 'צפייה במסמך'}
      />
    </div>
  );
};
