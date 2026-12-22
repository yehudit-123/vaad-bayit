import React, { useState, useMemo } from 'react';
import {
  OwnerAccount,
  OwnerAccountSummary,
  Apartment,
  RateRecord,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord,
  MonthStatus
} from '../../../types';
import { apartmentLabel } from '../../../domain/apartmentLabel';
import { AptLabel } from '../../common/AptLabel';
import { entranceHeading, groupOwnersByEntrance, otherEntrancesNote } from '../../../domain/entranceGroups';
import {
  computeAllocation,
  getApartmentMultiplier,
  calculateBaseMonthlyCharge,
  getEffectiveRate,
  addMonths,
  resolveApartmentsForOwner
} from '../../../domain/allocation';
import { ownerSummaryToAllocationResult } from '../../../domain/summaries';
import { authApiFetch } from '../../../utils/apiClient';
import { useAuth } from '../../../context/AuthContext';
import { Button } from '../../common/Button';
import {
  Zap,
  CheckCircle,
  Clock,
  AlertTriangle,
  ChevronRight,
  ChevronLeft,
  RotateCcw,
  Save
} from 'lucide-react';
import { HISTORY_START_MONTH } from '../../../domain/historyStart';
import { announcePrepaymentWarnings } from '../../../utils/prepaymentNotice';
import { statusForMissingMonth } from '../../../domain/paymentWindow';
import { plainHebrewError } from '../../../utils/errorMessages';
import { entranceStyle } from '../../../theme/entranceColors';

interface QuickPaymentGridProps {
  owners: OwnerAccount[];
  apartments: Apartment[];
  rates: RateRecord[];
  ledgerEntries: LedgerEntry[];
  occupancyRecords: OccupancyHistoryRecord[];
  ownershipRecords: OwnershipHistoryRecord[];
  ownerSummaries?: OwnerAccountSummary[];
  onBatchSuccess?: () => void;
}

interface StagedPayment {
  ownerAccountId: string;
  ownerName: string;
  apartmentId: string;
  apartmentNumber: number;
  effectiveMonth: string;
  amountAgorot: number;
  paymentMethod: 'BANK_TRANSFER' | 'STANDING_ORDER' | 'CREDIT_CARD';
  paymentReference: string;
}

function formatShekels(agorot: number): string {
  return new Intl.NumberFormat('he-IL', {
    style: 'currency',
    currency: 'ILS',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(agorot / 100);
}

export const QuickPaymentGrid: React.FC<QuickPaymentGridProps> = ({
  owners,
  apartments,
  rates,
  ledgerEntries,
  occupancyRecords,
  ownershipRecords,
  ownerSummaries,
  onBatchSuccess
}) => {
  const { currentUser } = useAuth();

  const currentMonth = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }, []);

  // Selected base month (defaults to current month YYYY-MM)
  const [baseMonth, setBaseMonth] = useState(currentMonth);

  // 4 months displayed: baseMonth - 2, baseMonth - 1, baseMonth, baseMonth + 1
  const displayedMonths = useMemo(() => {
    return [
      addMonths(baseMonth, -2),
      addMonths(baseMonth, -1),
      baseMonth,
      addMonths(baseMonth, 1)
    ];
  }, [baseMonth]);

  // Staged payments: key is `${ownerAccountId}_${apartmentId}_${month}`
  const [stagedPayments, setStagedPayments] = useState<Map<string, StagedPayment>>(new Map());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Allocations cache per owner (single source of truth from owner_summaries)
  const allocationsMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeAllocation>>();
    const summaryById = new Map((ownerSummaries || []).map((s) => [s.ownerAccountId, s]));

    for (const owner of owners) {
      const summary = summaryById.get(owner.id);
      if (summary) {
        map.set(owner.id, ownerSummaryToAllocationResult(summary));
        continue;
      }
      const ownerApts = resolveApartmentsForOwner(owner, apartments, ownershipRecords);
      const res = computeAllocation(
        owner,
        ownerApts,
        rates,
        ledgerEntries,
        occupancyRecords,
        ownershipRecords,
        {
          targetMonth: currentMonth,
          startMonth: HISTORY_START_MONTH,
          endMonth: addMonths(baseMonth, 2)
        }
      );
      map.set(owner.id, res);
    }
    return map;
  }, [ownerSummaries, owners, apartments, rates, ledgerEntries, occupancyRecords, ownershipRecords, baseMonth, currentMonth]);

  // Toggle or stage a payment for a specific owner, apartment and month
  const toggleStagePayment = (
    owner: OwnerAccount,
    apt: Apartment,
    month: string,
    currentStatus?: MonthStatus,
    remainingDebtAgorot?: number
  ) => {
    const key = `${owner.id}_${apt.id}_${month}`;
    const nextMap = new Map(stagedPayments);

    if (nextMap.has(key)) {
      nextMap.delete(key);
      setStagedPayments(nextMap);
      return;
    }

    // Determine default amount: if partial debt exists, pay the debt; otherwise pay monthly charge
    const effRate = getEffectiveRate(rates, month) || 14000;
    const mult = getApartmentMultiplier(apt, month, occupancyRecords);
    const standardCharge = calculateBaseMonthlyCharge(effRate, mult);
    const amountToStage = remainingDebtAgorot && remainingDebtAgorot > 0
      ? remainingDebtAgorot
      : standardCharge;

    nextMap.set(key, {
      ownerAccountId: owner.id,
      ownerName: owner.name,
      apartmentId: apt.id,
      apartmentNumber: apt.apartmentNumber,
      effectiveMonth: month,
      amountAgorot: amountToStage,
      paymentMethod: 'BANK_TRANSFER',
      paymentReference: `הזנה מהירה ${month}`
    });

    setStagedPayments(nextMap);
  };

  // Clear all staged
  const handleClearAll = () => {
    setStagedPayments(new Map());
  };

  // Submit all staged payments
  const handleConfirmBatch = async () => {
    if (stagedPayments.size === 0) return;

    setIsSubmitting(true);
    setFeedback(null);

    const todayIso = new Date().toISOString().slice(0, 10);
    const paymentsList = Array.from(stagedPayments.values()).map((p) => ({
      ownerAccountId: p.ownerAccountId,
      apartmentId: p.apartmentId,
      amountAgorot: p.amountAgorot,
      paymentDate: todayIso,
      effectiveMonth: todayIso.slice(0, 7),
      paymentMethod: p.paymentMethod,
      paymentReference: p.paymentReference,
      description: `תשלום מהיר מרוכז (דירה ${apartmentLabel(p)})`
    }));

    try {
      const data = await authApiFetch<{ success: boolean; totalAgorot: number; error?: string; prepaymentWarnings?: string[] }>(
        '/api/ledger/batch-payments',
        {
          method: 'POST',
          body: JSON.stringify({
            payments: paymentsList,
            adminEmail: currentUser?.email || 'admin',
            adminUid: currentUser?.uid || 'admin'
          })
        }
      );

      if (!data.success) {
        throw new Error(data.error || 'שגיאה בקליטת תשלומים מרוכזת');
      }

      setFeedback({
        type: 'success',
        message: `נקלטו בהצלחה ${paymentsList.length} תשלומים בסך כולל של ₪${(data.totalAgorot / 100).toFixed(2)}!`
      });

      setStagedPayments(new Map());
      announcePrepaymentWarnings(data.prepaymentWarnings);
      window.dispatchEvent(new Event('app:data-refreshed'));
      if (onBatchSuccess) onBatchSuccess();
    } catch (err: any) {
      setFeedback({ type: 'error', message: plainHebrewError(err, 'שגיאה בשמירת התשלומים') });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Total staged amount in agorot
  const totalStagedAgorot = useMemo(() => {
    let sum = 0;
    stagedPayments.forEach((p) => {
      sum += p.amountAgorot;
    });
    return sum;
  }, [stagedPayments]);

  return (
    <div className="space-y-6" dir="rtl">
      {/* Feedback banner */}
      {feedback && (
        <div
          className={`p-4 rounded-2xl border flex items-center justify-between ${
            feedback.type === 'success'
              ? 'bg-success-50 border-success-200 text-success-800'
              : 'bg-danger-50 border-danger-200 text-danger-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle className="w-5 h-5 text-success-600" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-danger-600" />
            )}
            <span className="font-bold">{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-sand-500 hover:text-sand-600"
          >
            ✕
          </button>
        </div>
      )}

      {/* Header & Month Navigator */}
      <div className="bg-white p-5 rounded-3xl border border-sand-200 shadow-xs flex flex-col md:flex-row items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-sand-900 flex items-center gap-2">
            <Zap className="w-5 h-5 text-accent-500" />
            לוח הזנה מהיר
          </h2>
          <p className="text-xs text-sand-500">
            סימון תשלומים למספר דיירים וחודשים בו-זמנית ואישורם בפקודה אחת (Spec A6)
          </p>
        </div>

        <div className="flex items-center gap-2 bg-sand-50 p-1.5 rounded-2xl border border-sand-200">
          <button
            type="button"
            onClick={() => setBaseMonth(addMonths(baseMonth, -1))}
            className="p-2 rounded-xl text-sand-600 hover:bg-white hover:shadow-xs transition-all"
            title="חודש קודם"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <span className="font-bold text-sm text-brand-900 px-3">
            מוקד: {baseMonth}
          </span>
          <button
            type="button"
            onClick={() => setBaseMonth(addMonths(baseMonth, 1))}
            className="p-2 rounded-xl text-sand-600 hover:bg-white hover:shadow-xs transition-all"
            title="חודש הבא"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Grid Table */}
      <div className="bg-white rounded-3xl border border-sand-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          {/* Phones: one card per owner (stack-table); wider: scrolls inside, owner column in place. */}
          <table className="sticky-first stack-table w-full text-right text-xs">
            <thead className="bg-sand-50 text-sand-700 font-bold border-b border-sand-200">
              <tr>
                <th className="p-4 w-52">חשבון דייר</th>
                <th className="p-4 w-40">דירות ומכפיל</th>
                {displayedMonths.map((m) => (
                  <th key={m} className="p-4 text-center font-bold text-sand-800">
                    <span className="block text-sm">{m}</span>
                    <span className="text-[11px] font-normal text-sand-500">
                      תעריף בסיס: {formatShekels(getEffectiveRate(rates, m))}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-sand-100 font-medium">
              {groupOwnersByEntrance(owners, (o) => resolveApartmentsForOwner(o, apartments, ownershipRecords)).groups.map((group) => (
                <React.Fragment key={group.entrance}>
                  <tr className="bg-sand-100" data-entrance-divider={group.entrance}>
                    <td colSpan={2 + displayedMonths.length} className={`py-2 px-4 font-heading font-extrabold text-sm ${entranceStyle(group.entrance)?.stripe ?? ''} ${entranceStyle(group.entrance)?.text ?? 'text-brand-900'}`}>
                      {entranceHeading(group.entrance)} ({group.items.length} חשבונות)
                    </td>
                  </tr>
              {group.items.map(({ owner, apartments: ownerApts, otherEntrances }) => {
                const allocation = allocationsMap.get(owner.id);
                const note = otherEntrancesNote(otherEntrances);

                return (
                  <tr key={`${group.entrance}-${owner.id}`} className="hover:bg-sand-50/80 transition-colors">
                    {/* Owner Name */}
                    <td className="p-4">
                      <span className="font-bold text-sand-900 text-sm block">{owner.name}</span>
                      {note && <span className="text-[11px] font-semibold text-accent-800 block">{note}</span>}
                      <span className="text-[11px] text-sand-500">
                        {owner.standingOrder?.active ? 'הו״ק פעילה' : 'ללא הו״ק'} | יתרה: {formatShekels(allocation?.totalBalanceAgorot || 0)}
                      </span>
                    </td>

                    {/* Apartments List */}
                    <td className="p-4" data-label="דירות ומכפיל">
                      <div className="space-y-1">
                        {ownerApts.map((a) => (
                          <div key={a.id} className="flex items-center gap-1.5">
                            <span className="font-bold text-sand-800">דירה <AptLabel apt={a} /></span>
                            <span className="text-[11px] px-1.5 py-0.2 rounded bg-sand-100 text-sand-600">
                              x{getApartmentMultiplier(a, currentMonth, occupancyRecords)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </td>

                    {/* Month Cells */}
                    {displayedMonths.map((month) => {
                      return (
                        <td key={month} className="p-3 text-center align-middle" data-label={month}>
                          <div className="flex flex-col gap-2 items-center justify-center">
                            {ownerApts.map((apt) => {
                              const key = `${owner.id}_${apt.id}_${month}`;
                              const isStaged = stagedPayments.has(key);
                              const stagedItem = stagedPayments.get(key);

                              const aptStatuses = allocation?.apartmentStatuses[apt.id] || [];
                              const monthStatusObj = aptStatuses.find((s) => s.month === month);
                              const status = monthStatusObj?.status || statusForMissingMonth(month, currentMonth);
                              const remainingDebt = monthStatusObj?.remainingDebtAgorot || 0;

                              const isPaid = status === 'PAID' || status === 'PREPAID';
                              const isPartial = status === 'PARTIAL';
                              const isDebt = status === 'DEBT';
                              const isOpen = status === 'OPEN'; // payable in advance, not debt
                              const isClosed = status === 'CLOSED'; // 13+ months ahead: cannot be paid

                              return (
                                <div
                                  key={apt.id}
                                  className={`w-full max-w-[130px] p-2 rounded-xl border text-center transition-all ${
                                    isStaged
                                      ? 'bg-accent-50 border-accent-400 ring-2 ring-accent-300 shadow-xs'
                                      : isPaid
                                      ? 'bg-success-50/60 border-success-200'
                                      : isPartial
                                      ? 'bg-warning-50/40 border-warning-200'
                                      : isOpen
                                      ? 'bg-open-50/60 border-open-200'
                                      : isClosed
                                      ? 'bg-sand-50 border-sand-200 opacity-50'
                                      : 'bg-danger-50/40 border-danger-200'
                                  }`}
                                >
                                  {/* Apartment number label if multiple */}
                                  {ownerApts.length > 1 && (
                                    <span className="text-[11px] text-sand-500 font-bold block mb-0.5">
                                      דירה <AptLabel apt={apt} />
                                    </span>
                                  )}

                                  {/* Status badge */}
                                  <div className="mb-1.5">
                                    {isPaid && (
                                      <span className="text-[11px] font-bold text-success-800 flex items-center justify-center gap-1">
                                        <CheckCircle className="w-3 h-3 text-success-600" />
                                        שולם
                                      </span>
                                    )}
                                    {isPartial && (
                                      <span className="text-[11px] font-bold text-warning-800 flex items-center justify-center gap-1">
                                        <Clock className="w-3 h-3 text-warning-600" />
                                        חלקי (חוב {formatShekels(remainingDebt)})
                                      </span>
                                    )}
                                    {isDebt && (
                                      <span className="text-[11px] font-bold text-danger-800 flex items-center justify-center gap-1">
                                        <AlertTriangle className="w-3 h-3 text-danger-600" />
                                        חוב ({formatShekels(monthStatusObj?.requiredAmountAgorot || 14000)})
                                      </span>
                                    )}
                                    {isOpen && (
                                      <span className="text-[11px] font-bold text-open-900 flex items-center justify-center gap-1">
                                        <Clock className="w-3 h-3 text-open-600" />
                                        פתוח לתשלום ({formatShekels(remainingDebt || monthStatusObj?.requiredAmountAgorot || 0)})
                                      </span>
                                    )}
                                    {isClosed && (
                                      <span className="text-[11px] font-bold text-sand-500 flex items-center justify-center gap-1">
                                        סגור לתשלום
                                      </span>
                                    )}
                                  </div>

                                  {/* Action button */}
                                  <button
                                    type="button"
                                    disabled={isClosed}
                                    onClick={() =>
                                      toggleStagePayment(owner, apt, month, status, remainingDebt)
                                    }
                                    className={`w-full py-1 px-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                      isStaged
                                        ? 'bg-accent-500 hover:bg-accent-600 text-white shadow-xs'
                                        : isPaid
                                        ? 'bg-white hover:bg-success-100 text-success-700 border border-success-200'
                                        : 'bg-white hover:bg-danger-100 text-danger-700 border border-danger-200'
                                    }`}
                                  >
                                    {isStaged
                                      ? `סומן: ${formatShekels(stagedItem?.amountAgorot || 0)}`
                                      : isPaid
                                      ? '+ סמן נוסף'
                                      : '+ סמן שולם'}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Floating Bottom Action Bar for Staged Payments */}
      {stagedPayments.size > 0 && (
        <div className="sticky bottom-4 z-20 bg-brand-900 text-white p-5 rounded-3xl shadow-xl border border-sand-800 flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-accent-500 text-sand-950 flex items-center justify-center font-black">
              {stagedPayments.size}
            </div>
            <div>
              <p className="font-bold text-sm">
                סומנו {stagedPayments.size} תשלומים להזנה מהירה בסך כולל של{' '}
                <span className="text-accent-400 font-black text-base">
                  {formatShekels(totalStagedAgorot)}
                </span>
              </p>
              <p className="text-xs text-sand-200">
                התשלומים ייקלטו כולם בעסקה בנקאית מבוקרת (Batch) עם רישום מלא ביומן הביקורת
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={handleClearAll}
              className="text-sand-700 hover:text-sand-900"
            >
              <RotateCcw className="w-4 h-4 ml-1" />
              נקה בחירה
            </Button>

            <Button
              variant="primary"
              size="md"
              disabled={isSubmitting}
              onClick={handleConfirmBatch}
              className="bg-accent-500 hover:bg-accent-600 text-sand-950 font-black border-accent-600 shadow-sm"
            >
              <Save className="w-4 h-4 ml-1.5" />
              {isSubmitting ? 'שומר קבוצה...' : `אשר ושמור ${stagedPayments.size} תשלומים`}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};
