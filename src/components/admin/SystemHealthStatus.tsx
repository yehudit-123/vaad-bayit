import React, { useState, useEffect } from 'react';
import { Activity, ShieldAlert, CheckCircle2, XCircle, RefreshCw, KeyRound, Database, Mail, Server, Building2, Users, FileSpreadsheet, Home, Gauge, RotateCcw } from 'lucide-react';
import { Button } from '../common/Button';
import { SummaryMaintenancePanel } from './SummaryMaintenancePanel';
import { apiFetch } from '../../utils/apiClient';
import { getDailyClientReadStats, resetDailyClientReads } from '../../utils/devReadCounter';
import { plainHebrewError } from '../../utils/errorMessages';

interface HealthResponse {
  adminSdkCanReadWrite: boolean;
  databaseId: string;
  adminEmailsSet: boolean;
  encryptionKeySet: boolean;
  credentialsSource?: string;
  requiredRole?: string;
  adminSdkError?: string | null;
  timestamp: string;
}

interface DataCountsResponse {
  apartmentsCount: number;
  unitsCount: number;
  ownerAccountsCount: number;
  ledgerEntriesCount: number;
}

interface DevEndpointReadStat {
  endpoint: string;
  calls: number;
  lastReads: number;
  maxReads: number;
  totalReads: number;
}

interface DevReadMetricsResponse {
  success: boolean;
  daily?: {
    date: string;
    dataMode?: 'emulator' | 'live';
    quotaLimit: number;
    serverReadsToday: number;
    requestReadsToday: number;
    backgroundReadsToday: number;
    endpointStats: DevEndpointReadStat[];
  };
  stats?: DevEndpointReadStat[];
}

export const SystemHealthStatus: React.FC = () => {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [dataCounts, setDataCounts] = useState<DataCountsResponse | null>(null);
  const [devReadMetrics, setDevReadMetrics] = useState<DevReadMetricsResponse['daily'] | null>(null);
  const [clientReadsToday, setClientReadsToday] = useState<number>(0);
  const [resettingReads, setResettingReads] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchHealth = async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, counts, devMetrics] = await Promise.all([
        apiFetch<HealthResponse>('/api/health'),
        apiFetch<DataCountsResponse>('/api/admin/data-counts').catch((err) => {
          console.warn('data-counts fetch warning:', err);
          return null;
        }),
        import.meta.env.DEV
          ? apiFetch<DevReadMetricsResponse>('/api/dev/read-metrics').catch(() => null)
          : Promise.resolve(null)
      ]);

      setHealth(data);
      if (counts) {
        setDataCounts(counts);
      }
      if (import.meta.env.DEV) {
        if (devMetrics?.daily) {
          setDevReadMetrics(devMetrics.daily);
        }
        setClientReadsToday(getDailyClientReadStats().clientReadsToday);
      }
    } catch (err: any) {
      console.error('Failed to fetch system health:', err);
      setError(plainHebrewError(err, 'שגיאה בהתקשרות עם השרת'));
    } finally {
      setLoading(false);
    }
  };

  const handleResetDailyReads = async () => {
    if (!import.meta.env.DEV) return;
    setResettingReads(true);
    try {
      const res = await apiFetch<DevReadMetricsResponse>('/api/dev/read-metrics/reset', {
        method: 'POST'
      });
      resetDailyClientReads();
      setClientReadsToday(0);
      if (res?.daily) {
        setDevReadMetrics(res.daily);
      }
    } catch (err) {
      console.warn('Failed to reset dev read metrics:', err);
    } finally {
      setResettingReads(false);
    }
  };

  useEffect(() => {
    fetchHealth();
  }, []);

  const serverReadsToday = devReadMetrics?.serverReadsToday ?? 0;
  const totalReadsToday = serverReadsToday + clientReadsToday;
  const quotaLimit = devReadMetrics?.quotaLimit ?? 50000;
  const quotaPct = Math.min(100, Math.round((totalReadsToday / Math.max(1, quotaLimit)) * 1000) / 10);
  const quotaBarAccent =
    quotaPct >= 85
      ? '[&::-webkit-progress-value]:bg-danger-600 [&::-moz-progress-bar]:bg-danger-600'
      : quotaPct >= 60
      ? '[&::-webkit-progress-value]:bg-warning-500 [&::-moz-progress-bar]:bg-warning-500'
      : '[&::-webkit-progress-value]:bg-brand-600 [&::-moz-progress-bar]:bg-brand-600';

  return (
    <div className="space-y-6" dir="rtl">
      {/* Title Card */}
      <div className="bg-white p-6 rounded-2xl border border-sand-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-sand-900 flex items-center gap-2">
            <Activity className="w-6 h-6 text-accent-700" />
            <span>סטטוס מערכת והרשאות</span>
          </h2>
          <p className="text-sm text-sand-500 mt-1">
            בדיקת החיבור של השרת למסד הנתונים, הרשאות הגישה, זיהוי מסד הנתונים והצפנת הסודות.
          </p>
        </div>
        <Button
          type="button"
          onClick={fetchHealth}
          variant="secondary"
          disabled={loading}
          className="flex items-center gap-2 self-start sm:self-auto"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>רענן בדיקה</span>
        </Button>
      </div>

      {error && (
        <div className="p-4 bg-danger-50 border border-danger-200 rounded-2xl text-danger-800 text-sm flex items-center gap-3">
          <ShieldAlert className="w-5 h-5 text-danger-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading && !health ? (
        <div className="p-12 text-center bg-white rounded-2xl border border-sand-200">
          <RefreshCw className="w-8 h-8 text-accent-600 animate-spin mx-auto mb-3" />
          <p className="text-sand-600 font-medium">בודק את החיבור לשרת ולמסד הנתונים...</p>
        </div>
      ) : health ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* 1. Admin SDK Read/Write Status */}
          <div className={`p-5 rounded-2xl border flex flex-col justify-between ${
            health.adminSdkCanReadWrite
              ? 'bg-success-50/50 border-success-200'
              : 'bg-warning-50/50 border-warning-300'
          }`}>
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className={`p-2.5 rounded-xl ${health.adminSdkCanReadWrite ? 'bg-success-100 text-success-800' : 'bg-warning-100 text-warning-800'}`}>
                  <Server className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="font-bold text-sand-900">גישת השרת למסד הנתונים (קריאה וכתיבה)</h3>
                  <p className="text-xs text-sand-500">בדיקת כתיבה וקריאה ישירה של השרת במסד</p>
                </div>
              </div>
              <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black ${
                health.adminSdkCanReadWrite
                  ? 'bg-success-100 text-success-800'
                  : 'bg-warning-100 text-warning-900 border border-warning-300'
              }`}>
                {health.adminSdkCanReadWrite ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-success-600" />
                    <span>תקין (כן)</span>
                  </>
                ) : (
                  <>
                    <XCircle className="w-4 h-4 text-warning-700" />
                    <span>חסרה הרשאת גישה (לא)</span>
                  </>
                )}
              </span>
            </div>

            {!health.adminSdkCanReadWrite && (
              <div className="mt-4 p-3 bg-white/80 rounded-xl border border-warning-200 text-xs text-sand-700 space-y-2">
                <div className="font-bold text-warning-900 flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-warning-700" />
                  <span>כך מעניקים לשרת הרשאת גישה (במסוף הניהול של Google Cloud):</span>
                </div>
                <div className="space-y-1 text-sand-600">
                  <p>1. כנסו ל-<strong>Google Cloud Console</strong> &gt; <strong>IAM &amp; Admin</strong> &gt; <strong>IAM</strong>.</p>
                  <p>2. לחצו על <strong>Grant Access</strong> (הענקת גישה).</p>
                  <p>3. חשבון (Principal): בפיתוח מקומי – המשתמש שהתחבר ב-<code className="bg-sand-100 px-1.5 py-0.5 rounded font-mono text-[12px] text-sand-800">gcloud auth application-default login</code>; ב-Cloud Run – חשבון השירות של השירות.</p>
                  <p>4. תפקיד (Role): <strong>Cloud Datastore User</strong> (או <code>roles/datastore.user</code>).</p>
                </div>
                {health.adminSdkError && (
                  <p className="text-[12px] text-danger-600 font-mono bg-danger-50 p-1.5 rounded truncate" title={health.adminSdkError}>
                    שגיאה מהשרת: {health.adminSdkError}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* 2. Database ID in Use */}
          <div className="p-5 bg-white rounded-2xl border border-sand-200 flex flex-col justify-between">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-brand-100 text-brand-800">
                  <Database className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="font-bold text-sand-900">מזהה מסד הנתונים</h3>
                  <p className="text-xs text-sand-500">המסד הייעודי המוגדר בשרת ובדפדפן</p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-brand-50 text-brand-800 border border-brand-200">
                מסד ייעודי
              </span>
            </div>
            <div className="mt-4 p-3 bg-sand-50 rounded-xl border border-sand-200 font-mono text-xs text-sand-800 truncate" dir="ltr">
              {health.databaseId}
            </div>
          </div>

          {/* 3. ADMIN_EMAILS Set */}
          <div className="p-5 bg-white rounded-2xl border border-sand-200 flex flex-col justify-between">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-warning-100 text-warning-800">
                  <Mail className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="font-bold text-sand-900">רשימת כתובות המנהלים</h3>
                  <p className="text-xs text-sand-500">כתובות הדוא״ל של המנהלים המורשים, מוגדרות בשרת</p>
                </div>
              </div>
              <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black ${
                health.adminEmailsSet
                  ? 'bg-success-100 text-success-800'
                  : 'bg-sand-100 text-sand-700'
              }`}>
                {health.adminEmailsSet ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-success-600" />
                    <span>מוגדר (כן)</span>
                  </>
                ) : (
                  <>
                    <XCircle className="w-4 h-4 text-sand-500" />
                    <span>לא מוגדר (לא)</span>
                  </>
                )}
              </span>
            </div>
            <p className="mt-4 text-xs text-sand-500">
              כתובות מנהלים נקראות ישירות ממשתנה הסביבה בצד השרת ללא חשיפת פרטי המנהלים.
            </p>
          </div>

          {/* 4. Encryption Key (ADMIN_SECRET_KEY) Set */}
          <div className="p-5 bg-white rounded-2xl border border-sand-200 flex flex-col justify-between">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-warning-100 text-warning-800">
                  <KeyRound className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="font-bold text-sand-900">מפתח ההצפנה של האימות הדו-שלבי</h3>
                  <p className="text-xs text-sand-500">מצפין את מפתחות אפליקציית האימות השמורים במערכת</p>
                </div>
              </div>
              <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black ${
                health.encryptionKeySet
                  ? 'bg-success-100 text-success-800'
                  : 'bg-warning-100 text-warning-900 border border-warning-300'
              }`}>
                {health.encryptionKeySet ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-success-600" />
                    <span>מוגדר (כן)</span>
                  </>
                ) : (
                  <>
                    <XCircle className="w-4 h-4 text-warning-700" />
                    <span>לא מוגדר (לא)</span>
                  </>
                )}
              </span>
            </div>
            <p className="mt-4 text-xs text-sand-500">
              {health.encryptionKeySet
                ? 'המפתח מוגדר כמשתנה סביבה מאובטח. סודות ההצפנה לעולם אינם מוצגים בדפדפן.'
                : 'נא להגדיר משתנה סביבה ADMIN_SECRET_KEY להצפנת מפתחות האימות הדו-שלבי.'}
            </p>
          </div>
        </div>
      ) : null}

      {/* Dev-Only Daily Firestore Reads Counter */}
      {import.meta.env.DEV && (
        <div
          className="bg-white p-6 rounded-2xl border border-brand-200 shadow-xs space-y-4"
          data-testid="dev-daily-reads-card"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="p-2 bg-brand-100 text-brand-800 rounded-xl">
                <Gauge className="w-5 h-5" />
              </span>
              <div>
                <h3 className="font-bold text-sand-900 text-base">
                  מונה קריאות יומי ממסד הנתונים (פיתוח בלבד)
                </h3>
                <p className="text-xs text-sand-500">
                  מעקב יומי אחר קריאות שרת ודפדפן מול המכסה החינמית ({quotaLimit.toLocaleString('he-IL')} קריאות/יום) · תאריך{' '}
                  <span className="font-mono" dir="ltr">{devReadMetrics?.date || '—'}</span>
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-brand-800 bg-brand-50 px-2.5 py-1 rounded-full border border-brand-200">
                סביבת פיתוח
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={handleResetDailyReads}
                disabled={resettingReads}
                className="flex items-center gap-1.5"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${resettingReads ? 'animate-spin' : ''}`} />
                <span>איפוס מונה</span>
              </Button>
            </div>
          </div>

          {devReadMetrics?.dataMode && (
            <p
              data-testid="read-meter-mode"
              className={`text-xs font-semibold rounded-xl px-3 py-2 border ${
                devReadMetrics.dataMode === 'emulator'
                  ? 'bg-sand-50 border-sand-200 text-sand-700'
                  : 'bg-danger-50 border-danger-200 text-danger-900'
              }`}
            >
              {devReadMetrics.dataMode === 'emulator'
                ? 'נספרות קריאות מול האמולטור המקומי: הן אינן נספרות במכסה של מסד הנתונים החי. המונה מראה את היקף הקריאות שהיה נדרש מול מסד הנתונים החי.'
                : 'נספרות קריאות מול מסד הנתונים החי: הן נספרות במכסה היומית של מסד הנתונים.'}{' '}
              נספרות קריאות השרת (כולל קריאות בתוך טרנזקציות) וקריאות ישירות מהדפדפן; האתחול ובניית הסיכומים נספרים כ״רקע״.
            </p>
          )}

          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <div className="font-black text-sand-900 text-xl tabular-nums">
                {totalReadsToday.toLocaleString('he-IL')}{' '}
                <span className="text-xs font-semibold text-sand-500">
                  / {quotaLimit.toLocaleString('he-IL')} קריאות היום ({quotaPct}%)
                </span>
              </div>
              <span className="text-xs font-semibold text-sand-600 tabular-nums">
                נותרו {Math.max(0, quotaLimit - totalReadsToday).toLocaleString('he-IL')}
              </span>
            </div>
            <progress
              value={Math.min(totalReadsToday, quotaLimit)}
              max={quotaLimit}
              aria-label="ניצול מכסת הקריאות היומית"
              className={`w-full h-2.5 rounded-full overflow-hidden appearance-none [&::-webkit-progress-bar]:bg-sand-100 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-value]:rounded-full [&::-moz-progress-bar]:rounded-full ${quotaBarAccent}`}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 bg-sand-50 rounded-xl border border-sand-200 flex items-center justify-between">
              <span className="text-xs font-semibold text-sand-600">קריאות השרת</span>
              <span className="text-base font-black text-sand-900 tabular-nums">
                {serverReadsToday.toLocaleString('he-IL')}
              </span>
            </div>
            <div className="p-3.5 bg-sand-50 rounded-xl border border-sand-200 flex items-center justify-between">
              <span className="text-xs font-semibold text-sand-600">קריאות הדפדפן</span>
              <span className="text-base font-black text-sand-900 tabular-nums">
                {clientReadsToday.toLocaleString('he-IL')}
              </span>
            </div>
            <div className="p-3.5 bg-sand-50 rounded-xl border border-sand-200 flex items-center justify-between">
              <span className="text-xs font-semibold text-sand-600">בקשות / פעולות רקע</span>
              <span className="text-xs font-bold text-sand-700 tabular-nums">
                {(devReadMetrics?.requestReadsToday ?? 0).toLocaleString('he-IL')} / {(devReadMetrics?.backgroundReadsToday ?? 0).toLocaleString('he-IL')}
              </span>
            </div>
          </div>

          {devReadMetrics?.endpointStats && devReadMetrics.endpointStats.length > 0 && (
            <div className="pt-1">
              <div className="text-xs font-bold text-sand-600 mb-2">צרכני הקריאות המובילים היום (שרת):</div>
              <div className="overflow-x-auto border border-sand-200 rounded-xl">
                <table className="sticky-first w-full text-xs text-right border-collapse">
                  <thead className="bg-sand-50 text-sand-600 font-bold border-b border-sand-200">
                    <tr>
                      <th className="py-2 px-3">פעולה</th>
                      <th className="py-2 px-3 text-center">קריאות (סה״כ)</th>
                      <th className="py-2 px-3 text-center">בקשות</th>
                      <th className="py-2 px-3 text-center">אחרונה / מקס׳</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-sand-100">
                    {devReadMetrics.endpointStats.slice(0, 5).map((st) => (
                      <tr key={st.endpoint} className="hover:bg-sand-50/70">
                        <td className="py-2 px-3 font-mono text-sand-800" dir="ltr">{st.endpoint}</td>
                        <td className="py-2 px-3 text-center font-black text-sand-900 tabular-nums">
                          {st.totalReads.toLocaleString('he-IL')}
                        </td>
                        <td className="py-2 px-3 text-center text-sand-600 tabular-nums">{st.calls}</td>
                        <td className="py-2 px-3 text-center text-sand-600 tabular-nums">
                          {st.lastReads} / {st.maxReads}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Admin-Only Data Counts Line (ספירת נתונים) */}
      <div className="bg-white p-6 rounded-2xl border border-sand-200 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="p-2 bg-brand-100 text-brand-800 rounded-xl">
              <Database className="w-5 h-5" />
            </span>
            <div>
              <h3 className="font-bold text-sand-900 text-base">ספירת נתונים במסד</h3>
              <p className="text-xs text-sand-500">ספירה ישירה של הישויות והתנועות הקיימות במסד הנתונים</p>
            </div>
          </div>
          <span className="text-xs font-bold text-brand-800 bg-brand-50 px-2.5 py-1 rounded-full border border-brand-200">
            מנהל בלבד
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
          <div className="p-4 bg-sand-50 rounded-xl border border-sand-200 text-center space-y-1">
            <div className="flex items-center justify-center gap-1.5 text-xs text-sand-500 font-medium">
              <Building2 className="w-4 h-4 text-brand-600" />
              <span>דירות</span>
            </div>
            <div className="text-2xl font-black text-sand-900">
              {dataCounts ? dataCounts.apartmentsCount : '—'}
            </div>
          </div>

          <div className="p-4 bg-sand-50 rounded-xl border border-sand-200 text-center space-y-1">
            <div className="flex items-center justify-center gap-1.5 text-xs text-sand-500 font-medium">
              <Home className="w-4 h-4 text-accent-600" />
              <span>יחידות דיור</span>
            </div>
            <div className="text-2xl font-black text-sand-900">
              {dataCounts ? dataCounts.unitsCount : '—'}
            </div>
          </div>

          <div className="p-4 bg-sand-50 rounded-xl border border-sand-200 text-center space-y-1">
            <div className="flex items-center justify-center gap-1.5 text-xs text-sand-500 font-medium">
              <Users className="w-4 h-4 text-success-600" />
              <span>חשבונות בעלים</span>
            </div>
            <div className="text-2xl font-black text-sand-900">
              {dataCounts ? dataCounts.ownerAccountsCount : '—'}
            </div>
          </div>

          <div className="p-4 bg-sand-50 rounded-xl border border-sand-200 text-center space-y-1">
            <div className="flex items-center justify-center gap-1.5 text-xs text-sand-500 font-medium">
              <FileSpreadsheet className="w-4 h-4 text-accent-600" />
              <span>תנועות כרטסת</span>
            </div>
            <div className="text-2xl font-black text-sand-900">
              {dataCounts ? dataCounts.ledgerEntriesCount.toLocaleString('he-IL') : '—'}
            </div>
          </div>
        </div>
      </div>

      {/* Admin Summary Rebuild & Consistency Check */}
      <SummaryMaintenancePanel onRebuilt={fetchHealth} />
    </div>
  );
};
