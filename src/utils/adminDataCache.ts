import type { Apartment, OccupancyHistoryRecord, OwnerAccount, OwnershipHistoryRecord, RateRecord } from '../types';
import { auth } from '../firebase';
import { authApiFetch } from './apiClient';

/**
 * Admin data read once per session and shared by every screen that needs it, instead of each
 * screen reading it again (or reading whole collections directly from the browser):
 *  - GET /api/admin/secondary-metadata: owner accounts, occupancy and ownership history;
 *  - GET /api/admin/overview: the layout loads it fresh on every mount (`force`), and the result
 *    is kept here for screens that need the apartments or rates (data entry, the fallbacks of the
 *    building and owners screens).
 * Per signed-in user; dropped on 'app:data-refreshed' (every admin change dispatches it or forces
 * a reload, which replaces the cached value).
 */
export interface SecondaryMetadata {
  success?: boolean;
  owners: OwnerAccount[];
  occupancyRecords: OccupancyHistoryRecord[];
  ownershipRecords: OwnershipHistoryRecord[];
}

const cache = new Map<string, Promise<any>>();
const keyOf = (name: string) => `${auth.currentUser?.uid || ''}|${name}`;

if (typeof window !== 'undefined') {
  window.addEventListener('app:data-refreshed', () => cache.clear());
}

function cached<T>(name: string, url: string, force = false): Promise<T> {
  const key = keyOf(name);
  if (!force && cache.has(key)) return cache.get(key)!;
  const request = authApiFetch<T>(url);
  cache.set(key, request);
  request.catch(() => {
    if (cache.get(key) === request) cache.delete(key); // a failed read is tried again next time
  });
  return request;
}

export function fetchSecondaryMetadata(options: { force?: boolean } = {}): Promise<SecondaryMetadata> {
  return cached<SecondaryMetadata>('secondary-metadata', '/api/admin/secondary-metadata', options.force);
}

/** The admin overview; `T` is the caller's view of the response (it always has apartments and rates). */
export function fetchAdminOverview<T extends { apartments?: Apartment[]; rates?: RateRecord[] }>(options: { force?: boolean } = {}): Promise<T> {
  return cached<T>('overview', '/api/admin/overview', options.force);
}
