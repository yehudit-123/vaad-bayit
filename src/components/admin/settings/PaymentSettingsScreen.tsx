import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, CreditCard } from 'lucide-react';
import { authApiFetch } from '../../../utils/apiClient';
import { agorotToInputString, formatAgorot, parseToAgorot } from '../../../utils/money';
import { computeCardCharge, percentToBasisPoints } from '../../../domain/cardFees';
import { Card } from '../../common/Card';
import { Button } from '../../common/Button';
import { ErrorState } from '../../common/ErrorState';
import { LoadingSkeleton } from '../../common/LoadingSkeleton';
import { plainHebrewError } from '../../../utils/errorMessages';

/**
 * Online card payment settings (SPEC A5, Stage 10). Admin only (server-side TOTP session).
 * The owner's Pay button stays disabled while online payment is off or no provider is usable.
 */
interface SettingsResponse {
  settings: { enabled: boolean; provider: string | null; feeRatePercent: string; fixedFeeAgorot: number; updatedAt?: string; updatedBy?: string };
  active: boolean;
  providers: Array<{ id: string; label: string; testOnly: boolean }>;
}

const inputClass = 'block w-full min-h-[44px] rounded-xl border border-sand-300 px-3 bg-white';

export const PaymentSettingsScreen: React.FC = () => {
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState('');
  const [feeRatePercent, setFeeRatePercent] = useState('0');
  const [fixedFee, setFixedFee] = useState('0.00');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = async () => {
    setLoadError(null);
    try {
      const res = await authApiFetch<SettingsResponse>('/api/admin/payments/settings');
      setData(res);
      setEnabled(res.settings.enabled);
      setProvider(res.settings.provider || '');
      setFeeRatePercent(res.settings.feeRatePercent || '0');
      setFixedFee(agorotToInputString(res.settings.fixedFeeAgorot || 0));
    } catch (e: any) {
      setLoadError(plainHebrewError(e, 'הפעולה לא הושלמה. נסו שוב בעוד רגע.'));
    }
  };

  useEffect(() => { void load(); }, []);

  const bp = percentToBasisPoints(feeRatePercent);
  const fixedFeeAgorot = parseToAgorot(fixedFee);
  const example = bp !== null && fixedFeeAgorot >= 0 ? (() => {
    try { return computeCardCharge(14000, { feeRateBasisPoints: bp, fixedFeeAgorot }); } catch { return null; }
  })() : null;

  const save = async () => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await authApiFetch('/api/admin/payments/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, provider: provider || null, feeRatePercent, fixedFeeAgorot })
      });
      setMessage('ההגדרות נשמרו.');
      await load();
    } catch (e: any) {
      setError(plainHebrewError(e, 'הפעולה לא הושלמה. נסו שוב בעוד רגע.'));
    } finally {
      setSaving(false);
    }
  };

  if (loadError) return <ErrorState message={loadError} onRetry={load} />;
  if (!data) return <LoadingSkeleton type="card" rows={4} />;
  const selected = data.providers.find((p) => p.id === provider);

  return (
    <div className="space-y-5 max-w-2xl" dir="rtl">
      <Card title="תשלום מקוון בכרטיס אשראי" subtitle="הבעלים משלמים בדף התשלום של ספק הסליקה. פרטי הכרטיס אינם עוברים במערכת." padding="md">
        <div className="space-y-4">
          <div className={`rounded-xl border p-3 text-sm flex items-start gap-2 ${data.active ? 'border-success-200 bg-success-50 text-success-900' : 'border-sand-200 bg-sand-50 text-sand-700'}`} role="status">
            {data.active ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" /> : <CreditCard className="w-4 h-4 mt-0.5 shrink-0" />}
            <span>{data.active ? 'התשלום המקוון פעיל. כפתור התשלום זמין לבעלים.' : 'התשלום המקוון כבוי. כפתור התשלום אצל הבעלים מושבת.'}</span>
          </div>

          <label className="flex items-center gap-3 min-h-[44px] cursor-pointer">
            <input type="checkbox" className="w-5 h-5" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            <span className="font-semibold text-sand-900">הפעלת תשלום מקוון</span>
          </label>

          <label className="block text-sm font-semibold text-sand-800 space-y-1">
            <span>ספק סליקה</span>
            <select className={inputClass} value={provider} onChange={(e) => setProvider(e.target.value)}>
              <option value="">לא נבחר</option>
              {data.providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          {selected?.testOnly && (
            <p className="text-sm text-warning-900 bg-warning-50 border border-warning-200 rounded-xl p-3 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              ספק בדיקה: מיועד לבדיקות בסביבת הפיתוח בלבד, ואינו פועל בסביבת הייצור גם אם נבחר.
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-sm font-semibold text-sand-800 space-y-1">
              <span>עמלת סליקה (אחוז)</span>
              <input className={inputClass} inputMode="decimal" dir="ltr" value={feeRatePercent} onChange={(e) => setFeeRatePercent(e.target.value)} aria-invalid={bp === null} />
            </label>
            <label className="block text-sm font-semibold text-sand-800 space-y-1">
              <span>עמלה קבועה לעסקה (₪)</span>
              <input className={inputClass} inputMode="decimal" dir="ltr" value={fixedFee} onChange={(e) => setFixedFee(e.target.value)} />
            </label>
          </div>
          {bp === null && <p className="text-sm text-danger-800">שיעור העמלה חייב להיות אחוז בין 0 ל-19.99.</p>}
          {example && (
            <p className="text-sm text-sand-700">
              דוגמה: כדי שהוועד יקבל {formatAgorot(example.netAgorot)}, הבעלים ישלם {formatAgorot(example.grossAgorot)} (עמלה {formatAgorot(example.feeAgorot)}).
            </p>
          )}

          {error && <p className="text-sm text-danger-800" role="alert">{error}</p>}
          {message && <p className="text-sm text-success-800" role="status">{message}</p>}
          <Button variant="primary" isLoading={saving} disabled={bp === null} onClick={save}>שמירת הגדרות</Button>
          {data.settings.updatedAt && (
            <p className="text-xs text-sand-500">עודכן לאחרונה: {new Date(data.settings.updatedAt).toLocaleString('he-IL')} · {data.settings.updatedBy}</p>
          )}
        </div>
      </Card>
    </div>
  );
};
