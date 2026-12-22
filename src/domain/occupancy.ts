import type {
  Apartment,
  OccupancyHistoryRecord,
  OccupancyStatus,
  SplitUnitMonthBreakdown
} from '../types/index';
import { unitLabel, unitLetterOf, type UnitLetter } from './apartmentLabel';

/**
 * Split-apartment occupancy: the ONE place that decides whether a unit is occupied or empty in a
 * month, and what that means for the apartment's monthly multiplier and charge (SPEC A3).
 *
 * Source of truth: `occupancy_history` records. Each record says "unit X is OCCUPIED / EMPTY from
 * month M" (`effectiveMonth`). A unit's state in a month is its latest active record whose
 * effective month is on or before that month. Records are never deleted: a change that is later
 * replaced is marked `supersededAt` and ignored here, but stays in the history.
 *
 * Every screen, the allocation (charges and month statuses), the summaries, the reports, the
 * budget and the PDFs read occupancy through this module. Nothing reads the old per-unit
 * `currentOccupancyStatus` flags or the apartment's `currentMultiplier` cache.
 *
 * Pure: no Firebase, no clock.
 */

/** A unit of a split apartment that has no occupancy record at all is treated as occupied. */
export const DEFAULT_SPLIT_UNIT_STATUS: OccupancyStatus = 'OCCUPIED';

/** Legacy records (no `effectiveMonth`) used the 15th as the in-month cutoff. */
const LEGACY_MIDMONTH_DAY = 15;

export type TransitionRule = 'HALF' | 'FULL';

export interface SplitUnitRef {
  id: string;
  letter: UnitLetter;
}

export interface UnitMonthOccupancy {
  unitId: string;
  letter: UnitLetter;
  status: OccupancyStatus;
  /** How much of the unit counts for the charge this month: 0 empty, 0.5 half month, 1 occupied. */
  weight: 0 | 0.5 | 1;
  /** True when this month is the first month of the unit's current record and a rule applies. */
  isTransitionMonth: boolean;
  transitionRule: TransitionRule | null;
  /** The record that decides this month (undefined when the unit has no record yet). */
  record?: OccupancyHistoryRecord;
}

function nextMonthOf(month: string): string {
  const [y, m] = month.split('-').map((v) => parseInt(v, 10));
  const total = y * 12 + (m - 1) + 1;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** "מאוכלסת" / "ריקה" */
export function occupancyStatusLabel(status: OccupancyStatus): string {
  return status === 'OCCUPIED' ? 'מאוכלסת' : 'ריקה';
}

/** The month a record takes effect. New records store it; legacy ones derive it from startDate. */
export function occupancyEffectiveMonth(rec: OccupancyHistoryRecord): string {
  if (rec.effectiveMonth && /^\d{4}-\d{2}$/.test(rec.effectiveMonth)) return rec.effectiveMonth;
  const start = String(rec.startDate || '');
  const month = start.slice(0, 7);
  if (rec.transitionMonthRule === 'HALF' || rec.transitionMonthRule === 'FULL') {
    return rec.transitionMonth || month;
  }
  const day = parseInt(start.slice(8, 10), 10) || 1;
  return day <= LEGACY_MIDMONTH_DAY ? month : nextMonthOf(month);
}

/** A record that was not replaced by a later change. */
export function isActiveOccupancyRecord(rec: OccupancyHistoryRecord): boolean {
  return !rec.supersededAt;
}

/** The two units of a split apartment (a, b), whatever is stored on the apartment. */
export function splitUnitsOf(apt: Pick<Apartment, 'units'>): SplitUnitRef[] {
  const stored = Array.isArray(apt.units) && apt.units.length >= 2 ? apt.units.slice(0, 2) : null;
  if (stored) return stored.map((u, i) => ({ id: u.id, letter: unitLetterOf(u, i) }));
  return [
    { id: 'unit-1', letter: 'a' },
    { id: 'unit-2', letter: 'b' }
  ];
}

/** True when the apartment is split in that month (split flag and split start month). */
export function isSplitInMonth(apt: Pick<Apartment, 'isSplit' | 'splitEffectiveMonth'>, month: string): boolean {
  if (!apt.isSplit) return false;
  return !apt.splitEffectiveMonth || month >= apt.splitEffectiveMonth;
}

/** Active records of one unit, oldest first (ties: the later-created record wins, so it sorts last). */
export function unitRecords(
  records: OccupancyHistoryRecord[] | undefined,
  apartmentId: string,
  unitId: string
): OccupancyHistoryRecord[] {
  return (records || [])
    .filter((r) => r.apartmentId === apartmentId && r.unitId === unitId && isActiveOccupancyRecord(r))
    .sort((a, b) => {
      const byMonth = occupancyEffectiveMonth(a).localeCompare(occupancyEffectiveMonth(b));
      if (byMonth !== 0) return byMonth;
      const byStart = String(a.startDate || '').localeCompare(String(b.startDate || ''));
      if (byStart !== 0) return byStart;
      return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    });
}

/** State of one unit in a month. */
export function unitOccupancyInMonth(
  apartmentId: string,
  unit: SplitUnitRef,
  month: string,
  records: OccupancyHistoryRecord[] | undefined
): UnitMonthOccupancy {
  const all = unitRecords(records, apartmentId, unit.id);
  const effective = all.filter((r) => occupancyEffectiveMonth(r) <= month);
  const rec = effective[effective.length - 1];

  if (!rec) {
    // Records exist but none has started yet: the unit was not occupied before its first record.
    const status: OccupancyStatus = all.length > 0 ? 'EMPTY' : DEFAULT_SPLIT_UNIT_STATUS;
    return { unitId: unit.id, letter: unit.letter, status, weight: status === 'OCCUPIED' ? 1 : 0, isTransitionMonth: false, transitionRule: null };
  }

  // Legacy records may carry an end date with no successor: after it the unit counts as empty.
  if (rec.endDate && rec.endDate < `${month}-01` && rec === all[all.length - 1]) {
    return { unitId: unit.id, letter: unit.letter, status: 'EMPTY', weight: 0, isTransitionMonth: false, transitionRule: null, record: rec };
  }

  const rule = rec.transitionMonthRule === 'HALF' || rec.transitionMonthRule === 'FULL' ? rec.transitionMonthRule : null;
  const isTransitionMonth = Boolean(rule) && occupancyEffectiveMonth(rec) === month;
  let weight: 0 | 0.5 | 1 = rec.status === 'OCCUPIED' ? 1 : 0;
  if (isTransitionMonth) weight = rule === 'HALF' ? 0.5 : 1;

  return {
    unitId: unit.id,
    letter: unit.letter,
    status: rec.status,
    weight,
    isTransitionMonth,
    transitionRule: isTransitionMonth ? rule : null,
    record: rec
  };
}

/** State of both units in a month; empty list when the apartment is not split in that month. */
export function apartmentUnitsInMonth(
  apt: Pick<Apartment, 'id' | 'isSplit' | 'splitEffectiveMonth' | 'units'>,
  month: string,
  records: OccupancyHistoryRecord[] | undefined
): UnitMonthOccupancy[] {
  if (!isSplitInMonth(apt, month)) return [];
  return splitUnitsOf(apt).map((u) => unitOccupancyInMonth(apt.id, u, month, records));
}

/**
 * Monthly multiplier of an apartment (SPEC A3): not split x1; split x1 + the smaller unit weight,
 * so both occupied x2, one or both empty x1, a half transition month x1.5.
 */
export function apartmentMultiplierForMonth(
  apt: Pick<Apartment, 'id' | 'isSplit' | 'splitEffectiveMonth' | 'units'>,
  month: string,
  records: OccupancyHistoryRecord[] | undefined
): number {
  const units = apartmentUnitsInMonth(apt, month, records);
  if (units.length < 2) return 1;
  return 1 + Math.min(units[0].weight, units[1].weight);
}

function chargeForWeight(rateAgorot: number, weight: number): number {
  if (weight >= 1) return rateAgorot;
  if (weight > 0) return Math.ceil(rateAgorot / 2);
  return 0;
}

/**
 * Multiplier and per-unit charge of an apartment in a month. The base rate goes to the unit with
 * the larger weight (unit a on a tie); the other unit pays its weight's share. The unit amounts
 * always add up to calculateBaseMonthlyCharge(rate, multiplier).
 */
export function splitMonthCharge(
  apt: Apartment,
  month: string,
  rateAgorot: number,
  records: OccupancyHistoryRecord[] | undefined
): { multiplier: number; unitBreakdown?: SplitUnitMonthBreakdown[] } {
  const units = apartmentUnitsInMonth(apt, month, records);
  if (units.length < 2) return { multiplier: 1 };

  const payerIdx = units[1].weight > units[0].weight ? 1 : 0;
  const secondWeight = Math.min(units[0].weight, units[1].weight);
  const unitBreakdown: SplitUnitMonthBreakdown[] = units.map((u, idx) => {
    const isPayer = idx === payerIdx;
    const charge = isPayer ? rateAgorot : chargeForWeight(rateAgorot, secondWeight);
    const isHalf = !isPayer && secondWeight === 0.5;
    return {
      unitId: u.unitId,
      unitLabel: u.letter,
      unitName: unitLabel(apt, { id: u.unitId, letter: u.letter }, idx),
      occupancyStatus: u.status,
      chargeAgorot: charge,
      isTransitionHalf: isHalf,
      striped: u.weight === 0
    };
  });
  return { multiplier: 1 + secondWeight, unitBreakdown };
}

/**
 * Suggested transition rule for a change on a given day (SPEC A3: by the cutoff day, admin
 * confirms or overrides). Day 1 needs no rule. Becoming occupied on or before the cutoff counts
 * the whole month (FULL), after it half. Becoming empty after the cutoff still counts the whole
 * month (FULL), on or before it half.
 */
export function suggestTransitionRule(
  newStatus: OccupancyStatus,
  day: number,
  cutoffDay: number
): TransitionRule | null {
  if (!day || day <= 1) return null;
  if (newStatus === 'OCCUPIED') return day <= cutoffDay ? 'FULL' : 'HALF';
  return day > cutoffDay ? 'FULL' : 'HALF';
}

export interface OccupancyChangeInput {
  apartmentId: string;
  unitId: string;
  newStatus: OccupancyStatus;
  effectiveMonth: string;
  transitionMonthRule?: TransitionRule | null;
}

/** Active records of the same unit from the change month on: the change replaces them (a later or a corrected change). */
export function recordsSupersededBy(
  records: OccupancyHistoryRecord[] | undefined,
  change: Pick<OccupancyChangeInput, 'apartmentId' | 'unitId' | 'effectiveMonth'>
): OccupancyHistoryRecord[] {
  return unitRecords(records, change.apartmentId, change.unitId).filter(
    (r) => occupancyEffectiveMonth(r) >= change.effectiveMonth
  );
}

/**
 * The record set after a change: later records of the unit marked superseded, the new record
 * added. Used by the server (what it writes) and by the confirmation preview (what it will show).
 */
export function applyOccupancyChange(
  records: OccupancyHistoryRecord[] | undefined,
  change: OccupancyChangeInput,
  meta: { id: string; nowIso: string; unitName: string; adminEmail: string; reason?: string }
): { records: OccupancyHistoryRecord[]; newRecord: OccupancyHistoryRecord; superseded: OccupancyHistoryRecord[] } {
  const superseded = recordsSupersededBy(records, change).map((r) => ({
    ...r,
    supersededAt: meta.nowIso,
    supersededById: meta.id
  }));
  const supersededIds = new Set(superseded.map((r) => r.id));
  const rule = change.transitionMonthRule === 'HALF' || change.transitionMonthRule === 'FULL' ? change.transitionMonthRule : null;
  const newRecord: OccupancyHistoryRecord = {
    id: meta.id,
    apartmentId: change.apartmentId,
    unitId: change.unitId,
    unitName: meta.unitName,
    status: change.newStatus,
    effectiveMonth: change.effectiveMonth,
    startDate: `${change.effectiveMonth}-01`,
    endDate: null,
    transitionMonth: rule ? change.effectiveMonth : undefined,
    transitionMonthRule: rule,
    notes: meta.reason,
    createdAdminEmail: meta.adminEmail,
    createdAt: meta.nowIso
  };
  const next = (records || []).map((r) => (supersededIds.has(r.id) ? superseded.find((s) => s.id === r.id)! : r));
  next.push(newRecord);
  return { records: next, newRecord, superseded };
}

export interface OccupancyChangePreview {
  effectiveMonth: string;
  isRetroactive: boolean;
  beforeMultiplier: number;
  afterMultiplier: number;
  beforeChargeAgorot: number;
  afterChargeAgorot: number;
  /** Multiplier from the month after the change month on (the steady state). */
  followingAfterMultiplier: number;
  followingAfterChargeAgorot: number;
  supersededCount: number;
}

/**
 * What a change does to the apartment's monthly charge: the change month before/after and the
 * month after it (when a transition month rule applies the two differ). `rateFor` gives the base
 * rate of a month in agorot.
 */
export function previewOccupancyChange(
  apt: Apartment,
  records: OccupancyHistoryRecord[] | undefined,
  change: OccupancyChangeInput,
  rateFor: (month: string) => number,
  currentMonth: string
): OccupancyChangePreview {
  const after = applyOccupancyChange(records, change, {
    id: '__preview__',
    nowIso: '9999-12-31T23:59:59.999Z',
    unitName: '',
    adminEmail: ''
  });
  const m = change.effectiveMonth;
  const following = nextMonthOf(m);
  const rateM = rateFor(m);
  const rateF = rateFor(following);
  const before = splitMonthCharge(apt, m, rateM, records);
  const afterM = splitMonthCharge(apt, m, rateM, after.records);
  const afterF = splitMonthCharge(apt, following, rateF, after.records);
  const sum = (b: { unitBreakdown?: SplitUnitMonthBreakdown[] }, rate: number) =>
    b.unitBreakdown ? b.unitBreakdown.reduce((s, u) => s + u.chargeAgorot, 0) : rate;
  return {
    effectiveMonth: m,
    isRetroactive: m < currentMonth,
    beforeMultiplier: before.multiplier,
    afterMultiplier: afterM.multiplier,
    beforeChargeAgorot: sum(before, rateM),
    afterChargeAgorot: sum(afterM, rateM),
    followingAfterMultiplier: afterF.multiplier,
    followingAfterChargeAgorot: sum(afterF, rateF),
    supersededCount: after.superseded.length
  };
}
