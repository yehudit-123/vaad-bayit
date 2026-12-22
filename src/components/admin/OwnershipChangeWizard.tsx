import React, { useState, useEffect, useMemo } from 'react';
import {
  Apartment,
  OwnerAccount,
  RateRecord,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord
} from '../../types';
import { apartmentLabel, compareApartments } from '../../domain/apartmentLabel';
import { AptLabel } from '../common/AptLabel';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import { OwnershipSettlementStep } from './OwnershipSettlementStep';
import {
  EMPTY_NEW_OWNER,
  NewOwnerDraft,
  newOwnerDraftError,
  OwnershipNewOwnerFields
} from './OwnershipNewOwnerFields';
import { PHONE_TYPE_LABELS } from '../../domain/israeliPhone';
import {
  computeOwnershipSettlementPreview,
  CreditSettlementAction
} from '../../domain/ownershipSettlement';
import { authApiFetch } from '../../utils/apiClient';
import { formatAgorot } from '../../utils/money';
import { ArrowLeftRight, CheckCircle2, AlertCircle, ShieldCheck } from 'lucide-react';
import { plainHebrewError } from '../../utils/errorMessages';
import { ApartmentOptions, OwnerOptions } from '../common/EntranceOptions';

export interface OwnershipChangeWizardProps {
  apartments: Apartment[];
  owners: OwnerAccount[];
  rates: RateRecord[];
  ledgerEntries: LedgerEntry[];
  occupancyRecords: OccupancyHistoryRecord[];
  ownershipRecords: OwnershipHistoryRecord[];
  onRefreshData?: () => void;
}

export const OwnershipChangeWizard: React.FC<OwnershipChangeWizardProps> = ({
  apartments,
  owners,
  rates,
  ledgerEntries,
  occupancyRecords,
  ownershipRecords,
  onRefreshData
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);

  const [selectedApartmentId, setSelectedApartmentId] = useState<string>('');
  const [transitionDate, setTransitionDate] = useState<string>(
    new Date().toISOString().split('T')[0]
  );
  const [reason, setReason] = useState<string>('מכירת דירה');

  const [creditAction, setCreditAction] = useState<CreditSettlementAction>('REFUND');
  const [creditTransferApartmentId, setCreditTransferApartmentId] = useState<string>('');
  const [refundBankDetails, setRefundBankDetails] = useState<string>('');

  const [newOwnerMode, setNewOwnerMode] = useState<'EXISTING' | 'NEW'>('NEW');
  const [newOwnerAccountId, setNewOwnerAccountId] = useState<string>('');
  const [newOwner, setNewOwner] = useState<NewOwnerDraft>(EMPTY_NEW_OWNER);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const sortedApartments = useMemo(
    () => [...apartments].sort(compareApartments),
    [apartments]
  );

  const ownerAccountsById = useMemo(() => {
    const map: Record<string, OwnerAccount> = {};
    owners.forEach((o) => {
      map[o.id] = o;
    });
    return map;
  }, [owners]);

  const openWizard = () => {
    setStep(1);
    setSelectedApartmentId(sortedApartments[0]?.id || '');
    setTransitionDate(new Date().toISOString().split('T')[0]);
    setReason('מכירת דירה');
    setCreditTransferApartmentId('');
    setRefundBankDetails('');
    setNewOwnerMode('NEW');
    setNewOwnerAccountId('');
    setNewOwner(EMPTY_NEW_OWNER);
    setError('');
    setSuccessMessage('');
    setIsOpen(true);
  };

  const selectedApartment = useMemo(
    () => sortedApartments.find((a) => a.id === selectedApartmentId) || null,
    [sortedApartments, selectedApartmentId]
  );

  const departingOwner = useMemo(() => {
    if (!selectedApartment) return null;
    return ownerAccountsById[selectedApartment.currentOwnerAccountId] || null;
  }, [selectedApartment, ownerAccountsById]);

  const [scopedLedgerCache, setScopedLedgerCache] = useState<Record<string, LedgerEntry[]>>({});

  useEffect(() => {
    const ownerId = departingOwner?.id;
    if (!isOpen || !ownerId || ledgerEntries.length > 0 || scopedLedgerCache[ownerId]) {
      return;
    }
    let cancelled = false;
    authApiFetch<{ success: boolean; entries: LedgerEntry[] }>(
      `/api/ledger/entries?ownerAccountId=${encodeURIComponent(ownerId)}&limit=200`
    )
      .then((res) => {
        if (!cancelled && res?.success) {
          setScopedLedgerCache((prev) => ({ ...prev, [ownerId]: res.entries || [] }));
        }
      })
      .catch((err) => console.warn('OwnershipChangeWizard scoped ledger note:', err));
    return () => {
      cancelled = true;
    };
  }, [isOpen, departingOwner?.id, ledgerEntries.length, scopedLedgerCache]);

  const effectiveLedgerEntries = useMemo(() => {
    if (ledgerEntries.length > 0) return ledgerEntries;
    if (!departingOwner?.id) return [];
    return scopedLedgerCache[departingOwner.id] || [];
  }, [ledgerEntries, departingOwner?.id, scopedLedgerCache]);

  const settlementPreview = useMemo(() => {
    if (!selectedApartment) {
      return {
        totalBalanceAgorot: 0,
        openDebtAgorot: 0,
        creditAgorot: 0,
        apartmentDebtAgorot: 0,
        remainingApartments: [],
        isMultiApartmentOwner: false,
        defaultCreditAction: 'NONE' as CreditSettlementAction,
        allowedCreditActions: ['NONE'] as CreditSettlementAction[],
        departingEndDate: transitionDate,
        newOwnerStartDate: transitionDate
      };
    }
    return computeOwnershipSettlementPreview({
      apartment: selectedApartment,
      departingOwner,
      allApartments: sortedApartments,
      rates,
      ledgerEntries: effectiveLedgerEntries,
      occupancyRecords,
      ownershipRecords,
      transitionDate
    });
  }, [
    selectedApartment,
    departingOwner,
    sortedApartments,
    rates,
    effectiveLedgerEntries,
    occupancyRecords,
    ownershipRecords,
    transitionDate
  ]);

  useEffect(() => {
    setCreditAction(settlementPreview.defaultCreditAction);
    if (settlementPreview.remainingApartments[0]) {
      setCreditTransferApartmentId(settlementPreview.remainingApartments[0].id);
    } else {
      setCreditTransferApartmentId('');
    }
  }, [selectedApartmentId, settlementPreview.defaultCreditAction, settlementPreview.remainingApartments.length]);

  const handleExecuteChange = async () => {
    if (!selectedApartment) return;
    setError('');
    setIsSubmitting(true);

    try {
      const payload = {
        apartmentId: selectedApartment.id,
        departingOwnerAccountId: departingOwner?.id,
        newOwnerMode,
        newOwnerAccountId,
        newOwnerData: {
          name: newOwner.name.trim(),
          email: newOwner.email.trim().toLowerCase(),
          phone: newOwner.phone.trim(),
          phoneType: newOwner.phoneType
        },
        transitionDate,
        reason,
        creditAction,
        creditTransferApartmentId,
        refundBankDetails: refundBankDetails.trim()
      };

      const res = await authApiFetch<{ success: boolean; error?: string }>(
        '/api/admin/ownership-change/settle',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }
      );

      if (!res.success) {
        throw new Error(res.error || 'שגיאה בביצוע העברת בעלות');
      }

      setSuccessMessage('העברת הבעלות והסדרת הכספים הושלמו ונרשמו ביומן הביקורת!');
      onRefreshData?.();
      window.dispatchEvent(new Event('app:data-refreshed'));
      setTimeout(() => {
        setIsOpen(false);
      }, 1600);
    } catch (err: any) {
      setError('שגיאה בביצוע העברת בעלות: ' + (plainHebrewError(err, 'נסו שוב')));
    } finally {
      setIsSubmitting(false);
    }
  };

  const eligibleExistingOwners = useMemo(
    () => owners.filter((o) => !o.archived && o.id !== departingOwner?.id),
    [owners, departingOwner]
  );

  return (
    <div
      className="bg-white p-6 rounded-3xl border border-sand-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      dir="rtl"
    >
      <div>
        <h3 className="font-heading text-lg font-bold text-sand-900 flex items-center gap-2">
          <span className="w-9 h-9 motif-arched bg-brand-800 text-white flex items-center justify-center shrink-0">
            <ArrowLeftRight className="w-4 h-4" />
          </span>
          <span>אשף העברת בעלות והסדרת כספים</span>
        </h3>
        <p className="text-sm text-sand-600 mt-1">
          סגירת תקופת בעלים יוצא והסדרה כספית מלאה: חובות עבר נשארים על הבעלים היוצא, יתרת זכות מוחזרת בהעברה בנקאית או מועברת לדירה הנוספת, והבעלים החדש מתחיל עם דף נקי.
        </p>
      </div>

      <Button
        variant="primary"
        onClick={openWizard}
        icon={<ArrowLeftRight className="w-4 h-4" />}
        className="shrink-0"
      >
        התחל העברת בעלות
      </Button>

      <Modal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        title={`אשף העברת בעלות בדירה — שלב ${step} מתוך 5`}
        maxWidth="lg"
      >
        <div className="space-y-6 text-right" dir="rtl">
          {error && (
            <div className="p-3.5 bg-danger-50 border border-danger-300 rounded-2xl text-danger-900 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-danger-600 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {successMessage && (
            <div className="p-4 bg-success-50 border border-success-300 rounded-2xl text-success-900 text-sm font-bold flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-success-600 shrink-0" />
              <span>{successMessage}</span>
            </div>
          )}

          {/* Stepper */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sand-200 pb-3 text-xs font-bold text-sand-500">
            <span className={step >= 1 ? 'text-brand-900' : ''}>1. בחירת דירה</span>
            <span>·</span>
            <span className={step >= 2 ? 'text-brand-900' : ''}>2. הסדרת כספים</span>
            <span>·</span>
            <span className={step >= 3 ? 'text-brand-900' : ''}>3. בעלים חדש</span>
            <span>·</span>
            <span className={step >= 4 ? 'text-brand-900' : ''}>4. תאריך וסיבה</span>
            <span>·</span>
            <span className={step >= 5 ? 'text-brand-900' : ''}>5. סיכום ואישור</span>
          </div>

          {/* STEP 1 */}
          {step === 1 && (
            <div className="space-y-4">
              <h4 className="font-heading font-extrabold text-base text-sand-900">
                שלב 1: בחירת הדירה שמועברת
              </h4>
              <div>
                <label className="block text-sm font-bold text-sand-700 mb-1.5">דירה *</label>
                <select
                  aria-label="דירה"
                  value={selectedApartmentId}
                  onChange={(e) => setSelectedApartmentId(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-2xl border border-sand-300 bg-white font-semibold text-base text-sand-900 focus:ring-2 focus:ring-brand-700"
                >
                  <ApartmentOptions
                    apartments={sortedApartments}
                    textOf={(apt) => `דירה ${apartmentLabel(apt)} (קומה ${apt.floor}) — ${ownerAccountsById[apt.currentOwnerAccountId]?.name || 'ללא בעלים'}`}
                  />
                </select>
              </div>

              {selectedApartment && (
                <div className="p-4 bg-sand-50 rounded-2xl border border-sand-200 space-y-2 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-sand-600">בעלים יוצא רשום:</span>
                    <span className="font-bold text-brand-900">
                      {departingOwner?.name || 'לא שויך'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sand-600">דירות נוספות בבניין:</span>
                    <span className="font-semibold text-sand-800">
                      {settlementPreview.isMultiApartmentOwner
                        ? `כן (${settlementPreview.remainingApartments.map((a) => `דירה ${apartmentLabel(a)}`).join(', ')})`
                        : 'לא (דירה יחידה — החשבון יועבר לארכיון)'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sand-600">מאזן נוכחי לחשבון:</span>
                    <span
                      className={`font-heading font-bold tabular-nums ${
                        settlementPreview.openDebtAgorot > 0
                          ? 'text-danger-700'
                          : settlementPreview.creditAgorot > 0
                            ? 'text-success-700'
                            : 'text-sand-800'
                      }`}
                    >
                      {settlementPreview.openDebtAgorot > 0
                        ? `חוב ${formatAgorot(settlementPreview.openDebtAgorot)}`
                        : settlementPreview.creditAgorot > 0
                          ? `זכות ${formatAgorot(settlementPreview.creditAgorot)}`
                          : '₪0.00 (מאוזן)'}
                    </span>
                  </div>
                </div>
              )}

              <div className="dialog-actions pt-4 flex justify-end gap-2 border-t border-sand-100">
                <Button variant="secondary" onClick={() => setIsOpen(false)}>
                  ביטול
                </Button>
                <Button variant="primary" onClick={() => setStep(2)}>
                  המשך להסדרת כספים
                </Button>
              </div>
            </div>
          )}

          {/* STEP 2 */}
          {step === 2 && (
            <OwnershipSettlementStep
              departingOwner={departingOwner}
              preview={settlementPreview}
              creditAction={creditAction}
              onChangeCreditAction={setCreditAction}
              creditTransferApartmentId={creditTransferApartmentId}
              onChangeTransferApartmentId={setCreditTransferApartmentId}
              refundBankDetails={refundBankDetails}
              onChangeRefundBankDetails={setRefundBankDetails}
              onBack={() => setStep(1)}
              onNext={() => setStep(3)}
            />
          )}

          {/* STEP 3 */}
          {step === 3 && (
            <div className="space-y-4">
              <h4 className="font-heading font-extrabold text-base text-sand-900">
                שלב 3: פרטי הבעלים החדש
              </h4>

              <div className="flex flex-wrap items-center gap-4 text-sm font-bold">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="newOwnerMode"
                    value="NEW"
                    checked={newOwnerMode === 'NEW'}
                    onChange={() => setNewOwnerMode('NEW')}
                  />
                  <span>רישום בעל דירה חדש</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="newOwnerMode"
                    value="EXISTING"
                    checked={newOwnerMode === 'EXISTING'}
                    onChange={() => setNewOwnerMode('EXISTING')}
                  />
                  <span>שיוך לבעלים קיים בבניין</span>
                </label>
              </div>

              {newOwnerMode === 'NEW' ? (
                <OwnershipNewOwnerFields value={newOwner} onChange={setNewOwner} />
              ) : (
                <div className="pt-1">
                  <label className="block text-sm font-bold text-sand-700 mb-1">
                    בחר בעלים קיים בבניין *
                  </label>
                  <select
                    aria-label="בחר בעלים קיים בבניין"
                    value={newOwnerAccountId}
                    onChange={(e) => setNewOwnerAccountId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-sand-300 bg-white text-base font-semibold focus:ring-2 focus:ring-brand-700"
                  >
                    <option value="">-- בחר בעלים --</option>
                    <OwnerOptions
                      owners={eligibleExistingOwners}
                      apartmentsOf={(o) => sortedApartments.filter((a) => (o.apartmentIds || []).includes(a.id))}
                      textOf={(o) => `${o.name} (${o.apartmentIds?.length || 0} דירות)`}
                    />
                  </select>
                </div>
              )}

              <div className="pt-4 flex justify-between gap-2 border-t border-sand-100">
                <Button variant="secondary" onClick={() => setStep(2)}>
                  חזרה
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    const draftError = newOwnerMode === 'NEW' ? newOwnerDraftError(newOwner) : null;
                    if (draftError) {
                      setError(draftError);
                      return;
                    }
                    if (newOwnerMode === 'EXISTING' && !newOwnerAccountId) {
                      setError('נא לבחור בעלים קיים');
                      return;
                    }
                    setError('');
                    setStep(4);
                  }}
                >
                  המשך לתאריך וסיבה
                </Button>
              </div>
            </div>
          )}

          {/* STEP 4 */}
          {step === 4 && (
            <div className="space-y-4">
              <h4 className="font-heading font-extrabold text-base text-sand-900">
                שלב 4: מועד העברת הבעלות וסיבה
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-bold text-sand-700 mb-1">
                    תאריך כניסת הבעלות החדשה *
                  </label>
                  <input
                    aria-label="תאריך כניסת הבעלות החדשה"
                    type="date"
                    required
                    value={transitionDate}
                    onChange={(e) => setTransitionDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-sand-300 text-base font-mono focus:ring-2 focus:ring-brand-700"
                  />
                  <p className="text-xs text-sand-500 mt-1">
                    חודשים שקדמו לתאריך זה יסומנו ״לא רלוונטי״ עבור הבעלים החדש.
                  </p>
                </div>
                <div>
                  <label className="block text-sm font-bold text-sand-700 mb-1">סיבת המעבר</label>
                  <select
                    aria-label="סיבת המעבר"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-sand-300 bg-white text-base font-semibold focus:ring-2 focus:ring-brand-700"
                  >
                    <option value="מכירת דירה">מכירת דירה</option>
                    <option value="ירושה / העברה בין-דורית">ירושה / העברה בין-דורית</option>
                    <option value="העברה ללא תמורה">העברה ללא תמורה</option>
                    <option value="פסק דין / צו בית משפט">פסק דין / צו בית משפט</option>
                    <option value="אחר">אחר</option>
                  </select>
                </div>
              </div>
              <div className="pt-4 flex justify-between gap-2 border-t border-sand-100">
                <Button variant="secondary" onClick={() => setStep(3)}>
                  חזרה
                </Button>
                <Button variant="primary" onClick={() => setStep(5)}>
                  המשך לסיכום ואישור
                </Button>
              </div>
            </div>
          )}

          {/* STEP 5 */}
          {step === 5 && (
            <div className="space-y-4">
              <h4 className="font-heading font-extrabold text-base text-sand-900 flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-brand-800" />
                <span>שלב 5: סיכום ואישור סופי</span>
              </h4>

              <div className="p-4 bg-sand-50 rounded-2xl border border-sand-200 text-sm space-y-2.5">
                <div className="flex justify-between">
                  <span className="text-sand-600">דירה:</span>
                  <span className="font-bold text-sand-900">
                    דירה {selectedApartment ? <AptLabel apt={selectedApartment} /> : null}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-sand-600">בעלים יוצא:</span>
                  <span className="font-bold text-sand-900">
                    {departingOwner?.name || 'ללא'}{' '}
                    {!settlementPreview.isMultiApartmentOwner ? '(יועבר לארכיון)' : '(נשאר פעיל בדירותיו הנוספות)'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-sand-600">בעלים חדש:</span>
                  <span className="font-bold text-brand-900">
                    {newOwnerMode === 'NEW'
                      ? `${newOwner.name} (${newOwner.email})`
                      : ownerAccountsById[newOwnerAccountId]?.name}
                  </span>
                </div>
                {newOwnerMode === 'NEW' && newOwner.phone.trim() && (
                  <div className="flex justify-between">
                    <span className="text-sand-600">טלפון:</span>
                    <span className="text-sand-800" data-testid="ownership-summary-phone">
                      {newOwner.phone.trim()} · {PHONE_TYPE_LABELS[newOwner.phoneType]}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-sand-600">תאריך מעבר:</span>
                  <span className="font-mono text-sand-800">{transitionDate}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-sand-600">סיבה:</span>
                  <span className="text-sand-800">{reason}</span>
                </div>
                <div className="pt-2.5 border-t border-sand-200 flex justify-between items-start gap-4">
                  <span className="text-sand-600 shrink-0">הסדרה כספית:</span>
                  <span className="font-bold text-brand-900 text-left tabular-nums">
                    {settlementPreview.openDebtAgorot > 0
                      ? `חוב בסך ${formatAgorot(settlementPreview.openDebtAgorot)} נשאר על שם הבעלים היוצא`
                      : settlementPreview.creditAgorot > 0 &&
                          creditAction === 'TRANSFER_TO_REMAINING_APARTMENT'
                        ? `זכות בסך ${formatAgorot(settlementPreview.creditAgorot)} מועברת לדירה הנותרת של הבעלים`
                        : settlementPreview.creditAgorot > 0 && creditAction === 'REFUND'
                          ? `זכות בסך ${formatAgorot(settlementPreview.creditAgorot)} נרשמת כהחזר בהעברה בנקאית + הוצאת בניין`
                          : 'מאזן מאוזן (₪0.00)'}
                  </span>
                </div>
              </div>

              <div className="pt-4 flex justify-between gap-2 border-t border-sand-100">
                <Button variant="secondary" onClick={() => setStep(4)}>
                  חזרה
                </Button>
                <Button variant="primary" isLoading={isSubmitting} onClick={handleExecuteChange}>
                  אישור וביצוע העברת בעלות
                </Button>
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
};
