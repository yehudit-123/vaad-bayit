import { useEffect, useState } from 'react';
import { authApiFetch } from '../../utils/apiClient';
import type { MonthOutflow } from '../../domain/monthlyAggregates';

export interface YearOutflows {
  byMonth: Record<string, number>; // YYYY-MM -> expenses + refunds (agorot)
  totalAgorot: number;
  loaded: boolean;
}

/**
 * Expenses and refunds per month of a year, from the monthly report aggregates (the figures of
 * the income and expense report). Refetched when the year changes or after a data refresh.
 */
export function useYearOutflows(year: number): YearOutflows {
  const [state, setState] = useState<YearOutflows>({ byMonth: {}, totalAgorot: 0, loaded: false });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const onRefreshed = () => setTick((t) => t + 1);
    window.addEventListener('app:data-refreshed', onRefreshed);
    return () => window.removeEventListener('app:data-refreshed', onRefreshed);
  }, []);

  useEffect(() => {
    let cancelled = false;
    authApiFetch<{ success: boolean; months: MonthOutflow[]; totalAgorot: number }>(`/api/admin/reports/month-totals?year=${year}`)
      .then((res) => {
        if (cancelled || !res?.success) return;
        const byMonth: Record<string, number> = {};
        for (const m of res.months || []) byMonth[m.month] = m.totalAgorot;
        setState({ byMonth, totalAgorot: res.totalAgorot || 0, loaded: true });
      })
      .catch(() => {
        if (!cancelled) setState({ byMonth: {}, totalAgorot: 0, loaded: false });
      });
    return () => {
      cancelled = true;
    };
  }, [year, tick]);

  return state;
}
