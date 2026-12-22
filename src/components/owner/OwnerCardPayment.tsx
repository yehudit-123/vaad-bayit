import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, Clock, CreditCard, XCircle } from 'lucide-react';
import { authApiFetch } from '../../utils/apiClient';
import { formatAgorot, parseToAgorot } from '../../utils/money';
import { cardBreakdownText, computeCardCharge, type CardCharge } from '../../domain/cardFees';
import { Button } from '../common/Button';
import { ErrorState } from '../common/ErrorState';
import { LoadingSkeleton } from '../common/LoadingSkeleton';
import { plainHebrewError } from '../../utils/errorMessages';

/**
 * Owner card payment (SPEC A5, Stage 10): choose an amount (close the debt / one month / custom),
 * see net + fee = total, continue to the provider's hosted page; the provider sends the owner
 * back to the result page. Multi-apartment owners pay at the account level. The server
 * recomputes every amount; the browser only displays them.
 */
export interface CardPaymentOptions {
  enabled: boolean;
  providerLabel?: string;
  testProvider?: boolean;
  feeRateBasisPoints?: number;
  feeRatePercent?: string;
  fixedFeeAgorot?: number;
  minNetAgorot?: number;
  maxNetAgorot?: number;
  maxPrepaidMonths?: number;
  prepaidCreditAgorot?: number;
  debtAgorot?: number;
  oneMonthAgorot?: number;
  quotes?: { FULL_DEBT: CardCharge | null; ONE_MONTH: CardCharge | null };
}

type Mode = 'FULL_DEBT' | 'ONE_MONTH' | 'CUSTOM';

export function fetchCardPaymentOptions(ownerAccountId?: string): Promise<CardPaymentOptions> {
  return authApiFetch<CardPaymentOptions>(
    ownerAccountId ? `/api/owner/payments/options?ownerAccountId=${encodeURIComponent(ownerAccountId)}` : '/api/owner/payments/options'
  );
}

function Breakdown({ charge, paid = false }: { charge: CardCharge; paid?: boolean }) {
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-base">
        <dt className="text-sand-700">דמי ועד</dt><dd className="tabular-nums text-left" dir="ltr">{formatAgorot(charge.netAgorot)}</dd>
        <dt className="text-sand-700">עמלת סליקה</dt><dd className="tabular-nums text-left" dir="ltr">{formatAgorot(charge.feeAgorot)}</dd>
        <dt className="font-bold text-sand-900 border-t border-sand-200 pt-1">{paid ? 'סה״כ שולם בכרטיס' : 'סה״כ לתשלום בכרטיס'}</dt>
        <dd className="tabular-nums font-bold text-left border-t border-sand-200 pt-1" dir="ltr">{formatAgorot(charge.grossAgorot)}</dd>
      </dl>
      <p className="text-sm text-sand-700">{cardBreakdownText(charge, formatAgorot)}</p>
    </div>
  );
}

export const OwnerCardPaymentScreen: React.FC<{ ownerAccountId?: string; onBack: () => void }> = ({ ownerAccountId, onBack }) => {
  const [options, setOptions] = useState<CardPaymentOptions | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('FULL_DEBT');
  const [custom, setCustom] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoadError(null);
    fetchCardPaymentOptions(ownerAccountId)
      .then((o) => {
        setOptions(o);
        if (!o.quotes?.FULL_DEBT) setMode(o.quotes?.ONE_MONTH ? 'ONE_MONTH' : 'CUSTOM');
      })
      .catch((e) => setLoadError(plainHebrewError(e, 'הפעולה לא הושלמה. נסו שוב בעוד רגע.')));
  };
  useEffect(load, [ownerAccountId]);

  if (loadError) return <ErrorState message={loadError} onRetry={load} />;
  if (!options) return <LoadingSkeleton type="card" rows={4} />;

  const back = (
    <button type="button" onClick={onBack} className="inline-flex items-center gap-1 min-h-[44px] text-brand-800 font-semibold">
      <ArrowRight className="w-4 h-4" /> חזרה
    </button>
  );
  if (!options.enabled) {
    return (
      <div className="max-w-xl mx-auto space-y-4" dir="rtl">
        {back}
        <p className="rounded-2xl border border-sand-200 bg-white p-5 text-sand-700">התשלום המקוון אינו פעיל כרגע. ניתן לשלם בהעברה בנקאית או בהוראת קבע.</p>
      </div>
    );
  }

  const minNet = options.minNetAgorot || 100;
  const maxNet = options.maxNetAgorot || 0;
  const canPayCustom = maxNet >= minNet;
  const customAgorot = parseToAgorot(custom);
  const customValid = canPayCustom && custom.trim() !== '' && customAgorot >= minNet && customAgorot <= maxNet;
  let charge: CardCharge | null = null;
  if (mode === 'FULL_DEBT') charge = options.quotes?.FULL_DEBT || null;
  else if (mode === 'ONE_MONTH') charge = options.quotes?.ONE_MONTH || null;
  else if (customValid) charge = computeCardCharge(customAgorot, { feeRateBasisPoints: options.feeRateBasisPoints || 0, fixedFeeAgorot: options.fixedFeeAgorot || 0 });

  const pay = async () => {
    if (!charge) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await authApiFetch<{ redirectUrl: string }>('/api/owner/payments/intents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerAccountId, mode, amountAgorot: mode === 'CUSTOM' ? customAgorot : undefined })
      });
      window.location.assign(res.redirectUrl);
    } catch (e: any) {
      setError(plainHebrewError(e, 'הפעולה לא הושלמה. נסו שוב בעוד רגע.'));
      setSubmitting(false);
    }
  };

  const choice = (value: Mode, label: string, detail: string, disabled: boolean) => (
    <label className={`flex items-start gap-3 rounded-2xl border p-4 min-h-[56px] ${mode === value ? 'border-brand-600 bg-brand-50' : 'border-sand-200 bg-white'} ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
      <input type="radio" name="pay-mode" className="w-5 h-5 mt-0.5" checked={mode === value} disabled={disabled} onChange={() => setMode(value)} />
      <span><span className="block font-bold text-sand-900">{label}</span><span className="block text-sm text-sand-600">{detail}</span></span>
    </label>
  );

  return (
    <div className="max-w-xl mx-auto space-y-4" dir="rtl">
      {back}
      <h1 className="text-2xl font-black text-sand-900 flex items-center gap-2"><CreditCard className="w-6 h-6 text-brand-700" />תשלום בכרטיס אשראי</h1>
      {options.testProvider && (
        <p className="rounded-xl border border-warning-300 bg-warning-50 p-3 text-sm text-warning-900 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />סביבת בדיקה: לא יתבצע חיוב אמיתי.
        </p>
      )}
      <fieldset className="space-y-2">
        <legend className="font-semibold text-sand-800 mb-2">כמה לשלם?</legend>
        {choice('FULL_DEBT', 'סגירת כל החוב', options.debtAgorot ? formatAgorot(options.debtAgorot) : 'אין חוב פתוח', !options.quotes?.FULL_DEBT)}
        {choice('ONE_MONTH', 'חודש אחד', options.oneMonthAgorot ? formatAgorot(options.oneMonthAgorot) : 'לא זמין', !options.quotes?.ONE_MONTH)}
        {choice('CUSTOM', 'סכום אחר', canPayCustom ? `עד ${formatAgorot(maxNet)}` : 'לא זמין', !canPayCustom)}
      </fieldset>
      <p className="rounded-xl border border-sand-200 bg-sand-50 p-3 text-sm text-sand-700" role="note">
        {canPayCustom
          ? `אפשר לשלם את החוב ועד ${options.maxPrepaidMonths || 12} חודשים מראש. הסכום המרבי לתשלום כעת: ${formatAgorot(maxNet)}.`
          : `החשבון כבר משולם ${options.maxPrepaidMonths || 12} חודשים מראש, וזה המקסימום שמותר לשלם מראש.`}
      </p>
      {mode === 'CUSTOM' && (
        <label className="block space-y-1">
          <span className="font-semibold text-sand-800">סכום לוועד (₪)</span>
          <input className="block w-full min-h-[48px] rounded-xl border border-sand-300 px-3 text-lg" inputMode="decimal" dir="ltr" value={custom} onChange={(e) => setCustom(e.target.value)} aria-invalid={custom !== '' && !customValid} />
          {custom !== '' && !customValid && <span className="text-sm text-danger-800">יש להזין סכום בין {formatAgorot(minNet)} ל-{formatAgorot(maxNet)}.</span>}
        </label>
      )}
      {charge && (
        <div className="rounded-2xl border border-sand-200 bg-white p-4 space-y-2">
          <Breakdown charge={charge} />
          <p className="text-xs text-sand-600">העמלה מכסה את עמלת הסליקה ({options.feeRatePercent}%{options.fixedFeeAgorot ? ` + ${formatAgorot(options.fixedFeeAgorot)}` : ''}), כך שהוועד מקבל את הסכום המלא.</p>
        </div>
      )}
      {error && <p className="text-sm text-danger-800" role="alert">{error}</p>}
      <Button variant="primary" className="w-full min-h-[52px] text-lg" isLoading={submitting} disabled={!charge} onClick={pay}>
        {charge ? `המשך לתשלום ${formatAgorot(charge.grossAgorot)}` : 'בחרו סכום'}
      </Button>
      <p className="text-xs text-sand-500">התשלום מתבצע בדף המאובטח של {options.providerLabel}. פרטי הכרטיס אינם נשמרים ואינם עוברים במערכת הוועד.</p>
    </div>
  );
};

interface IntentStatus {
  id: string;
  status: 'CREATED' | 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'AMOUNT_MISMATCH';
  netAgorot: number;
  feeAgorot: number;
  grossAgorot: number;
  failureReason: string | null;
  receiptNumber: string | null;
}

export const OwnerPaymentResultScreen: React.FC<{ intentId: string; onDone: () => void; onSucceeded: () => void }> = ({ intentId, onDone, onSucceeded }) => {
  const [intent, setIntent] = useState<IntentStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let attempts = 0;
    const poll = async () => {
      try {
        const res = await authApiFetch<{ intent: IntentStatus }>(`/api/owner/payments/intents/${encodeURIComponent(intentId)}`);
        if (cancelled) return;
        setIntent(res.intent);
        if (res.intent.status === 'SUCCEEDED') onSucceeded();
        // The provider's confirmation may arrive a little after the payer returns.
        if ((res.intent.status === 'PENDING' || res.intent.status === 'CREATED') && ++attempts < 15) setTimeout(poll, 2000);
      } catch (e: any) {
        if (!cancelled) setError(plainHebrewError(e, 'הפעולה לא הושלמה. נסו שוב בעוד רגע.'));
      }
    };
    void poll();
    return () => { cancelled = true; };
  }, [intentId]);

  if (error) return <ErrorState message={error} />;
  if (!intent) return <LoadingSkeleton type="card" rows={3} />;
  const view = {
    SUCCEEDED: { icon: <CheckCircle2 className="w-8 h-8 text-success-700" />, title: 'התשלום התקבל, תודה!', text: intent.receiptNumber ? `הופקה קבלה מס׳ ${intent.receiptNumber}. היא זמינה באזור התשלומים.` : 'הקבלה תופק בדקות הקרובות ותישלח אליכם.' },
    FAILED: { icon: <XCircle className="w-8 h-8 text-danger-700" />, title: 'התשלום לא בוצע', text: intent.failureReason || 'הכרטיס לא חויב. ניתן לנסות שוב.' },
    AMOUNT_MISMATCH: { icon: <AlertTriangle className="w-8 h-8 text-warning-700" />, title: 'התשלום בבדיקה', text: 'הסכום שאושר אצל ספק הסליקה אינו תואם. הוועד יבדוק ויחזור אליכם.' },
    PENDING: { icon: <Clock className="w-8 h-8 text-sand-600" />, title: 'ממתינים לאישור התשלום', text: 'האישור מספק הסליקה עדיין לא התקבל. אם חויבתם, התשלום יירשם אוטומטית עם קבלת האישור.' },
    CREATED: { icon: <Clock className="w-8 h-8 text-sand-600" />, title: 'התשלום לא הושלם', text: 'לא התקבל אישור תשלום.' }
  }[intent.status];

  return (
    <div className="max-w-xl mx-auto space-y-4" dir="rtl">
      <div className="rounded-2xl border border-sand-200 bg-white p-6 space-y-3 text-center">
        <div className="flex justify-center">{view.icon}</div>
        <h1 className="text-2xl font-black text-sand-900">{view.title}</h1>
        <p className="text-sand-700">{view.text}</p>
        <div className="text-right"><Breakdown charge={intent} paid={intent.status === 'SUCCEEDED'} /></div>
      </div>
      <Button variant="primary" className="w-full min-h-[52px]" onClick={onDone}>חזרה לדף הבית</Button>
    </div>
  );
};
