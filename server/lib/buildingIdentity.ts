import { adminDb } from './firebase';
import { buildingIdentityFrom, EMPTY_BUILDING_IDENTITY, type BuildingIdentity } from '../../src/domain/buildingIdentity';

/**
 * The building identity from the building settings (one source: `building/main`, with the older
 * `buildings/building_main` as fallback). Cached for a minute so messages, PDFs and summaries do
 * not add reads; the settings save refreshes the cache right away.
 */
const TTL_MS = 60_000;
let cache: { value: BuildingIdentity; at: number } | null = null;

export async function getBuildingIdentity(): Promise<BuildingIdentity> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  try {
    let snap = await adminDb.collection('building').doc('main').get();
    if (!snap.exists) snap = await adminDb.collection('buildings').doc('building_main').get();
    const value = snap.exists ? buildingIdentityFrom(snap.data()) : { ...EMPTY_BUILDING_IDENTITY };
    cache = { value, at: Date.now() };
    return value;
  } catch (err) {
    console.warn('[BuildingIdentity] could not read the building settings:', (err as Error)?.message);
    return cache?.value || { ...EMPTY_BUILDING_IDENTITY };
  }
}

/** Called after the building settings are saved (or seeded) with the new document data. */
export function refreshBuildingIdentityCache(raw?: unknown): void {
  cache = raw ? { value: buildingIdentityFrom(raw), at: Date.now() } : null;
}
