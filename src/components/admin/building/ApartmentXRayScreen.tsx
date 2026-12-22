import React, { useState, useEffect, useMemo } from 'react';
import {
  Calendar,
  History,
  TrendingDown,
  TrendingUp,
  RotateCcw,
  AlertCircle,
  User,
  Wrench,
  Search,
  Sparkles,
  GitFork,
  RefreshCw,
  SlidersHorizontal,
  X
} from 'lucide-react';
import { apartmentLabel } from '../../../domain/apartmentLabel';
import { Apartment, ApartmentMonthStatus } from '../../../types';
import type { XRayTimelineEvent } from '../../../domain/apartmentXRay';
import { authApiFetch } from '../../../utils/apiClient';
import { formatAgorot } from '../../../utils/money';
import { formatGregorianDate } from '../../../utils/date';
import { Button } from '../../common/Button';
import { StatusCell } from '../../common/StatusCell';
import { HISTORY_START_YEAR } from '../../../domain/historyStart';
import { plainHebrewError } from '../../../utils/errorMessages';
import { ApartmentOptions } from '../../common/EntranceOptions';
import type { XRayApiResponse } from './xrayTypes';
import { XRayMonthStatusPanel } from './XRayMonthStatusPanel';

export interface ApartmentXRayScreenProps {
  apartments: Apartment[];
  initialApartmentId?: string;
  onSelectOwnerCard?: (ownerId: string) => void;
}

type TimelineFilter =
  | 'ALL'
  | 'OWNERSHIP'
  | 'SPLIT_OCCUPANCY'
  | 'CHARGES'
  | 'PAYMENTS'
  | 'CANCELLATIONS_REFUNDS'
  | 'SERVICE_CALLS';

export const ApartmentXRayScreen: React.FC<ApartmentXRayScreenProps> = ({
  apartments,
  initialApartmentId
}) => {
  const [selectedAptId, setSelectedAptId] = useState<string>(
    initialApartmentId || apartments[0]?.id || 'apt-1'
  );
  const [timelineFilter, setTimelineFilter] = useState<TimelineFilter>('ALL');
  const [searchText, setSearchText] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [timelineData, setTimelineData] = useState<XRayApiResponse | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusYear, setStatusYear] = useState<string>(() => String(new Date().getFullYear()));

  useEffect(() => {
    if (initialApartmentId) {
      setSelectedAptId(initialApartmentId);
    } else if (!selectedAptId && apartments[0]?.id) {
      setSelectedAptId(apartments[0].id);
    }
  }, [initialApartmentId, apartments]);

  const loadXRay = async (aptId: string) => {
    if (!aptId) return;
    setLoading(true);
    setLoadError(null);
    setPage(1);
    setHasMore(false);
    try {
      const res = await authApiFetch<XRayApiResponse>(
        `/api/admin/apartments/${aptId}/x-ray?page=1&pageSize=50`
      );
      if (res?.success) {
        setTimelineData(res);
        setPage(res.page || 1);
        setHasMore(Boolean(res.hasMore));
      } else {
        setLoadError('לא התקבלו נתוני רנטגן עבור דירה זו.');
      }
    } catch (err: any) {
      setLoadError(plainHebrewError(err, 'שגיאה בטעינת נתוני רנטגן דירה.'));
    } finally {
      setLoading(false);
    }
  };

  const loadMoreXRay = async () => {
    if (!selectedAptId || !hasMore || loadingMore) return;
    setLoadingMore(true);
    const nextPage = page + 1;
    try {
      const res = await authApiFetch<XRayApiResponse>(
        `/api/admin/apartments/${selectedAptId}/x-ray?page=${nextPage}&pageSize=50`
      );
      if (res?.success) {
        setTimelineData((prev) => {
          if (!prev) return res;
          const seen = new Set(prev.timeline.map((ev) => ev.id));
          const merged = [...prev.timeline];
          for (const ev of res.timeline || []) {
            if (!seen.has(ev.id)) merged.push(ev);
          }
          return { ...prev, timeline: merged };
        });
        setPage(res.page || nextPage);
        setHasMore(Boolean(res.hasMore));
      }
    } catch (err: any) {
      setLoadError(plainHebrewError(err, 'שגיאה בטעינת אירועים נוספים.'));
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (selectedAptId) {
      loadXRay(selectedAptId);
    }
  }, [selectedAptId]);

  useEffect(() => {
    const onRefreshed = () => {
      if (selectedAptId) loadXRay(selectedAptId);
    };
    window.addEventListener('app:data-refreshed', onRefreshed);
    return () => window.removeEventListener('app:data-refreshed', onRefreshed);
  }, [selectedAptId]);

  const counts = useMemo(() => {
    const all = timelineData?.timeline || [];
    return {
      ALL: all.length,
      OWNERSHIP: all.filter((e) => e.type === 'OWNERSHIP').length,
      SPLIT_OCCUPANCY: all.filter((e) => e.type === 'SPLIT_EVENT' || e.type === 'OCCUPANCY').length,
      CHARGES: all.filter(
        (e) => e.type === 'CHARGE' || e.type === 'SPECIAL_CHARGE' || e.type === 'ADJUSTMENT'
      ).length,
      PAYMENTS: all.filter((e) => e.type === 'PAYMENT').length,
      CANCELLATIONS_REFUNDS: all.filter((e) => e.type === 'CANCELLATION' || e.type === 'REFUND').length,
      SERVICE_CALLS: all.filter((e) => e.type === 'SERVICE_CALL').length
    };
  }, [timelineData]);

  const filteredTimeline = useMemo(() => {
    const all = timelineData?.timeline || [];
    const q = searchText.trim().toLowerCase();

    return all.filter((ev) => {
      if (timelineFilter === 'OWNERSHIP' && ev.type !== 'OWNERSHIP') return false;
      if (
        timelineFilter === 'SPLIT_OCCUPANCY' &&
        ev.type !== 'SPLIT_EVENT' &&
        ev.type !== 'OCCUPANCY'
      ) {
        return false;
      }
      if (
        timelineFilter === 'CHARGES' &&
        ev.type !== 'CHARGE' &&
        ev.type !== 'SPECIAL_CHARGE' &&
        ev.type !== 'ADJUSTMENT'
      ) {
        return false;
      }
      if (timelineFilter === 'PAYMENTS' && ev.type !== 'PAYMENT') return false;
      if (
        timelineFilter === 'CANCELLATIONS_REFUNDS' &&
        ev.type !== 'CANCELLATION' &&
        ev.type !== 'REFUND'
      ) {
        return false;
      }
      if (timelineFilter === 'SERVICE_CALLS' && ev.type !== 'SERVICE_CALL') return false;

      const evDate = String(ev.date || '').slice(0, 10);
      if (startDate && evDate && evDate < startDate) return false;
      if (endDate && evDate && evDate > endDate) return false;

      if (q) {
        const hay = `${ev.title} ${ev.description} ${ev.hebrewLabel} ${ev.ownerName || ''} ${ev.actor || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [timelineData, timelineFilter, searchText, startDate, endDate]);

  const hasSecondaryFilters = Boolean(searchText.trim() || startDate || endDate || timelineFilter !== 'ALL');

  const filterButtons: { id: TimelineFilter; label: string; activeClass: string }[] = [
    { id: 'ALL', label: `הכל (${counts.ALL})`, activeClass: 'bg-brand-900 text-white' },
    { id: 'OWNERSHIP', label: `בעלויות (${counts.OWNERSHIP})`, activeClass: 'bg-brand-700 text-white' },
    { id: 'SPLIT_OCCUPANCY', label: `פיצולים ותפוסה (${counts.SPLIT_OCCUPANCY})`, activeClass: 'bg-brand-700 text-white' },
    { id: 'CHARGES', label: `חיובים ומיוחדים (${counts.CHARGES})`, activeClass: 'bg-brand-800 text-white' },
    { id: 'PAYMENTS', label: `תשלומים (${counts.PAYMENTS})`, activeClass: 'bg-success-700 text-white' },
    { id: 'CANCELLATIONS_REFUNDS', label: `ביטולים והחזרים (${counts.CANCELLATIONS_REFUNDS})`, activeClass: 'bg-danger-700 text-white' },
    { id: 'SERVICE_CALLS', label: `קריאות שירות (${counts.SERVICE_CALLS})`, activeClass: 'bg-accent-700 text-white' }
  ];

  const renderEventVisuals = (ev: XRayTimelineEvent) => {
    switch (ev.type) {
      case 'PAYMENT':
        return {
          icon: <TrendingUp className="w-4 h-4 text-success-700" />,
          dotBg: 'bg-success-50 border-success-400',
          badgeColor: 'bg-success-100 text-success-900 border-success-200'
        };
      case 'CHARGE':
        return {
          icon: <TrendingDown className="w-4 h-4 text-sand-700" />,
          dotBg: 'bg-sand-100 border-sand-400',
          badgeColor: 'bg-sand-100 text-sand-800 border-sand-200'
        };
      case 'SPECIAL_CHARGE':
        return {
          icon: <Sparkles className="w-4 h-4 text-accent-700" />,
          dotBg: 'bg-accent-50 border-accent-400',
          badgeColor: 'bg-accent-100 text-accent-900 border-accent-200'
        };
      case 'ADJUSTMENT':
        return {
          icon: <SlidersHorizontal className="w-4 h-4 text-accent-700" />,
          dotBg: 'bg-accent-50 border-accent-400',
          badgeColor: 'bg-accent-100 text-accent-900 border-accent-200'
        };
      case 'CANCELLATION':
      case 'REFUND':
        return {
          icon: <RotateCcw className="w-4 h-4 text-danger-700" />,
          dotBg: 'bg-danger-50 border-danger-400',
          badgeColor: 'bg-danger-100 text-danger-900 border-danger-200'
        };
      case 'OWNERSHIP':
        return {
          icon: <User className="w-4 h-4 text-brand-700" />,
          dotBg: 'bg-brand-50 border-brand-400',
          badgeColor: 'bg-brand-100 text-brand-900 border-brand-200'
        };
      case 'SPLIT_EVENT':
      case 'OCCUPANCY':
        return {
          icon: <GitFork className="w-4 h-4 text-brand-700" />,
          dotBg: 'bg-brand-50 border-brand-400',
          badgeColor: 'bg-brand-100 text-brand-900 border-brand-200'
        };
      case 'SERVICE_CALL':
        return {
          icon: <Wrench className="w-4 h-4 text-brand-700" />,
          dotBg: 'bg-brand-50 border-brand-400',
          badgeColor: 'bg-brand-100 text-brand-900 border-brand-200'
        };
      default:
        return {
          icon: <Calendar className="w-4 h-4 text-sand-600" />,
          dotBg: 'bg-sand-100 border-sand-300',
          badgeColor: 'bg-sand-100 text-sand-700 border-sand-200'
        };
    }
  };

  return (
    <div className="space-y-5" dir="rtl">
      {/* Header and Apartment Selector */}
      <div className="bg-white rounded-3xl p-6 border border-sand-200/80 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 motif-arched bg-brand-800 text-white flex items-center justify-center shadow-xs shrink-0">
            <History className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-heading text-2xl font-black text-sand-900">
              רנטגן דירה — ציר זמן מלא
            </h2>
            <p className="text-xs text-sand-500 mt-0.5">
              תיעוד היסטורי מלא מ-{HISTORY_START_YEAR}: בעלויות, פיצולים וביטולי פיצול, תפוסת יחידות, חיובים, תשלומים, ביטולים, החזרים וקריאות שירות
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <label className="text-xs font-bold text-sand-700 whitespace-nowrap">בחר דירה:</label>
          <select
            aria-label="בחר דירה"
            value={selectedAptId}
            onChange={(e) => setSelectedAptId(e.target.value)}
            className="px-4 py-2.5 rounded-2xl border border-sand-300 bg-white text-sm font-bold text-brand-950 focus:ring-2 focus:ring-brand-700 cursor-pointer shadow-2xs"
          >
            <ApartmentOptions
              apartments={apartments}
              textOf={(a) => `דירה ${apartmentLabel(a)} (קומה ${a.floor})${a.isSplit ? ' • מפוצלת' : ''}`}
            />
          </select>
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadXRay(selectedAptId)}
            icon={<RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />}
          >
            רענן
          </Button>
        </div>
      </div>

      {/* Stats Summary */}
      {timelineData && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white rounded-2xl p-4 border border-sand-200 shadow-2xs">
            <span className="text-[12px] text-sand-500 font-semibold block">סך חיובים מצטבר</span>
            <span className="font-heading text-lg font-black text-sand-900 font-mono mt-1 block">
              {formatAgorot(timelineData.stats.totalChargedAgorot)}
            </span>
          </div>

          <div className="bg-white rounded-2xl p-4 border border-sand-200 shadow-2xs">
            <span className="text-[12px] text-sand-500 font-semibold block">סך תשלומים שנקלטו</span>
            <span className="font-heading text-lg font-black text-success-800 font-mono mt-1 block">
              {formatAgorot(timelineData.stats.totalPaidAgorot)}
            </span>
          </div>

          <div className="bg-white rounded-2xl p-4 border border-sand-200 shadow-2xs">
            <span className="text-[12px] text-sand-500 font-semibold block">
              יתרה מצטברת לדירה (לאחר החזרים)
            </span>
            <span
              className={`font-heading text-lg font-black font-mono mt-1 block ${
                timelineData.stats.balanceAgorot >= 0 ? 'text-brand-900' : 'text-danger-700'
              }`}
            >
              {formatAgorot(timelineData.stats.balanceAgorot)}
            </span>
          </div>

          <div className="bg-white rounded-2xl p-4 border border-sand-200 shadow-2xs">
            <span className="text-[12px] text-sand-500 font-semibold block">
              בעלויות · פיצולים · אירועים
            </span>
            <span className="font-heading text-base font-black text-sand-800 mt-1 block">
              {timelineData.stats.ownersCount} בעלויות · {timelineData.stats.splitEventsCount} פיצולים ·{' '}
              {timelineData.stats.totalTimelineEvents} אירועים
            </span>
          </div>
        </div>
      )}

      <XRayMonthStatusPanel timelineData={timelineData} statusYear={statusYear} setStatusYear={setStatusYear} />

      {/* Filter Bar */}
      <div className="bg-white rounded-2xl p-4 border border-sand-200 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {filterButtons.map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => setTimelineFilter(btn.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                timelineFilter === btn.id
                  ? `${btn.activeClass} shadow-xs`
                  : 'bg-sand-50 hover:bg-sand-100 text-sand-700 border border-sand-200'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-sand-100">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-sand-500 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="חיפוש חופשי בתיאור, בעלים, אסמכתא..."
              aria-label="חיפוש בהיסטוריית הדירה"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              className="w-full pr-9 pl-3 py-1.5 rounded-xl border border-sand-300 text-xs text-sand-800 focus:outline-none focus:ring-2 focus:ring-brand-700"
            />
          </div>

          <div className="flex items-center gap-1.5 text-xs text-sand-600">
            <span>מתאריך:</span>
            <input
              type="date"
              aria-label="מתאריך"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-2 py-1.5 rounded-xl border border-sand-300 text-xs font-mono focus:ring-2 focus:ring-brand-700"
            />
          </div>

          <div className="flex items-center gap-1.5 text-xs text-sand-600">
            <span>עד:</span>
            <input
              type="date"
              aria-label="עד תאריך"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-2 py-1.5 rounded-xl border border-sand-300 text-xs font-mono focus:ring-2 focus:ring-brand-700"
            />
          </div>

          {hasSecondaryFilters && (
            <button
              type="button"
              onClick={() => {
                setTimelineFilter('ALL');
                setSearchText('');
                setStartDate('');
                setEndDate('');
              }}
              className="inline-flex items-center gap-1 text-xs font-bold text-brand-800 hover:underline cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>איפוס סינון</span>
            </button>
          )}
        </div>
      </div>

      {/* Error Banner */}
      {loadError && (
        <div className="p-4 rounded-2xl bg-danger-50 border border-danger-200 text-danger-800 text-xs flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 font-semibold">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {loadError}
          </span>
          <Button variant="secondary" size="sm" onClick={() => loadXRay(selectedAptId)}>
            נסה שוב
          </Button>
        </div>
      )}

      {/* Timeline Stream */}
      {loading ? (
        <div className="bg-white rounded-3xl p-12 border border-sand-200 text-center">
          <RefreshCw className="w-8 h-8 text-brand-700 animate-spin mx-auto mb-2" />
          <p className="text-sand-600 font-medium text-sm">טוען ציר זמן מלא לדירה...</p>
        </div>
      ) : filteredTimeline.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 border border-sand-200 text-center space-y-2">
          <History className="w-12 h-12 text-sand-300 mx-auto" />
          <p className="text-sm font-bold text-sand-700">אין אירועים להצגה בסינון זה</p>
          <p className="text-xs text-sand-500">נסה לשנות את סוג האירועים או טווח התאריכים.</p>
        </div>
      ) : (
        <div className="bg-white rounded-3xl p-6 border border-sand-200/90 shadow-xs">
          <div className="relative border-r-2 border-sand-200 pr-6 mr-3 space-y-5">
            {filteredTimeline.map((item) => {
              const visual = renderEventVisuals(item);
              return (
                <div key={item.id} className="relative group">
                  <div
                    className={`absolute -right-[35px] top-1 w-8 h-8 rounded-full border-2 ${visual.dotBg} flex items-center justify-center shadow-xs transition-transform group-hover:scale-105`}
                  >
                    {visual.icon}
                  </div>

                  <div className="bg-sand-50/50 hover:bg-sand-50/90 rounded-2xl p-4 border border-sand-200/80 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-heading font-bold text-sm text-sand-900">
                          {item.title}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[12px] font-bold px-2.5 py-0.5 rounded-full border ${visual.badgeColor}`}
                        >
                          {item.hebrewLabel}
                        </span>
                      </div>
                      <p className="text-xs text-sand-600 leading-relaxed">{item.description}</p>
                      {(item.ownerName || item.actor) && (
                        <p className="text-[12px] text-sand-500">
                          {item.ownerName ? `בעל דירה: ${item.ownerName}` : ''}
                          {item.ownerName && item.actor ? ' · ' : ''}
                          {item.actor ? `בוצע ע״י: ${item.actor}` : ''}
                        </p>
                      )}
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 shrink-0 pt-2 sm:pt-0 border-t sm:border-0 border-sand-200">
                      <span className="text-xs font-mono text-sand-500">
                        {formatGregorianDate(item.date)}
                      </span>
                      {item.amountAgorot !== undefined && (
                        <span
                          className={`font-heading font-black text-sm font-mono ${
                            item.type === 'PAYMENT'
                              ? 'text-success-800'
                              : item.type === 'REFUND' || item.type === 'CANCELLATION'
                                ? 'text-danger-700'
                                : 'text-sand-900'
                          }`}
                        >
                          {item.type === 'PAYMENT' ? '+' : ''}
                          {formatAgorot(item.amountAgorot)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {hasMore && (
            <div className="mt-6 pt-4 border-t border-sand-100 flex justify-center">
              <Button
                variant="outline"
                size="sm"
                onClick={loadMoreXRay}
                disabled={loadingMore}
                icon={<RefreshCw className={`w-4 h-4 ${loadingMore ? 'animate-spin' : ''}`} />}
              >
                {loadingMore ? 'טוען אירועים נוספים...' : 'טען עוד אירועים (50 נוספים)'}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
