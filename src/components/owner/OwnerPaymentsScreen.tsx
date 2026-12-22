import React, { useState, useMemo, useEffect } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Receipt } from 'lucide-react';
import { AptLabel } from '../common/AptLabel';
import {
  OwnerAccount,
  Apartment,
  AllocationResult,
  LedgerEntry,
  RateRecord,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord,
  MonthStatus,
  SpecialCharge,
  SplitUnitMonthBreakdown
} from '../../types';
import { formatAgorot } from '../../utils/money';
import { getEffectiveRate, getSplitApartmentUnitBreakdown } from '../../domain/allocation';
import { combineOwnerMonthStatuses } from '../../domain/summaries';
import { gridMonthStatus, israelMonthOf } from '../../domain/paymentWindow';
import { authApiFetch } from '../../utils/apiClient';
import { fetchOwnerPaymentsHistory, loadMoreOwnerPayments, patchCachedOwnerPayment } from '../../utils/ownerPaymentsHistory';
import { StatusCell } from '../common/StatusCell';
import type { IssuedReceiptSummary } from '../common/ReceiptActionButton';
import { InvoicePreviewModal } from '../admin/expenses/InvoicePreviewModal';
import { HISTORY_START_MONTH, HISTORY_START_YEAR } from '../../domain/historyStart';
import { OwnerMonthCard } from './OwnerMonthCard';
import { OwnerMonthDetailsModal, type MonthDetailEntry } from './OwnerMonthDetailsModal';
import { OwnerYearPaymentsList } from './OwnerYearPaymentsList';

interface OwnerPaymentsScreenProps {
  ownerAccount: OwnerAccount;
  apartments: Apartment[];
  allocation: AllocationResult | null;
  ledgerEntries: LedgerEntry[];
  rates: RateRecord[];
  occupancyRecords: OccupancyHistoryRecord[];
  ownershipRecords: OwnershipHistoryRecord[];
  specialCharges?: SpecialCharge[];
}

const HEBREW_MONTHS = [
  { num: '01', name: 'ינואר' },
  { num: '02', name: 'פברואר' },
  { num: '03', name: 'מרץ' },
  { num: '04', name: 'אפריל' },
  { num: '05', name: 'מאי' },
  { num: '06', name: 'יוני' },
  { num: '07', name: 'יולי' },
  { num: '08', name: 'אוגוסט' },
  { num: '09', name: 'ספטמבר' },
  { num: '10', name: 'אוקטובר' },
  { num: '11', name: 'נובמבר' },
  { num: '12', name: 'דצמבר' }
];

export const OwnerPaymentsScreen: React.FC<OwnerPaymentsScreenProps> = ({
  ownerAccount,
  apartments,
  allocation,
  ledgerEntries,
  rates,
  occupancyRecords,
  ownershipRecords,
  specialCharges = []
}) => {
  const currentMonthStr = useMemo(() => israelMonthOf(), []);
  const currentYear = Number(currentMonthStr.slice(0, 4));
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selectedAptId, setSelectedAptId] = useState<string>(() =>
    apartments.length === 1 ? apartments[0].id : 'by-apartment'
  ); // 'by-apartment' | 'all' | specific apartmentId
  const [selectedMonthDetails, setSelectedMonthDetails] = useState<string | null>(null);
  const [monthDetailsCache, setMonthDetailsCache] = useState<Record<string, MonthDetailEntry[]>>({});
  const [loadingMonthDetails, setLoadingMonthDetails] = useState(false);
  const [paymentsHistory, setPaymentsHistory] = useState<LedgerEntry[]>([]);
  const [paymentsNextCursor, setPaymentsNextCursor] = useState<string | null>(null);
  const [loadingPaymentsHistory, setLoadingPaymentsHistory] = useState(false);
  const [loadingMorePayments, setLoadingMorePayments] = useState(false);
  const [pdfPreview, setPdfPreview] = useState<{ url: string; fileName: string; title: string } | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (apartments.length === 1 && selectedAptId !== apartments[0].id) {
      setSelectedAptId(apartments[0].id);
    }
  }, [apartments, selectedAptId]);

  useEffect(() => {
    const onRefreshed = () => {
      setMonthDetailsCache({});
      setReloadTick((t) => t + 1);
    };
    window.addEventListener('app:data-refreshed', onRefreshed);
    return () => window.removeEventListener('app:data-refreshed', onRefreshed);
  }, []);

  // Load owner's payment entries on demand when visiting Payments screen (keeps Owner Home < 30 reads)
  useEffect(() => {
    if (!ownerAccount?.id) return;
    let active = true;
    setLoadingPaymentsHistory(true);
    fetchOwnerPaymentsHistory(ownerAccount.id, String(selectedYear))
      .then((history) => {
        if (!active) return;
        setPaymentsHistory(history.payments);
        setPaymentsNextCursor(history.nextCursor);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingPaymentsHistory(false);
      });
    return () => {
      active = false;
    };
  }, [ownerAccount?.id, reloadTick, selectedYear]);

  // "טען עוד": the next 50 payments of the selected year from the server.
  const handleLoadMorePayments = () => {
    if (!ownerAccount?.id) return;
    setLoadingMorePayments(true);
    loadMoreOwnerPayments(ownerAccount.id, String(selectedYear))
      .then((history) => {
        setPaymentsHistory(history.payments);
        setPaymentsNextCursor(history.nextCursor);
      })
      .catch(() => {})
      .finally(() => setLoadingMorePayments(false));
  };

  const handleReceiptIssued = (paymentId: string, receipt: IssuedReceiptSummary) => {
    if (ownerAccount?.id) {
      patchCachedOwnerPayment(ownerAccount.id, paymentId, { receiptId: receipt.id, receiptNumber: receipt.receiptNumber, receiptStatus: receipt.status });
    }
    setPaymentsHistory((prev) =>
      prev.map((p) =>
        p.id === paymentId
          ? { ...p, receiptId: receipt.id, receiptNumber: receipt.receiptNumber, receiptStatus: receipt.status }
          : p
      )
    );
    setMonthDetailsCache((prev) => {
      const next: Record<string, MonthDetailEntry[]> = {};
      for (const [k, list] of Object.entries(prev)) {
        next[k] = list.map((p) =>
          p.id === paymentId
            ? { ...p, receiptId: receipt.id, receiptNumber: receipt.receiptNumber, receiptStatus: receipt.status }
            : p
        );
      }
      return next;
    });
  };

  // On-demand fetch of authoritative FIFO-allocated & cancelled entries ONLY when owner opens a month's details modal
  useEffect(() => {
    if (!selectedMonthDetails || !ownerAccount?.id) return;
    const cacheKey = `${ownerAccount.id}:${selectedMonthDetails}`;
    if (monthDetailsCache[cacheKey]) return;

    let active = true;
    setLoadingMonthDetails(true);
    authApiFetch<{ success: boolean; entries: MonthDetailEntry[] }>(
      `/api/owner/month-details?ownerAccountId=${encodeURIComponent(ownerAccount.id)}&month=${encodeURIComponent(selectedMonthDetails)}`
    )
      .then((res) => {
        if (!active) return;
        if (res?.success && Array.isArray(res.entries)) {
          setMonthDetailsCache((prev) => ({ ...prev, [cacheKey]: res.entries }));
        }
      })
      .catch((err) => console.warn('on-demand month-details note:', err))
      .finally(() => {
        if (active) setLoadingMonthDetails(false);
      });

    return () => {
      active = false;
    };
  }, [selectedMonthDetails, ownerAccount?.id, monthDetailsCache, reloadTick]);

  const selectedMonthPayments = useMemo(() => {
    if (!selectedMonthDetails) return [];
    const cacheKey = `${ownerAccount.id}:${selectedMonthDetails}`;
    const source = monthDetailsCache[cacheKey];
    if (!source) return [];
    return source.filter((e) => e.type === 'PAYMENT');
  }, [selectedMonthDetails, ownerAccount.id, monthDetailsCache]);

  // Available years from the history start to currentYear + 1
  const availableYears = useMemo(() => {
    const list: number[] = [];
    for (let y = currentYear + 1; y >= HISTORY_START_YEAR; y--) {
      list.push(y);
    }
    return list;
  }, [currentYear]);

  // Ownership start date constraint for this owner
  const earliestOwnershipStartMonth = useMemo(() => {
    let earliest = '2099-12';
    const relevant = ownershipRecords.filter((r) => r.ownerAccountId === ownerAccount.id);
    for (const r of relevant) {
      const s = typeof r.startDate === 'string' ? r.startDate.substring(0, 7) : HISTORY_START_MONTH;
      if (s < earliest) earliest = s;
    }
    return earliest === '2099-12' ? HISTORY_START_MONTH : earliest;
  }, [ownershipRecords, ownerAccount.id]);

  const resolveAptUnitBreakdown = (
    apt: Apartment,
    monthStr: string,
    statusObj?: { status: MonthStatus; baseRateAgorot?: number; unitBreakdown?: SplitUnitMonthBreakdown[] }
  ): SplitUnitMonthBreakdown[] | undefined => {
    if (!statusObj || statusObj.status === 'NOT_RELEVANT') return undefined;
    if (statusObj.unitBreakdown && statusObj.unitBreakdown.length === 2) {
      return statusObj.unitBreakdown;
    }
    if (apt.isSplit) {
      return getSplitApartmentUnitBreakdown(
        apt,
        monthStr,
        statusObj.baseRateAgorot || getEffectiveRate(rates, monthStr),
        occupancyRecords
      ).unitBreakdown;
    }
    return undefined;
  };

  // Combined or single-apartment month status resolver
  const getMonthData = (monthStr: string, aptId: string) => {
    if (monthStr < earliestOwnershipStartMonth) {
      return {
        status: 'NOT_RELEVANT' as MonthStatus,
        requiredAgorot: 0,
        allocatedAgorot: 0,
        remainingDebtAgorot: 0,
        isOutsideOwnership: true,
        unitBreakdown: undefined as SplitUnitMonthBreakdown[] | undefined
      };
    }

    if (aptId === 'all' || aptId === 'by-apartment') {
      if (apartments.length === 1) {
        const singleApt = apartments[0];
        const m = (allocation?.apartmentStatuses?.[singleApt.id] || []).find((s) => s.month === monthStr);
        if (!m || m.isOutsideOwnership) {
          // No stored row: the payment window decides (open / closed), never "—" for a future month.
          const status = gridMonthStatus(m, monthStr, currentMonthStr);
          return {
            status,
            requiredAgorot: 0,
            allocatedAgorot: 0,
            remainingDebtAgorot: 0,
            isOutsideOwnership: status === 'NOT_RELEVANT',
            unitBreakdown: undefined as SplitUnitMonthBreakdown[] | undefined
          };
        }
        return {
          status: m.status,
          requiredAgorot: m.requiredAmountAgorot,
          allocatedAgorot: m.allocatedAmountAgorot,
          remainingDebtAgorot: m.remainingDebtAgorot,
          isOutsideOwnership: false,
          unitBreakdown: resolveAptUnitBreakdown(singleApt, monthStr, m)
        };
      }

      // Combined logic for multi-apartment using shared pure domain helper
      const aptItems = apartments
        .map((apt) => (allocation?.apartmentStatuses?.[apt.id] || []).find((s) => s.month === monthStr))
        .filter((s): s is NonNullable<typeof s> => Boolean(s));

      const totalReq = aptItems.reduce((sum, m) => sum + m.requiredAmountAgorot, 0);
      const totalAlloc = aptItems.reduce((sum, m) => sum + m.allocatedAmountAgorot, 0);
      const totalDebt = aptItems.reduce((sum, m) => sum + m.remainingDebtAgorot, 0);
      const derivedStatus = aptItems.length
        ? combineOwnerMonthStatuses(aptItems, monthStr, currentMonthStr)
        : gridMonthStatus(null, monthStr, currentMonthStr);

      return {
        status: derivedStatus,
        requiredAgorot: totalReq,
        allocatedAgorot: totalAlloc,
        remainingDebtAgorot: totalDebt,
        isOutsideOwnership: derivedStatus === 'NOT_RELEVANT',
        unitBreakdown: undefined as SplitUnitMonthBreakdown[] | undefined
      };
    } else {
      // Single apartment
      const aptObj = apartments.find((a) => a.id === aptId);
      const aptStatuses = allocation?.apartmentStatuses?.[aptId] || [];
      const m = aptStatuses.find((s) => s.month === monthStr);
      if (!m || m.isOutsideOwnership) {
        const status = gridMonthStatus(m, monthStr, currentMonthStr);
        return {
          status,
          requiredAgorot: 0,
          allocatedAgorot: 0,
          remainingDebtAgorot: 0,
          isOutsideOwnership: status === 'NOT_RELEVANT',
          unitBreakdown: undefined as SplitUnitMonthBreakdown[] | undefined
        };
      }
      return {
        status: m.status,
        requiredAgorot: m.requiredAmountAgorot,
        allocatedAgorot: m.allocatedAmountAgorot,
        remainingDebtAgorot: m.remainingDebtAgorot,
        isOutsideOwnership: false,
        unitBreakdown: aptObj ? resolveAptUnitBreakdown(aptObj, monthStr, m) : m.unitBreakdown
      };
    }
  };

  // Special charges for the selected year
  const yearSpecialCharges = useMemo(() => {
    return specialCharges.filter((sc) => sc.effectiveMonth.startsWith(String(selectedYear)));
  }, [specialCharges, selectedYear]);

  // Year statistics
  const yearStats = useMemo(() => {
    let paidCount = 0;
    let debtCount = 0;
    let totalAlloc = 0;

    for (let m = 1; m <= 12; m++) {
      const mStr = `${selectedYear}-${String(m).padStart(2, '0')}`;
      const d = getMonthData(mStr, selectedAptId);
      if (d.status === 'PAID' || d.status === 'PREPAID') paidCount++;
      if (d.status === 'DEBT' || d.status === 'PARTIAL') debtCount++;
      totalAlloc += d.allocatedAgorot;
    }

    return { paidCount, debtCount, totalAlloc };
  }, [selectedYear, selectedAptId, allocation, apartments]);

  return (
    <div className="space-y-6 max-w-5xl lg:max-w-none mx-auto pb-12" dir="rtl">
      {/* 1. Header & Year Navigation */}
      <div className="bg-white rounded-3xl p-6 border border-sand-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black text-sand-900 flex items-center gap-2">
            <Calendar className="w-6 h-6 text-brand-700" />
            <span>לוח תשלומים שנתי</span>
          </h2>
          <p className="text-sm text-sand-500">
            מעקב תשלומים, חיובים חודשיים והיסטוריית הקצאות לפי חודש
          </p>
        </div>

        {/* Year Switcher */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedYear((prev) => Math.max(HISTORY_START_YEAR, prev - 1))}
            disabled={selectedYear <= HISTORY_START_YEAR}
            className="w-10 h-10 rounded-xl border border-sand-200 bg-white hover:bg-sand-50 text-sand-700 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer"
            aria-label="שנה קודמת"
          >
            <ChevronRight className="w-5 h-5" />
          </button>

          <select
            aria-label="בחירת שנה"
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
            className="min-h-[44px] px-4 rounded-xl border border-sand-300 bg-white text-base font-bold text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600"
          >
            {availableYears.map((y) => (
              <option key={y} value={y}>
                שנת {y}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setSelectedYear((prev) => Math.min(currentYear + 1, prev + 1))}
            disabled={selectedYear >= currentYear + 1}
            className="w-10 h-10 rounded-xl border border-sand-200 bg-white hover:bg-sand-50 text-sand-700 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer"
            aria-label="שנה הבאה"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* 2. Multi-Apartment View Selector (Per-Apartment Table vs Combined vs Single Apartment) */}
      {apartments.length > 1 && (
        <div className="bg-white rounded-2xl p-3 border border-sand-200 flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-sand-500 ml-2">בחר תצוגה:</span>
          <button
            type="button"
            onClick={() => setSelectedAptId('by-apartment')}
            className={`px-4 py-2 rounded-xl text-sm font-bold transition-all cursor-pointer ${
              selectedAptId === 'by-apartment'
                ? 'bg-brand-700 text-white shadow-xs'
                : 'bg-sand-100 text-sand-700 hover:bg-sand-200'
            }`}
          >
            לפי דירה (כל {apartments.length} הדירות)
          </button>
          <button
            type="button"
            onClick={() => setSelectedAptId('all')}
            className={`px-4 py-2 rounded-xl text-sm font-bold transition-all cursor-pointer ${
              selectedAptId === 'all'
                ? 'bg-brand-700 text-white shadow-xs'
                : 'bg-sand-100 text-sand-700 hover:bg-sand-200'
            }`}
          >
            תצוגה משולבת
          </button>

          {apartments.map((apt) => (
            <button
              key={apt.id}
              type="button"
              onClick={() => setSelectedAptId(apt.id)}
              className={`px-4 py-2 rounded-xl text-sm font-bold transition-all cursor-pointer ${
                selectedAptId === apt.id
                  ? 'bg-brand-700 text-white shadow-xs'
                  : 'bg-sand-100 text-sand-700 hover:bg-sand-200'
              }`}
            >
              דירה <AptLabel apt={apt} />
              {apt.isSplit ? ' • מפוצלת' : ''}
            </button>
          ))}
        </div>
      )}

      {/* 3. Year Summary Tiles */}
      <div className="grid grid-cols-3 gap-3">
        <div className="p-4 bg-success-50/70 border border-success-200 rounded-2xl text-center">
          <div className="text-xs font-bold text-success-800">חודשים ששולמו</div>
          <div className="text-2xl font-black tabular-nums text-success-950 mt-1">
            {yearStats.paidCount} <span className="text-base font-semibold">מתוך 12</span>
          </div>
        </div>

        <div className="p-4 bg-danger-50/70 border border-danger-200 rounded-2xl text-center">
          <div className="text-xs font-bold text-danger-800">חודשים בפיגור/חלקי</div>
          <div className="text-2xl font-black tabular-nums text-danger-950 mt-1">
            {yearStats.debtCount}
          </div>
        </div>

        <div className="p-4 bg-brand-50/70 border border-brand-200 rounded-2xl text-center min-w-0">
          <div className="text-xs font-bold text-brand-800">סה״כ נגבה בשנה זו</div>
          {/* Smaller on a phone: a four-digit amount was cut off in the narrow tile. */}
          <div className="text-sm min-[420px]:text-xl sm:text-2xl font-black tabular-nums text-brand-950 mt-1">
            {formatAgorot(yearStats.totalAlloc)}
          </div>
        </div>
      </div>

      {/* 4. Year x Month Matrix Grid */}
      <div className="bg-white rounded-3xl p-6 border border-sand-200/80 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-sand-900">
            תשלומי שנת {selectedYear}
            {selectedAptId === 'all' && apartments.length > 1 && (
              <span className="text-xs font-normal text-sand-500 mr-2">
                (חודש נחשב משולם רק כאשר כל הדירות שולמו במלואן)
              </span>
            )}
          </h3>
          <span className="text-xs text-sand-500">הקש על חודש לפירוט</span>
        </div>

        {/* Multi-apartment per-apartment table (ONE row per apartment, split cells divided into א | ב) */}
        {apartments.length > 1 && selectedAptId === 'by-apartment' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-center border-collapse min-w-[920px]" data-testid="owner-portal-apt-matrix">
              <thead>
                <tr className="bg-sand-100 text-xs text-sand-700 font-heading border-b border-sand-200">
                  <th className="p-2.5 text-right font-bold w-28">דירה</th>
                  {HEBREW_MONTHS.map((hm) => (
                    <th key={hm.num} className="p-2 text-xs font-bold text-sand-800">
                      {hm.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {apartments.map((apt) => (
                  <tr key={apt.id} className="border-b border-sand-200">
                    <td className="p-2.5 text-right font-heading font-bold text-xs text-sand-900">
                      <div>דירה <AptLabel apt={apt} /></div>
                      {apt.isSplit && (
                        <span className="block text-[12px] font-semibold text-accent-700">
                          מפוצלת (א | ב)
                        </span>
                      )}
                    </td>
                    {HEBREW_MONTHS.map((hm) => {
                      const monthStr = `${selectedYear}-${hm.num}`;
                      const d = getMonthData(monthStr, apt.id);
                      return (
                        <td key={hm.num} className="p-1 align-middle">
                          <StatusCell
                            status={d.status}
                            amountAgorot={d.allocatedAgorot}
                            remainingDebtAgorot={d.remainingDebtAgorot}
                            requiredAmountAgorot={d.requiredAgorot}
                            unitBreakdown={d.unitBreakdown}
                            size="sm"
                            interactive={d.status !== 'NOT_RELEVANT'}
                            onClick={() => d.status !== 'NOT_RELEVANT' && setSelectedMonthDetails(monthStr)}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          /* 12 Months Card Grid (Single apartment or Combined view — split apartment gets ONE rectangle divided into א | ב) */
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3" data-testid="owner-portal-months-grid">
            {HEBREW_MONTHS.map((hm) => {
              const monthStr = `${selectedYear}-${hm.num}`;
              const data = getMonthData(monthStr, selectedAptId);
              return (
                <OwnerMonthCard key={hm.num} monthName={hm.name} data={data} onSelect={() => setSelectedMonthDetails(monthStr)} />
              );
            })}
          </div>
        )}

        {/* 5. Special Charges Row (if any in this year) */}
        {yearSpecialCharges.length > 0 && (
          <div className="pt-4 border-t border-sand-200 space-y-2">
            <h4 className="text-sm font-bold text-sand-800 flex items-center gap-1.5">
              <Receipt className="w-4 h-4 text-accent-700" />
              <span>חיובים מיוחדים לשנת {selectedYear}:</span>
            </h4>
            <div className="space-y-2">
              {yearSpecialCharges.map((sc) => (
                <div
                  key={sc.id}
                  className="p-3 bg-accent-50/60 border border-accent-200 rounded-xl flex items-center justify-between text-xs"
                >
                  <div>
                    <span className="font-bold text-accent-950">{sc.name}</span>
                    <span className="text-accent-800 mr-2">({sc.effectiveMonth})</span>
                    <p className="text-sand-600 text-[12px] mt-0.5">{sc.reason}</p>
                  </div>
                  <div className="tabular-nums font-bold text-accent-950 text-sm">
                    {formatAgorot(sc.amountAgorotPerApartment)} / דירה
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 5b. Payments & Receipts List for Selected Year */}
      <OwnerYearPaymentsList
        selectedYear={selectedYear}
        loading={loadingPaymentsHistory}
        paymentsHistory={paymentsHistory}
        hasMore={Boolean(paymentsNextCursor)}
        loadingMore={loadingMorePayments}
        onLoadMore={handleLoadMorePayments}
        ledgerEntries={ledgerEntries}
        onReceiptIssued={handleReceiptIssued}
        onOpenPdf={(url, fileName, title) => setPdfPreview({ url, fileName, title })}
      />

      {/* 6. Month Details Modal */}
      {selectedMonthDetails && (
        <OwnerMonthDetailsModal
          month={selectedMonthDetails}
          apartments={apartments}
          allocation={allocation}
          occupancyRecords={occupancyRecords}
          resolveAptUnitBreakdown={resolveAptUnitBreakdown}
          loading={loadingMonthDetails}
          payments={selectedMonthPayments}
          onClose={() => setSelectedMonthDetails(null)}
          onReceiptIssued={handleReceiptIssued}
          onOpenPdf={(url, fileName, title) => setPdfPreview({ url, fileName, title })}
        />
      )}

      <InvoicePreviewModal
        isOpen={Boolean(pdfPreview)}
        onClose={() => setPdfPreview(null)}
        invoiceUrl={pdfPreview?.url || null}
        invoiceFileName={pdfPreview?.fileName}
        title={pdfPreview?.title || 'צפייה בקבלה'}
      />
    </div>
  );
};
