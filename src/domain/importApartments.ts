/**
 * Excel import: apartment cells are written as labels ("א׳-1", "א1", "א 1"), split-apartment
 * units as "ב׳-a3" (SPEC A6, apartment numbering). This module turns a cell into the internal
 * apartment number used by the import and the ledger. A plain number is refused: with numbering
 * per entrance "7" is ambiguous, so the entrance is always required.
 */
import type { Apartment, EntranceId } from '../types';
import { ApartmentLabelSource, UnitLetter, apartmentLabel, parseFullApartmentRef, resolveEntrance, resolveEntranceNumber, ENTRANCE_ORDER } from './apartmentLabel';

/** The building's apartments for the import: the live list when available, else the original layout. */
export type ImportApartmentList = Array<ApartmentLabelSource & { apartmentNumber: number; isSplit?: boolean }>;

const ORIGINAL_LAYOUT: Record<EntranceId, number[]> = {
  'א': [1, 2, 3, 4, 5, 6],
  'ב': [7, 8, 9, 10, 11, 12],
  'ג': [13, 14, 15, 16, 17, 18, 19, 20, 21]
};
const ORIGINAL_SPLITS = new Set([9, 11, 14, 20]);

/** The original layout as an apartment list (א 1-6, ב 1-6, ג 1-9). */
export function originalLayoutApartments(): ImportApartmentList {
  return ENTRANCE_ORDER.flatMap((entrance) =>
    ORIGINAL_LAYOUT[entrance].map((apartmentNumber, i) => ({
      apartmentNumber,
      entrance,
      entranceNumber: i + 1,
      isSplit: ORIGINAL_SPLITS.has(apartmentNumber)
    }))
  );
}

export interface ResolvedImportApartment {
  apartmentNumber: number;
  unitLetter?: UnitLetter;
  /** "א׳-1" or, for a unit, "ב׳-a3". */
  label: string;
}

export const IMPORT_APARTMENT_HINT = 'יש לכתוב כניסה ומספר דירה, למשל א׳-1 (או א1)';

export function resolveImportApartmentCell(
  raw: unknown,
  apartments?: Array<Partial<Apartment> & ApartmentLabelSource> | null
): ResolvedImportApartment | null {
  const ref = parseFullApartmentRef(String(raw ?? ''));
  if (!ref) return null;
  const list: ImportApartmentList = apartments && apartments.length
    ? (apartments.filter((a) => Number.isFinite(Number(a.apartmentNumber))) as ImportApartmentList)
    : originalLayoutApartments();
  const apt = list.find((a) => resolveEntrance(a) === ref.entrance && resolveEntranceNumber(a) === ref.number);
  if (!apt) return null;
  return {
    apartmentNumber: Number(apt.apartmentNumber),
    ...(ref.unitLetter ? { unitLetter: ref.unitLetter } : {}),
    label: apartmentLabel(apt, ref.unitLetter)
  };
}

/** A list cell ("א׳-3, א׳-4"): the resolved apartments and the parts that could not be read. */
export function resolveImportApartmentList(
  raw: unknown,
  apartments?: Array<Partial<Apartment> & ApartmentLabelSource> | null
): { apartments: ResolvedImportApartment[]; invalid: string[] } {
  const parts = String(raw ?? '')
    .split(/[,;|\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const resolved: ResolvedImportApartment[] = [];
  const invalid: string[] = [];
  for (const part of parts) {
    const r = resolveImportApartmentCell(part, apartments);
    if (r) resolved.push(r);
    else invalid.push(part);
  }
  return { apartments: resolved, invalid };
}

/** Label of an internal apartment number within the given list (or the original layout). */
export function labelForInternalNumberIn(
  apartmentNumber: number,
  apartments?: Array<Partial<Apartment> & ApartmentLabelSource> | null
): string {
  const apt = (apartments || []).find((a) => Number(a.apartmentNumber) === apartmentNumber);
  return apartmentLabel(apt || { apartmentNumber });
}

/** Internal numbers of the split apartments in the given list (or the original layout). */
export function splitApartmentNumbers(apartments?: Array<Partial<Apartment> & ApartmentLabelSource> | null): Set<number> {
  const list = apartments && apartments.length ? apartments : originalLayoutApartments();
  return new Set(list.filter((a) => a.isSplit).map((a) => Number(a.apartmentNumber)));
}
