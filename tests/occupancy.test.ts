import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  apartmentMultiplierForMonth,
  apartmentUnitsInMonth,
  applyOccupancyChange,
  occupancyEffectiveMonth,
  occupancyStatusLabel,
  previewOccupancyChange,
  recordsSupersededBy,
  splitMonthCharge,
  suggestTransitionRule
} from '../src/domain/occupancy';
import { calculateBaseMonthlyCharge, computeAllocation, getSplitApartmentUnitBreakdown } from '../src/domain/allocation';
import type { Apartment, OccupancyHistoryRecord, OwnerAccount, RateRecord } from '../src/types';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The shared occupancy function (src/domain/occupancy.ts): one answer for "is this unit occupied
 * in this month", the apartment's multiplier and per-unit charge, and what a change from a month
 * does. Pure; no emulator data is used.
 */

const RATE = 14000;
const apt: Apartment = {
  id: 'apt-11',
  apartmentNumber: 11,
  entrance: 'ב',
  entranceNumber: 5,
  floor: 3,
  currentOwnerAccountId: 'owner-1',
  isSplit: true,
  splitEffectiveMonth: '2026-01',
  units: [
    { id: 'unit-1', letter: 'a', name: 'ב׳-a5' },
    { id: 'unit-2', letter: 'b', name: 'ב׳-b5' }
  ]
};

const rec = (
  id: string,
  unitId: string,
  status: 'OCCUPIED' | 'EMPTY',
  effectiveMonth: string,
  extra: Partial<OccupancyHistoryRecord> = {}
): OccupancyHistoryRecord => ({
  id,
  apartmentId: apt.id,
  unitId,
  unitName: unitId,
  status,
  effectiveMonth,
  startDate: `${effectiveMonth}-01`,
  createdAdminEmail: 'admin',
  createdAt: `${effectiveMonth}-01T00:00:00.000Z`,
  ...extra
});

const statusOf = (records: OccupancyHistoryRecord[], month: string) =>
  apartmentUnitsInMonth(apt, month, records).map((u) => u.status);

describe('Shared occupancy function (src/domain/occupancy.ts)', () => {
  it('a unit keeps its status from its effective month until the next record', () => {
    const records = [
      rec('a1', 'unit-1', 'OCCUPIED', '2026-01'),
      rec('b1', 'unit-2', 'OCCUPIED', '2026-01'),
      rec('b2', 'unit-2', 'EMPTY', '2026-05')
    ];
    assert.deepEqual(statusOf(records, '2026-04'), ['OCCUPIED', 'OCCUPIED']);
    assert.deepEqual(statusOf(records, '2026-05'), ['OCCUPIED', 'EMPTY']);
    assert.deepEqual(statusOf(records, '2027-03'), ['OCCUPIED', 'EMPTY']);
    assert.equal(apartmentMultiplierForMonth(apt, '2026-04', records), 2);
    assert.equal(apartmentMultiplierForMonth(apt, '2026-05', records), 1);
  });

  it('the multiplier follows SPEC A3: both occupied x2, one or both empty x1, never below x1', () => {
    assert.equal(apartmentMultiplierForMonth(apt, '2026-03', [rec('a', 'unit-1', 'OCCUPIED', '2026-01'), rec('b', 'unit-2', 'OCCUPIED', '2026-01')]), 2);
    assert.equal(apartmentMultiplierForMonth(apt, '2026-03', [rec('a', 'unit-1', 'EMPTY', '2026-01'), rec('b', 'unit-2', 'OCCUPIED', '2026-01')]), 1);
    assert.equal(apartmentMultiplierForMonth(apt, '2026-03', [rec('a', 'unit-1', 'EMPTY', '2026-01'), rec('b', 'unit-2', 'EMPTY', '2026-01')]), 1);
    // Not split, or before the split month: x1 whatever the records say.
    const plain = { ...apt, isSplit: false };
    assert.equal(apartmentMultiplierForMonth(plain, '2026-03', [rec('a', 'unit-1', 'OCCUPIED', '2026-01'), rec('b', 'unit-2', 'OCCUPIED', '2026-01')]), 1);
    const laterSplit = { ...apt, splitEffectiveMonth: '2026-06' };
    assert.equal(apartmentMultiplierForMonth(laterSplit, '2026-05', []), 1);
    assert.equal(apartmentMultiplierForMonth(laterSplit, '2026-06', []), 2);
  });

  it('a unit with no record is occupied; a unit whose first record is later is empty before it', () => {
    assert.deepEqual(statusOf([], '2026-03'), ['OCCUPIED', 'OCCUPIED']);
    const records = [rec('b1', 'unit-2', 'OCCUPIED', '2026-04')];
    assert.deepEqual(statusOf(records, '2026-03'), ['OCCUPIED', 'EMPTY']);
    assert.deepEqual(statusOf(records, '2026-04'), ['OCCUPIED', 'OCCUPIED']);
  });

  it('the apartment cache fields are never read', () => {
    const records = [rec('a', 'unit-1', 'OCCUPIED', '2026-01'), rec('b', 'unit-2', 'EMPTY', '2026-01')];
    const misleading: Apartment = {
      ...apt,
      currentMultiplier: 2,
      units: [
        { id: 'unit-1', letter: 'a', name: 'x', currentOccupancyStatus: 'EMPTY' },
        { id: 'unit-2', letter: 'b', name: 'y', currentOccupancyStatus: 'OCCUPIED' }
      ]
    };
    assert.equal(apartmentMultiplierForMonth(misleading, '2026-03', records), 1);
    assert.deepEqual(apartmentUnitsInMonth(misleading, '2026-03', records).map((u) => u.status), ['OCCUPIED', 'EMPTY']);
    // And without records the cache still does not count: both units default to occupied.
    assert.equal(apartmentMultiplierForMonth({ ...misleading, currentMultiplier: 1 } as Apartment, '2026-03', []), 2);
  });

  it('per-unit charges add up to rate x multiplier, including the half transition month', () => {
    const records = [
      rec('a1', 'unit-1', 'OCCUPIED', '2026-01'),
      rec('b1', 'unit-2', 'EMPTY', '2026-01'),
      rec('b2', 'unit-2', 'OCCUPIED', '2026-03', { transitionMonthRule: 'HALF', transitionMonth: '2026-03' })
    ];
    for (const [month, mult] of [['2026-02', 1], ['2026-03', 1.5], ['2026-04', 2]] as const) {
      const r = splitMonthCharge(apt, month, 13333, records);
      assert.equal(r.multiplier, mult, month);
      const sum = (r.unitBreakdown || []).reduce((s, u) => s + u.chargeAgorot, 0);
      assert.equal(sum, calculateBaseMonthlyCharge(13333, mult), month);
    }
    const half = splitMonthCharge(apt, '2026-03', 13333, records).unitBreakdown!;
    assert.equal(half[1].chargeAgorot, 6667); // ceil(13333 / 2)
    assert.equal(half[1].isTransitionHalf, true);
    const empty = splitMonthCharge(apt, '2026-02', RATE, records).unitBreakdown!;
    assert.equal(empty[0].chargeAgorot, RATE);
    assert.equal(empty[1].chargeAgorot, 0);
    assert.equal(empty[1].striped, true);
    // The allocation wrapper is the same function.
    assert.deepEqual(getSplitApartmentUnitBreakdown(apt, '2026-03', RATE, records), splitMonthCharge(apt, '2026-03', RATE, records));
  });

  it('a change replaces later and same-month records but keeps them in the history', () => {
    const records = [
      rec('a1', 'unit-1', 'OCCUPIED', '2026-01'),
      rec('b1', 'unit-2', 'OCCUPIED', '2026-01'),
      rec('b2', 'unit-2', 'EMPTY', '2026-06'),
      rec('b3', 'unit-2', 'OCCUPIED', '2026-09')
    ];
    assert.deepEqual(recordsSupersededBy(records, { apartmentId: apt.id, unitId: 'unit-2', effectiveMonth: '2026-06' }).map((r) => r.id), ['b2', 'b3']);
    const { records: after, superseded, newRecord } = applyOccupancyChange(
      records,
      { apartmentId: apt.id, unitId: 'unit-2', newStatus: 'EMPTY', effectiveMonth: '2026-04' },
      { id: 'new', nowIso: '2026-12-01T00:00:00.000Z', unitName: 'ב׳-b5', adminEmail: 'admin' }
    );
    assert.deepEqual(superseded.map((r) => r.id), ['b2', 'b3']);
    assert.equal(after.length, 5); // nothing deleted
    assert.equal(after.find((r) => r.id === 'b3')?.supersededById, 'new');
    assert.equal(newRecord.effectiveMonth, '2026-04');
    assert.deepEqual(statusOf(after, '2026-03'), ['OCCUPIED', 'OCCUPIED']); // earlier months unchanged
    assert.deepEqual(statusOf(after, '2026-04'), ['OCCUPIED', 'EMPTY']);
    assert.deepEqual(statusOf(after, '2026-10'), ['OCCUPIED', 'EMPTY']); // the old September record no longer counts
  });

  it('legacy records (date, no effective month) keep their old meaning', () => {
    // Day 1-15 counts from that month, after the 15th from the next month; a rule fixes the month.
    assert.equal(occupancyEffectiveMonth({ ...rec('x', 'unit-2', 'EMPTY', '2026-05'), effectiveMonth: undefined, startDate: '2026-05-01' }), '2026-05');
    assert.equal(occupancyEffectiveMonth({ ...rec('x', 'unit-2', 'EMPTY', '2026-05'), effectiveMonth: undefined, startDate: '2026-05-20' }), '2026-06');
    assert.equal(
      occupancyEffectiveMonth({ ...rec('x', 'unit-2', 'EMPTY', '2026-05'), effectiveMonth: undefined, startDate: '2026-05-20', transitionMonthRule: 'HALF', transitionMonth: '2026-05' }),
      '2026-05'
    );
    // The demo seed's apartment (old number 11): unit b occupied until April, empty from May.
    const seed: OccupancyHistoryRecord[] = [
      { id: 'u1', apartmentId: apt.id, unitId: 'unit-1', unitName: '11א', status: 'OCCUPIED', startDate: '2026-01-01', endDate: null, createdAdminEmail: 'a' },
      { id: 'u2p', apartmentId: apt.id, unitId: 'unit-2', unitName: '11ב', status: 'OCCUPIED', startDate: '2026-01-01', endDate: '2026-04-30', createdAdminEmail: 'a' },
      { id: 'u2e', apartmentId: apt.id, unitId: 'unit-2', unitName: '11ב', status: 'EMPTY', startDate: '2026-05-01', endDate: null, createdAdminEmail: 'a' }
    ];
    assert.equal(apartmentMultiplierForMonth(apt, '2026-04', seed), 2);
    assert.equal(apartmentMultiplierForMonth(apt, '2026-05', seed), 1);
    assert.equal(apartmentMultiplierForMonth(apt, '2026-12', seed), 1);
  });

  it('suggests the transition rule by the cutoff day', () => {
    assert.equal(suggestTransitionRule('OCCUPIED', 1, 15), null);
    assert.equal(suggestTransitionRule('OCCUPIED', 10, 15), 'FULL');
    assert.equal(suggestTransitionRule('OCCUPIED', 20, 15), 'HALF');
    assert.equal(suggestTransitionRule('EMPTY', 10, 15), 'HALF');
    assert.equal(suggestTransitionRule('EMPTY', 20, 15), 'FULL');
  });

  it('the confirmation preview gives the charge before and after, by the same function', () => {
    const records = [rec('a1', 'unit-1', 'OCCUPIED', '2026-01'), rec('b1', 'unit-2', 'OCCUPIED', '2026-01')];
    const p = previewOccupancyChange(
      apt,
      records,
      { apartmentId: apt.id, unitId: 'unit-2', newStatus: 'EMPTY', effectiveMonth: '2026-09', transitionMonthRule: 'HALF' },
      () => RATE,
      '2026-12'
    );
    assert.equal(p.isRetroactive, true);
    assert.equal(p.beforeMultiplier, 2);
    assert.equal(p.beforeChargeAgorot, 28000);
    assert.equal(p.afterMultiplier, 1.5);
    assert.equal(p.afterChargeAgorot, 21000);
    assert.equal(p.followingAfterMultiplier, 1);
    assert.equal(p.followingAfterChargeAgorot, 14000);
    assert.equal(p.supersededCount, 0);
  });
});

describe('Charge change from a month (allocation reads the shared function)', () => {
  const owner: OwnerAccount = {
    id: 'owner-1',
    name: 'בעלים',
    apartmentIds: [apt.id],
    isMultipleApartments: false,
    phones: [],
    authorizedEmails: [],
    preferredChannel: 'whatsapp',
    kosherPhone: false,
    sharedCreditBalanceAgorot: 0
  } as unknown as OwnerAccount;
  const rates: RateRecord[] = [
    { id: 'r', effectiveMonth: '2026-01', amountAgorot: RATE, reason: '', approvedByAdmin: 'a', createdAt: new Date() }
  ];
  const required = (records: OccupancyHistoryRecord[]) => {
    const alloc = computeAllocation(owner, [apt], rates, [], records, [], {
      startMonth: '2026-01',
      targetMonth: '2026-12',
      endMonth: '2026-12'
    });
    return Object.fromEntries(alloc.apartmentStatuses[apt.id].map((m) => [m.month, m.requiredAmountAgorot]));
  };

  it('charges change from the chosen month on; earlier months are unchanged', () => {
    const before = [rec('a1', 'unit-1', 'OCCUPIED', '2026-01'), rec('b1', 'unit-2', 'OCCUPIED', '2026-01')];
    const { records: after } = applyOccupancyChange(
      before,
      { apartmentId: apt.id, unitId: 'unit-2', newStatus: 'EMPTY', effectiveMonth: '2026-07' },
      { id: 'chg', nowIso: '2026-12-01T00:00:00.000Z', unitName: 'ב׳-b5', adminEmail: 'admin' }
    );
    const b = required(before);
    const a = required(after);
    for (const m of ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06']) {
      assert.equal(a[m], b[m], `${m} unchanged`);
      assert.equal(a[m], 28000);
    }
    for (const m of ['2026-07', '2026-08', '2026-12']) {
      assert.equal(a[m], 14000, `${m} x1 after the change`);
    }
  });
});

describe('Occupancy wording: "מאוכלסת" (fix/responsive)', () => {
  it('the unit state reads "מאוכלסת" / "ריקה"', () => {
    assert.equal(occupancyStatusLabel('OCCUPIED'), 'מאוכלסת');
    assert.equal(occupancyStatusLabel('EMPTY'), 'ריקה');
  });

  it('no screen, server text, seed, test or doc uses the old short forms (without the ס)', () => {
    const roots = ['src', 'server', 'docs', 'tests', 'e2e', 'scripts'];
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== '.output' && entry.name !== 'node_modules') walk(full);
        } else if (/\.(tsx?|mjs|md|json|html|css)$/.test(entry.name)) {
          const text = fs.readFileSync(full, 'utf8');
          // Built from parts, so this test file does not match itself.
          if (new RegExp(['מאוכ', 'ל[תו]'].join('')).test(text)) hits.push(full);
        }
      }
    };
    roots.forEach((r) => fs.existsSync(r) && walk(r));
    assert.deepEqual(hits, []);
  });
});
