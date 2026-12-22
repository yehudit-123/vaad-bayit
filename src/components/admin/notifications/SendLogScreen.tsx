import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  FileText,
  Play,
  RefreshCw,
  Search,
  ShieldCheck
} from 'lucide-react';
import { CHANNEL_META, STATUS_META } from './sendLogMeta';
import { apartmentLabelsText } from '../../../domain/apartmentLabel';
import type { DispatchRunSummary, NotificationSendLogEntry, SendLogPageResponse } from '../../../types';
import { authApiFetch } from '../../../utils/apiClient';
import { getDualDateDisplay } from '../../../utils/date';
import { Button } from '../../common/Button';
import { Modal } from '../../common/Modal';
import { plainHebrewError } from '../../../utils/errorMessages';

const PAGE_SIZE = 25;

function formatDateTimeIsrael(iso?: string): { time: string; dateDual: string } {
  if (!iso) return { time: '—', dateDual: '—' };
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return { time: '—', dateDual: iso };
  const time = new Intl.DateTimeFormat('he-IL', {
    timeZone: 'Asia/Jerusalem',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(dt);
  const dual = getDualDateDisplay(dt);
  return { time, dateDual: dual.hebrew ? `${dual.gregorian} (${dual.hebrew})` : dual.gregorian };
}

export const SendLogScreen: React.FC = () => {
  const [data, setData] = useState<SendLogPageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');

  // Cursor stack: index 0 is null (first page), index 1 is cursor for page 2, etc.
  const [cursorStack, setCursorStack] = useState<Array<string | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);

  const [selectedEntry, setSelectedEntry] = useState<NotificationSendLogEntry | null>(null);
  const [isDispatching, setIsDispatching] = useState(false);
  const [dispatchBanner, setDispatchBanner] = useState<string | null>(null);

  const currentCursor = cursorStack[pageIndex] ?? null;

  const fetchSendLog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('limit', String(PAGE_SIZE));
      if (currentCursor) params.set('cursor', currentCursor);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (channelFilter !== 'all') params.set('channel', channelFilter);
      if (appliedSearch.trim()) params.set('search', appliedSearch.trim());

      const res = (await authApiFetch(
        `/api/admin/notifications/send-log?${params.toString()}`
      )) as SendLogPageResponse;
      setData(res);
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בטעינת יומן השליחה'));
    } finally {
      setLoading(false);
    }
  }, [currentCursor, statusFilter, channelFilter, appliedSearch]);

  useEffect(() => {
    fetchSendLog();
  }, [fetchSendLog]);

  const resetPagination = () => {
    setCursorStack([null]);
    setPageIndex(0);
  };

  const handleStatusChange = (val: string) => {
    setStatusFilter(val);
    resetPagination();
  };

  const handleChannelChange = (val: string) => {
    setChannelFilter(val);
    resetPagination();
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAppliedSearch(searchInput.trim());
    resetPagination();
  };

  const handleNextPage = () => {
    if (!data?.hasMore || !data.nextCursor) return;
    const nextStack = cursorStack.slice(0, pageIndex + 1);
    nextStack.push(data.nextCursor);
    setCursorStack(nextStack);
    setPageIndex(pageIndex + 1);
  };

  const handlePrevPage = () => {
    if (pageIndex === 0) return;
    setPageIndex(pageIndex - 1);
  };

  const handleDispatchNow = async () => {
    setIsDispatching(true);
    setDispatchBanner(null);
    setError(null);
    try {
      const summary = (await authApiFetch('/api/admin/notifications/dispatch-now', {
        method: 'POST'
      })) as DispatchRunSummary;

      if (summary.queueEmpty) {
        setDispatchBanner('תור ההודעות ריק — אין הודעות ממתינות לשליחה כעת.');
      } else if (!summary.sendWindowAllowed) {
        const nextStr = summary.nextAllowedAt
          ? `${formatDateTimeIsrael(summary.nextAllowedAt).time} (${formatDateTimeIsrael(summary.nextAllowedAt).dateDual})`
          : '';
        setDispatchBanner(
          `חלון השליחה חסום כעת (${summary.reasonHebrew || 'שבת/חג או שעות שקט'}). ${summary.postponedCount} הודעות נדחו ל-${nextStr}.`
        );
      } else {
        setDispatchBanner(
          `עיבוד תור הושלם: ${summary.sentCount} נשלחו, ${summary.mockCount} ב-Mock, ${summary.postponedCount} נדחו, ${summary.deduplicatedCount} כפילויות סוננו, ${summary.failedCount} נכשלו.`
        );
      }
      resetPagination();
      await fetchSendLog();
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בהפעלת השליחה'));
    } finally {
      setIsDispatching(false);
    }
  };

  const sendWindow = data?.sendWindow;
  const channels = data?.channelsStatus;
  const items = data?.items || [];

  return (
    <div data-testid="send-log-screen" className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-sand-900">יומן שליחה ומסירה</h1>
          <p className="text-sm text-sand-600 mt-1">
            מעקב אחר הודעות יוצאות לדיירים, ערוצי שליחה, חסימות שבת/חג ושעות שקט
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="primary"
            onClick={handleDispatchNow}
            isLoading={isDispatching}
            className="gap-2"
          >
            <Play className="w-4 h-4" />
            <span>עבד תור כעת{data?.pendingQueueCount ? ` (${data.pendingQueueCount})` : ''}</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={fetchSendLog}
            isLoading={loading}
            className="gap-1.5"
          >
            <RefreshCw className="w-4 h-4" />
            <span>רענון</span>
          </Button>
        </div>
      </div>

      {/* Send window & channel status bar */}
      {sendWindow && channels && (
        <div className="bg-white border border-sand-200 rounded-xl p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex items-start gap-3">
              {sendWindow.allowed ? (
                <ShieldCheck className="w-5 h-5 text-success-700 mt-0.5 shrink-0" />
              ) : (
                <CalendarClock className="w-5 h-5 text-accent-700 mt-0.5 shrink-0" />
              )}
              <div>
                <div className="text-sm font-semibold text-sand-900">
                  {sendWindow.allowed
                    ? 'חלון השליחה פתוח כעת'
                    : `חלון השליחה חסום כעת — ${sendWindow.reasonHebrew || 'שבת/חג או שעות שקט'}`}
                </div>
                <div className="text-xs text-sand-600 mt-0.5 tabular-nums">
                  עיר לחישוב זמני שבת וחג: <span className="font-medium text-sand-800">{sendWindow.city}</span>
                  {' · '}
                  שעות שקט: <span className="font-medium text-sand-800">{sendWindow.quietHoursStart}–{sendWindow.quietHoursEnd}</span>
                  {!sendWindow.allowed && sendWindow.nextAllowedAt && (
                    <>
                      {' · '}
                      שליחה הבאה: <span className="font-medium text-accent-800">
                        {formatDateTimeIsrael(sendWindow.nextAllowedAt).time} ({formatDateTimeIsrael(sendWindow.nextAllowedAt).dateDual})
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-sand-600 border-t lg:border-t-0 pt-2 lg:pt-0 border-sand-100">
              <span>
                וואטסאפ:{' '}
                <strong className={channels.whatsapp.configured ? 'text-success-700' : 'text-sand-700'}>
                  {channels.whatsapp.configured ? 'פעיל' : 'Mock'}
                </strong>
              </span>
              <span>
                הודעה קולית:{' '}
                <strong className={channels.voice.configured ? 'text-success-700' : 'text-sand-700'}>
                  {channels.voice.configured ? channels.voice.provider : 'Mock'}
                </strong>
              </span>
              <span>
                מייל:{' '}
                <strong className={channels.email.configured ? 'text-success-700' : 'text-sand-700'}>
                  {channels.email.configured ? channels.email.provider : 'Mock'}
                </strong>
              </span>
              <span className="tabular-nums">
                ממתינות בתור: <strong className="text-sand-900">{data.pendingQueueCount}</strong>
              </span>
            </div>
          </div>
        </div>
      )}

      {dispatchBanner && (
        <div className="bg-brand-50 border border-brand-200 text-brand-900 rounded-xl px-4 py-3 text-sm">
          {dispatchBanner}
        </div>
      )}

      {error && (
        <div className="bg-danger-50 border border-danger-200 text-danger-800 rounded-xl px-4 py-3 text-sm">
          {error}
        </div>
      )}

      {/* Filters */}
      <div className="bg-white border border-sand-200 rounded-xl p-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <form onSubmit={handleSearchSubmit} className="md:col-span-6 flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-sand-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                aria-label="חיפוש ביומן השליחה"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="חיפוש לפי נמען, מספר דירה או תוכן הודעה..."
                className="w-full pr-9 pl-3 py-2 text-sm border border-sand-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
              />
            </div>
            <Button type="submit" variant="secondary">
              חיפוש
            </Button>
          </form>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-sand-600 mb-1">סטטוס</label>
            <select
              aria-label="סטטוס"
              value={statusFilter}
              onChange={(e) => handleStatusChange(e.target.value)}
              className="w-full py-2 px-3 text-sm border border-sand-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
            >
              <option value="all">כל הסטטוסים</option>
              <option value="queued">בתור</option>
              <option value="postponed">נדחה (שבת/חג/שעות שקט)</option>
              <option value="sent">נשלח</option>
              <option value="delivered">נמסר</option>
              <option value="retrying">ממתין לניסיון חוזר</option>
              <option value="failed">נכשל</option>
              <option value="skipped">לא נשלח (חסר מייל או טלפון)</option>
              <option value="mock">Mock (בדיקה)</option>
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-sand-600 mb-1">ערוץ</label>
            <select
              aria-label="ערוץ"
              value={channelFilter}
              onChange={(e) => handleChannelChange(e.target.value)}
              className="w-full py-2 px-3 text-sm border border-sand-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
            >
              <option value="all">כל הערוצים</option>
              <option value="email">מייל</option>
              <option value="whatsapp">וואטסאפ</option>
              <option value="voice">הודעה קולית</option>
            </select>
          </div>
        </div>
      </div>

      {/* Table / List */}
      <div className="bg-white border border-sand-200 rounded-xl overflow-hidden">
        {loading && !data ? (
          <div className="p-8 text-center text-sm text-sand-500">טוען יומן שליחה...</div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-base font-semibold text-sand-800">אין רשומות ביומן השליחה</p>
            <p className="text-sm text-sand-500">
              כאשר יופקו קבלות, עדכוני קריאות שירות, שינויי תעריף או חיובים מיוחדים והמנגנון יעבד את התור, כל ההודעות יופיעו כאן.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="sticky-first w-full text-right border-collapse">
              <thead>
                <tr className="bg-sand-50 border-b border-sand-200 text-xs font-semibold text-sand-600">
                  <th className="py-3 px-4 whitespace-nowrap">זמן</th>
                  <th className="py-3 px-4 whitespace-nowrap">נמען</th>
                  <th className="py-3 px-4 whitespace-nowrap">ערוץ</th>
                  <th className="py-3 px-4 whitespace-nowrap">סטטוס</th>
                  <th className="py-3 px-4">הודעה</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sand-100 text-sm">
                {items.map((item) => {
                  const statusCfg = STATUS_META[item.status] || STATUS_META.queued;
                  const chCfg = CHANNEL_META[item.channel] || CHANNEL_META.mock;
                  const dtInfo = formatDateTimeIsrael(item.sentAt || item.updatedAt || item.createdAt);
                  const aptCount = (item.apartmentLabels || item.apartmentNumbers || []).length;
                  const aptsText =
                    aptCount > 0 ? `${aptCount === 1 ? 'דירה' : 'דירות'} ${apartmentLabelsText(item)}` : '';

                  return (
                    <tr
                      key={item.id}
                      onClick={() => setSelectedEntry(item)}
                      className="hover:bg-sand-50 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4 align-top whitespace-nowrap tabular-nums">
                        <div className="font-medium text-sand-900">{dtInfo.time}</div>
                        <div className="text-xs text-sand-500">{dtInfo.dateDual}</div>
                      </td>
                      <td className="py-3 px-4 align-top">
                        <div className="font-semibold text-sand-900">{item.recipientName}</div>
                        <div className="text-xs text-sand-500 mt-0.5">
                          {[aptsText, item.recipientAddress].filter(Boolean).join(' · ')}
                        </div>
                      </td>
                      <td className="py-3 px-4 align-top whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5 text-sand-800 font-medium">
                          {chCfg.icon}
                          <span>{chCfg.label}</span>
                        </div>
                        {item.channel === 'mock' && item.requestedChannel && item.requestedChannel !== 'mock' && (
                          <div className="text-xs text-sand-500 mt-0.5">
                            יעד: {CHANNEL_META[item.requestedChannel]?.label || item.requestedChannel}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 align-top whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-semibold ${statusCfg.className}`}
                        >
                          {statusCfg.icon}
                          <span>{statusCfg.label}</span>
                        </span>
                        {item.status === 'skipped' && item.errorMessage && (
                          <div className="text-xs text-sand-600 mt-1">{item.errorMessage}</div>
                        )}
                        {item.status === 'retrying' && item.nextRetryAt && (
                          <div className="text-xs text-accent-800 mt-1 tabular-nums">
                            ניסיון {(item.attempts || 1) + 1} ב-{formatDateTimeIsrael(item.nextRetryAt).time}
                          </div>
                        )}
                        {item.status === 'postponed' && item.postponedUntil && (
                          <div className="text-xs text-accent-800 mt-1 tabular-nums">
                            ל-{formatDateTimeIsrael(item.postponedUntil).time}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 align-top max-w-md">
                        <div className="font-medium text-sand-900 flex items-center gap-1.5">
                          <span>{item.title}</span>
                          {item.hasPdfAttachment && (
                            <span className="inline-flex items-center gap-1 text-xs text-brand-700 font-normal">
                              <FileText className="w-3.5 h-3.5" />
                              PDF
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-sand-600 line-clamp-2 mt-0.5">{item.message}</p>
                        {item.errorMessage && (
                          <p className="text-xs text-danger-700 mt-1">{item.errorMessage}</p>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-sand-200 bg-sand-50 text-sm">
          <span className="text-sand-600 tabular-nums">
            עמוד {pageIndex + 1} · {items.length} רשומות בעמוד
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={pageIndex === 0 || loading}
              onClick={handlePrevPage}
              className="gap-1"
            >
              <ChevronRight className="w-4 h-4" />
              <span>הקודם</span>
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={!data?.hasMore || loading}
              onClick={handleNextPage}
              className="gap-1"
            >
              <span>הבא</span>
              <ChevronLeft className="w-4 h-4" />
            </Button>
          </div>
        </div>
      </div>

      {/* Entry details modal */}
      <Modal
        isOpen={Boolean(selectedEntry)}
        onClose={() => setSelectedEntry(null)}
        title={selectedEntry?.title || 'פרטי הודעה'}
        description={
          selectedEntry
            ? `${selectedEntry.recipientName} · ${selectedEntry.recipientAddress}`
            : undefined
        }
        maxWidth="lg"
      >
        {selectedEntry && (
          <div className="space-y-4 text-sm text-right">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-sand-50 border border-sand-200 rounded-lg p-3">
              <div>
                <div className="text-xs text-sand-500">סטטוס</div>
                <div className="font-semibold text-sand-900 mt-0.5">
                  {STATUS_META[selectedEntry.status]?.label || selectedEntry.status}
                </div>
              </div>
              <div>
                <div className="text-xs text-sand-500">ערוץ / ספק · ניסיונות</div>
                <div className="font-semibold text-sand-900 mt-0.5">
                  {CHANNEL_META[selectedEntry.channel]?.label || selectedEntry.channel} ({selectedEntry.provider})
                  {selectedEntry.attempts ? ` · ${selectedEntry.attempts}` : ''}
                </div>
              </div>
              <div>
                <div className="text-xs text-sand-500">דירות כלולות</div>
                <div className="font-semibold text-sand-900 mt-0.5 tabular-nums">
                  {(selectedEntry.apartmentLabels || selectedEntry.apartmentNumbers || []).length
                    ? apartmentLabelsText(selectedEntry)
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-xs text-sand-500">תאריך יצירה</div>
                <div className="text-sand-800 mt-0.5 tabular-nums">
                  {formatDateTimeIsrael(selectedEntry.createdAt).time} ·{' '}
                  {formatDateTimeIsrael(selectedEntry.createdAt).dateDual}
                </div>
              </div>
              {selectedEntry.deliveredAt && (
                <div>
                  <div className="text-xs text-sand-500">נמסר ב-</div>
                  <div className="text-success-800 font-medium mt-0.5 tabular-nums">
                    {formatDateTimeIsrael(selectedEntry.deliveredAt).time} ·{' '}
                    {formatDateTimeIsrael(selectedEntry.deliveredAt).dateDual}
                  </div>
                </div>
              )}
              {selectedEntry.postponedUntil && (
                <div>
                  <div className="text-xs text-sand-500">נדחה עד</div>
                  <div className="text-accent-800 font-medium mt-0.5 tabular-nums">
                    {formatDateTimeIsrael(selectedEntry.postponedUntil).time} ·{' '}
                    {formatDateTimeIsrael(selectedEntry.postponedUntil).dateDual}
                  </div>
                </div>
              )}
            </div>

            <div>
              <div className="text-xs font-semibold text-sand-600 mb-1">
                {selectedEntry.channel === 'voice' ? 'נוסח ההודעה הקולית' : 'תוכן ההודעה'}
              </div>
              <div className="bg-white border border-sand-200 rounded-lg p-3 whitespace-pre-wrap text-sand-900 leading-relaxed">
                {selectedEntry.message}
              </div>
            </div>

            {selectedEntry.postponeReason && (
              <div className="bg-accent-50 border border-accent-200 rounded-lg p-3 text-accent-900">
                <strong>סיבת דחייה:</strong> {selectedEntry.postponeReason}
              </div>
            )}

            {selectedEntry.errorMessage && selectedEntry.status === 'skipped' && (
              <div className="bg-sand-50 border border-sand-200 rounded-lg p-3 text-sand-800">
                <strong>לא נשלח בערוץ זה:</strong> {selectedEntry.errorMessage}
              </div>
            )}
            {selectedEntry.errorMessage && selectedEntry.status !== 'skipped' && (
              <div className="bg-danger-50 border border-danger-200 rounded-lg p-3 text-danger-900">
                <strong>שגיאת שליחה:</strong> {selectedEntry.errorMessage}
                {selectedEntry.status === 'retrying' && selectedEntry.nextRetryAt && (
                  <> · ניסיון חוזר ב-{formatDateTimeIsrael(selectedEntry.nextRetryAt).time}</>
                )}
              </div>
            )}

            {selectedEntry.templateName && selectedEntry.channel === 'whatsapp' && (
              <div className="text-xs text-sand-600 border-t border-sand-100 pt-3 space-y-1">
                <div>
                  תבנית WhatsApp 1:1:{' '}
                  <code className="bg-sand-100 px-1.5 py-0.5 rounded text-sand-800">
                    {selectedEntry.templateName}
                  </code>
                </div>
                {selectedEntry.providerMessageId && (
                  <div>
                    מזהה הודעה אצל הספק:{' '}
                    <code className="bg-sand-100 px-1.5 py-0.5 rounded text-sand-800">
                      {selectedEntry.providerMessageId}
                    </code>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
