import React, { useState, useMemo, useEffect } from 'react';
import { formatShekels } from '../../utils/formatShekels';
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
} from '../../types';
import { apartmentLabel, apartmentListLabel, apartmentMatchesQuery, groupByEntrance } from '../../domain/apartmentLabel';
import { AptLabel } from './AptLabel';
import { entranceHeading, groupOwnersByEntrance, otherEntrancesNote } from '../../domain/entranceGroups';
import { computeAllocation, resolveApartmentsForOwner } from '../../domain/allocation';
import { ownerSummaryToAllocationResult } from '../../domain/summaries';
import { authApiFetch } from '../../utils/apiClient';
import { useAuth } from '../../context/AuthContext';
import { Modal } from './Modal';
import { Button } from './Button';
import { Input } from './Input';
import { Chip } from './Chip';
import { PaymentAllocationPreview } from './PaymentAllocationPreview';
import {
  Search,
  CheckCircle,
  AlertTriangle,
  Calendar,
  CreditCard,
  Building,
  User,
  Check,
  Sparkles
} from 'lucide-react';
import { announcePrepaymentWarnings } from '../../utils/prepaymentNotice';
import { apiErrorMessage, plainHebrewError } from '../../utils/errorMessages';

export interface PaymentDialogProps {
  isOpen: boolean;
  onClose: () => void;
  owners: OwnerAccount[];
  apartments: Apartment[];
  rates: RateRecord[];
  ledgerEntries: LedgerEntry[];
  occupancyRecords: OccupancyHistoryRecord[];
  ownershipRecords: OwnershipHistoryRecord[];
  ownerSummaries?: OwnerAccountSummary[];
  initialOwnerId?: string;
  initialApartmentId?: string;
  initialAmountShekels?: number;
  onPaymentSuccess?: () => void;
}

export const PaymentDialog: React.FC<PaymentDialogProps> = ({
  isOpen,
  onClose,
  owners,
  apartments,
  rates,
  ledgerEntries,
  occupancyRecords,
  ownershipRecords,
  ownerSummaries,
  initialOwnerId,
  initialApartmentId,
  initialAmountShekels,
  onPaymentSuccess
}) => {
  const { currentUser } = useAuth();
  const currentMonth = useMemo(() => new Date().toISOString().slice(0, 7), []);

  // Search & Selection
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedOwnerId, setSelectedOwnerId] = useState(initialOwnerId || '');
  const [selectedApartmentId, setSelectedApartmentId] = useState(initialApartmentId || '');

  // Form Fields (Per Spec A5: admin enters date, amount, method, reference — allocation decides covered months)
  const [amountShekels, setAmountShekels] = useState(
    initialAmountShekels ? initialAmountShekels.toString() : ''
  );
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('BANK_TRANSFER');
  const [paymentReference, setPaymentReference] = useState('');
  const [description, setDescription] = useState('תשלום דמי ועד');

  // Submission State
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sync initial props when opened
  useEffect(() => {
    if (isOpen) {
      if (initialOwnerId) setSelectedOwnerId(initialOwnerId);
      if (initialApartmentId) setSelectedApartmentId(initialApartmentId);
      if (initialAmountShekels) setAmountShekels(initialAmountShekels.toString());
      setPaymentDate(new Date().toISOString().slice(0, 10));
      setError(null);
    }
  }, [isOpen, initialOwnerId, initialApartmentId, initialAmountShekels]);

  // Current Owner & Apartments
  const currentOwner = useMemo(() => {
    return owners.find((o) => o.id === selectedOwnerId) || null;
  }, [owners, selectedOwnerId]);

  const ownerApartments = useMemo(() => {
    if (!currentOwner) return [];
    return resolveApartmentsForOwner(currentOwner, apartments, ownershipRecords);
  }, [apartments, currentOwner, ownershipRecords]);

  // Default apartment selection
  useEffect(() => {
    if (ownerApartments.length === 1 && !selectedApartmentId) {
      setSelectedApartmentId(ownerApartments[0].id);
    }
  }, [ownerApartments, selectedApartmentId]);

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

  // Live Hebrew Date calculation
  const hebrewDateDisplay = useMemo(() => {
    try {
      const parts = paymentDate.split('-').map(Number);
      if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
        const d = new Date(parts[0], parts[1] - 1, parts[2]);
        const hd = new HDate(d);
        return hd.renderGematriya(true);
      }
    } catch {
      // Fallback
    }
    return '';
  }, [paymentDate]);

  // Parse amount in agorot
  const parsedAgorot = useMemo(() => {
    const num = parseFloat(amountShekels);
    if (isNaN(num) || num <= 0) return 0;
    return Math.round(num * 100);
  }, [amountShekels]);

  // Scoped on-demand ledger for the currently selected owner only (for exact live simulation)
  const [scopedOwnerLedger, setScopedOwnerLedger] = useState<Record<string, LedgerEntry[]>>({});

  useEffect(() => {
    if (!isOpen || !selectedOwnerId || ledgerEntries.length > 0 || scopedOwnerLedger[selectedOwnerId]) {
      return;
    }
    let cancelled = false;
    authApiFetch<{ success: boolean; entries: LedgerEntry[] }>(
      `/api/ledger/entries?ownerAccountId=${encodeURIComponent(selectedOwnerId)}&limit=500`
    )
      .then((res) => {
        if (!cancelled && res?.success) {
          setScopedOwnerLedger((prev) => ({ ...prev, [selectedOwnerId]: res.entries || [] }));
        }
      })
      .catch((err) => console.warn('PaymentDialog scoped ledger note:', err));
    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedOwnerId, ledgerEntries.length, scopedOwnerLedger]);

  const effectiveOwnerLedger = useMemo(() => {
    if (!currentOwner) return [];
    if (ledgerEntries.length > 0) {
      return ledgerEntries.filter((e) => e.ownerAccountId === currentOwner.id);
    }
    return scopedOwnerLedger[currentOwner.id] || [];
  }, [currentOwner, ledgerEntries, scopedOwnerLedger]);

  const hasLoadedOwnerLedger =
    ledgerEntries.length > 0 || (currentOwner ? Boolean(scopedOwnerLedger[currentOwner.id]) : false);

  // Authoritative current allocation from owner_summaries (single source of truth)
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
      { targetMonth: currentMonth }
    );
  }, [currentOwner, ownerSummaries, ownerApartments, rates, effectiveOwnerLedger, occupancyRecords, ownershipRecords, currentMonth]);

  // Simulated Allocation with candidate payment (strictly oldest-open-charge-first via Spec A5)
  const candidateAllocation = useMemo(() => {
    if (!currentOwner || parsedAgorot <= 0 || !hasLoadedOwnerLedger) return null;

    const simulatedPaymentEntry: LedgerEntry = {
      id: 'simulated_candidate_payment',
      ownerAccountId: currentOwner.id,
      apartmentId: selectedApartmentId || ownerApartments[0]?.id || 'apt-1',
      effectiveMonth: paymentDate.slice(0, 7),
      date: paymentDate,
      type: 'PAYMENT',
      amountAgorot: parsedAgorot,
      paymentMethod,
      paymentReference: paymentReference || 'סימולציה',
      description,
      paymentStatus: 'CONFIRMED',
      createdAt: new Date().toISOString(),
      createdByAdmin: currentUser?.email || 'admin'
    };

    return computeAllocation(
      currentOwner,
      ownerApartments,
      rates,
      [...effectiveOwnerLedger, simulatedPaymentEntry],
      occupancyRecords,
      ownershipRecords,
      { targetMonth: currentMonth }
    );
  }, [
    currentOwner,
    parsedAgorot,
    hasLoadedOwnerLedger,
    selectedApartmentId,
    ownerApartments,
    paymentDate,
    paymentMethod,
    paymentReference,
    description,
    currentUser,
    effectiveOwnerLedger,
    rates,
    occupancyRecords,
    ownershipRecords,
    currentMonth
  ]);

  // Newly covered months
  const newlyCoveredMonths = useMemo(() => {
    if (!currentAllocation || !candidateAllocation) return [];
    const beforeCovered = new Set<string>();
    Object.values(currentAllocation.apartmentStatuses).forEach((statuses) => {
      statuses.forEach((s) => {
        if (s.status === 'PAID' || s.status === 'PREPAID') {
          beforeCovered.add(`${s.apartmentId}-${s.month}`);
        }
      });
    });

    const newlyCovered: string[] = [];
    Object.values(candidateAllocation.apartmentStatuses).forEach((statuses) => {
      statuses.forEach((s) => {
        if ((s.status === 'PAID' || s.status === 'PREPAID') && !beforeCovered.has(`${s.apartmentId}-${s.month}`)) {
          if (!newlyCovered.includes(s.month)) {
            newlyCovered.push(s.month);
          }
        }
      });
    });

    return newlyCovered.sort();
  }, [currentAllocation, candidateAllocation]);

  // Submit Handler
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!selectedOwnerId) {
      setError('יש לבחור חשבון בעל דירה');
      return;
    }
    if (parsedAgorot <= 0) {
      setError('יש להזין סכום תשלום תקין בש״ח');
      return;
    }
    if (!selectedApartmentId) {
      setError('יש לבחור דירה לשיוך התשלום');
      return;
    }

    setIsSubmitting(true);
    try {
      const resp = await fetch('/api/ledger/record-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerAccountId: selectedOwnerId,
          apartmentId: selectedApartmentId,
          amountAgorot: parsedAgorot,
          paymentDate,
          paymentMethod,
          paymentReference: paymentReference.trim() || undefined,
          description: description.trim() || 'תשלום דמי ועד',
          adminEmail: currentUser?.email || 'admin',
          adminUid: currentUser?.uid || 'admin'
        })
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(apiErrorMessage(resp.status, data));
      }

      setScopedOwnerLedger((prev) => {
        const next = { ...prev };
        delete next[selectedOwnerId];
        return next;
      });
      announcePrepaymentWarnings(data.prepaymentWarnings);
      if (onPaymentSuccess) {
        onPaymentSuccess();
      }
      window.dispatchEvent(new Event('app:data-refreshed'));
      onClose();
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה לא צפויה ברישום התשלום'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="רישום תשלום חדש"
      description="רישום תשלום דמי ועד בשרת והקצאה מיידית לפי סדר חובות כרונולוגי"
      maxWidth="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-6" dir="rtl">
        {error && (
          <div className="p-4 bg-danger-50 border border-danger-200 text-danger-800 text-sm rounded-2xl flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 shrink-0 text-danger-600" />
            <span>{error}</span>
          </div>
        )}

        {/* 1. Account Picker (if not preselected) */}
        {!initialOwnerId ? (
          <div className="space-y-3">
            <label className="block text-sm font-bold text-sand-800">
              בחירת חשבון בעל דירה <span className="text-danger-500">*</span>
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-sand-500 absolute right-3.5 top-3.5" />
              <input
                aria-label="בחירת חשבון בעל דירה"
                type="text"
                placeholder="חיפוש לפי שם דייר, דירה (למשל א-1 או a3) או טלפון..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pr-10 pl-4 py-2.5 bg-sand-50 border border-sand-300 rounded-full text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-700"
              />
            </div>

            <div className="max-h-40 overflow-y-auto space-y-1.5 border border-sand-200 rounded-2xl p-2 bg-sand-50/50">
              {filteredOwners.length === 0 ? (
                <p className="text-xs text-sand-500 text-center py-4">לא נמצאו חשבונות מתאימים</p>
              ) : (
                (() => {
                  const ownerApts = (o: (typeof filteredOwners)[number]) =>
                    apartments.filter((a) => (o.apartmentIds || []).includes(a.id) || a.currentOwnerAccountId === o.id);
                  const { groups, withoutApartments } = groupOwnersByEntrance(filteredOwners, ownerApts);
                  const sections = [
                    ...groups.map((g) => ({ key: g.entrance, heading: entranceHeading(g.entrance), items: g.items.map((it) => ({ o: it.owner, note: otherEntrancesNote(it.otherEntrances) })) })),
                    ...(withoutApartments.length ? [{ key: 'none', heading: 'ללא דירה', items: withoutApartments.map((o) => ({ o, note: '' })) }] : [])
                  ];
                  return sections.map((section) => (
                    <div key={section.key} className="space-y-1.5" data-entrance-group={section.key}>
                      <div className="sticky top-0 z-[1] bg-brand-50 border border-brand-200 text-brand-900 text-xs font-bold px-2.5 py-1 rounded-lg" role="heading" aria-level={4}>
                        {section.heading}
                      </div>
                      {section.items.map(({ o, note }) => {
                  const apts = ownerApts(o);
                  const isSelected = o.id === selectedOwnerId;
                  return (
                    <button
                      key={`${section.key}-${o.id}`}
                      type="button"
                      onClick={() => {
                        setSelectedOwnerId(o.id);
                        if (apts.length > 0) setSelectedApartmentId(apts[0].id);
                      }}
                      className={`w-full flex items-center justify-between p-2.5 rounded-xl text-right transition cursor-pointer text-xs sm:text-sm ${
                        isSelected
                          ? 'bg-brand-700 text-white font-bold shadow-xs'
                          : 'bg-white hover:bg-brand-50/60 text-sand-800 border border-sand-200'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <User className="w-4 h-4 shrink-0 opacity-80" />
                        <span>{o.name}</span>
                        {note && <span className="text-[12px] font-semibold opacity-80">({note})</span>}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs opacity-80">
                          דירות: {apartmentListLabel(apts) || '—'}
                        </span>
                        {isSelected && <Check className="w-4 h-4" />}
                      </div>
                    </button>
                  );
                      })}
                    </div>
                  ));
                })()
              )}
            </div>
          </div>
        ) : (
          <div className="p-3.5 bg-brand-50 border border-brand-200 rounded-2xl flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 motif-arched bg-brand-700 text-white flex items-center justify-center font-bold">
                <User className="w-4 h-4" />
              </div>
              <div>
                <p className="font-heading font-bold text-sand-900 text-sm">
                  {currentOwner?.name}
                </p>
                <p className="text-xs text-sand-500">
                  דירות בחשבון: {apartmentListLabel(ownerApartments)}
                </p>
              </div>
            </div>
            <Chip variant="brand" size="sm">
              נבחר מראש
            </Chip>
          </div>
        )}

        {/* 2. Apartment selector (if owner has multiple apartments) */}
        {ownerApartments.length > 1 && (
          <div>
            <label className="block text-sm font-bold text-sand-800 mb-1.5">
              שיוך לדירה <span className="text-danger-500">*</span>
            </label>
            {groupByEntrance(ownerApartments).map((group) => (
            <div key={group.entrance} className="mb-2" data-entrance-group={group.entrance}>
            <div className="text-xs font-bold text-brand-900 mb-1" role="heading" aria-level={4}>{entranceHeading(group.entrance)}</div>
            <div className="grid grid-cols-2 gap-2">
              {group.apartments.map((apt) => (
                <button
                  key={apt.id}
                  type="button"
                  onClick={() => setSelectedApartmentId(apt.id)}
                  className={`p-2.5 rounded-xl border text-center font-semibold text-xs transition cursor-pointer ${
                    selectedApartmentId === apt.id
                      ? 'border-brand-700 bg-brand-50 text-brand-900 ring-2 ring-brand-700'
                      : 'border-sand-300 bg-white text-sand-700 hover:bg-sand-50'
                  }`}
                >
                  דירה <AptLabel apt={apt} />
                </button>
              ))}
            </div>
            </div>
            ))}
          </div>
        )}

        {/* 3. Amount & Payment Date (No effectiveMonth: Spec A5 allocates oldest open charge first) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-bold text-sand-800 mb-1">
              סכום בש״ח <span className="text-danger-500">*</span>
            </label>
            <div className="relative">
              <input
                aria-label="סכום בש״ח"
                type="number"
                step="0.01"
                min="0.01"
                placeholder="0.00"
                value={amountShekels}
                onChange={(e) => setAmountShekels(e.target.value)}
                className="w-full pl-8 pr-3.5 py-2.5 bg-white border border-sand-300 rounded-xl text-base font-heading font-bold text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-700"
                required
              />
              <span className="absolute left-3 top-2.5 text-sand-500 font-bold">₪</span>
            </div>
          </div>

          <div>
            <label className="block text-sm font-bold text-sand-800 mb-1">
              תאריך תשלום <span className="text-danger-500">*</span>
            </label>
            <input
              aria-label="תאריך תשלום"
              type="date"
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-white border border-sand-300 rounded-xl text-base font-heading text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-700"
              required
            />
            {hebrewDateDisplay && (
              <p className="text-xs text-brand-800 font-semibold mt-1">
                תאריך עברי: {hebrewDateDisplay}
              </p>
            )}
          </div>
        </div>

        {/* 4. Payment Method */}
        <div>
          <label className="block text-sm font-bold text-sand-800 mb-1">
            אמצעי תשלום
          </label>
          <select
            aria-label="אמצעי תשלום"
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
            className="w-full px-3.5 py-2.5 bg-white border border-sand-300 rounded-xl text-base font-medium text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-700"
          >
            <option value="BANK_TRANSFER">העברה בנקאית</option>
            <option value="STANDING_ORDER">הוראת קבע</option>
            <option value="CREDIT_CARD">כרטיס אשראי</option>
            <option value="OTHER">אחר</option>
          </select>
          <p className="text-[12px] text-sand-500 mt-1">
            התשלום מוקצה אוטומטית לחיוב הפתוח הוותיק ביותר תחילה, לפי סכום התשלום בלבד.
          </p>
        </div>

        {/* 5. Reference & Description */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            label="אסמכתא / מספר שובר / העברה"
            placeholder="לדוגמה: אסמכתא 987654"
            value={paymentReference}
            onChange={(e) => setPaymentReference(e.target.value)}
          />
          <Input
            label="תיאור / הערה"
            placeholder="תשלום דמי ועד"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <PaymentAllocationPreview candidateAllocation={candidateAllocation} currentAllocation={currentAllocation} newlyCoveredMonths={newlyCoveredMonths} />

        {/* Buttons */}
        <div className="dialog-actions flex items-center justify-end gap-3 pt-3 border-t border-sand-200">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={isSubmitting}
          >
            ביטול
          </Button>
          <Button
            type="submit"
            variant="primary"
            isLoading={isSubmitting}
            icon={<Check className="w-4 h-4" />}
          >
            אישור ורישום תשלום
          </Button>
        </div>
      </form>
    </Modal>
  );
};
