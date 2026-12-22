import type { LedgerEntry } from '../types';
import { auth } from '../firebase';
import { authApiFetch } from './apiClient';

/**
 * The owner's payment history (GET /api/owner/payments-history), 50 payments per page, newest
 * month first. A selection is one year ('2026') or 'all'. The first page is read once per session
 * and shared by the payments and transparency screens; "טען עוד" appends the next page to the same
 * cached selection. The cache is per signed-in user, owner account and selection, is dropped on
 * 'app:data-refreshed' and on a page load (a card payment returns with one), and a receipt issued
 * on either screen is written into it.
 */
export interface OwnerPaymentsHistory {
  payments: LedgerEntry[];
  /** Cursor of the next page, or null when everything is loaded. */
  nextCursor: string | null;
  /** CONFIRMED payments of the whole selection (not only the loaded pages). */
  totals?: { count: number; amountAgorot: number; receiptsIssued: number };
}

interface PageResponse {
  success: boolean;
  payments: LedgerEntry[];
  nextCursor: string | null;
  totals?: { count: number; amountAgorot: number; receiptsIssued: number };
}

const cache = new Map<string, Promise<OwnerPaymentsHistory>>();

const keyOf = (ownerAccountId: string, selection: string) => `${auth.currentUser?.uid || ''}|${ownerAccountId}|${selection}`;

if (typeof window !== 'undefined') {
  window.addEventListener('app:data-refreshed', () => cache.clear());
}

function fetchPage(ownerAccountId: string, selection: string, cursor: string | null): Promise<PageResponse> {
  const params = new URLSearchParams({ ownerAccountId });
  if (selection !== 'all') params.set('year', selection);
  if (cursor) params.set('cursor', cursor);
  else params.set('withTotals', '1');
  return authApiFetch<PageResponse>(`/api/owner/payments-history?${params.toString()}`).then((res) => {
    if (!res?.success || !Array.isArray(res.payments)) throw new Error('payments history unavailable');
    return res;
  });
}

function remember(key: string, request: Promise<OwnerPaymentsHistory>, fallback?: Promise<OwnerPaymentsHistory>) {
  cache.set(key, request);
  request.catch(() => {
    if (cache.get(key) !== request) return;
    if (fallback) cache.set(key, fallback); // a failed "load more" keeps what was already loaded
    else cache.delete(key); // a failed first read is tried again next time
  });
  return request;
}

/** The first page of a selection (cached). */
export function fetchOwnerPaymentsHistory(
  ownerAccountId: string,
  selection: string = 'all',
  options: { force?: boolean } = {}
): Promise<OwnerPaymentsHistory> {
  const key = keyOf(ownerAccountId, selection);
  if (!options.force && cache.has(key)) return cache.get(key)!;
  const request = fetchPage(ownerAccountId, selection, null).then((res) => ({
    payments: res.payments,
    nextCursor: res.nextCursor,
    totals: res.totals
  }));
  return remember(key, request);
}

/** Appends the next page of a selection to the cached history. */
export function loadMoreOwnerPayments(ownerAccountId: string, selection: string = 'all'): Promise<OwnerPaymentsHistory> {
  const key = keyOf(ownerAccountId, selection);
  const current = cache.get(key) || fetchOwnerPaymentsHistory(ownerAccountId, selection);
  const request = current.then(async (loaded) => {
    if (!loaded.nextCursor) return loaded;
    const res = await fetchPage(ownerAccountId, selection, loaded.nextCursor);
    const seen = new Set(loaded.payments.map((p) => p.id));
    return {
      payments: [...loaded.payments, ...res.payments.filter((p) => !seen.has(p.id))],
      nextCursor: res.nextCursor,
      totals: loaded.totals
    };
  });
  return remember(key, request, current);
}

/** Keeps every cached selection in step with a receipt issued on a screen. */
export function patchCachedOwnerPayment(ownerAccountId: string, paymentId: string, patch: Partial<LedgerEntry>): void {
  const prefix = `${auth.currentUser?.uid || ''}|${ownerAccountId}|`;
  for (const [key, current] of cache.entries()) {
    if (!key.startsWith(prefix)) continue;
    cache.set(
      key,
      current.then((h) => ({ ...h, payments: h.payments.map((p) => (p.id === paymentId ? { ...p, ...patch } : p)) }))
    );
  }
}
