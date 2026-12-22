import React, { useState } from 'react';
import { KeyRound, ShieldCheck, Copy, Check, AlertTriangle, LifeBuoy, LogOut } from 'lucide-react';
import { Button } from '../common/Button';
import { Input } from '../common/Input';
import { useAuth } from '../../context/AuthContext';
import { apiErrorMessage, plainHebrewError } from '../../utils/errorMessages';

interface EnrollmentData {
  qrDataUrl: string;
  manualKey: string;
  recoveryCodes: string[];
}

/** POSTs JSON with an 8-second timeout; returns the status and parsed body. */
async function postJson(url: string, body: Record<string, unknown>): Promise<{ status: number; data: any }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    let data: any = null;
    try {
      data = await resp.json();
    } catch {
      data = null;
    }
    return { status: resp.status, data };
  } finally {
    clearTimeout(timeoutId);
  }
}

const TIMEOUT_MESSAGE = 'זמן ההמתנה לשרת פג (8 שניות). אנא בדקו את החיבור לרשת.';

/**
 * Admin second factor (SPEC A8). An admin who never enrolled sees only the enrollment (QR code,
 * manual key and one-time recovery codes, shown once); an enrolled admin sees only the code prompt.
 * Every check happens on the server; nothing secret is kept in the browser.
 */
export const Admin2FAScreen: React.FC = () => {
  const { adminProfile, setTotpVerified, signOut, currentUser, refreshUserData } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);

  // Enrollment state comes from the server (bootstrap-admin -> adminProfile.totpEnabled).
  const isEnrolled = !!adminProfile?.totpEnabled;
  const [enrollmentData, setEnrollmentData] = useState<EnrollmentData | null>(null);
  const [copiedCodes, setCopiedCodes] = useState(false);
  const [savedCodesConfirmed, setSavedCodesConfirmed] = useState(false);
  const [showManualKey, setShowManualKey] = useState(false);

  const startEnrollment = async () => {
    if (!currentUser?.uid) return;
    setIsLoading(true);
    setError('');
    try {
      const { status, data } = await postJson('/api/auth/enroll-totp', {});
      if (status === 409) {
        // Already enrolled (e.g. in another tab): show the code prompt.
        await refreshUserData();
        return;
      }
      if (status !== 200 || !data?.qrDataUrl) {
        setError(apiErrorMessage(status, data));
        return;
      }
      setEnrollmentData({ qrDataUrl: data.qrDataUrl, manualKey: data.manualKey, recoveryCodes: data.recoveryCodes || [] });
    } catch (err: any) {
      setError(err.name === 'AbortError' ? TIMEOUT_MESSAGE : plainHebrewError(err, 'שגיאה ביצירת הגדרות אימות דו-שלבי. נסו שוב.'));
    } finally {
      setIsLoading(false);
    }
  };

  const submitCode = async (token: string, afterSuccess: () => Promise<void> | void) => {
    setIsLoading(true);
    try {
      const { status, data } = await postJson('/api/auth/verify-totp', { token });
      if (status === 200 && data?.valid) {
        await afterSuccess();
        setTotpVerified(true);
        return;
      }
      setError(status === 200 ? data?.error || 'קוד שגוי או שפג תוקפו. נסו שוב.' : apiErrorMessage(status, data));
    } catch (err: any) {
      setError(err.name === 'AbortError' ? TIMEOUT_MESSAGE : plainHebrewError(err, 'שגיאה באימות הקוד מול השרת. נסו שוב.'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleEnrollmentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser?.uid || !enrollmentData) return;
    setError('');
    if (!savedCodesConfirmed) {
      setError('חובה לאשר ששמרתם את קודי השחזור החד-פעמיים במקום בטוח');
      return;
    }
    const cleanCode = code.trim().replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      setError('יש להזין קוד אימות בן 6 ספרות לבדיקה והפעלה');
      return;
    }
    await submitCode(cleanCode, async () => {
      setEnrollmentData(null); // the secret and the codes are never shown again
      await refreshUserData();
    });
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser?.uid) return;
    setError('');
    const cleanToken = code.trim().toUpperCase();
    if (!cleanToken) {
      setError(useRecoveryCode ? 'יש להזין קוד שחזור' : 'יש להזין קוד אימות בן 6 ספרות');
      return;
    }
    await submitCode(cleanToken, () => undefined);
  };

  return (
    <div className="min-h-screen bg-sand-50 flex flex-col justify-center items-center p-4" dir="rtl">
      <div className="max-w-md w-full bg-white rounded-3xl shadow-xl border border-sand-200 p-8 text-right space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="w-16 h-16 bg-brand-100 text-brand-800 rounded-2xl flex items-center justify-center mb-3 shadow-inner">
            <ShieldCheck className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-bold text-sand-900">
            {isEnrolled ? 'אימות דו-שלבי למנהל (TOTP)' : 'הגדרת אימות דו-שלבי ראשונית'}
          </h2>
          <p className="text-sm text-sand-500 mt-1">
            {isEnrolled
              ? 'הזינו את הקוד מאפליקציית האימות שלכם (Authenticator)'
              : 'לניהול ועד הבית נדרשת הגדרה חד-פעמית של אפליקציית אימות לאבטחת ניהול הכספים'}
          </p>
        </div>

        {error && (
          <div role="alert" className="p-4 bg-danger-50 border border-danger-200 text-danger-800 text-sm rounded-xl flex flex-col gap-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-danger-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => signOut()}
              className="text-xs text-danger-700 hover:text-danger-900 font-bold underline self-start cursor-pointer mt-1"
            >
              התנתק ונסה שוב
            </button>
          </div>
        )}

        {!isEnrolled ? (
          !enrollmentData ? (
            <div className="space-y-4 text-center">
              <p className="text-sm text-sand-600 leading-relaxed">
                בתהליך זה תסרקו קוד QR באפליקציית אימות (למשל Google Authenticator) ותקבלו 8 קודי שחזור
                חד-פעמיים למקרה של אובדן המכשיר.
              </p>
              <Button
                variant="primary"
                size="lg"
                onClick={startEnrollment}
                isLoading={isLoading}
                className="w-full bg-brand-700 hover:bg-brand-800"
              >
                התחלת הגדרת אפליקציית האימות
              </Button>
            </div>
          ) : (
            <form onSubmit={handleEnrollmentSubmit} className="space-y-5" data-testid="totp-enrollment">
              {/* QR code: shown once, during enrollment only */}
              <div className="p-4 bg-brand-50 rounded-2xl border border-brand-200 space-y-3 text-center">
                <div className="text-sm text-brand-900 font-bold">1. סרקו את הקוד באפליקציית האימות</div>
                <img
                  src={enrollmentData.qrDataUrl}
                  alt="קוד QR להגדרת אפליקציית האימות"
                  width={200}
                  height={200}
                  className="mx-auto rounded-lg border border-brand-200 bg-white p-1"
                />
                <button
                  type="button"
                  onClick={() => setShowManualKey((v) => !v)}
                  className="min-h-[44px] text-xs text-brand-800 font-semibold underline cursor-pointer"
                >
                  {showManualKey ? 'הסתרת המפתח' : 'לא ניתן לסרוק? הצגת מפתח להקלדה ידנית'}
                </button>
                {showManualKey && (
                  <div dir="ltr" className="font-mono bg-white p-2.5 rounded-lg border border-brand-200 text-sm font-semibold text-sand-800 break-all select-all">
                    {enrollmentData.manualKey}
                  </div>
                )}
                <p className="text-xs text-brand-800">המפתח נשמר מוצפן בשרת ולא יוצג שוב.</p>
              </div>

              {/* One-time recovery codes: shown once, stored on the server only as hashes */}
              <div className="p-4 bg-accent-50 rounded-2xl border border-accent-200 space-y-2 text-xs">
                <div className="flex items-center justify-between text-accent-900 font-bold text-sm">
                  <span className="flex items-center gap-1">
                    <LifeBuoy className="w-4 h-4 text-accent-700" />
                    <span>2. שמרו את קודי השחזור החד-פעמיים</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(enrollmentData.recoveryCodes.join('\n'));
                      setCopiedCodes(true);
                      setTimeout(() => setCopiedCodes(false), 2000);
                    }}
                    className="min-h-[44px] flex items-center gap-1 text-accent-800 hover:underline cursor-pointer"
                  >
                    {copiedCodes ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedCodes ? 'הועתקו!' : 'העתק הכל'}</span>
                  </button>
                </div>
                <div
                  dir="ltr"
                  data-testid="recovery-codes"
                  className="grid grid-cols-2 gap-1.5 font-mono bg-white p-2.5 rounded-lg border border-accent-200 text-center font-bold text-sand-800 text-sm"
                >
                  {enrollmentData.recoveryCodes.map((rc) => (
                    <div key={rc}>{rc}</div>
                  ))}
                </div>
                <p className="text-accent-950">כל קוד מאפשר כניסה אחת אם הטלפון יאבד. הקודים לא יוצגו שוב.</p>
                <div className="flex items-start gap-2 pt-1">
                  <input
                    type="checkbox"
                    id="confirmSavedCodes"
                    checked={savedCodesConfirmed}
                    onChange={(e) => setSavedCodesConfirmed(e.target.checked)}
                    className="mt-0.5 w-5 h-5 rounded text-brand-600 cursor-pointer"
                  />
                  <label htmlFor="confirmSavedCodes" className="text-sm text-accent-950 font-semibold cursor-pointer">
                    שמרתי את קודי השחזור במקום בטוח
                  </label>
                </div>
              </div>

              <Input
                label="3. הזינו את הקוד שמופיע באפליקציה"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="000000"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="text-center text-3xl font-mono tracking-widest font-bold"
              />

              <Button
                type="submit"
                variant="primary"
                size="lg"
                isLoading={isLoading}
                className="w-full bg-brand-700 hover:bg-brand-800"
              >
                אימות והפעלת אימות דו-שלבי
              </Button>
            </form>
          )
        ) : (
          /* Regular verification: no secret, QR code or recovery codes are ever shown here */
          <form onSubmit={handleVerify} className="space-y-5" data-testid="totp-prompt">
            {!useRecoveryCode ? (
              <Input
                label="קוד אימות (6 ספרות)"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={6}
                placeholder="000000"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                autoFocus
                className="text-center text-3xl font-mono tracking-widest font-bold"
                icon={<KeyRound className="w-5 h-5" />}
              />
            ) : (
              <div className="space-y-2">
                <Input
                  label="קוד שחזור חד-פעמי"
                  type="text"
                  placeholder="XXXXX-XXXXX"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  autoFocus
                  className="text-center text-xl font-mono tracking-wider font-bold"
                  icon={<LifeBuoy className="w-5 h-5 text-accent-600" />}
                />
                <p className="text-xs text-sand-500">כל קוד שחזור ניתן לשימוש פעם אחת בלבד.</p>
              </div>
            )}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              isLoading={isLoading}
              className="w-full bg-brand-700 hover:bg-brand-800 border-brand-800"
            >
              {useRecoveryCode ? 'כניסה באמצעות קוד שחזור' : 'אימות וכניסה לניהול'}
            </Button>

            <div className="pt-3 border-t border-sand-100 flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => {
                  setUseRecoveryCode(!useRecoveryCode);
                  setCode('');
                  setError('');
                }}
                className="min-h-[44px] text-sand-600 hover:text-brand-700 font-semibold cursor-pointer underline"
              >
                {useRecoveryCode ? 'חזרה לקוד מאפליקציית האימות' : 'אין גישה למכשיר? כניסה בקוד שחזור'}
              </button>

              <button
                type="button"
                onClick={() => signOut()}
                className="min-h-[44px] text-sand-500 hover:text-danger-600 cursor-pointer flex items-center gap-1 font-semibold"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>התנתק ונסה שוב</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
