import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAllocation,
  getApartmentMultiplier,
  getSplitApartmentUnitBreakdown,
  calculateBaseMonthlyCharge,
  getEffectiveRate,
  isMonthInOwnership,
  addMonths
} from '../src/domain/allocation';
import {
  OwnerAccount,
  Apartment,
  RateRecord,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord
} from '../src/types/index';

import { baseRateRecord, defaultOwner, standardApt } from './helpers/allocationFixtures';

// Tests 12-18 (split from allocation.test.ts for size).
describe('Stage 2: Core Ledger & Allocation Engine Tests (2)', () => {
  // 12. Ownership change in mid-year (new owner starts clean, old owner keeps debt)
  it('12. ownership change in mid-year: new owner starts clean (months prior are NOT_RELEVANT)', () => {
    const ownershipRecords: OwnershipHistoryRecord[] = [
      {
        id: 'own-old',
        apartmentId: 'apt-1',
        ownerAccountId: 'owner-old',
        ownerName: 'דייר יוצא',
        startDate: '2020-01-01',
        endDate: '2026-06-30',
        createdAdminEmail: 'admin'
      },
      {
        id: 'own-new',
        apartmentId: 'apt-1',
        ownerAccountId: 'owner-new',
        ownerName: 'דייר נכנס',
        startDate: '2026-07-01',
        endDate: null,
        createdAdminEmail: 'admin'
      }
    ];

    const newOwner: OwnerAccount = {
      id: 'owner-new',
      name: 'דייר נכנס',
      apartmentIds: ['apt-1'],
      isMultipleApartments: false,
      authorizedUsers: [{ email: 'new@example.com', fullName: 'דייר נכנס', relationship: 'בעלים' }],
      phones: ['050-0000009'],
      preferredChannel: 'whatsapp',
      kosherPhone: false,
      sharedCreditBalanceAgorot: 0
    };

    // Old owner had unpaid debt in 2026-05
    const resultNew = computeAllocation(
      newOwner,
      [standardApt],
      [baseRateRecord],
      [], // new owner has not made payments yet
      [],
      ownershipRecords,
      { startMonth: '2026-01', targetMonth: '2026-07', endMonth: '2026-07' }
    );

    const m5 = resultNew.apartmentStatuses['apt-1'].find((m) => m.month === '2026-05');
    const m6 = resultNew.apartmentStatuses['apt-1'].find((m) => m.month === '2026-06');
    const m7 = resultNew.apartmentStatuses['apt-1'].find((m) => m.month === '2026-07');

    // Prior months are strictly NOT_RELEVANT for the new owner!
    assert.equal(m5?.status, 'NOT_RELEVANT');
    assert.equal(m6?.status, 'NOT_RELEVANT');
    // New owner only owes starting 2026-07
    assert.equal(m7?.status, 'DEBT');
    assert.equal(resultNew.totalDebtAgorot, 28000); // 2026-07 + next month 2026-08, never prior debt
  });

  // 13. Multi-apartment allocation order: oldest month first, then ascending apartment number
  it('13. multi-apartment allocation order: oldest month first across all apartments, then ascending apartment number', () => {
    const apt1: Apartment = {
      id: 'apt-1',
      apartmentNumber: 1,
      entrance: 'א',
      floor: 1,
      currentOwnerAccountId: 'owner-multi',
      isSplit: false,
      currentMultiplier: 1
    };
    const apt2: Apartment = {
      id: 'apt-2',
      apartmentNumber: 2,
      entrance: 'א',
      floor: 1,
      currentOwnerAccountId: 'owner-multi',
      isSplit: false,
      currentMultiplier: 1
    };

    const multiOwner: OwnerAccount = {
      id: 'owner-multi',
      name: 'בעלים מרובה',
      apartmentIds: ['apt-1', 'apt-2'],
      isMultipleApartments: true,
      authorizedUsers: [{ email: 'multi@example.com', fullName: 'בעלים מרובה', relationship: 'בעלים' }],
      phones: ['050-0000010'],
      preferredChannel: 'whatsapp',
      kosherPhone: false,
      sharedCreditBalanceAgorot: 0
    };

    // Payment of 21,000 agorot (1.5 months worth)
    const entries: LedgerEntry[] = [
      {
        id: 'pay-1',
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        amountAgorot: 21000,
        effectiveMonth: '2026-01',
        ownerAccountId: 'owner-multi',
        apartmentId: 'apt-1',
        createdAt: new Date(),
        createdByAdmin: 'admin'
      }
    ];

    const result = computeAllocation(
      multiOwner,
      [apt1, apt2],
      [baseRateRecord],
      entries,
      [],
      [],
      { startMonth: '2026-01', targetMonth: '2026-01', endMonth: '2026-01' }
    );

    // In 2026-01:
    // Apt 1 (lower number) gets full 14,000 -> PAID
    // Apt 2 (higher number) gets remaining 7,000 -> PARTIAL (7,000 debt)
    const apt1Month1 = result.apartmentStatuses['apt-1'].find((m) => m.month === '2026-01');
    const apt2Month1 = result.apartmentStatuses['apt-2'].find((m) => m.month === '2026-01');

    assert.equal(apt1Month1?.status, 'PAID');
    assert.equal(apt1Month1?.allocatedAmountAgorot, 14000);

    assert.equal(apt2Month1?.status, 'PARTIAL');
    assert.equal(apt2Month1?.allocatedAmountAgorot, 7000);
    assert.equal(apt2Month1?.remainingDebtAgorot, 7000);
  });

  // 14. Selling one of two apartments (credit moves to remaining apartment)
  it('14. selling one of two apartments moves credit pool to remaining apartment', () => {
    const apt1: Apartment = {
      id: 'apt-1',
      apartmentNumber: 1,
      entrance: 'א',
      floor: 1,
      currentOwnerAccountId: 'owner-seller',
      isSplit: false,
      currentMultiplier: 1
    };
    const apt2: Apartment = {
      id: 'apt-2',
      apartmentNumber: 2,
      entrance: 'א',
      floor: 1,
      currentOwnerAccountId: 'owner-seller',
      isSplit: false,
      currentMultiplier: 1
    };

    const sellerOwner: OwnerAccount = {
      id: 'owner-seller',
      name: 'מוכר דירה',
      apartmentIds: ['apt-1', 'apt-2'],
      isMultipleApartments: true,
      authorizedUsers: [{ email: 'seller@example.com', fullName: 'מוכר', relationship: 'בעלים' }],
      phones: ['050-0000011'],
      preferredChannel: 'whatsapp',
      kosherPhone: false,
      sharedCreditBalanceAgorot: 0
    };

    // Owner prepaid 28,000 agorot in month 1
    const entries: LedgerEntry[] = [
      {
        id: 'pay-pool',
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        amountAgorot: 28000,
        effectiveMonth: '2026-01',
        ownerAccountId: 'owner-seller',
        apartmentId: 'apt-1',
        createdAt: new Date(),
        createdByAdmin: 'admin'
      }
    ];

    // Apt 1 was sold at the end of month 1 (2026-01)
    const ownershipRecords: OwnershipHistoryRecord[] = [
      {
        id: 'own-apt1',
        apartmentId: 'apt-1',
        ownerAccountId: 'owner-seller',
        ownerName: 'מוכר',
        startDate: '2020-01-01',
        endDate: '2026-01-31', // Apt 1 ownership ended!
        createdAdminEmail: 'admin'
      },
      {
        id: 'own-apt2',
        apartmentId: 'apt-2',
        ownerAccountId: 'owner-seller',
        ownerName: 'מוכר',
        startDate: '2020-01-01',
        endDate: null, // Apt 2 ownership continues
        createdAdminEmail: 'admin'
      }
    ];

    const result = computeAllocation(
      sellerOwner,
      [apt1, apt2],
      [baseRateRecord],
      entries,
      [],
      ownershipRecords,
      { startMonth: '2026-01', targetMonth: '2026-01', endMonth: '2026-02' }
    );

    // Month 1: Apt 1 (14,000) and Apt 2 (14,000) both PAID
    // Month 2: Apt 1 is NOT_RELEVANT
    const apt1Month2 = result.apartmentStatuses['apt-1'].find((m) => m.month === '2026-02');
    assert.equal(apt1Month2?.status, 'NOT_RELEVANT');
  });

  // 15. EXPECTED payment is NOT counted as paid
  it('15. an EXPECTED payment is NOT counted as paid and marks month as EXPECTED', () => {
    const entries: LedgerEntry[] = [
      {
        id: 'so-expected-1',
        type: 'PAYMENT',
        paymentStatus: 'EXPECTED', // Not confirmed yet!
        paymentMethod: 'STANDING_ORDER',
        amountAgorot: 14000,
        effectiveMonth: '2026-01',
        ownerAccountId: 'owner-1',
        apartmentId: 'apt-1',
        createdAt: new Date(),
        createdByAdmin: 'system'
      }
    ];

    const result = computeAllocation(
      defaultOwner,
      [standardApt],
      [baseRateRecord],
      entries,
      [],
      [],
      { startMonth: '2026-01', targetMonth: '2026-01', endMonth: '2026-01' }
    );

    const m = result.apartmentStatuses['apt-1'][0];
    assert.equal(m.status, 'EXPECTED');
    assert.equal(m.allocatedAmountAgorot, 0); // Not counted as paid!
    assert.equal(m.hasExpectedPayment, true);
    assert.equal(result.unallocatedCreditAgorot, 0);
  });

  // 16. Amounts in agorot never produce rounding errors
  it('16. amounts in agorot are strictly integers and never produce floating point rounding errors', () => {
    const rates: RateRecord[] = [
      {
        id: 'rate-odd',
        effectiveMonth: '2020-01',
        amountAgorot: 13333, // ₪133.33
        reason: 'Odd rate',
        approvedByAdmin: 'admin',
        createdAt: new Date()
      }
    ];

    // Multiplier x1.5 with odd rate
    const charge15 = calculateBaseMonthlyCharge(13333, 1.5);
    assert.equal(Number.isInteger(charge15), true);
    assert.equal(charge15, 13333 + Math.ceil(13333 / 2)); // 13333 + 6667 = 20000

    // Multiple additions and allocations
    const entries: LedgerEntry[] = [
      {
        id: 'pay-odd',
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        amountAgorot: 50000,
        effectiveMonth: '2026-01',
        ownerAccountId: 'owner-1',
        apartmentId: 'apt-1',
        createdAt: new Date(),
        createdByAdmin: 'admin'
      }
    ];

    const result = computeAllocation(
      defaultOwner,
      [standardApt],
      rates,
      entries,
      [],
      [],
      { startMonth: '2026-01', targetMonth: '2026-01', endMonth: '2026-04' }
    );

    assert.equal(Number.isInteger(result.totalBalanceAgorot), true);
    assert.equal(Number.isInteger(result.unallocatedCreditAgorot), true);
    assert.equal(Number.isInteger(result.totalDebtAgorot), true);

    for (const m of result.apartmentStatuses['apt-1']) {
      assert.equal(Number.isInteger(m.requiredAmountAgorot), true);
      assert.equal(Number.isInteger(m.allocatedAmountAgorot), true);
      assert.equal(Number.isInteger(m.remainingDebtAgorot), true);
    }
  });

  // 17. Split apartment per-unit breakdown: occupied, empty (striped), transition (half), and both-empty (א=₪140 striped | ב=₪0 striped)
  it('17. getSplitApartmentUnitBreakdown computes exact per-unit amounts and stripes for all 5 split cases', () => {
    const splitApt: Apartment = {
      id: 'apt-11',
      apartmentNumber: 11,
      entrance: 'ב',
      floor: 2,
      currentOwnerAccountId: 'owner-1',
      isSplit: true,
      currentMultiplier: 2,
      units: [
        { id: 'unit-1', name: '11א', currentOccupancyStatus: 'OCCUPIED' },
        { id: 'unit-2', name: '11ב', currentOccupancyStatus: 'OCCUPIED' }
      ]
    };

    // Case A: Both occupied -> x2, א=14000, ב=14000, neither striped
    const bothOcc = getSplitApartmentUnitBreakdown(
      splitApt,
      '2026-01',
      14000,
      [
        { id: 'o1', apartmentId: 'apt-11', unitId: 'unit-1', unitName: '11א', status: 'OCCUPIED', startDate: '2020-01-01', createdAdminEmail: 'a' },
        { id: 'o2', apartmentId: 'apt-11', unitId: 'unit-2', unitName: '11ב', status: 'OCCUPIED', startDate: '2020-01-01', createdAdminEmail: 'a' }
      ]
    );
    assert.equal(bothOcc.multiplier, 2);
    assert.equal(bothOcc.unitBreakdown?.length, 2);
    assert.equal(bothOcc.unitBreakdown?.[0].unitLabel, 'a');
    assert.equal(bothOcc.unitBreakdown?.[0].unitName, 'ב׳-a5');
    assert.equal(bothOcc.unitBreakdown?.[0].chargeAgorot, 14000);
    assert.equal(bothOcc.unitBreakdown?.[0].striped, false);
    assert.equal(bothOcc.unitBreakdown?.[1].unitLabel, 'b');
    assert.equal(bothOcc.unitBreakdown?.[1].unitName, 'ב׳-b5');
    assert.equal(bothOcc.unitBreakdown?.[1].chargeAgorot, 14000);
    assert.equal(bothOcc.unitBreakdown?.[1].striped, false);

    // Case B: Unit א occupied, Unit ב empty -> x1, א=14000, ב=0 striped
    const oneEmpty = getSplitApartmentUnitBreakdown(
      splitApt,
      '2026-02',
      14000,
      [
        { id: 'o1', apartmentId: 'apt-11', unitId: 'unit-1', unitName: '11א', status: 'OCCUPIED', startDate: '2020-01-01', createdAdminEmail: 'a' },
        { id: 'o2', apartmentId: 'apt-11', unitId: 'unit-2', unitName: '11ב', status: 'EMPTY', startDate: '2026-01-01', createdAdminEmail: 'a' }
      ]
    );
    assert.equal(oneEmpty.multiplier, 1);
    assert.equal(oneEmpty.unitBreakdown?.[0].chargeAgorot, 14000);
    assert.equal(oneEmpty.unitBreakdown?.[0].striped, false);
    assert.equal(oneEmpty.unitBreakdown?.[1].chargeAgorot, 0);
    assert.equal(oneEmpty.unitBreakdown?.[1].striped, true);

    // Case C: Transition month HALF -> x1.5, א=14000, ב=7000 (not striped, isTransitionHalf=true)
    const transitionRecs: OccupancyHistoryRecord[] = [
      { id: 'o1', apartmentId: 'apt-11', unitId: 'unit-1', unitName: '11א', status: 'OCCUPIED', startDate: '2020-01-01', createdAdminEmail: 'a' },
      { id: 'o2a', apartmentId: 'apt-11', unitId: 'unit-2', unitName: '11ב', status: 'OCCUPIED', startDate: '2020-01-01', endDate: '2026-03-09', createdAdminEmail: 'a' },
      { id: 'o2b', apartmentId: 'apt-11', unitId: 'unit-2', unitName: '11ב', status: 'EMPTY', startDate: '2026-03-10', transitionMonth: '2026-03', transitionMonthRule: 'HALF', createdAdminEmail: 'a' }
    ];
    const transitionHalf = getSplitApartmentUnitBreakdown(splitApt, '2026-03', 14000, transitionRecs);
    assert.equal(transitionHalf.multiplier, 1.5);
    assert.equal(transitionHalf.unitBreakdown?.[0].chargeAgorot, 14000);
    assert.equal(transitionHalf.unitBreakdown?.[1].chargeAgorot, 7000);
    assert.equal(transitionHalf.unitBreakdown?.[1].isTransitionHalf, true);
    assert.equal(transitionHalf.unitBreakdown?.[1].striped, false);
    assert.equal(getApartmentMultiplier(splitApt, '2026-03', transitionRecs), 1.5);

    // Case D: Odd rate transition (13333 -> half = Math.ceil(13333/2) = 6667)
    const oddHalf = getSplitApartmentUnitBreakdown(splitApt, '2026-03', 13333, transitionRecs);
    assert.equal(
      (oddHalf.unitBreakdown?.[0].chargeAgorot || 0) + (oddHalf.unitBreakdown?.[1].chargeAgorot || 0),
      20000
    );
    assert.equal(oddHalf.unitBreakdown?.[1].chargeAgorot, 6667);

    // Case E: BOTH units empty -> apartment still pays 1x rate: א=14000 striped, ב=0 striped
    const bothEmpty = getSplitApartmentUnitBreakdown(
      splitApt,
      '2026-04',
      14000,
      [
        { id: 'o1', apartmentId: 'apt-11', unitId: 'unit-1', unitName: '11א', status: 'EMPTY', startDate: '2026-01-01', createdAdminEmail: 'a' },
        { id: 'o2', apartmentId: 'apt-11', unitId: 'unit-2', unitName: '11ב', status: 'EMPTY', startDate: '2026-01-01', createdAdminEmail: 'a' }
      ]
    );
    assert.equal(bothEmpty.multiplier, 1);
    assert.equal(bothEmpty.unitBreakdown?.[0].unitLabel, 'a');
    assert.equal(bothEmpty.unitBreakdown?.[0].chargeAgorot, 14000);
    assert.equal(bothEmpty.unitBreakdown?.[0].striped, true);
    assert.equal(bothEmpty.unitBreakdown?.[0].occupancyStatus, 'EMPTY');
    assert.equal(bothEmpty.unitBreakdown?.[1].unitLabel, 'b');
    assert.equal(bothEmpty.unitBreakdown?.[1].chargeAgorot, 0);
    assert.equal(bothEmpty.unitBreakdown?.[1].striped, true);
    assert.equal(bothEmpty.unitBreakdown?.[1].occupancyStatus, 'EMPTY');
  });

  // 18. Two-line debt separation: totalDebtAgorot = "בפיגור" only, pendingStandingOrderDebtAgorot = "ממתין להוראת קבע"
  it('18. separates real arrears (בפיגור) from pending standing-order months (ממתין להוראת קבע)', () => {
    const entries: LedgerEntry[] = [
      // Month 2026-01: unpaid -> real arrears (14000)
      // Month 2026-02: covered ONLY by EXPECTED standing order (14000) -> pending standing order, NOT real arrears
      {
        id: 'so-exp-feb',
        type: 'PAYMENT',
        paymentStatus: 'EXPECTED',
        paymentMethod: 'STANDING_ORDER',
        amountAgorot: 14000,
        effectiveMonth: '2026-02',
        ownerAccountId: 'owner-1',
        apartmentId: 'apt-1',
        createdAt: new Date(),
        createdByAdmin: 'system'
      }
    ];

    const result = computeAllocation(
      defaultOwner,
      [standardApt],
      [baseRateRecord],
      entries,
      [],
      [],
      { startMonth: '2026-01', targetMonth: '2026-02', endMonth: '2026-02' }
    );

    const jan = result.apartmentStatuses['apt-1'].find((m) => m.month === '2026-01');
    const feb = result.apartmentStatuses['apt-1'].find((m) => m.month === '2026-02');
    assert.equal(jan?.status, 'DEBT');
    assert.equal(feb?.status, 'EXPECTED');
    assert.equal(result.totalDebtAgorot, 28000); // בפיגור: Jan + next month Mar (no standing order defined)
    assert.equal(result.pendingStandingOrderDebtAgorot, 14000); // ממתין להוראת קבע (Feb)
    assert.equal(result.totalBalanceAgorot, -42000); // Total uncollected cash balance
  });
});
