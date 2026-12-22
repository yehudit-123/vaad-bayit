import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Eye, FileDown, Send, Clock } from 'lucide-react';
import { authApiFetch } from '../../../utils/apiClient';
import { downloadServerFile } from '../../../utils/downloadFile';
import { formatAgorot } from '../../../utils/money';
import { Card } from '../../common/Card';
import { Button } from '../../common/Button';
import { Chip } from '../../common/Chip';
import { ErrorState } from '../../common/ErrorState';
import { HISTORY_START_MONTH } from '../../../domain/historyStart';
import { plainHebrewError } from '../../../utils/errorMessages';

/**
 * Automatic anonymous monthly report (SPEC A11): settings, preview and approval.
 * Publishing shows it in the owners' transparency area and sends a short message to every
 * owner through the notification dispatcher (Shabbat/holiday blocking and quiet hours apply).
 */
const monthLabel = (m: string) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;
const previousMonth = () => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return d.toISOString().slice(0, 7);
};

export const MonthlyReportPanel: React.FC = () => {
  const [settings, setSettings] = useState({ dayOfMonth: 5, autoSend: false });
  const [reports, setReports] = useState<any[]>([]);
  const [month, setMonth] = useState(previousMonth());
  const [preview, setPreview] = useState<any | null>(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await authApiFetch<{ settings: any; reports: any[] }>('/api/admin/monthly-reports');
      setSettings(res.settings);
      setReports(res.reports || []);
    } catch (e: any) {
      setError(plainHebrewError(e, 'הפעולה לא הושלמה. נסו שוב בעוד רגע.'));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    setMessage(null);
    try {
      await fn();
    } catch (e: any) {
      setError(plainHebrewError(e, 'הפעולה לא הושלמה. נסו שוב בעוד רגע.'));
    } finally {
      setBusy('');
    }
  };

  const saveSettings = () =>
    act('settings', async () => {
      await authApiFetch('/api/admin/monthly-reports/settings', { method: 'PUT', body: JSON.stringify(settings) });
      setMessage('ההגדרות נשמרו.');
    });

  const makePreview = () =>
    act('preview', async () => {
      const res = await authApiFetch<{ report: any }>(`/api/admin/monthly-reports/${month}/draft`, { method: 'POST', body: '{}' });
      setPreview(res.report);
      await load();
    });

  const publish = () =>
    act('publish', async () => {
      if (!window.confirm(`לפרסם את הדוח של ${monthLabel(month)} באזור השקיפות ולשלוח הודעה לכל הדיירים?`)) return;
      const res = await authApiFetch<{ report: any }>(`/api/admin/monthly-reports/${month}/publish`, { method: 'POST', body: '{}' });
      setPreview(res.report);
      setMessage('הדוח פורסם והודעות נשלחו לתור השליחה (בכפוף לשבת, חג ושעות שקט).');
      await load();
    });

  const r = preview?.report;
  return (
    <div className="space-y-5">
      <Card title="הגדרות" subtitle="הדוח מוכן אוטומטית ביום שנבחר עבור החודש הקודם" padding="md">
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-sm font-medium text-sand-800 space-y-1">יום בחודש (1-28)
            <input type="number" min={1} max={28} className="block w-28 min-h-[44px] rounded-xl border border-sand-300 px-3" value={settings.dayOfMonth}
              onChange={(e) => setSettings({ ...settings, dayOfMonth: Number(e.target.value) })} />
          </label>
          <label className="flex items-center gap-2 min-h-[44px] text-sm text-sand-800">
            <input type="checkbox" className="w-5 h-5" checked={settings.autoSend} onChange={(e) => setSettings({ ...settings, autoSend: e.target.checked })} />
            שליחה אוטומטית ללא אישור ידני
          </label>
          <Button variant="primary" isLoading={busy === 'settings'} onClick={saveSettings}>שמירה</Button>
        </div>
      </Card>

      <Card title="תצוגה מקדימה ואישור" subtitle="דוח אנונימי: ללא שמות משלמים או חייבים" padding="md">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm font-medium text-sand-800 space-y-1">חודש
            <input type="month" min={HISTORY_START_MONTH} className="block min-h-[44px] rounded-xl border border-sand-300 px-3" value={month} onChange={(e) => { setMonth(e.target.value); setPreview(null); }} />
          </label>
          <Button variant="secondary" icon={<Eye className="w-4 h-4" />} isLoading={busy === 'preview'} onClick={makePreview}>הכנת תצוגה מקדימה</Button>
          {preview && preview.status !== 'PUBLISHED' && (
            <Button variant="accent" icon={<Send className="w-4 h-4" />} isLoading={busy === 'publish'} onClick={publish}>אישור, פרסום ושליחה</Button>
          )}
          {preview && (
            <Button variant="ghost" icon={<FileDown className="w-4 h-4" />} onClick={() => act('pdf', () => downloadServerFile(`/api/admin/monthly-reports/${month}/file`))}>PDF</Button>
          )}
        </div>
        {message && <p className="mt-3 text-sm text-success-800 flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" />{message}</p>}
        {error && <div className="mt-3"><ErrorState message={error} /></div>}
        {r && (
          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              {[['הכנסות', r.incomeAgorot], ['הוצאות והחזרים', r.expensesAgorot + r.refundsAgorot], ['נטו לחודש', r.netAgorot], ['יתרת קופה בסוף החודש', r.closingBalanceAgorot]].map(([label, v]) => (
                <div key={label as string} className="rounded-xl border border-sand-200 p-3">
                  <div className="text-xs text-sand-600">{label}</div>
                  <div className="font-mono font-bold" dir="ltr">{formatAgorot(v as number)}</div>
                </div>
              ))}
            </div>
            <ul className="text-sm divide-y divide-sand-100">
              {r.expensesByType.map((x: any) => (
                <li key={x.category} className="py-1.5 flex justify-between"><span>{x.category}</span><span className="font-mono" dir="ltr">{formatAgorot(x.amountAgorot)}</span></li>
              ))}
              {r.expensesByType.length === 0 && <li className="py-1.5 text-sand-500">לא נרשמו הוצאות בחודש זה.</li>}
            </ul>
          </div>
        )}
      </Card>

      <Card title="דוחות קודמים" padding="md">
        <ul className="divide-y divide-sand-100 text-sm">
          {reports.map((x) => (
            <li key={x.month} className="py-2 flex items-center justify-between gap-3">
              <button type="button" className="min-h-[44px] text-brand-800 underline-offset-2 hover:underline" onClick={() => { setMonth(x.month); setPreview(x); }}>{monthLabel(x.month)}</button>
              {x.status === 'PUBLISHED'
                ? <Chip variant="success" size="sm" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>פורסם{x.autoSent ? ' (אוטומטית)' : ''}</Chip>
                : <Chip variant="accent" size="sm" icon={<Clock className="w-3.5 h-3.5" />}>ממתין לאישור</Chip>}
            </li>
          ))}
          {reports.length === 0 && <li className="py-2 text-sand-500">טרם הופקו דוחות חודשיים.</li>}
        </ul>
      </Card>
    </div>
  );
};
