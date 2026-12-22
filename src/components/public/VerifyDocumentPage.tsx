import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  XCircle,
  HelpCircle,
  Loader2,
  Lock,
  AlertTriangle
} from 'lucide-react';
import type { PublicVerificationResponse } from '../../types';
import { formatAgorot } from '../../utils/money';
import { BrandLogo } from '../common/BrandLogo';

interface VerifyDocumentPageProps {
  token: string;
}

function formatDateDisplay(iso?: string): string {
  if (!iso) return '—';
  const clean = iso.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return clean;
}

export const VerifyDocumentPage: React.FC<VerifyDocumentPageProps> = ({ token }) => {
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<PublicVerificationResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg(null);

    fetch(`/api/public/verify/${encodeURIComponent(token)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' }
    })
      .then(async (resp) => {
        const data = await resp.json().catch(() => null);
        if (!active) return;
        if (resp.status === 429) {
          setErrorMsg(
            data?.message || 'בוצעו יותר מדי בקשות אימות בזמן קצר. יש להמתין דקה ולנסות שוב.'
          );
          return;
        }
        if (!resp.ok || !data) {
          setErrorMsg(data?.message || 'לא ניתן להשלים את אימות המסמך כרגע.');
          return;
        }
        setResult(data as PublicVerificationResponse);
      })
      .catch(() => {
        if (active) setErrorMsg('שגיאת תקשורת מול שרת האימות. נסו לרענן את הדף.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const status = result?.status || 'NOT_FOUND';

  return (
    <div
      className="min-h-screen bg-sand-50 flex flex-col items-center justify-center p-4 sm:p-6 font-sans"
      dir="rtl"
    >
      <div className="w-full max-w-lg bg-white rounded-3xl shadow-xl border border-sand-200/80 overflow-hidden">
        {/* Official Building Header (Arched Motif) */}
        <div className="bg-gradient-to-l from-brand-900 to-brand-800 text-white px-6 py-6 text-center space-y-2">
          <BrandLogo size={56} className="mx-auto ring-1 ring-white/30 rounded-[14px]" />
          <h1 className="font-heading text-xl font-extrabold tracking-tight">
            ועד הבית
          </h1>
          <p className="text-xs text-brand-100/90">
            מערכת אימות מקוונת למסמכים רשמיים (קבלות, אישורי היעדר חובות ומסמכי מצב חובות)
          </p>
        </div>

        {/* Body */}
        <div className="p-6 sm:p-8 space-y-6">
          {loading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-3 text-sand-600">
              <Loader2 className="w-9 h-9 animate-spin text-brand-700" />
              <p className="text-sm font-bold">מאמת חתימה דיגיטלית ומספר מסמך...</p>
            </div>
          ) : errorMsg ? (
            <div className="p-5 rounded-2xl bg-warning-50 border border-warning-300 text-warning-950 text-center space-y-2">
              <AlertTriangle className="w-8 h-8 text-warning-600 mx-auto" />
              <p className="font-heading font-bold text-base">לא ניתן לאמת כרגע</p>
              <p className="text-sm text-warning-900">{errorMsg}</p>
            </div>
          ) : (
            <>
              {/* Status Hero Banner */}
              {status === 'VALID' && (
                <div className="p-5 rounded-2xl bg-success-50 border-2 border-success-300 text-center space-y-2">
                  <div className="w-12 h-12 rounded-full bg-success-600 text-white flex items-center justify-center mx-auto shadow-sm">
                    <ShieldCheck className="w-7 h-7" />
                  </div>
                  <div className="font-heading text-2xl font-black text-success-950">
                    מסמך תקף ומאומת
                  </div>
                  <p className="text-xs text-success-800">
                    מסמך זה הופק רשמית במערכת ועד הבית וחתימתו הקריפטוגרפית נמצאה תקינה.
                  </p>
                  {result?.documentType === 'DEBT_STATEMENT' && (
                    <p className="text-xs font-bold text-danger-800" data-testid="verify-debt-note">
                      שימו לב: זהו מסמך מצב חובות. נכון לתאריך המסמך קיימים חובות פתוחים לוועד הבית, והוא אינו אישור היעדר חובות.
                    </p>
                  )}
                </div>
              )}

              {status === 'CANCELLED' && (
                <div className="p-5 rounded-2xl bg-danger-50 border-2 border-danger-300 text-center space-y-2">
                  <div className="w-12 h-12 rounded-full bg-danger-600 text-white flex items-center justify-center mx-auto shadow-sm">
                    <XCircle className="w-7 h-7" />
                  </div>
                  <div className="font-heading text-2xl font-black text-danger-950">
                    מסמך מבוטל
                  </div>
                  <p className="text-xs text-danger-800">
                    התשלום המשויך למסמך זה בוטל במערכת ולכן הקבלה אינה בתוקף עוד.
                  </p>
                </div>
              )}

              {status === 'NOT_FOUND' && (
                <div className="p-5 rounded-2xl bg-sand-100 border-2 border-sand-300 text-center space-y-2">
                  <div className="w-12 h-12 rounded-full bg-brand-600 text-white flex items-center justify-center mx-auto shadow-sm">
                    <HelpCircle className="w-7 h-7" />
                  </div>
                  <div className="font-heading text-2xl font-black text-sand-900">
                    מסמך לא נמצא
                  </div>
                  <p className="text-xs text-sand-600">
                    קוד האימות שגוי, אינו חתום כדין, או שאינו תואם לאף מסמך רשמי במערכת.
                  </p>
                </div>
              )}

              {/* Verified Non-PII Details */}
              {status !== 'NOT_FOUND' && result && (
                <div className="bg-sand-50 rounded-2xl border border-sand-200 divide-y divide-sand-200/80 text-sm">
                  <div className="px-4 py-3 flex items-center justify-between gap-2">
                    <span className="text-sand-500 font-semibold">סוג מסמך</span>
                    <span className="font-bold text-sand-900">
                      {result.documentTypeLabel ||
                        (result.documentType === 'NO_DEBT_CERTIFICATE'
                          ? 'אישור היעדר חובות'
                          : result.documentType === 'DEBT_STATEMENT'
                          ? 'מסמך מצב חובות'
                          : 'קבלה')}
                    </span>
                  </div>

                  <div className="px-4 py-3 flex items-center justify-between gap-2">
                    <span className="text-sand-500 font-semibold">מספר מסמך</span>
                    <span className="font-heading font-extrabold text-sand-900" dir="ltr">
                      {result.documentNumber || '—'}
                    </span>
                  </div>

                  {typeof result.amountAgorot === 'number' && (
                    <div className="px-4 py-3 flex items-center justify-between gap-2">
                      <span className="text-sand-500 font-semibold">
                        {result.documentType === 'NO_DEBT_CERTIFICATE'
                          ? 'יתרה בחשבון לתאריך האישור'
                          : result.documentType === 'DEBT_STATEMENT'
                          ? 'חוב פתוח לתאריך המסמך'
                          : 'סכום'}
                      </span>
                      <span className="font-heading font-extrabold text-brand-900 text-base">
                        {formatAgorot(result.amountAgorot)}
                      </span>
                    </div>
                  )}

                  <div className="px-4 py-3 flex items-center justify-between gap-2">
                    <span className="text-sand-500 font-semibold">
                      {result.documentType === 'NO_DEBT_CERTIFICATE' || result.documentType === 'DEBT_STATEMENT'
                        ? 'תאריך הפקה'
                        : 'תאריך תשלום'}
                    </span>
                    <span className="font-heading font-bold text-sand-900" dir="ltr">
                      {formatDateDisplay(result.date)}
                    </span>
                  </div>

                  {result.asOfDate && (
                    <div className="px-4 py-3 flex items-center justify-between gap-2">
                      <span className="text-sand-500 font-semibold">נכון לתאריך</span>
                      <span className="font-heading font-bold text-sand-900" dir="ltr">
                        {formatDateDisplay(result.asOfDate)}
                      </span>
                    </div>
                  )}

                  {status === 'CANCELLED' && result.cancelledAt && (
                    <div className="px-4 py-3 flex items-center justify-between gap-2 bg-danger-50/50">
                      <span className="text-danger-700 font-semibold">תאריך ביטול</span>
                      <span className="font-heading font-bold text-danger-900" dir="ltr">
                        {formatDateDisplay(result.cancelledAt)}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* Privacy & Security Notice */}
          <div className="pt-3 border-t border-sand-100 flex items-start gap-2.5 text-[12px] text-sand-500 leading-relaxed">
            <Lock className="w-4 h-4 text-brand-700 shrink-0 mt-0.5" />
            <span>
              מטעמי שמירה על פרטיות הדיירים, עמוד אימות ציבורי זה מציג אך ורק את תוקף המסמך, סוגו, מספרו, הסכום והתאריך — ללא שמות, טלפונים, כתובות דוא״ל או מספרי דירה.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
