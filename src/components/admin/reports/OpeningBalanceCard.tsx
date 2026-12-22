import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Landmark } from 'lucide-react';
import { authApiFetch } from '../../../utils/apiClient';
import { agorotToInputString, formatAgorot, parseToAgorot } from '../../../utils/money';
import { useAuth } from '../../../context/AuthContext';
import { Card } from '../../common/Card';
import { Button } from '../../common/Button';
import { ErrorState } from '../../common/ErrorState';
import { HISTORY_START_DATE } from '../../../domain/historyStart';
import { plainHebrewError } from '../../../utils/errorMessages';

/**
 * "יתרת פתיחה בבנק" (SPEC A8): entered once by the admin; changing it requires TOTP
 * re-authentication (checked on the server) and is written to the audit log. The system
 * balance, the dashboard and the bank reconciliation include it.
 */
export const OpeningBalanceCard: React.FC = () => {
  const { triggerReAuth } = useAuth();
  const [current, setCurrent] = useState<{ amountAgorot: number | null; date: string } | null>(null);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(HISTORY_START_DATE);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const res = await authApiFetch<{ amountAgorot: number | null; date: string }>('/api/admin/opening-balance');
    setCurrent(res);
    setDate(res.date);
    if (res.amountAgorot !== null) setAmount(agorotToInputString(res.amountAgorot));
  };
  useEffect(() => { load().catch((e) => setError(plainHebrewError(e, 'הפעולה לא הושלמה. נסו שוב בעוד רגע.'))); }, []);

  const save = () => {
    setError(null);
    setMessage(null);
    const agorot = parseToAgorot(amount);
    if (!Number.isInteger(agorot) || amount.trim() === '') {
      setError('נא להזין סכום תקין בש״ח');
      return;
    }
    triggerReAuth('עדכון יתרת פתיחה בבנק', async () => {
      setSaving(true);
      try {
        await authApiFetch('/api/admin/opening-balance', { method: 'POST', body: JSON.stringify({ amountAgorot: agorot, date }) });
        setMessage('יתרת הפתיחה נשמרה ונרשמה ביומן הביקורת.');
        await load();
        window.dispatchEvent(new Event('app:data-refreshed'));
      } catch (e: any) {
        setError(plainHebrewError(e, 'הפעולה לא הושלמה. נסו שוב בעוד רגע.'));
      } finally {
        setSaving(false);
      }
    });
  };

  return (
    <Card title="יתרת פתיחה בבנק" subtitle="היתרה בחשבון הוועד בבנק מזרחי-טפחות בתאריך הפתיחה" padding="md" badge={<Landmark className="w-5 h-5 text-brand-700" />}>
      {current && current.amountAgorot === null && (
        <div className="mb-4 rounded-xl border border-warning-200 bg-warning-50 p-3 text-sm text-warning-900 flex items-start gap-2" role="note">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          יתרת הפתיחה טרם הוגדרה. עד שתוגדר, התאמת הבנק מציגה הפרש הכולל אותה.
        </div>
      )}
      {current && current.amountAgorot !== null && (
        <p className="mb-4 text-sm text-sand-700 flex items-center gap-1.5">
          <CheckCircle2 className="w-4 h-4 text-success-700" />
          מוגדרת: <span className="font-mono" dir="ltr">{formatAgorot(current.amountAgorot)}</span> נכון ל-{current.date}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium text-sand-800 space-y-1">סכום (₪)
          <input inputMode="decimal" className="block w-40 min-h-[44px] rounded-xl border border-sand-300 px-3 font-mono" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className="text-sm font-medium text-sand-800 space-y-1">נכון לתאריך
          <input type="date" className="block min-h-[44px] rounded-xl border border-sand-300 px-3" value={date} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDate(e.target.value)} />
        </label>
        <Button variant="primary" isLoading={saving} onClick={save}>שמירה (דורש אימות מחדש)</Button>
      </div>
      <p className="mt-3 text-xs text-sand-600">תנועות שתאריכן לפני תאריך הפתיחה כבר כלולות ביתרת הפתיחה ואינן נספרות שוב.</p>
      {message && <p className="mt-3 text-sm text-success-800">{message}</p>}
      {error && <div className="mt-3"><ErrorState message={error} /></div>}
    </Card>
  );
};
