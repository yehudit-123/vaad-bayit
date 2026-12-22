import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BuildingExpense } from '../../../types';
import { addMonths } from '../../../domain/allocation';
import { authApiFetch } from '../../../utils/apiClient';

/**
 * The expenses the annual budget needs (computeAnnualBudget reads only these months): the trailing
 * 12 months up to `currentMonth` (expected variable expenses) and the selected year (actuals).
 * Each month range is read once per screen visit (about 4 expenses a month) instead of the whole
 * expenses collection; `reset` drops the cache after a change.
 */
export function budgetMonthRanges(currentMonth: string, year: number): Array<{ from: string; to: string }> {
  const trailing = { from: addMonths(currentMonth, -11), to: currentMonth };
  const ofYear = { from: `${year}-01`, to: `${year}-12` };
  if (ofYear.from >= trailing.from && ofYear.to <= trailing.to) return [trailing];
  return [trailing, ofYear];
}

const keyOf = (r: { from: string; to: string }) => `${r.from}..${r.to}`;

export function useBudgetExpenses(active: boolean, currentMonth: string, year: number, fallback: BuildingExpense[]) {
  const [cache, setCache] = useState<Record<string, BuildingExpense[]>>({});
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(new Set<string>());
  const generation = useRef(0);
  const ranges = useMemo(() => budgetMonthRanges(currentMonth, year), [currentMonth, year]);

  useEffect(() => {
    if (!active || failed) return;
    const gen = generation.current;
    for (const range of ranges) {
      const key = keyOf(range);
      if (cache[key] || inFlight.current.has(key)) continue;
      inFlight.current.add(key);
      authApiFetch<{ success: boolean; expenses: BuildingExpense[] }>(
        `/api/expenses?mode=budget&from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`
      )
        .then((res) => {
          if (gen === generation.current && res?.success) setCache((prev) => ({ ...prev, [key]: res.expenses || [] }));
        })
        .catch(() => {
          if (gen === generation.current) setFailed(true);
        })
        .finally(() => inFlight.current.delete(key));
    }
  }, [active, failed, ranges, cache]);

  const reset = useCallback(() => {
    generation.current++;
    inFlight.current.clear();
    setCache({});
    setFailed(false);
  }, []);

  // Until both ranges are read: null (the screen shows its current list, as before the budget loads).
  const expenses = useMemo<BuildingExpense[] | null>(() => {
    if (failed) return fallback;
    if (!ranges.every((r) => cache[keyOf(r)])) return null;
    const byId = new Map<string, BuildingExpense>();
    for (const r of ranges) for (const e of cache[keyOf(r)]) byId.set(e.id, e);
    return [...byId.values()].sort((a, b) => (b.date || b.month || '').localeCompare(a.date || a.month || ''));
  }, [failed, fallback, ranges, cache]);

  return { expenses, reset };
}
