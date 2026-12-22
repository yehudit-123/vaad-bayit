/**
 * Grouping by entrance for lists and pickers (SPEC A3: a visible heading per entrance in every
 * view). Apartments belong to one entrance; an owner with apartments in several entrances appears
 * in each of those entrances, with a note naming the other entrances.
 */
import type { EntranceId } from '../types';
import {
  ApartmentLabelSource,
  ENTRANCE_ORDER,
  compareApartments,
  entranceLabel,
  parseFullApartmentRef,
  resolveEntrance,
  sortApartments
} from './apartmentLabel';

export interface OwnerEntranceItem<T, A extends ApartmentLabelSource> {
  owner: T;
  /** The owner's apartments in this entrance, sorted. */
  apartments: A[];
  /** Other entrances where the owner also has apartments (for the small note). */
  otherEntrances: EntranceId[];
}

export interface OwnerEntranceGroup<T, A extends ApartmentLabelSource> {
  entrance: EntranceId;
  items: Array<OwnerEntranceItem<T, A>>;
}

/**
 * Owners grouped by entrance, in entrance order. Inside an entrance, owners are sorted by their
 * first apartment there. Owners without apartments are returned separately.
 */
export function groupOwnersByEntrance<T, A extends ApartmentLabelSource>(
  owners: T[],
  apartmentsOf: (owner: T) => A[]
): { groups: Array<OwnerEntranceGroup<T, A>>; withoutApartments: T[] } {
  const groups: Array<OwnerEntranceGroup<T, A>> = ENTRANCE_ORDER.map((entrance) => ({ entrance, items: [] }));
  const withoutApartments: T[] = [];
  for (const owner of owners) {
    const apartments = sortApartments(apartmentsOf(owner) || []);
    if (apartments.length === 0) {
      withoutApartments.push(owner);
      continue;
    }
    const entrances = ENTRANCE_ORDER.filter((e) => apartments.some((a) => resolveEntrance(a) === e));
    for (const entrance of entrances) {
      groups[ENTRANCE_ORDER.indexOf(entrance)].items.push({
        owner,
        apartments: apartments.filter((a) => resolveEntrance(a) === entrance),
        otherEntrances: entrances.filter((e) => e !== entrance)
      });
    }
  }
  for (const g of groups) {
    g.items.sort((x, y) => compareApartments(x.apartments[0], y.apartments[0]));
  }
  return { groups: groups.filter((g) => g.items.length > 0), withoutApartments };
}

/** "גם בכניסה ב׳" / "גם בכניסות ב׳, ג׳" (empty when the owner is in one entrance only). */
export function otherEntrancesNote(otherEntrances: EntranceId[]): string {
  if (!otherEntrances.length) return '';
  const names = otherEntrances.map((e) => entranceLabel(e)).join(', ');
  return otherEntrances.length === 1 ? `גם בכניסה ${names}` : `גם בכניסות ${names}`;
}

/** Heading text of an entrance section: "כניסה א׳". */
export function entranceHeading(entrance: EntranceId | string): string {
  return `כניסה ${entranceLabel(entrance)}`;
}

/**
 * Apartments of a record that keeps only labels and internal numbers (debtor candidates, log
 * entries): read back from the stored labels, else from the internal numbers (original layout).
 */
export function labelSourcesOf(item: { apartmentLabels?: string[] | null; apartmentNumbers?: number[] | null }): ApartmentLabelSource[] {
  const fromLabels = (item.apartmentLabels || [])
    .map((l) => parseFullApartmentRef(l))
    .filter((r): r is NonNullable<typeof r> => Boolean(r))
    .map((r) => ({ entrance: r.entrance, entranceNumber: r.number }));
  if (fromLabels.length) return fromLabels;
  return (item.apartmentNumbers || []).map((n) => ({ apartmentNumber: n }));
}
