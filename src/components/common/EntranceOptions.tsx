import React from 'react';
import type { EntranceId } from '../../types';
import { ApartmentLabelSource, apartmentLabel, groupByEntrance } from '../../domain/apartmentLabel';
import { entranceHeading, groupOwnersByEntrance, otherEntrancesNote } from '../../domain/entranceGroups';

/**
 * Picker options grouped by entrance (SPEC A3): one <optgroup label="כניסה א׳"> per entrance.
 * <option> cannot hold elements, so the text comes from the plain label function.
 */
export function ApartmentOptions<A extends ApartmentLabelSource & { id: string }>({
  apartments,
  valueFor,
  textOf
}: {
  apartments: A[];
  valueFor?: (apt: A) => string | number;
  textOf?: (apt: A) => string;
}): React.ReactElement {
  return (
    <>
      {groupByEntrance(apartments).map((g) => (
        <optgroup key={g.entrance} label={entranceHeading(g.entrance)} data-entrance-group={g.entrance}>
          {g.apartments.map((a) => (
            <option key={a.id} value={valueFor ? valueFor(a) : a.id}>
              {textOf ? textOf(a) : `דירה ${apartmentLabel(a)}`}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

/**
 * Owner picker options grouped by entrance. An owner with apartments in several entrances is listed
 * under each of them, with "גם בכניסה ב׳". Owners without apartments come last, in their own group.
 */
export function OwnerOptions<T extends { id: string; name: string }, A extends ApartmentLabelSource>({
  owners,
  apartmentsOf,
  textOf
}: {
  owners: T[];
  apartmentsOf: (owner: T) => A[];
  textOf?: (owner: T, apartmentsHere: A[]) => string;
}): React.ReactElement {
  const { groups, withoutApartments } = groupOwnersByEntrance(owners, apartmentsOf);
  const text = (o: T, apts: A[], others: EntranceId[]) => {
    const base = textOf ? textOf(o, apts) : `${o.name} · ${apts.map((a) => apartmentLabel(a)).join(', ')}`;
    const note = otherEntrancesNote(others);
    return note ? `${base} (${note})` : base;
  };
  return (
    <>
      {groups.map((g) => (
        <optgroup key={g.entrance} label={entranceHeading(g.entrance)} data-entrance-group={g.entrance}>
          {g.items.map((it) => (
            <option key={`${g.entrance}-${it.owner.id}`} value={it.owner.id}>
              {text(it.owner, it.apartments, it.otherEntrances)}
            </option>
          ))}
        </optgroup>
      ))}
      {withoutApartments.length > 0 && (
        <optgroup label="ללא דירה">
          {withoutApartments.map((o) => (
            <option key={`none-${o.id}`} value={o.id}>
              {textOf ? textOf(o, []) : o.name}
            </option>
          ))}
        </optgroup>
      )}
    </>
  );
}
