import { useSyncExternalStore } from 'react';
import {
  buildingIdentityFrom,
  committeeDisplayName,
  EMPTY_BUILDING_IDENTITY,
  type BuildingIdentity
} from '../domain/buildingIdentity';

/**
 * The building identity shown in the screens. It comes only from the building settings, through
 * data the layouts already load (admin overview, owner portal data) and the settings save, so it
 * costs no extra reads. Before sign-in (login, verify page) it stays empty and screens use the
 * neutral wording of src/domain/buildingIdentity.ts.
 */
let current: BuildingIdentity = EMPTY_BUILDING_IDENTITY;
const listeners = new Set<() => void>();

export function setBuildingIdentity(raw: unknown): void {
  if (!raw) return;
  const next = buildingIdentityFrom(raw);
  if (next.name === current.name && next.address === current.address && next.city === current.city) return;
  current = next;
  if (typeof document !== 'undefined') document.title = committeeDisplayName(next);
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useBuildingIdentity(): BuildingIdentity {
  return useSyncExternalStore(subscribe, () => current, () => current);
}

/** The current identity outside React (initial state of forms and panels). */
export function getBuildingIdentitySnapshot(): BuildingIdentity {
  return current;
}
