import type { BuildingDocument } from '../types';
import { auth } from '../firebase';

/**
 * The building-documents archive list (GET /api/documents), kept for the session so that opening
 * the archive again does not read every document again. The screen writes its own changes (upload,
 * share toggle, delete) back here; the cache is per signed-in user and is dropped on
 * 'app:data-refreshed' and by the screen's refresh button.
 */
const cache = new Map<string, BuildingDocument[]>();
const keyOf = () => auth.currentUser?.uid || '';

if (typeof window !== 'undefined') {
  window.addEventListener('app:data-refreshed', () => cache.clear());
}

export function cachedArchiveDocuments(): BuildingDocument[] | undefined {
  return cache.get(keyOf());
}

export function storeArchiveDocuments(documents: BuildingDocument[]): void {
  cache.set(keyOf(), documents);
}

/** An expense was saved or deleted: its invoice entry in the archive may have changed. */
export function clearArchiveDocuments(): void {
  cache.clear();
}
