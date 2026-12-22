import React, { useState, useMemo, useEffect } from 'react';
import {
  OwnerAccount,
  OwnerAccountSummary,
  Apartment,
  RateRecord,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord,
  ApartmentMonthStatus
} from '../../types';
import { UnitOccupancyControl } from './occupancy/UnitOccupancyControl';
import { AptLabel } from '../common/AptLabel';
import {
  computeAllocation,
  getApartmentMultiplier,
  getEffectiveRate,
  calculateBaseMonthlyCharge,
  getSplitApartmentUnitBreakdown,
  resolveApartmentsForOwner
} from '../../domain/allocation';
import { ownerSummaryToAllocationResult } from '../../domain/summaries';
import { israelMonthOf } from '../../domain/paymentWindow';
import { authApiFetch } from '../../utils/apiClient';
import { Card } from '../common/Card';
import { Button } from '../common/Button';
import { Chip } from '../common/Chip';
import { Tabs } from '../common/Tabs';
import { ApartmentMonthDetailsModal } from '../common/ApartmentMonthDetailsModal';
import { Send, PlusCircle, ArrowRight, FileCheck2 } from 'lucide-react';
import { OwnerMonthGrid } from './owners/OwnerMonthGrid';
import {
  OwnerHistoryTab,
  OwnerMessageComposer,
  OwnerMessagesTab,
  OwnerPaymentsTab,
  OwnerPermissionsTab,
  useAuthorizedEmailForm,
  useMessageDraft
} from './owners/OwnerCardSections';
import type { IssuedReceiptSummary } from '../common/ReceiptActionButton';
import { NoDebtCertificateModal } from './NoDebtCertificateModal';
import { CancelPaymentModal } from './CancelPaymentModal';
import { InvoicePreviewModal } from './expenses/InvoicePreviewModal';
import { OwnerPhoneTypeTile } from './owners/OwnerPhoneTypeTile';
import { HISTORY_START_LABEL } from '../../domain/historyStart';

export interface OwnerCardScreenProps {
  ownerId: string;
  owners: OwnerAccount[];
  apartments: Apartment[];
  rates: RateRecord[];
  ledgerEntries: LedgerEntry[];
  occupancyRecords: OccupancyHistoryRecord[];
  ownershipRecords: OwnershipHistoryRecord[];
  ownerSummaries?: OwnerAccountSummary[];
  onBack: () => void;
  onOpenPaymentDialog: (ownerId?: string, aptId?: string, month?: string, amount?: number) => void;
  onRefreshData?: () => void;
}

function formatILS(agorot: number): string {
  return new Intl.NumberFormat('he-IL', {
    style: 'currency',
    currency: 'ILS',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(agorot / 100);
}

const MONTH_NAMES = [
  'ינו', 'פבר', 'מרץ', 'אפר', 'מאי', 'יונ',
  'יול', 'אוג', 'ספט', 'אוק', 'נוב', 'דצמ'
];

export const OwnerCardScreen: React.FC<OwnerCardScreenProps> = ({
  ownerId,
  owners,
  apartments,
  rates,
  ledgerEntries,
  occupancyRecords,
  ownershipRecords,
  ownerSummaries,
  onBack,
  onOpenPaymentDialog,
  onRefreshData
}) => {
  const [activeTab, setActiveTab] = useState<'overview' | 'payments' | 'messages' | 'permissions' | 'history'>('overview');
  const [selectedYear] = useState(() => Number(israelMonthOf().slice(0, 4)));
  const [gridMode, setGridMode] = useState<'combined' | 'by-apartment'>('by-apartment');
  const [selectedMonthDetail, setSelectedMonthDetail] = useState<{
    apt: Apartment;
    month: string;
    status: ApartmentMonthStatus | null;
  } | null>(null);

  // Current Owner Account
  const owner = useMemo(() => {
    return owners.find((o) => o.id === ownerId) || null;
  }, [owners, ownerId]);

  const messageDraft = useMessageDraft();
  const authEmailForm = useAuthorizedEmailForm(owner, onRefreshData);

  // Associated Apartments (consistent with allocation engine)
  const ownerApts = useMemo(() => {
    if (!owner) return [];
    return resolveApartmentsForOwner(owner, apartments, ownershipRecords);
  }, [apartments, owner, ownershipRecords]);

  // Current month
  const currentMonth = useMemo(() => israelMonthOf(), []);

  // Scoped on-demand owner ledger (never relies on full building ledger)
  const [scopedLedger, setScopedLedger] = useState<LedgerEntry[]>([]);
  const [isCertModalOpen, setIsCertModalOpen] = useState(false);
  const [paymentToCancel, setPaymentToCancel] = useState<LedgerEntry | null>(null);
  const [pdfPreview, setPdfPreview] = useState<{ url: string; fileName: string; title: string } | null>(null);
  const [ledgerReloadTick, setLedgerReloadTick] = useState(0);

  useEffect(() => {
    const onRefreshed = () => setLedgerReloadTick((t) => t + 1);
    window.addEventListener('app:data-refreshed', onRefreshed);
    return () => window.removeEventListener('app:data-refreshed', onRefreshed);
  }, []);

  useEffect(() => {
    if (!ownerId || ledgerEntries.length > 0) return;
    let cancelled = false;
    authApiFetch<{ success: boolean; entries: LedgerEntry[] }>(
      `/api/ledger/entries?ownerAccountId=${encodeURIComponent(ownerId)}&limit=500`
    )
      .then((res) => {
        if (!cancelled && res?.success) {
          setScopedLedger(res.entries || []);
        }
      })
      .catch((err) => console.warn('OwnerCardScreen scoped ledger load note:', err));
    return () => {
      cancelled = true;
    };
  }, [ownerId, ledgerEntries.length, ledgerReloadTick]);

  const handleReceiptIssued = (paymentId: string, receipt: IssuedReceiptSummary) => {
    setScopedLedger((prev) =>
      prev.map((entry) =>
        entry.id === paymentId
          ? {
              ...entry,
              receiptId: receipt.id,
              receiptNumber: receipt.receiptNumber,
              receiptStatus: receipt.status
            }
          : entry
      )
    );
  };

  const effectiveLedgerEntries = useMemo(() => {
    if (ledgerEntries.length > 0) return ledgerEntries;
    return scopedLedger;
  }, [ledgerEntries, scopedLedger]);

  // Single source of truth: read precomputed owner_summaries when available
  const matchingSummary = useMemo(() => {
    if (!owner || !ownerSummaries || ownerSummaries.length === 0) return null;
    return ownerSummaries.find((s) => s.ownerAccountId === owner.id) || null;
  }, [owner, ownerSummaries]);

  // Compute Allocation (preferring precomputed summary from owner_summaries)
  const allocation = useMemo(() => {
    if (!owner) return null;
    if (matchingSummary) {
      return ownerSummaryToAllocationResult(matchingSummary);
    }
    const ownerEntries = effectiveLedgerEntries.filter((e) => e.ownerAccountId === owner.id);
    return computeAllocation(
      owner,
      ownerApts,
      rates,
      ownerEntries,
      occupancyRecords,
      ownershipRecords,
      { targetMonth: currentMonth }
    );
  }, [owner, matchingSummary, ownerApts, rates, effectiveLedgerEntries, occupancyRecords, ownershipRecords, currentMonth]);

  // Flattened apartment month statuses for this owner
  const allOwnerMonthStatuses = useMemo(() => {
    if (!allocation) return [];
    const list: ApartmentMonthStatus[] = [];
    Object.values(allocation.apartmentStatuses).forEach((arr) => {
      list.push(...arr);
    });
    return list;
  }, [allocation]);

  const resolveUnitBreakdown = (apt: Apartment, month: string, item?: ApartmentMonthStatus) => {
    if (!item || item.status === 'NOT_RELEVANT') return undefined;
    if (item.unitBreakdown && item.unitBreakdown.length === 2) return item.unitBreakdown;
    if (apt.isSplit) {
      return getSplitApartmentUnitBreakdown(
        apt,
        month,
        item.baseRateAgorot || getEffectiveRate(rates, month),
        occupancyRecords
      ).unitBreakdown;
    }
    return undefined;
  };

  // Monthly charge breakdown calculation (e.g. 4 x ₪140 = ₪560)
  const chargeBreakdown = useMemo(() => {
    const rate = getEffectiveRate(rates, currentMonth);
    let totalMultiplier = 0;
    const items: { apt: Apartment; multiplier: number; chargeAgorot: number }[] = [];

    ownerApts.forEach((apt) => {
      const multiplier = getApartmentMultiplier(apt, currentMonth, occupancyRecords);
      totalMultiplier += multiplier;
      const charge = calculateBaseMonthlyCharge(rate, multiplier);
      items.push({ apt, multiplier, chargeAgorot: charge });
    });

    return {
      rateAgorot: rate,
      totalMultiplier,
      totalMonthlyChargeAgorot: calculateBaseMonthlyCharge(rate, totalMultiplier),
      items
    };
  }, [ownerApts, rates, occupancyRecords, currentMonth]);

  // 12 months list for selected year
  const yearMonths = useMemo(() => {
    return Array.from({ length: 12 }, (_, i) => {
      const mm = (i + 1).toString().padStart(2, '0');
      return `${selectedYear}-${mm}`;
    });
  }, [selectedYear]);

  // Ledger history for this owner
  const ownerLedgerEntries = useMemo(() => {
    if (!owner) return [];
    return effectiveLedgerEntries
      .filter((e) => e.ownerAccountId === owner.id)
      .sort((a, b) => (String(b.createdAt) || '').localeCompare(String(a.createdAt) || ''));
  }, [effectiveLedgerEntries, owner]);

  // Authorized user emails list
  const ownerEmails = useMemo(() => {
    if (!owner) return [];
    return (owner.authorizedUsers || []).map((u) => u.email).filter(Boolean);
  }, [owner]);



  if (!owner) {
    return (
      <div className="p-8 text-center bg-white rounded-3xl border border-sand-200" dir="rtl">
        <p className="text-sand-600 font-bold">חשבון בעל דירה לא נמצא</p>
        <Button variant="outline" size="sm" onClick={onBack} className="mt-4">
          חזרה לרשימת הבעלים
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6" dir="rtl">
      {/* 1. Header with Arched Avatar, Chips, and Actions */}
      <Card padding="md" className="border-brand-100 bg-gradient-to-b from-brand-50/40 to-white">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="flex items-start sm:items-center gap-4">
            <div className="w-16 h-16 motif-arched-avatar bg-brand-700 text-white flex items-center justify-center font-heading font-extrabold text-2xl shadow-soft shrink-0">
              {owner.name[0]}
            </div>

            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-heading text-2xl font-extrabold text-sand-900 tracking-tight">
                  {owner.name}
                </h1>
                {ownerApts.map((apt) => (
                  <Chip key={apt.id} variant="brand" size="sm">
                    דירה <AptLabel apt={apt} />
                    {apt.isSplit && ' • מפוצלת'}
                  </Chip>
                ))}
              </div>

              <p className="text-xs sm:text-sm text-sand-500 font-medium">
                בעלים מאז {HISTORY_START_LABEL} • {ownerEmails.join(', ') || 'ללא דוא״ל רשום'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="outline"
              size="sm"
              onClick={onBack}
              icon={<ArrowRight className="w-4 h-4" />}
            >
              חזרה
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveTab('messages')}
              icon={<Send className="w-4 h-4" />}
            >
              שליחת הודעה
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsCertModalOpen(true)}
              disabled={ownerApts.length === 0}
              icon={<FileCheck2 className="w-4 h-4" />}
            >
              אישור / מצב חובות
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => onOpenPaymentDialog(owner.id)}
              icon={<PlusCircle className="w-4 h-4" />}
            >
              רישום תשלום
            </Button>
          </div>
        </div>

        {/* Navigation Tabs (5 Tabs) */}
        <div className="pt-6 mt-6 border-t border-sand-100">
          <Tabs
            tabs={[
              { id: 'overview', label: 'סקירה' },
              { id: 'payments', label: 'תשלומים וקבלות' },
              { id: 'messages', label: 'הודעות' },
              { id: 'permissions', label: 'הרשאות כניסה' },
              { id: 'history', label: 'היסטוריה' }
            ]}
            activeTab={activeTab}
            onChange={(id) => setActiveTab(id as any)}
          />
        </div>
      </Card>

      {/* 2. TAB 1: סקירה (OVERVIEW) */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div
              className={`p-6 rounded-3xl border shadow-soft flex flex-col justify-between ${
                (allocation?.totalDebtAgorot || 0) > 0
                  ? 'bg-danger-50/80 border-danger-200 text-danger-950'
                  : 'bg-brand-50/80 border-brand-200 text-brand-950'
              }`}
            >
              <div>
                <span className="text-xs font-semibold opacity-80 block mb-1">
                  {(allocation?.totalDebtAgorot || 0) > 0
                    ? 'יתרת חוב פתוחה (בפיגור)'
                    : (allocation?.totalBalanceAgorot || 0) > 0
                    ? 'יתרת זכות כוללת'
                    : 'יתרה מאוזנת'}
                </span>
                <p className="font-heading text-3xl font-extrabold tracking-tight" dir="ltr">
                  {formatILS(allocation?.totalBalanceAgorot || 0)}
                </p>
                <div className="text-xs opacity-85 mt-2 space-y-0.5">
                  <div>
                    בפיגור: <strong className="tabular-nums">{formatILS(allocation?.totalDebtAgorot || 0)}</strong>
                  </div>
                  <div>
                    ממתין להוראת קבע:{' '}
                    <strong className="tabular-nums">{formatILS(allocation?.pendingStandingOrderDebtAgorot || 0)}</strong>
                  </div>
                  <div className="opacity-75 pt-0.5">
                    כיסוי מלא עד חודש: {allocation?.coveredUntilMonth || 'ללא כיסוי מלא'}
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-current/10 flex justify-between items-center text-xs">
                <span>תשלומים צפויים (ה. קבע):</span>
                <span className="font-heading font-bold">
                  {formatILS(
                    owner.standingOrder?.active ? (owner.standingOrder.amountAgorot || 0) : 0
                  )}
                </span>
              </div>
            </div>

            {/* Monthly Charge Breakdown (e.g. 4 x ₪140 = ₪560) */}
            <Card
              className="md:col-span-2"
              title="פירוט חיוב חודשי"
              subtitle={`תעריף בסיס פעיל: ₪${(chargeBreakdown.rateAgorot / 100).toFixed(0)} לדירה`}
            >
              <div className="space-y-3">
                <div className="p-3 bg-sand-100 rounded-2xl flex items-center justify-between">
                  <span className="font-bold text-sm text-sand-800">
                    חיוב חודשי כולל: {chargeBreakdown.totalMultiplier} מכפילים x ₪
                    {(chargeBreakdown.rateAgorot / 100).toFixed(0)}
                  </span>
                  <span className="font-heading font-extrabold text-lg text-brand-900">
                    {formatILS(chargeBreakdown.totalMonthlyChargeAgorot)}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {chargeBreakdown.items.map((item) => (
                    <div
                      key={item.apt.id}
                      className="p-2.5 bg-white border border-sand-200 rounded-xl flex justify-between items-center"
                    >
                      <div>
                        <span className="font-bold text-sand-800 block">
                          דירה <AptLabel apt={item.apt} />
                        </span>
                        <span className="text-sand-500">
                          {item.apt.isSplit ? 'מפוצלת' : 'רגילה'} • מכפיל x{item.multiplier}
                        </span>
                      </div>
                      <span className="font-heading font-bold text-sand-900">
                        {formatILS(item.chargeAgorot)}
                      </span>
                    </div>
                  ))}
                </div>
                {ownerApts.filter((a) => a.isSplit).map((apt) => (
                  <div key={`occ-${apt.id}`} className="pt-2 border-t border-sand-100 space-y-1">
                    <span className="text-xs font-semibold text-sand-700">
                      תפוסת יחידות · דירה <AptLabel apt={apt} />
                    </span>
                    <UnitOccupancyControl apartment={apt} occupancyRecords={occupancyRecords} rates={rates} currentMonth={currentMonth} />
                  </div>
                ))}
              </div>
            </Card>
          </div>

          {/* Contact & Preference Tiles */}
          <Card title="פרטי קשר והעדפות">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
              <OwnerPhoneTypeTile ownerId={owner.id} />
              <div className="p-3 bg-sand-50 rounded-2xl border border-sand-200">
                <span className="text-sand-500 block mb-1">הוראת קבע</span>
                <span className="font-bold text-brand-800">
                  {owner.standingOrder?.active
                    ? `פעילה (ב-${owner.standingOrder.dayOfMonth || 10} לחודש)`
                    : 'לא מוגדרת'}
                </span>
              </div>
            </div>
          </Card>

          {/* Year x Month Grid with combined / per-apartment toggle (one row per apartment) */}
          <OwnerMonthGrid
            selectedYear={selectedYear}
            yearMonths={yearMonths}
            monthNames={MONTH_NAMES}
            currentMonth={currentMonth}
            ownerName={owner.name}
            ownerApts={ownerApts}
            allOwnerMonthStatuses={allOwnerMonthStatuses}
            gridMode={gridMode}
            setGridMode={setGridMode}
            resolveUnitBreakdown={resolveUnitBreakdown}
            onSelectMonth={setSelectedMonthDetail}
            onRecordPayment={() => onOpenPaymentDialog(owner.id)}
          />

          {/* Message Composer (Save as Draft) */}
          <OwnerMessageComposer draft={messageDraft} />
        </div>
      )}

      {/* 3. TAB 2: תשלומים וקבלות */}
      {activeTab === 'payments' && (
        <OwnerPaymentsTab
          ownerLedgerEntries={ownerLedgerEntries}
          certificateDisabled={ownerApts.length === 0}
          onOpenCertificate={() => setIsCertModalOpen(true)}
          formatMoney={formatILS}
          onReceiptIssued={handleReceiptIssued}
          onOpenPdf={(url, fileName, title) => setPdfPreview({ url, fileName, title })}
          onCancelPayment={setPaymentToCancel}
        />
      )}

      {/* 4. TAB 3: הודעות */}
      {activeTab === 'messages' && (
        <OwnerMessagesTab />
      )}

      {/* 5. TAB 4: הרשאות כניסה (AUTHORIZED USERS) */}
      {activeTab === 'permissions' && (
        <OwnerPermissionsTab ownerEmails={ownerEmails} form={authEmailForm} />
      )}

      {/* 6. TAB 5: היסטוריה */}
      {activeTab === 'history' && (
        <OwnerHistoryTab ownerApts={ownerApts} />
      )}

      <NoDebtCertificateModal
        isOpen={isCertModalOpen}
        onClose={() => setIsCertModalOpen(false)}
        ownerAccountId={owner.id}
        ownerName={owner.name}
        apartments={ownerApts}
        onOpenPdf={(url, fileName, title) => setPdfPreview({ url, fileName, title })}
      />

      <CancelPaymentModal
        payment={paymentToCancel}
        onClose={() => setPaymentToCancel(null)}
        onCancelled={() => {
          setLedgerReloadTick((t) => t + 1);
          onRefreshData?.();
        }}
      />

      <InvoicePreviewModal
        isOpen={Boolean(pdfPreview)}
        onClose={() => setPdfPreview(null)}
        invoiceUrl={pdfPreview?.url || null}
        invoiceFileName={pdfPreview?.fileName}
        title={pdfPreview?.title || 'צפייה במסמך'}
      />

      <ApartmentMonthDetailsModal
        isOpen={Boolean(selectedMonthDetail)}
        onClose={() => setSelectedMonthDetail(null)}
        apartment={selectedMonthDetail?.apt || null}
        owner={owner}
        month={selectedMonthDetail?.month || null}
        monthStatus={selectedMonthDetail?.status || null}
        occupancyRecords={occupancyRecords}
        onRecordPayment={(ownerIdArg, aptIdArg, suggestedAmountILS) =>
          onOpenPaymentDialog(ownerIdArg, aptIdArg, undefined, suggestedAmountILS)
        }
      />
    </div>
  );
};
