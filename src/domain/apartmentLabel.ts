/**
 * Apartment labels (SPEC A3, "Apartment numbering"): apartments are numbered per entrance.
 *
 * The ONE place that builds the label shown everywhere: "א׳-1" for an apartment and
 * "א׳-a1" / "א׳-b1" for the two units of a split apartment (the unit letter comes BEFORE the
 * number). Every screen, PDF, notification,
 * report, Excel file and the bank import use these helpers; nothing else formats an apartment.
 *
 * The internal apartment id ("apt-7") and the internal `apartmentNumber` (1-21) never change and
 * stay the key of every reference (ledger, summaries, history). `entranceNumber` (number within
 * the entrance) and the unit `letter` are display data, edited in the building screen. Documents
 * written before they existed fall back to the building's original layout
 * (entrance א = 1-6, ב = 7-12, ג = 13-21), so older data shows the right label without a migration.
 */
import type { EntranceId } from '../types';

export type UnitLetter = 'a' | 'b';

export const ENTRANCE_ORDER: EntranceId[] = ['א', 'ב', 'ג'];

/** First internal apartment number of each entrance in the original layout (fallback only). */
const LEGACY_ENTRANCE_START: Record<EntranceId, number> = { 'א': 1, 'ב': 7, 'ג': 13 };
const LEGACY_ENTRANCE_SIZE: Record<EntranceId, number> = { 'א': 6, 'ב': 6, 'ג': 9 };

/** Hebrew geresh (U+05F3) after the entrance letter: "א׳". */
export const GERESH = '׳';
/** Separator between entrance and number: a hyphen, no spaces ("א׳-1"). */
export const LABEL_SEPARATOR = '-';

export interface ApartmentLabelSource {
  apartmentNumber?: number | null;
  entrance?: EntranceId | string | null;
  entranceNumber?: number | null;
}

export interface UnitLabelSource {
  id?: string;
  name?: string;
  letter?: UnitLetter | string | null;
}

function isEntrance(value: unknown): value is EntranceId {
  return value === 'א' || value === 'ב' || value === 'ג';
}

/** Entrance from the original layout, by internal apartment number. */
export function legacyEntranceOf(apartmentNumber: number): EntranceId {
  if (apartmentNumber >= LEGACY_ENTRANCE_START['ג']) return 'ג';
  if (apartmentNumber >= LEGACY_ENTRANCE_START['ב']) return 'ב';
  return 'א';
}

/** Number within the entrance in the original layout (fallback for documents without `entranceNumber`). */
export function legacyEntranceNumber(apartmentNumber: number, entrance?: EntranceId | string | null): number {
  const ent = isEntrance(entrance) ? entrance : legacyEntranceOf(apartmentNumber);
  const local = apartmentNumber - LEGACY_ENTRANCE_START[ent] + 1;
  return local >= 1 && local <= LEGACY_ENTRANCE_SIZE[ent] ? local : apartmentNumber;
}

export function resolveEntrance(src: ApartmentLabelSource): EntranceId {
  if (isEntrance(src.entrance)) return src.entrance;
  return legacyEntranceOf(Number(src.apartmentNumber) || 1);
}

export function resolveEntranceNumber(src: ApartmentLabelSource): number {
  const n = Number(src.entranceNumber);
  if (Number.isInteger(n) && n >= 1) return n;
  return legacyEntranceNumber(Number(src.apartmentNumber) || 0, src.entrance);
}

/** "א׳" */
export function entranceLabel(entrance: EntranceId | string): string {
  return `${entrance}${GERESH}`;
}

/** Unit letter: the stored one, else by position / id (unit-1 = a, unit-2 = b). */
export function unitLetterOf(unit: UnitLabelSource | null | undefined, index = 0): UnitLetter {
  const stored = String(unit?.letter || '').toLowerCase();
  if (stored === 'a' || stored === 'b') return stored;
  if (unit?.id === 'unit-2') return 'b';
  if (unit?.id === 'unit-1') return 'a';
  return index === 1 ? 'b' : 'a';
}

/** The number part: "1", or "a1" for a unit (letter first). */
export function apartmentNumberPart(src: ApartmentLabelSource, unitLetter?: UnitLetter | null): string {
  return `${unitLetter || ''}${resolveEntranceNumber(src)}`;
}

/** "א׳-1" for an apartment, "א׳-a1" for a unit of a split apartment. */
export function apartmentLabel(src: ApartmentLabelSource, unitLetter?: UnitLetter | null): string {
  return `${entranceLabel(resolveEntrance(src))}${LABEL_SEPARATOR}${apartmentNumberPart(src, unitLetter)}`;
}

/** Label of one unit of a split apartment: "ב׳-a3". */
export function unitLabel(apt: ApartmentLabelSource, unit: UnitLabelSource | null | undefined, index = 0): string {
  return apartmentLabel(apt, unitLetterOf(unit, index));
}

/** Labels of a split apartment's two units: "ב׳-a3, ב׳-b3". */
export function unitsLabel(apt: ApartmentLabelSource & { units?: UnitLabelSource[] | null }): string {
  const units = apt.units && apt.units.length >= 2 ? apt.units.slice(0, 2) : [{ id: 'unit-1' }, { id: 'unit-2' }];
  return units.map((u, i) => unitLabel(apt, u, i)).join(', ');
}

/** Sort key: entrance order, then number within the entrance, then internal number. */
export function compareApartments(a: ApartmentLabelSource, b: ApartmentLabelSource): number {
  const ea = ENTRANCE_ORDER.indexOf(resolveEntrance(a));
  const eb = ENTRANCE_ORDER.indexOf(resolveEntrance(b));
  if (ea !== eb) return ea - eb;
  const na = resolveEntranceNumber(a);
  const nb = resolveEntranceNumber(b);
  if (na !== nb) return na - nb;
  return (Number(a.apartmentNumber) || 0) - (Number(b.apartmentNumber) || 0);
}

export function sortApartments<T extends ApartmentLabelSource>(list: T[]): T[] {
  return list.slice().sort(compareApartments);
}

/** Several apartments, sorted: "א׳-1, ג׳-8". */
export function apartmentListLabel(list: ApartmentLabelSource[]): string {
  return sortApartments(list).map((a) => apartmentLabel(a)).join(', ');
}

/** Label for records that keep only the internal number (older documents): original layout. */
export function labelForInternalNumber(apartmentNumber: number): string {
  return apartmentLabel({ apartmentNumber });
}

/** Group apartments by entrance in entrance order, each group sorted (entrance dividers on screens). */
export function groupByEntrance<T extends ApartmentLabelSource>(list: T[]): Array<{ entrance: EntranceId; apartments: T[] }> {
  return ENTRANCE_ORDER.map((entrance) => ({
    entrance,
    apartments: sortApartments(list.filter((a) => resolveEntrance(a) === entrance))
  })).filter((g) => g.apartments.length > 0);
}

// ---------------------------------------------------------------------------
// Parsing: search box, Excel import and bank descriptions
// ---------------------------------------------------------------------------

export interface ApartmentRef {
  entrance?: EntranceId;
  number: number;
  unitLetter?: UnitLetter;
}

/** Strip geresh / apostrophes, hyphens, middle dots, "כניסה" / "דירה" and spaces. */
function compactQuery(text: string): string {
  return String(text || '')
    .normalize('NFC')
    .replace(/[⁦-⁩‎‏]/g, '')
    .replace(/כניסה|דירה/g, '')
    .replace(/[׳״'"`’·•.,:\-_/\s]/g, '')
    .toLowerCase();
}

/**
 * Parses the common ways of typing an apartment: "א1", "א 1", "א׳ 1", "א-1", "א׳-1", "א-a1", "a1",
 * "1" (also the older order with the letter after the number: "1a", "א1a").
 * Returns null when the text is not an apartment reference (callers then search names).
 */
export function parseApartmentRef(text: string): ApartmentRef | null {
  const compact = compactQuery(text);
  if (!compact) return null;
  const toRef = (ent: string | undefined, num: string, letter: string | undefined): ApartmentRef => ({
    ...(ent ? { entrance: ent as EntranceId } : {}),
    number: Number(num),
    ...(letter ? { unitLetter: letter as UnitLetter } : {})
  });
  const forward = /^([אבג])?([ab])?(\d{1,2})([ab])?$/.exec(compact);
  if (forward && !(forward[2] && forward[4])) return toRef(forward[1], forward[3], forward[2] || forward[4]);
  // Text copied from a left-to-right context can arrive reversed: "a1א" / "1א".
  const reversed = /^([ab])?(\d{1,2})([ab])?([אבג])$/.exec(compact);
  if (reversed && !(reversed[1] && reversed[3])) return toRef(reversed[4], reversed[2], reversed[1] || reversed[3]);
  return null;
}

/** Same as parseApartmentRef, but the entrance is required (Excel import). */
export function parseFullApartmentRef(text: string): ApartmentRef | null {
  const ref = parseApartmentRef(text);
  return ref && ref.entrance ? ref : null;
}

/** Does an apartment match a parsed reference? A unit letter matches only split apartments. */
export function apartmentMatchesRef(
  apt: ApartmentLabelSource & { isSplit?: boolean },
  ref: ApartmentRef
): boolean {
  if (ref.entrance && resolveEntrance(apt) !== ref.entrance) return false;
  if (resolveEntranceNumber(apt) !== ref.number) return false;
  if (ref.unitLetter && apt.isSplit === false) return false;
  return true;
}

/**
 * Search helper for lists: true when `query` is an apartment reference matching `apt`.
 * Returns null when the query is not an apartment reference at all (search by name instead).
 */
export function apartmentMatchesQuery(
  apt: ApartmentLabelSource & { isSplit?: boolean },
  query: string
): boolean | null {
  const ref = parseApartmentRef(query);
  if (!ref) return null;
  return apartmentMatchesRef(apt, ref);
}

/** Find the apartment a reference points to (entrance required for a unique match). */
export function findApartmentByRef<T extends ApartmentLabelSource & { isSplit?: boolean }>(
  apartments: T[],
  ref: ApartmentRef | null
): T | undefined {
  if (!ref || !ref.entrance) return undefined;
  return apartments.find((a) => apartmentMatchesRef(a, ref));
}

/** Validation for the building screen: numbers are unique within an entrance. */
export function findNumberingConflict(
  apartments: Array<ApartmentLabelSource & { id: string }>,
  candidate: { id: string; entrance: EntranceId; entranceNumber: number }
): (ApartmentLabelSource & { id: string }) | undefined {
  return apartments.find(
    (a) =>
      a.id !== candidate.id &&
      resolveEntrance(a) === candidate.entrance &&
      resolveEntranceNumber(a) === candidate.entranceNumber
  );
}

/**
 * Text for records that list several apartments (summaries, arrears, notification log):
 * the stored labels, or, for records written before labels existed, labels from the internal numbers.
 */
export function apartmentLabelsText(item: { apartmentLabels?: string[] | null; apartmentNumbers?: number[] | null }): string {
  if (item.apartmentLabels && item.apartmentLabels.length > 0) return item.apartmentLabels.join(', ');
  return (item.apartmentNumbers || [])
    .slice()
    .sort((a, b) => a - b)
    .map((n) => labelForInternalNumber(n))
    .join(', ');
}

/**
 * Search in free text that contains labels (receipt summaries, log lines): true when `query` is an
 * apartment reference and `text` mentions that apartment ("א1" finds "א׳-1" and "א׳-a1", not "א׳-12").
 * Returns null when the query is not an apartment reference.
 */
export function textMentionsApartment(text: string, query: string): boolean | null {
  const ref = parseApartmentRef(query);
  if (!ref) return null;
  const entrances = ref.entrance ? [ref.entrance] : ENTRANCE_ORDER;
  const unit = ref.unitLetter ? ref.unitLetter : '[ab]?';
  return entrances.some((ent) =>
    new RegExp(`${ent}${GERESH}${LABEL_SEPARATOR}${unit}${ref.number}(?![0-9a-z])`).test(String(text || ''))
  );
}

/**
 * Apartment references written in free text, e.g. a bank transfer description:
 * "א׳-1", "א-1", "א1", "א 1", "א' 1", "כניסה ב דירה 3", "ב׳-a3", "בa3" (also "ב3a"). A bare number ("דירה 7") is not a
 * reference: with numbering per entrance it is ambiguous. Dates ("ב-12/05") are not matched.
 */
export function findApartmentRefsInText(text: string): ApartmentRef[] {
  const re = /(^|[^\u0590-\u05FFA-Za-z0-9])(?:כניסה\s*)?([אבג])\s*['\u05F3`\u2019]?\s*(?:[\u00B7\-/]\s*)?(?:דירה\s*)?([ab])?(\d{1,2})([ab])?(?![0-9A-Za-z/.])/g;
  const refs: ApartmentRef[] = [];
  const source = String(text || '').normalize('NFC').toLowerCase();
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    const letter = m[3] || m[5];
    if (m[3] && m[5]) continue;
    refs.push({
      entrance: m[2] as EntranceId,
      number: Number(m[4]),
      ...(letter ? { unitLetter: letter as UnitLetter } : {})
    });
  }
  return refs;
}
