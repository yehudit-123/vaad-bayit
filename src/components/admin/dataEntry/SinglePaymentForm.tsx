import React, { useState, useMemo, useEffect } from 'react';
import { formatShekels } from '../../../utils/formatShekels';
import { HDate } from '@hebcal/core';
import {
  OwnerAccount,
  OwnerAccountSummary,
  Apartment,
  RateRecord,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord,
  PaymentMethod
} from '../../../types';
import { apartmentMultiplierForMonth } from '../../../domain/occupancy';
import { israelMonthOf } from '../../../domain/paymentWindow';
import { apartmentLabel, apartmentMatchesQuery } from '../../../domain/apartmentLabel';
import { AptLabel } from '../../common/AptLabel';
import { ApartmentOptions, OwnerOptions } from '../../common/EntranceOptions';
import { computeAllocation, resolveApartmentsForOwner } from '../../../domain/allocation';
import { ownerSummaryToAllocationResult } from '../../../domain/summaries';
import { authApiFetch } from '../../../utils/apiClient';
import { useAuth } from '../../../context/AuthContext';
import { Button } from '../../common/Button';
import { Input } from '../../common/Input';
import {
  Search,
  CheckCircle,
  AlertTriangle,
  Calendar,
  CreditCard,
  ArrowRight,
  Sparkles,
  Info
} from 'lucide-react';
import { HISTORY_START_MONTH } from '../../../domain/historyStart';
import { announcePrepaymentWarnings } from '../../../utils/prepaymentNotice';
import { apiErrorMessage, plainHebrewError } from '../../../utils/errorMessages';

interface SinglePaymentFormProps {
  owners: OwnerAccount[];
  apartments: Apartment[];
  rates: RateRecord[];
  ledgerEntries: LedgerEntry[];
  occupancyRecords: OccupancyHistoryRecord[];
  ownershipRecords: OwnershipHistoryRecord[];
  ownerSummaries?: OwnerAccountSummary[];
  onPaymentSuccess?: () => void;
}

export const SinglePaymentForm: React.FC<SinglePaymentFormProps> = ({
  owners,
  apartments,
  rates,
  ledgerEntries,
  occupancyRecords,
  ownershipRecords,
  ownerSummaries,
  onPaymentSuccess
}) => {
  const { currentUser } = useAuth();
  const currentMonth = useMemo(() => new Date().toISOString().slice(0, 7), []);

  // Search & Selection
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedOwnerId, setSelectedOwnerId] = useState('');
  const [selectedApartmentId, setSelectedApartmentId] = useState('');

  // Form Fields (Per Spec A5: admin enters date, amount, method, reference — allocation decides covered months)
  const [amountShekels, setAmountShekels] = useState('');
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('BANK_TRANSFER');
  const [paymentReference, setPaymentReference] = useState('');
  const [description, setDescription] = useState('תשלום דמי ועד');
  const [scopedLedgerByOwner, setScopedLedgerByOwner] = useState<Record<string, LedgerEntry[]>>({});

  // Submission State
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Filtered Owners list
  const filteredOwners = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return owners;
    return owners.filter((o) => {
      const matchName = o.name.toLowerCase().includes(q);
      const matchPhone = o.phones.some((p) => p.includes(q));
      const apts = apartments.filter(
        (a) => (o.apartmentIds || []).includes(a.id) || a.currentOwnerAccountId === o.id
      );
      // "א1", "א-1", "א׳-1", "א-a1", "a1" (src/domain/apartmentLabel.ts)
      const matchApt = apts.some((a) => apartmentMatchesQuery(a, q) === true);
      return matchName || matchPhone || matchApt;
    });
  }, [owners, apartments, searchQuery]);

  // Current Owner & Apartments
  const currentOwner = useMemo(() => {
    return owners.find((o) => o.id === selectedOwnerId) || null;
  }, [owners, selectedOwnerId]);

  const ownerApartments = useMemo(() => {
    if (!currentOwner) return [];
    return resolveApartmentsForOwner(currentOwner, apartments, ownershipRecords);
  }, [apartments, currentOwner, ownershipRecords]);

  // Set default apartment when owner changes
  useEffect(() => {
    if (ownerApartments.length > 0 && (!selectedApartmentId || !ownerApartments.some((a) => a.id === selectedApartmentId))) {
      setSelectedApartmentId(ownerApartments[0].id);
    }
  }, [ownerApartments, selectedApartmentId]);

  // Load scoped ledger for the selected owner when ledgerEntries is not pre-populated
  useEffect(() => {
    if (!selectedOwnerId || ledgerEntries.length > 0 || scopedLedgerByOwner[selectedOwnerId]) {
      return;
    }
    let cancelled = false;
    authApiFetch<{ success: boolean; entries: LedgerEntry[] }>(
      `/api/ledger/entries?ownerAccountId=${encodeURIComponent(selectedOwnerId)}&limit=500`
    )
      .then((res) => {
        if (!cancelled && res?.success) {
          setScopedLedgerByOwner((prev) => ({ ...prev, [selectedOwnerId]: res.entries || [] }));
        }
      })
      .catch((err) => console.warn('SinglePaymentForm scoped ledger note:', err));
    return () => {
      cancelled = true;
    };
  }, [selectedOwnerId, ledgerEntries.length, scopedLedgerByOwner]);

  const effectiveOwnerLedger = useMemo(() => {
    if (!currentOwner) return [];
    if (ledgerEntries.length > 0) {
      return ledgerEntries.filter((e) => e.ownerAccountId === currentOwner.id);
    }
    return scopedLedgerByOwner[currentOwner.id] || [];
  }, [currentOwner, ledgerEntries, scopedLedgerByOwner]);

  const hasLoadedOwnerLedger =
    ledgerEntries.length > 0 || (currentOwner ? Boolean(scopedLedgerByOwner[currentOwner.id]) : false);

  // Hebrew Date Calculation via @hebcal/core
  const hebrewDateStr = useMemo(() => {
    try {
      const parts = paymentDate.split('-').map(Number);
      if (parts.length === 3 && parts[0] >= 2000) {
        const d = new Date(parts[0], parts[1] - 1, parts[2]);
        const hd = new HDate(d);
        return hd.renderGematriya(true);
      }
    } catch {
      // fallback
    }
    return '';
  }, [paymentDate]);

  // Authoritative Current Allocation from owner_summaries
  const currentAllocation = useMemo(() => {
    if (!currentOwner) return null;
    const summary = ownerSummaries?.find((s) => s.ownerAccountId === currentOwner.id);
    if (summary) {
      return ownerSummaryToAllocationResult(summary);
    }
    return computeAllocation(
      currentOwner,
      ownerApartments,
      rates,
      effectiveOwnerLedger,
      occupancyRecords,
      ownershipRecords,
      {
        targetMonth: currentMonth,
        startMonth: HISTORY_START_MONTH
      }
    );
  }, [currentOwner, ownerSummaries, ownerApartments, rates, effectiveOwnerLedger, occupancyRecords, ownershipRecords, currentMonth]);

  // Candidate Allocation Preview (Simulating the payment before saving!)
  const candidateAllocation = useMemo(() => {
    if (!currentOwner || !amountShekels || !hasLoadedOwnerLedger) return null;
    const addedAgorot = Math.round(Number(amountShekels) * 100);
    if (isNaN(addedAgorot) || addedAgorot <= 0) return null;

    const simulatedPaymentEntry: LedgerEntry = {
      id: 'simulated_candidate_payment',
      type: 'PAYMENT',
      paymentStatus: 'CONFIRMED',
      ownerAccountId: currentOwner.id,
      apartmentId: selectedApartmentId || (ownerApartments[0] && ownerApartments[0].id) || '',
      effectiveMonth: paymentDate.slice(0, 7),
      date: paymentDate,
      amountAgorot: addedAgorot,
      paymentMethod,
      createdAt: new Date().toISOString(),
      createdByAdmin: 'preview'
    };

    return computeAllocation(
      currentOwner,
      ownerApartments,
      rates,
      [...effectiveOwnerLedger, simulatedPaymentEntry],
      occupancyRecords,
      ownershipRecords,
      {
        targetMonth: currentMonth,
        startMonth: HISTORY_START_MONTH
      }
    );
  }, [
    currentOwner,
    amountShekels,
    hasLoadedOwnerLedger,
    selectedApartmentId,
    ownerApartments,
    paymentDate,
    paymentMethod,
    rates,
    effectiveOwnerLedger,
    occupancyRecords,
    ownershipRecords,
    currentMonth
  ]);

  // Newly covered months diff
  const newlyCoveredMonths = useMemo(() => {
    if (!currentAllocation || !candidateAllocation || !ownerApartments) return [];
    const list: string[] = [];

    for (const apt of ownerApartments) {
      const curStatuses = currentAllocation.apartmentStatuses[apt.id] || [];
      const candStatuses = candidateAllocation.apartmentStatuses[apt.id] || [];

      for (const cand of candStatuses) {
        const prev = curStatuses.find((c) => c.month === cand.month);
        if (
          (cand.status === 'PAID' || cand.status === 'PREPAID') &&
          prev &&
          prev.status !== 'PAID' &&
          prev.status !== 'PREPAID'
        ) {
          list.push(`דירה ${apartmentLabel(apt)} (${cand.month})`);
        }
      }
    }
    return list;
  }, [currentAllocation, candidateAllocation, ownerApartments]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);

    if (!currentOwner) {
      setStatusMessage({ type: 'error', text: 'נא לבחור חשבון דייר' });
      return;
    }

    const amountAgorot = Math.round(Number(amountShekels) * 100);
    if (!amountAgorot || amountAgorot <= 0) {
      setStatusMessage({ type: 'error', text: 'נא להזין סכום תשלום תקין בש״ח' });
      return;
    }

    setIsSubmitting(true);

    try {
      const resp = await fetch('/api/ledger/record-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerAccountId: currentOwner.id,
          apartmentId: selectedApartmentId,
          amountAgorot,
          paymentDate,
          paymentMethod,
          paymentReference,
          description,
          adminEmail: currentUser?.email || 'admin',
          adminUid: currentUser?.uid || 'admin'
        })
      });

      const data = await resp.json();
      if (!resp.ok || !data.success) {
        throw new Error(resp.ok ? plainHebrewError(data?.error, 'קליטת התשלום לא הושלמה. נסו שוב.') : apiErrorMessage(resp.status, data));
      }

      setStatusMessage({
        type: 'success',
        text: `התשלום בסך ${amountShekels} ₪ עבור ${currentOwner.name} נקלט בהצלחה והוקצה בכרטסת!`
      });
      announcePrepaymentWarnings(data.prepaymentWarnings);

      setScopedLedgerByOwner((prev) => {
        const next = { ...prev };
        delete next[currentOwner.id];
        return next;
      });
      setAmountShekels('');
      setPaymentReference('');
      window.dispatchEvent(new Event('app:data-refreshed'));
      if (onPaymentSuccess) onPaymentSuccess();
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: plainHebrewError(err, 'שגיאה בשמירת התשלום') });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6" dir="rtl">
      {statusMessage && (
        <div
          className={`p-4 rounded-2xl border flex items-center justify-between ${
            statusMessage.type === 'success'
              ? 'bg-success-50 border-success-200 text-success-800'
              : 'bg-danger-50 border-danger-200 text-danger-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {statusMessage.type === 'success' ? (
              <CheckCircle className="w-5 h-5 text-success-600" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-danger-600" />
            )}
            <span className="font-bold">{statusMessage.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-sand-500 hover:text-sand-600"
          >
            ✕
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Form (7 cols) */}
        <div className="lg:col-span-7 bg-white p-6 rounded-3xl border border-sand-200 shadow-xs space-y-5">
          <div>
            <h2 className="text-xl font-bold text-sand-900 flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-brand-600" />
              קליטת תשלום בודד
            </h2>
            <p className="text-xs text-sand-500">
              הזנת תשלום ידני עם תצוגת הקצאה חיה לפני שמירה (Spec A6)
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Account Search & Select */}
            <div>
              <label className="block text-sm font-bold text-sand-700 mb-1">
                חיפוש ובחירת חשבון דייר*
              </label>
              <div className="relative mb-2">
                <Search className="w-4 h-4 absolute right-3 top-3.5 text-sand-500" />
                <input
                  aria-label="חיפוש ובחירת חשבון דייר"
                  type="text"
                  placeholder="חיפוש לפי שם, דירה (למשל א-1 או a3) או טלפון..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-3 pr-9 py-2.5 rounded-xl border border-sand-300 text-sm focus:ring-2 focus:ring-brand-600 focus:outline-none"
                />
              </div>

              <select
                aria-label="בחירת חשבון דייר"
                value={selectedOwnerId}
                onChange={(e) => setSelectedOwnerId(e.target.value)}
                required
                className="w-full px-4 py-2.5 rounded-xl border border-sand-300 bg-white font-medium text-sand-800 text-sm focus:ring-2 focus:ring-brand-600"
              >
                <option value="">-- בחר חשבון בעלים מהרשימה ({filteredOwners.length}) --</option>
                <OwnerOptions
                  owners={filteredOwners}
                  apartmentsOf={(o) => apartments.filter((a) => (o.apartmentIds || []).includes(a.id) || a.currentOwnerAccountId === o.id)}
                  textOf={(o, apts) => `${o.name} (${apts.map((a) => `דירה ${apartmentLabel(a)}`).join(', ') || 'ללא שיוך'})`}
                />
              </select>
            </div>

            {/* Apartment Selection if multiple */}
            {ownerApartments.length > 1 && (
              <div>
                <label className="block text-sm font-bold text-sand-700 mb-1">
                  בחר דירה ספציפית בחשבון:
                </label>
                <select
                  aria-label="בחר דירה ספציפית בחשבון"
                  value={selectedApartmentId}
                  onChange={(e) => setSelectedApartmentId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-sand-300 bg-white text-sm"
                >
                  <ApartmentOptions
                    apartments={ownerApartments}
                    textOf={(a) => `דירה ${apartmentLabel(a)} (מכפיל x${apartmentMultiplierForMonth(a, israelMonthOf(), occupancyRecords)})`}
                  />
                </select>
              </div>
            )}

            {/* Amount & Payment Date (Per Spec A5: no effectiveMonth input) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-bold text-sand-700 mb-1">
                  סכום לתשלום (בש״ח)*
                </label>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={amountShekels}
                  onChange={(e) => setAmountShekels(e.target.value)}
                  placeholder="למשל 140.00"
                />
              </div>
              <div>
                <label className="block text-sm font-bold text-sand-700 mb-1">
                  תאריך תשלום (גרגוריאני)*
                </label>
                <Input
                  type="date"
                  required
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                />
              </div>
            </div>

            {/* Hebrew Date Indicator */}
            <div>
              <label className="block text-sm font-bold text-sand-700 mb-1">
                תאריך עברי מקביל
              </label>
              <div className="min-h-[42px] px-3 py-2 rounded-xl border border-sand-200 bg-sand-50 flex items-center text-sm font-bold text-brand-900">
                <Calendar className="w-4 h-4 ml-2 text-brand-600 shrink-0" />
                <span>{hebrewDateStr || '—'}</span>
              </div>
            </div>

            {/* Method and Reference */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-bold text-sand-700 mb-1">
                  אמצעי תשלום
                </label>
                <select
                  aria-label="אמצעי תשלום"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 rounded-xl border border-sand-300 bg-white text-sm"
                >
                  <option value="BANK_TRANSFER">העברה בנקאית</option>
                  <option value="STANDING_ORDER">הוראת קבע</option>
                  <option value="CREDIT_CARD">כרטיס אשראי</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-bold text-sand-700 mb-1">
                  אסמכתא / מס׳ תנועה
                </label>
                <Input
                  type="text"
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  placeholder="מספר אסמכתא בנקאית"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-bold text-sand-700 mb-1">
                הערה / תיאור
              </label>
              <Input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className="pt-2">
              <Button
                variant="primary"
                type="submit"
                size="lg"
                disabled={isSubmitting || !currentOwner}
                className="w-full flex items-center justify-center gap-2"
              >
                {isSubmitting ? 'קולט תשלום...' : 'אשר וקלוט תשלום בכרטסת'}
              </Button>
            </div>
          </form>
        </div>

        {/* Right Column: Dynamic Allocation Preview (5 cols) */}
        <div className="lg:col-span-5 bg-gradient-to-br from-brand-50/50 via-white to-accent-50/40 p-6 rounded-3xl border border-brand-200 shadow-xs space-y-4">
          <div className="flex items-center gap-2 text-brand-900 border-b border-brand-100 pb-3">
            <Sparkles className="w-5 h-5 text-brand-600" />
            <h3 className="font-bold text-base">תצוגה מקדימה של ההקצאה (לפני שמירה)</h3>
          </div>

          {!currentOwner ? (
            <div className="py-12 text-center text-sand-500 space-y-2">
              <Info className="w-8 h-8 mx-auto text-sand-300" />
              <p className="text-sm font-medium">בחר חשבון דייר כדי לראות את הדמיית ההקצאה החיה</p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Account Header */}
              <div className="bg-white p-3.5 rounded-2xl border border-brand-100 shadow-xs">
                <span className="text-xs text-sand-500 font-bold block mb-0.5">חשבון נבחר:</span>
                <span className="text-base font-black text-sand-900">{currentOwner.name}</span>
                <span className="block text-xs text-brand-700 font-semibold mt-0.5">
                  דירות: {ownerApartments.map((a) => `דירה ${apartmentLabel(a)}`).join(', ')}
                </span>
              </div>

              {/* Balance Before vs After */}
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-white p-3.5 rounded-2xl border border-sand-200">
                  <span className="text-xs text-sand-500 font-bold block mb-1">יתרה נוכחית</span>
                  <span
                    className={`text-lg font-black ${
                      (currentAllocation?.totalBalanceAgorot || 0) >= 0 ? 'text-success-600' : 'text-danger-600'
                    }`}
                  >
                    {formatShekels(currentAllocation?.totalBalanceAgorot || 0)}
                  </span>
                </div>

                <div className="bg-brand-100/60 p-3.5 rounded-2xl border border-brand-200">
                  <span className="text-xs text-brand-800 font-bold block mb-1">יתרה לאחר תשלום</span>
                  <span
                    className={`text-lg font-black ${
                      (candidateAllocation?.totalBalanceAgorot || 0) >= 0 ? 'text-success-700' : 'text-danger-700'
                    }`}
                  >
                    {formatShekels(candidateAllocation?.totalBalanceAgorot || 0)}
                  </span>
                </div>
              </div>

              {/* Covered Until Month Before vs After */}
              <div className="bg-white p-4 rounded-2xl border border-brand-100 space-y-2">
                <span className="text-xs font-bold text-sand-500 block">כיסוי חודשים:</span>
                <div className="flex items-center justify-between text-sm">
                  <div>
                    <span className="text-xs text-sand-500 block">מכוסה כעת:</span>
                    <span className="font-bold text-sand-800">
                      {currentAllocation?.coveredUntilMonth || 'יש חוב פתוח'}
                    </span>
                  </div>
                  <ArrowRight className="w-4 h-4 text-brand-400 rotate-180" />
                  <div>
                    <span className="text-xs text-brand-700 block">מכוסה לאחר התשלום:</span>
                    <span className="font-black text-brand-900">
                      {candidateAllocation?.coveredUntilMonth || 'חוב חלקי נותר'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Newly Covered Months Chips */}
              {newlyCoveredMonths.length > 0 && (
                <div className="bg-success-50 border border-success-200 p-3.5 rounded-2xl space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-success-900">
                    <CheckCircle className="w-3.5 h-3.5 text-success-600" />
                    <span>חודשים שייסגרו/יכוסו על ידי התשלום:</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {newlyCoveredMonths.map((m, idx) => (
                      <span
                        key={idx}
                        className="px-2 py-0.5 rounded-md bg-white border border-success-300 text-success-800 text-xs font-bold shadow-xs"
                      >
                        {m}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Allocation explanation */}
              <div className="text-[12px] text-sand-500 leading-relaxed bg-sand-50 p-3 rounded-xl border border-sand-200">
                ההקצאה תכסה לפי Spec A5: ראשית את החוב הישן ביותר הפתוח, ולאחר מכן חודשים עתידיים. כל הסכומים מחושבים באגורות שלמות.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
