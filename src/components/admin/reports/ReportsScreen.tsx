import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FileDown, FileSpreadsheet, RefreshCw } from 'lucide-react';
import { authApiFetch } from '../../../utils/apiClient';
import { downloadServerFile } from '../../../utils/downloadFile';
import { formatAgorot } from '../../../utils/money';
import type { Apartment } from '../../../types';
import { Card } from '../../common/Card';
import { Button } from '../../common/Button';
import { Tabs } from '../../common/Tabs';
import { ErrorState } from '../../common/ErrorState';
import { LoadingSkeleton } from '../../common/LoadingSkeleton';
import { ReportErrorBoundary, ReportPreview, type ReportType } from './ReportPreview';
import { MonthlyReportPanel } from './MonthlyReportPanel';
import { OpeningBalanceCard } from './OpeningBalanceCard';
import { HISTORY_START_MONTH, HISTORY_START_YEAR } from '../../../domain/historyStart';
import { plainHebrewError } from '../../../utils/errorMessages';
import { apartmentLabel, sortApartments } from '../../../domain/apartmentLabel';
import { ApartmentOptions } from '../../common/EntranceOptions';
import { entranceHeading } from '../../../domain/entranceGroups';

/**
 * דוחות ומסמכים -> דוחות (SPEC A11). Reports read the server's monthly aggregates and summaries;
 * detail lists are paginated (50). Every report exports to PDF and Excel.
 */
const REPORTS: Array<{ id: ReportType; label: string; usesPeriod: boolean; usesPlace: boolean; usesCategory: boolean }> = [
  { id: 'income-expenses', label: 'הכנסות והוצאות', usesPeriod: true, usesPlace: true, usesCategory: true },
  { id: 'expenses-by-type', label: 'הוצאות לפי סוג', usesPeriod: true, usesPlace: false, usesCategory: true },
  { id: 'debtors', label: 'רשימת חייבים', usesPeriod: false, usesPlace: true, usesCategory: false },
  { id: 'special-charges', label: 'חיובים מיוחדים', usesPeriod: true, usesPlace: true, usesCategory: false },
  { id: 'budget', label: 'תקציב מול ביצוע', usesPeriod: false, usesPlace: false, usesCategory: false },
  { id: 'bank-reconciliation', label: 'התאמת בנק', usesPeriod: false, usesPlace: false, usesCategory: false }
];

const nowMonth = () => new Date().toISOString().slice(0, 7);
const selectClass = 'w-full min-h-[44px] rounded-xl border border-sand-300 bg-white px-3 text-sm text-sand-900 focus:border-brand-600 focus:ring-2 focus:ring-brand-100';

function DetailsList({ query }: { query: string }) {
  const [kind, setKind] = useState<'ledger' | 'expenses'>('ledger');
  const [items, setItems] = useState<any[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async (reset: boolean) => {
    setLoading(true);
    try {
      const res = await authApiFetch<{ items: any[]; nextCursor: string | null }>(
        `/api/admin/reports/details?kind=${kind}&${query}${!reset && cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
      );
      setItems((prev) => (reset ? res.items : [...prev, ...res.items]));
      setCursor(res.nextCursor);
    } finally {
      setLoading(false);
    }
  }, [kind, query, cursor]);
  useEffect(() => { void load(true); }, [kind, query]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Card title="פירוט תנועות" subtitle="50 בכל עמוד" padding="md">
      <Tabs tabs={[{ id: 'ledger', label: 'תשלומים והחזרים' }, { id: 'expenses', label: 'הוצאות' }]} activeTab={kind} onChange={(id) => setKind(id as any)} size="sm" />
      <ul className="divide-y divide-sand-100 mt-3 text-sm">
        {items.map((x) => (
          <li key={x.id} className="py-2 flex items-center justify-between gap-3">
            <span className="text-sand-700">{x.date} · {kind === 'ledger' ? `${x.type === 'REFUND' ? 'החזר' : x.type === 'PAYMENT' ? 'תשלום' : x.type} · דירה ${String(x.apartmentId || '').replace('apt-', '')}` : x.category}{x.paymentStatus === 'CANCELLED' ? ' · בוטל' : ''}</span>
            <span className="font-mono" dir="ltr">{formatAgorot(Math.abs(Number(x.amountAgorot || 0)))}</span>
          </li>
        ))}
        {items.length === 0 && !loading && <li className="py-3 text-sand-500">אין תנועות בתקופה.</li>}
      </ul>
      {cursor && <Button variant="secondary" size="sm" className="mt-3" isLoading={loading} onClick={() => load(false)}>טעינת 50 נוספות</Button>}
    </Card>
  );
}

export const ReportsScreen: React.FC<{ apartments: Apartment[] }> = ({ apartments }) => {
  const [tab, setTab] = useState<'reports' | 'monthly' | 'opening'>('reports');
  const [type, setType] = useState<ReportType>('income-expenses');
  const [fromMonth, setFromMonth] = useState(`${nowMonth().slice(0, 4)}-01`);
  const [toMonth, setToMonth] = useState(nowMonth());
  const [entrance, setEntrance] = useState('');
  const [apartmentId, setApartmentId] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState<'amount' | 'months'>('amount');
  const [year, setYear] = useState(Number(nowMonth().slice(0, 4)));
  const [importId, setImportId] = useState('');
  const [categories, setCategories] = useState<string[]>([]);
  const [imports, setImports] = useState<any[]>([]);
  // The result is tagged with the report type and query it belongs to: after switching reports the
  // previous report's result must never be rendered with the new report's layout.
  const [data, setData] = useState<{ type: ReportType; query: string; result: any; notices: string[] } | null>(null);
  const requestSeq = useRef(0);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<'' | 'pdf' | 'xlsx'>('');
  const [error, setError] = useState<string | null>(null);
  const def = REPORTS.find((r) => r.id === type)!;

  useEffect(() => {
    authApiFetch<{ expenseCategories: string[] }>('/api/bank/categories').then((r) => setCategories(r.expenseCategories || [])).catch(() => {});
    authApiFetch<{ imports: any[] }>('/api/admin/reports/bank-imports').then((r) => setImports(r.imports || [])).catch(() => {});
  }, []);

  const query = new URLSearchParams({
    fromMonth, toMonth, sort, year: String(year),
    ...(def.usesPlace && entrance ? { entrance } : {}),
    ...(def.usesPlace && apartmentId ? { apartmentId } : {}),
    ...(def.usesCategory && category ? { category } : {}),
    ...(type === 'bank-reconciliation' && importId ? { importId } : {})
  }).toString();

  const run = useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    setData(null);
    try {
      const res = await authApiFetch<{ result: any; notices: string[] }>(`/api/admin/reports/${type}?${query}`);
      if (seq !== requestSeq.current) return; // a newer request replaced this one
      setData({ type, query, result: res.result, notices: Array.isArray(res.notices) ? res.notices : [] });
    } catch (e: any) {
      if (seq !== requestSeq.current) return;
      setError(plainHebrewError(e, 'הפעולה לא הושלמה. נסו שוב בעוד רגע.'));
      setData(null);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [type, query]);
  const current = data && data.type === type && data.query === query ? data : null;

  useEffect(() => { if (tab === 'reports') void run(); }, [run, tab]);

  const exportAs = async (format: 'pdf' | 'xlsx') => {
    setExporting(format);
    try {
      await downloadServerFile(`/api/admin/reports/${type}/export?format=${format}&${query}`);
    } catch (e: any) {
      setError(plainHebrewError(e, 'הפעולה לא הושלמה. נסו שוב בעוד רגע.'));
    } finally {
      setExporting('');
    }
  };

  const filteredApartments = entrance ? apartments.filter((a) => a.entrance === entrance) : apartments;

  return (
    <div className="space-y-5" dir="rtl">
      <Tabs
        tabs={[{ id: 'reports', label: 'דוחות' }, { id: 'monthly', label: 'דוח חודשי לדיירים' }, { id: 'opening', label: 'יתרת פתיחה בבנק' }]}
        activeTab={tab}
        onChange={(id) => setTab(id as any)}
      />
      {tab === 'monthly' && <MonthlyReportPanel />}
      {tab === 'opening' && <OpeningBalanceCard />}
      {tab === 'reports' && (
        <>
          <Card padding="md">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <label className="space-y-1 text-sm font-medium text-sand-800">סוג דוח
                <select className={selectClass} value={type} onChange={(e) => setType(e.target.value as ReportType)}>
                  {REPORTS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                </select>
              </label>
              {def.usesPeriod && (
                <>
                  <label className="space-y-1 text-sm font-medium text-sand-800">מחודש
                    <input type="month" className={selectClass} value={fromMonth} min={HISTORY_START_MONTH} onChange={(e) => setFromMonth(e.target.value)} />
                  </label>
                  <label className="space-y-1 text-sm font-medium text-sand-800">עד חודש
                    <input type="month" className={selectClass} value={toMonth} min={HISTORY_START_MONTH} onChange={(e) => setToMonth(e.target.value)} />
                  </label>
                </>
              )}
              {type === 'budget' && (
                <label className="space-y-1 text-sm font-medium text-sand-800">שנה
                  <input type="number" className={selectClass} value={year} min={HISTORY_START_YEAR} max={2100} onChange={(e) => setYear(Number(e.target.value))} />
                </label>
              )}
              {type === 'debtors' && (
                <label className="space-y-1 text-sm font-medium text-sand-800">מיון
                  <select className={selectClass} value={sort} onChange={(e) => setSort(e.target.value as any)}>
                    <option value="amount">לפי סכום</option>
                    <option value="months">לפי חודשי פיגור</option>
                  </select>
                </label>
              )}
              {type === 'bank-reconciliation' && (
                <label className="space-y-1 text-sm font-medium text-sand-800 lg:col-span-2">ייבוא דף בנק
                  <select className={selectClass} value={importId} onChange={(e) => setImportId(e.target.value)}>
                    <option value="">האחרון שהושלם</option>
                    {imports.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.dateRangeStart || '?'} – {i.dateRangeEnd || '?'}{i.status === 'PARTIAL' ? ' (חלקי: הרישום לא הושלם)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {def.usesPlace && (
                <>
                  <label className="space-y-1 text-sm font-medium text-sand-800">כניסה
                    <select className={selectClass} value={entrance} onChange={(e) => { setEntrance(e.target.value); setApartmentId(''); }}>
                      <option value="">כל הבניין</option>
                      {['א', 'ב', 'ג'].map((x) => <option key={x} value={x}>{entranceHeading(x)}</option>)}
                    </select>
                  </label>
                  <label className="space-y-1 text-sm font-medium text-sand-800">דירה
                    <select className={selectClass} value={apartmentId} onChange={(e) => setApartmentId(e.target.value)}>
                      <option value="">כל הדירות</option>
                      <ApartmentOptions apartments={filteredApartments} />
                    </select>
                  </label>
                </>
              )}
              {def.usesCategory && (
                <label className="space-y-1 text-sm font-medium text-sand-800">סוג הוצאה
                  <select className={selectClass} value={category} onChange={(e) => setCategory(e.target.value)}>
                    <option value="">כל הסוגים</option>
                    {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </label>
              )}
            </div>
            <div className="flex flex-wrap gap-2 mt-4">
              <Button variant="primary" icon={<FileDown className="w-4 h-4" />} isLoading={exporting === 'pdf'} onClick={() => exportAs('pdf')}>ייצוא ל-PDF</Button>
              <Button variant="secondary" icon={<FileSpreadsheet className="w-4 h-4" />} isLoading={exporting === 'xlsx'} onClick={() => exportAs('xlsx')}>ייצוא ל-Excel</Button>
              <Button variant="ghost" icon={<RefreshCw className="w-4 h-4" />} onClick={run}>רענון</Button>
            </div>
          </Card>

          {current?.notices.map((n) => (
            <div key={n} className="rounded-xl border border-warning-200 bg-warning-50 p-3 text-sm text-warning-900" role="note">{n}</div>
          ))}
          {error && <ErrorState message={error} onRetry={run} />}
          {loading ? <LoadingSkeleton type="table" rows={6} /> : current && (
            <Card title={def.label} padding="md">
              <ReportErrorBoundary key={`${type}?${query}`}>
                <ReportPreview type={current.type} result={current.result} />
              </ReportErrorBoundary>
            </Card>
          )}
          {type === 'income-expenses' && <DetailsList query={query} />}
        </>
      )}
    </div>
  );
};
