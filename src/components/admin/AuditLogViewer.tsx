import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  User,
  RefreshCw,
  Search,
  Lock,
  AlertCircle,
  X
} from 'lucide-react';
import { AuditLogEntry } from '../../types';
import { Button } from '../common/Button';
import { formatGregorianDateTime } from '../../utils/date';
import { authApiFetch } from '../../utils/apiClient';
import { plainHebrewError } from '../../utils/errorMessages';

const ENTITY_TYPES = [
  { value: 'ALL', label: 'כל הישויות' },
  { value: 'apartments', label: 'דירות ומבנה' },
  { value: 'owners', label: 'חשבונות בעלים' },
  { value: 'ledger', label: 'תנועות כספיות וכרטסת' },
  { value: 'expenses', label: 'הוצאות הבניין' },
  { value: 'recurring_expenses', label: 'הוצאות קבועות' },
  { value: 'documents', label: 'מסמכים וחשבוניות' },
  { value: 'service_calls', label: 'קריאות שירות' },
  { value: 'announcements', label: 'הודעות ועד' },
  { value: 'bank_import', label: 'ייבוא דפי בנק' },
  { value: 'building', label: 'הגדרות מבנה' }
];

const ACTION_LABELS_HE: Record<string, string> = {
  OWNERSHIP_CHANGE_SETTLED: 'החלפת בעלות והתחשבנות',
  SPLIT_APARTMENT: 'פיצול דירה',
  CANCEL_SPLIT_APARTMENT: 'ביטול פיצול דירה',
  UPDATE_SERVICE_CALL_STATUS: 'עדכון סטטוס קריאת שירות',
  UPDATE_SERVICE_CALL_NOTES: 'עדכון הערה בקריאת שירות',
  DELETE_SERVICE_CALL: 'מחיקת קריאת שירות',
  CREATE_DOCUMENT: 'העלאת מסמך',
  UPDATE_DOCUMENT: 'עדכון מסמך',
  TOGGLE_DOCUMENT_SHARING: 'שינוי שיתוף מסמך בשקיפות',
  DELETE_DOCUMENT: 'מחיקת מסמך',
  CREATE_EXPENSE: 'הוספת הוצאה',
  UPDATE_EXPENSE: 'עדכון הוצאה',
  DELETE_EXPENSE: 'מחיקת הוצאה',
  CREATE_RECURRING_EXPENSE: 'הוספת הוצאה קבועה',
  UPDATE_RECURRING_EXPENSE: 'עדכון הוצאה קבועה',
  DELETE_RECURRING_EXPENSE: 'מחיקת הוצאה קבועה',
  ADD_PAYMENT: 'רישום תשלום',
  CANCEL_PAYMENT: 'ביטול תשלום',
  CREATE_SPECIAL_CHARGE: 'יצירת חיוב מיוחד',
  BANK_IMPORT_CONFIRMED: 'אישור ייבוא דף בנק',
  REBUILD_SUMMARIES: 'חישוב מחדש של סיכומים',
  ISSUE_RECEIPT: 'הפקת קבלה',
  CANCEL_RECEIPT: 'ביטול קבלה',
  ISSUE_NO_DEBT_CERTIFICATE: 'הפקת אישור היעדר חובות',
  ISSUE_DEBT_STATEMENT: 'הפקת מסמך מצב חובות'
};

const ENTITY_LABELS_HE: Record<string, string> = {
  apartments: 'דירות ומבנה',
  apartment: 'דירות ומבנה',
  owners: 'בעלי דירות',
  owner_accounts: 'בעלי דירות',
  ledger: 'כרטסת ותשלומים',
  receipts: 'קבלות',
  no_debt_certificates: 'אישורי היעדר חובות',
  debt_statements: 'מסמכי מצב חובות',
  summaries: 'סיכומים',
  expenses: 'הוצאות',
  recurring_expenses: 'הוצאות קבועות',
  documents: 'מסמכים',
  service_calls: 'קריאות שירות',
  announcements: 'הודעות',
  bank_import: 'ייבוא בנק',
  building: 'הגדרות מבנה'
};

interface AuditLogsApiResponse {
  success: boolean;
  logs: AuditLogEntry[];
  totalMatched?: number;
  pageSize?: number;
  hasMore?: boolean;
  nextCursor?: string | null;
  availableActions?: string[];
  availableEntityTypes?: string[];
}

export const AuditLogViewer: React.FC = () => {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [availableActions, setAvailableActions] = useState<string[]>([]);
  const [totalMatched, setTotalMatched] = useState<number>(0);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);

  // Filters: Action Type, Entity, Date Range, Free-text search
  const [filterEntity, setFilterEntity] = useState<string>('ALL');
  const [filterActionType, setFilterActionType] = useState<string>('ALL');
  const [searchText, setSearchText] = useState<string>('');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const buildQueryParams = useCallback(
    (cursor?: string | null) => {
      const params = new URLSearchParams();
      if (filterEntity !== 'ALL') params.set('entityType', filterEntity);
      if (filterActionType !== 'ALL') params.set('actionType', filterActionType);
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      params.set('pageSize', '50');
      if (cursor) params.set('cursor', cursor);
      return params;
    },
    [filterEntity, filterActionType, startDate, endDate]
  );

  const loadAuditLogs = useCallback(async () => {
    setLoading(true);
    setLoadError(null);

    try {
      const params = buildQueryParams(null);
      const res = await authApiFetch<AuditLogsApiResponse>(
        `/api/admin/audit-logs?${params.toString()}`
      );

      if (res?.success) {
        setLogs(res.logs || []);
        setTotalMatched(res.totalMatched ?? (res.logs || []).length);
        setHasMore(Boolean(res.hasMore));
        setNextCursor(res.nextCursor || null);
        if (Array.isArray(res.availableActions)) {
          setAvailableActions(res.availableActions);
        }
      }
    } catch (err: any) {
      setLoadError(plainHebrewError(err, 'שגיאה בטעינת יומן הביקורת'));
    } finally {
      setLoading(false);
    }
  }, [buildQueryParams]);

  const loadMoreLogs = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const params = buildQueryParams(nextCursor);
      const res = await authApiFetch<AuditLogsApiResponse>(
        `/api/admin/audit-logs?${params.toString()}`
      );
      if (res?.success) {
        setLogs((prev) => {
          const seen = new Set(prev.map((item) => item.id));
          const merged = [...prev];
          for (const item of res.logs || []) {
            if (!seen.has(item.id)) merged.push(item);
          }
          return merged;
        });
        setHasMore(Boolean(res.hasMore));
        setNextCursor(res.nextCursor || null);
        if (Array.isArray(res.availableActions)) {
          setAvailableActions((prev) =>
            Array.from(new Set([...prev, ...res.availableActions!])).sort()
          );
        }
      }
    } catch (err: any) {
      setLoadError(plainHebrewError(err, 'שגיאה בטעינת רשומות נוספות'));
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore, buildQueryParams]);

  useEffect(() => {
    loadAuditLogs();
  }, [loadAuditLogs]);

  const displayedLogs = logs.filter((log) => {
    if (!searchText.trim()) return true;
    const q = searchText.trim().toLowerCase();
    const act = (log.action || '').toLowerCase();
    const actHe = (ACTION_LABELS_HE[log.action] || '').toLowerCase();
    const det = (log.details || '').toLowerCase();
    const email = (log.adminEmail || '').toLowerCase();
    const entityId = (log.entityId || '').toLowerCase();
    return (
      act.includes(q) ||
      actHe.includes(q) ||
      det.includes(q) ||
      email.includes(q) ||
      entityId.includes(q)
    );
  });

  const hasFilters = Boolean(
    filterEntity !== 'ALL' || filterActionType !== 'ALL' || startDate || endDate || searchText.trim()
  );

  return (
    <div className="space-y-6" dir="rtl">
      {/* Header */}
      <div className="bg-white p-6 rounded-3xl border border-sand-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-heading text-2xl font-black text-sand-900 flex items-center gap-2">
              <ShieldAlert className="w-6 h-6 text-brand-800" />
              <span>יומן ביקורת מנהל</span>
            </h2>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-sand-100 text-sand-700 border border-sand-200 text-[12px] font-bold">
              <Lock className="w-3 h-3 text-sand-500" />
              <span>קריאה בלבד · בלתי ניתן לעריכה או מחיקה</span>
            </span>
          </div>
          <p className="text-xs text-sand-500 mt-1">
            תיעוד מלא ברמת השרת של כל פעולת ניהול (מי ביצע, מתי, סוג פעולה, ישות וערכים לפני/אחרי).
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={loadAuditLogs}
          icon={<RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />}
          className="text-xs self-start sm:self-auto shrink-0"
        >
          רענן רישומים
        </Button>
      </div>

      {/* Filter Controls Bar */}
      <div className="bg-white rounded-2xl p-4 border border-sand-200 shadow-2xs space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Action Type Dropdown */}
          <div>
            <label className="block text-[12px] font-bold text-sand-500 mb-1">סוג פעולה</label>
            <select
              aria-label="סוג פעולה"
              value={filterActionType}
              onChange={(e) => setFilterActionType(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-sand-300 bg-white text-xs font-semibold text-sand-800 focus:outline-none focus:ring-2 focus:ring-brand-700 cursor-pointer"
            >
              <option value="ALL">כל סוגי הפעולות</option>
              {availableActions.map((act) => (
                <option key={act} value={act}>
                  {ACTION_LABELS_HE[act] ? `${ACTION_LABELS_HE[act]} (${act})` : act}
                </option>
              ))}
            </select>
          </div>

          {/* Entity Type Dropdown */}
          <div>
            <label className="block text-[12px] font-bold text-sand-500 mb-1">ישות במערכת</label>
            <select
              aria-label="ישות במערכת"
              value={filterEntity}
              onChange={(e) => setFilterEntity(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-sand-300 bg-white text-xs font-semibold text-sand-800 focus:outline-none focus:ring-2 focus:ring-brand-700 cursor-pointer"
            >
              {ENTITY_TYPES.map((et) => (
                <option key={et.value} value={et.value}>
                  {et.label}
                </option>
              ))}
            </select>
          </div>

          {/* Date Range: From */}
          <div>
            <label className="block text-[12px] font-bold text-sand-500 mb-1">מתאריך</label>
            <input
              aria-label="מתאריך"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-sand-300 text-xs focus:ring-2 focus:ring-brand-700 font-mono"
            />
          </div>

          {/* Date Range: To */}
          <div>
            <label className="block text-[12px] font-bold text-sand-500 mb-1">עד תאריך</label>
            <input
              aria-label="עד תאריך"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-sand-300 text-xs focus:ring-2 focus:ring-brand-700 font-mono"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-sand-100">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-sand-500 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="חיפוש חופשי בפירוט הפעולה, כתובת מנהל או מזהה ישות..."
              aria-label="חיפוש ביומן הביקורת"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              className="w-full pr-9 pl-3 py-2 rounded-xl border border-sand-300 text-xs text-sand-800 placeholder-sand-500 focus:outline-none focus:ring-2 focus:ring-brand-700"
            />
          </div>

          <div className="flex items-center gap-3 text-xs text-sand-500 font-medium">
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setFilterEntity('ALL');
                  setFilterActionType('ALL');
                  setStartDate('');
                  setEndDate('');
                  setSearchText('');
                }}
                className="inline-flex items-center gap-1 text-brand-800 font-bold hover:underline cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>איפוס סינונים</span>
              </button>
            )}
            <span>
              מוצגים <span className="font-bold text-sand-900">{displayedLogs.length}</span>
              {totalMatched > displayedLogs.length ? ` מתוך ${totalMatched}` : ''} רישומים
            </span>
          </div>
        </div>
      </div>

      {/* Error state */}
      {loadError && (
        <div className="p-4 bg-danger-50 border border-danger-200 rounded-2xl flex items-center justify-between text-danger-900 text-xs">
          <span className="flex items-center gap-2 font-semibold">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </span>
          <Button variant="secondary" size="sm" onClick={loadAuditLogs}>
            נסה שוב
          </Button>
        </div>
      )}

      {/* Loading state */}
      {loading && (
        <div className="p-12 text-center bg-white rounded-3xl border border-sand-200">
          <RefreshCw className="w-8 h-8 text-brand-700 animate-spin mx-auto mb-2" />
          <p className="text-sand-600 font-medium text-sm">טוען רישומי יומן ביקורת...</p>
        </div>
      )}

      {/* Logs Table */}
      {!loading && (
        <div className="bg-white rounded-3xl border border-sand-200/80 shadow-xs overflow-hidden">
          {displayedLogs.length === 0 ? (
            <div className="p-12 text-center text-sand-500 text-sm">
              לא נמצאו פעולות ביומן הביקורת התואמות את הסינון.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="sticky-first w-full text-right text-xs">
                <thead className="bg-sand-50 border-b border-sand-200 text-sand-700 font-bold">
                  <tr>
                    <th className="p-3.5 whitespace-nowrap">זמן ומועד</th>
                    <th className="p-3.5 whitespace-nowrap">מנהל מבצע</th>
                    <th className="p-3.5 whitespace-nowrap">ישות</th>
                    <th className="p-3.5 whitespace-nowrap">סוג פעולה</th>
                    <th className="p-3.5">פירוט הפעולה</th>
                    <th className="p-3.5 text-left whitespace-nowrap">ערכים (לפני/אחרי)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sand-100">
                  {displayedLogs.map((log) => {
                    const isExpanded = expandedLogId === log.id;
                    const hasDetails = Boolean(log.beforeValue || log.afterValue);

                    return (
                      <React.Fragment key={log.id}>
                        <tr className="hover:bg-sand-50/60 transition-colors">
                          <td className="p-3.5 whitespace-nowrap font-mono text-sand-600">
                            {formatGregorianDateTime(log.timestamp)}
                          </td>
                          <td className="p-3.5 whitespace-nowrap text-sand-900 font-medium">
                            <span className="flex items-center gap-1.5">
                              <User className="w-3.5 h-3.5 text-sand-500" />
                              <span>{log.adminEmail || 'admin'}</span>
                              {log.actorRole === 'OWNER' && (
                                <span className="px-2 py-0.5 rounded-full bg-accent-50 text-accent-900 border border-accent-200 text-[12px] font-bold">
                                  בעל דירה
                                </span>
                              )}
                            </span>
                          </td>
                          <td className="p-3.5 whitespace-nowrap">
                            <span className="px-2.5 py-0.5 rounded-full bg-sand-100 text-sand-700 font-semibold text-[12px] border border-sand-200">
                              {ENTITY_LABELS_HE[log.entityType] || log.entityType || 'כללי'}
                            </span>
                          </td>
                          <td className="p-3.5 whitespace-nowrap">
                            <div className="font-bold text-brand-900">
                              {ACTION_LABELS_HE[log.action] || log.action}
                            </div>
                            {ACTION_LABELS_HE[log.action] && (
                              <div className="text-[12px] font-mono text-sand-500">{log.action}</div>
                            )}
                          </td>
                          <td className="p-3.5 text-sand-800 font-medium max-w-md">
                            {log.details || '—'}
                          </td>
                          <td className="p-3.5 text-left whitespace-nowrap">
                            {hasDetails ? (
                              <button
                                type="button"
                                onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                                className="inline-flex items-center gap-1 text-[12px] font-bold text-brand-800 hover:text-brand-950 bg-brand-50 hover:bg-brand-100 px-2.5 py-1 rounded-lg border border-brand-200 transition cursor-pointer"
                              >
                                <span>{isExpanded ? 'הסתר' : 'הצג ערכים'}</span>
                                {isExpanded ? (
                                  <ChevronUp className="w-3 h-3" />
                                ) : (
                                  <ChevronDown className="w-3 h-3" />
                                )}
                              </button>
                            ) : (
                              <span className="text-sand-500 text-[12px]">—</span>
                            )}
                          </td>
                        </tr>

                        {isExpanded && hasDetails && (
                          <tr className="bg-sand-50/80">
                            <td colSpan={6} className="p-4 border-b border-sand-200">
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                                {log.beforeValue && (
                                  <div className="space-y-1">
                                    <span className="font-bold text-sand-700 block">
                                      ערכים לפני הפעולה:
                                    </span>
                                    <pre className="p-3 bg-white border border-sand-200 rounded-xl overflow-x-auto text-[12px] font-mono text-sand-800 max-h-48">
                                      {JSON.stringify(log.beforeValue, null, 2)}
                                    </pre>
                                  </div>
                                )}
                                {log.afterValue && (
                                  <div className="space-y-1">
                                    <span className="font-bold text-success-800 block">
                                      ערכים לאחר הפעולה:
                                    </span>
                                    <pre className="p-3 bg-white border border-sand-200 rounded-xl overflow-x-auto text-[12px] font-mono text-sand-800 max-h-48">
                                      {JSON.stringify(log.afterValue, null, 2)}
                                    </pre>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
              {hasMore && nextCursor && (
                <div className="p-4 border-t border-sand-100 flex justify-center bg-sand-50/50">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={loadMoreLogs}
                    disabled={loadingMore}
                    icon={<RefreshCw className={`w-4 h-4 ${loadingMore ? 'animate-spin' : ''}`} />}
                  >
                    {loadingMore ? 'טוען רשומות נוספות...' : 'טען עוד (50 נוספים)'}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
