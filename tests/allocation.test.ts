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

describe('Stage 2: Core Ledger & Allocation Engine Tests', () => {
  // 1. Partial payment
  it('1. partial payment marks month as PARTIAL with exact remaining debt', () => {
    const entries: LedgerEntry[] = [
      {
        id: 'pay-1',
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        amountAgorot: 8000, // ₪80.00 paid towards ₪140.00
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
      [baseRateRecord],
      entries,
      [],
      [],
      { startMonth: '2026-01', targetMonth: '2026-01', endMonth: '2026-01' }
    );

    const m = result.apartmentStatuses['apt-1'][0];
    assert.equal(m.status, 'PARTIAL');
    assert.equal(m.requiredAmountAgorot, 14000);
    assert.equal(m.allocatedAmountAgorot, 8000);
    assert.equal(m.remainingDebtAgorot, 6000);
    assert.equal(result.totalBalanceAgorot, -6000 - 14000); // SPEC A5 payment window: next month is also due (debt): Jan remainder + Feb
    assert.equal(result.coveredUntilMonth, null);
  });

  // 2. One-year prepayment
  it('2. one-year prepayment marks all 12 months as PAID/PREPAID with coveredUntilMonth at month 12', () => {
    const oneYearAgorot = 14000 * 12; // 168,000 agorot
    const entries: LedgerEntry[] = [
      {
        id: 'pay-annual',
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        amountAgorot: oneYearAgorot,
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
      [baseRateRecord],
      entries,
      [],
      [],
      { startMonth: '2026-01', targetMonth: '2026-06', endMonth: '2026-12' }
    );

    assert.equal(result.coveredUntilMonth, '2026-12');
    assert.equal(result.totalDebtAgorot, 0);
    assert.equal(result.unallocatedCreditAgorot, 0);
    // Months through next month (2026-07) are PAID; from two months ahead they are PREPAID (SPEC A5)
    const statuses = result.apartmentStatuses['apt-1'];
    assert.equal(statuses.find((s) => s.month === '2026-01')?.status, 'PAID');
    assert.equal(statuses.find((s) => s.month === '2026-06')?.status, 'PAID');
    assert.equal(statuses.find((s) => s.month === '2026-07')?.status, 'PAID');
    assert.equal(statuses.find((s) => s.month === '2026-08')?.status, 'PREPAID');
    assert.equal(statuses.find((s) => s.month === '2026-12')?.status, 'PREPAID');
  });

  // 3. Rate increase with prepaid months (pulls credit from farthest months)
  it('3. rate increase with prepaid months pulls credit from farthest months and shortens coveredUntilMonth', () => {
    // Owner prepaid 6 months at 14,000 = 84,000 agorot (covers 2026-01 through 2026-06)
    const entries: LedgerEntry[] = [
      {
        id: 'pay-6m',
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        amountAgorot: 84000,
        effectiveMonth: '2026-01',
        ownerAccountId: 'owner-1',
        apartmentId: 'apt-1',
        createdAt: new Date(),
        createdByAdmin: 'admin'
      }
    ];

    // Rate increases at month 2026-04 from 14,000 to 18,000 (+4,000/month)
    const rates: RateRecord[] = [
      baseRateRecord,
      {
        id: 'rate-increase',
        effectiveMonth: '2026-04',
        amountAgorot: 18000,
        reason: 'Inflation adjustment',
        approvedByAdmin: 'admin',
        createdAt: new Date()
      }
    ];

    const result = computeAllocation(
      defaultOwner,
      [standardApt],
      rates,
      entries,
      [],
      [],
      {
        startMonth: '2026-01',
        targetMonth: '2026-03',
        endMonth: '2026-06',
        previousCoveredUntilMonth: '2026-06'
      }
    );

    // Charges:
    // 2026-01: 14000 (spent 14000, rem 70000) -> PAID
    // 2026-02: 14000 (spent 28000, rem 56000) -> PAID
    // 2026-03: 14000 (spent 42000, rem 42000) -> PAID
    // 2026-04: 18000 (spent 60000, rem 24000) -> PAID (next month)
    // 2026-05: 18000 (spent 78000, rem 6000) -> PREPAID
    // 2026-06: 18000 -> only 6000 available -> PARTIAL (credit pulled from farthest month!)
    const months = result.apartmentStatuses['apt-1'];
    assert.equal(months.find((m) => m.month === '2026-04')?.status, 'PAID');
    assert.equal(months.find((m) => m.month === '2026-05')?.status, 'PREPAID');
    const m6 = months.find((m) => m.month === '2026-06');
    assert.equal(m6?.status, 'OPEN'); // 3 months ahead: partly covered, open for payment (not debt)
    assert.equal(m6?.allocatedAmountAgorot, 6000);
    assert.equal(m6?.remainingDebtAgorot, 12000);

    // Coverage is now only until 2026-05 (shortened from 2026-06)
    assert.equal(result.coveredUntilMonth, '2026-05');
    // Notification event generated
    assert.equal(result.notificationEvents.length, 1);
    assert.equal(result.notificationEvents[0].type, 'coverage-shortened');
  });

  // 4. Special charge with existing credit
  it('4. special charge with existing credit pulls from farthest prepaid months', () => {
    // Prepaid 3 months at 14,000 = 42,000 agorot
    const entries: LedgerEntry[] = [
      {
        id: 'pay-3m',
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        amountAgorot: 42000,
        effectiveMonth: '2026-01',
        ownerAccountId: 'owner-1',
        apartmentId: 'apt-1',
        createdAt: new Date(),
        createdByAdmin: 'admin'
      },
      // Special charge of 10,000 in month 2026-02 (e.g. elevator repair)
      {
        id: 'spec-1',
        type: 'SPECIAL_CHARGE',
        amountAgorot: 10000,
        effectiveMonth: '2026-02',
        ownerAccountId: 'owner-1',
        apartmentId: 'apt-1',
        createdAt: new Date(),
        createdByAdmin: 'admin'
      }
    ];

    const result = computeAllocation(
      defaultOwner,
      [standardApt],
      [baseRateRecord],
      entries,
      [],
      [],
      {
        startMonth: '2026-01',
        targetMonth: '2026-01',
        endMonth: '2026-03',
        previousCoveredUntilMonth: '2026-03'
      }
    );

    // Month 1: 14000 (spent 14000, remaining 28000) -> PAID
    // Month 2: 14000 + 10000 special = 24000 (spent 38000, remaining 4000) -> PAID (next month)
    // Month 3: 14000 -> only 4000 left -> PARTIAL (pulls credit from farthest month!)
    const m2 = result.apartmentStatuses['apt-1'].find((m) => m.month === '2026-02');
    assert.equal(m2?.status, 'PAID');
    assert.equal(m2?.requiredAmountAgorot, 24000);

    const m3 = result.apartmentStatuses['apt-1'].find((m) => m.month === '2026-03');
    assert.equal(m3?.status, 'OPEN'); // 2 months ahead: partly covered, open for payment (not debt)
    assert.equal(m3?.allocatedAmountAgorot, 4000);
    assert.equal(result.coveredUntilMonth, '2026-02');
  });

  // 5. Cancellation followed by recompute
  it('5. payment cancellation followed by recompute restores debt on the cancelled month', () => {
    const entries: LedgerEntry[] = [
      {
        id: 'pay-m1',
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        amountAgorot: 14000,
        effectiveMonth: '2026-01',
        ownerAccountId: 'owner-1',
        apartmentId: 'apt-1',
        createdAt: new Date(),
        createdByAdmin: 'admin'
      },
      {
        id: 'pay-m2',
        type: 'PAYMENT',
        paymentStatus: 'CANCELLED', // Cancelled payment
        cancellationReason: 'הוראת קבע לא כובדה בבנק',
        amountAgorot: 14000,
        effectiveMonth: '2026-02',
        ownerAccountId: 'owner-1',
        apartmentId: 'apt-1',
        createdAt: new Date(),
        createdByAdmin: 'admin'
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

    const m1 = result.apartmentStatuses['apt-1'].find((m) => m.month === '2026-01');
    const m2 = result.apartmentStatuses['apt-1'].find((m) => m.month === '2026-02');

    assert.equal(m1?.status, 'PAID');
    assert.equal(m2?.status, 'DEBT');
    assert.equal(m2?.remainingDebtAgorot, 14000);
    assert.equal(result.totalBalanceAgorot, -28000); // SPEC A5 payment window: next month is also due (debt): Feb + Mar
  });

  // 6. Refund
  it('6. refund reduces owner credit pool and leaves debt if credit is exhausted', () => {
    const entries: LedgerEntry[] = [
      {
        id: 'pay-1',
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        amountAgorot: 28000,
        effectiveMonth: '2026-01',
        ownerAccountId: 'owner-1',
        apartmentId: 'apt-1',
        createdAt: new Date(),
        createdByAdmin: 'admin'
      },
      {
        id: 'ref-1',
        type: 'REFUND',
        amountAgorot: 20000, // Refund ₪200
        effectiveMonth: '2026-01',
        ownerAccountId: 'owner-1',
        apartmentId: 'apt-1',
        description: 'החזר תשלום כפול בבנק',
        createdAt: new Date(),
        createdByAdmin: 'admin'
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

    // Net credit was 28000 - 20000 = 8000 agorot
    // Month 1 needed 14000 -> 8000 allocated, 6000 debt
    const m1 = result.apartmentStatuses['apt-1'][0];
    assert.equal(m1.status, 'PARTIAL');
    assert.equal(m1.allocatedAmountAgorot, 8000);
    assert.equal(m1.remainingDebtAgorot, 6000);
  });

  // 7. A vacant apartment is still charged
  it('7. a vacant apartment is still charged regular monthly fee (vacancy exemptions prohibited)', () => {
    const emptyOccupancy: OccupancyHistoryRecord[] = [
      {
        id: 'occ-1',
        apartmentId: 'apt-1',
        unitId: 'main',
        unitName: '1',
        status: 'EMPTY',
        startDate: '2026-01-01',
        createdAdminEmail: 'admin'
      }
    ];

    const result = computeAllocation(
      defaultOwner,
      [standardApt],
      [baseRateRecord],
      [],
      emptyOccupancy,
      [],
      { startMonth: '2026-01', targetMonth: '2026-01', endMonth: '2026-01' }
    );

    const m = result.apartmentStatuses['apt-1'][0];
    assert.equal(m.requiredAmountAgorot, 14000); // Fully charged
    assert.equal(m.status, 'DEBT');
    assert.equal(m.remainingDebtAgorot, 14000);
  });

  // 8. Split-apartment multipliers: x1, x1.5 with half rounded up, x2
  it('8. split apartment multipliers: x1 (one empty), x1.5 (transition with ceil rounding), x2 (both occupied)', () => {
    const splitApt: Apartment = {
      id: 'apt-9',
      apartmentNumber: 9,
      entrance: 'ב',
      floor: 2,
      currentOwnerAccountId: 'owner-1',
      isSplit: true,
      units: [{ id: 'unit-1', name: '9א' }, { id: 'unit-2', name: '9ב' }],
      currentMultiplier: 2
    };

    // Rate: 14001 agorot (odd number to test rounding up)
    const oddRate = 14001;
    // x1
    assert.equal(calculateBaseMonthlyCharge(oddRate, 1), 14001);
    // x2
    assert.equal(calculateBaseMonthlyCharge(oddRate, 2), 28002);
    // x1.5: 14001 + ceil(14001 / 2) = 14001 + 7001 = 21002
    assert.equal(calculateBaseMonthlyCharge(oddRate, 1.5), 21002);

    // Even rate: 14000
    assert.equal(calculateBaseMonthlyCharge(14000, 1.5), 21000);
  });

  // 9. Owner of two fully occupied split apartments in two entrances (x4 of rate)
  it('9. owner of two fully occupied split apartments in two entrances is charged x4 of the base rate', () => {
    const apt9: Apartment = {
      id: 'apt-9',
      apartmentNumber: 9,
      entrance: 'ב',
      floor: 2,
      currentOwnerAccountId: 'owner-cohen',
      isSplit: true,
      currentMultiplier: 2
    };
    const apt20: Apartment = {
      id: 'apt-20',
      apartmentNumber: 20,
      entrance: 'ג',
      floor: 3,
      currentOwnerAccountId: 'owner-cohen',
      isSplit: true,
      currentMultiplier: 2
    };

    const cohenOwner: OwnerAccount = {
      id: 'owner-cohen',
      name: 'ישראל ושרה כהן',
      apartmentIds: ['apt-9', 'apt-20'],
      isMultipleApartments: true,
      authorizedUsers: [{ email: 'cohen@example.com', fullName: 'ישראל כהן', relationship: 'בעלים' }],
      phones: ['050-0000001'],
      preferredChannel: 'whatsapp',
      kosherPhone: false,
      sharedCreditBalanceAgorot: 0
    };

    const result = computeAllocation(
      cohenOwner,
      [apt9, apt20],
      [baseRateRecord],
      [],
      [],
      [],
      { startMonth: '2026-01', targetMonth: '2026-01', endMonth: '2026-01' }
    );

    const m9 = result.apartmentStatuses['apt-9'][0];
    const m20 = result.apartmentStatuses['apt-20'][0];

    assert.equal(m9.requiredAmountAgorot, 28000); // 14,000 * 2
    assert.equal(m20.requiredAmountAgorot, 28000); // 14,000 * 2
    // Combined total debt for the account is 56,000 agorot (x4 of base rate)
    assert.equal(result.totalDebtAgorot, 112000); // SPEC A5 payment window: next month is also due (debt): Jan + Feb, x4 each
    assert.equal(result.totalBalanceAgorot, -112000);
  });

  // 10. Retroactive occupancy change (CHARGE_ADJUSTMENT)
  it('10. retroactive occupancy change via CHARGE_ADJUSTMENT updates required charge accurately', () => {
    const entries: LedgerEntry[] = [
      {
        id: 'adj-1',
        type: 'CHARGE_ADJUSTMENT',
        amountAgorot: 14000, // Retroactive adjustment for second unit
        effectiveMonth: '2026-01',
        ownerAccountId: 'owner-1',
        apartmentId: 'apt-1',
        description: 'תיקון רטרואקטיבי - יחידה אוכלסה בפועל',
        createdAt: new Date(),
        createdByAdmin: 'admin'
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
    // Base 14,000 + Adjustment 14,000 = 28,000
    assert.equal(m.requiredAmountAgorot, 28000);
    assert.equal(m.adjustmentsAgorot, 14000);
    assert.equal(m.remainingDebtAgorot, 28000);
  });

  // 11. Occupancy change while months are prepaid (pulls from farthest prepaid months)
  it('11. occupancy change while months are prepaid pulls credit from farthest months', () => {
    const splitApt: Apartment = {
      id: 'apt-9',
      apartmentNumber: 9,
      entrance: 'ב',
      floor: 2,
      currentOwnerAccountId: 'owner-1',
      isSplit: true,
      currentMultiplier: 2
    };

    // Owner prepaid 28,000 agorot in month 1 (covers 2 months at x1 multiplier 14,000)
    const entries: LedgerEntry[] = [
      {
        id: 'pay-1',
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        amountAgorot: 28000,
        effectiveMonth: '2026-01',
        ownerAccountId: 'owner-1',
        apartmentId: 'apt-9',
        createdAt: new Date(),
        createdByAdmin: 'admin'
      }
    ];

    // In month 2026-01 multiplier was 1; in month 2026-02 second unit was occupied (multiplier = 2)
    const occRecords: OccupancyHistoryRecord[] = [
      {
        id: 'occ-u1',
        apartmentId: 'apt-9',
        unitId: 'unit-1',
        unitName: '9א',
        status: 'OCCUPIED',
        startDate: '2020-01-01',
        createdAdminEmail: 'admin'
      },
      {
        id: 'occ-u2',
        apartmentId: 'apt-9',
        unitId: 'unit-2',
        unitName: '9ב',
        status: 'OCCUPIED',
        startDate: '2026-02-01', // Occupied starting month 2
        createdAdminEmail: 'admin'
      }
    ];

    const result = computeAllocation(
      defaultOwner,
      [splitApt],
      [baseRateRecord],
      entries,
      occRecords,
      [],
      { startMonth: '2026-01', targetMonth: '2026-01', endMonth: '2026-02' }
    );

    // Month 1 needed 14,000 (x1) -> PAID (spent 14,000, remaining 14,000)
    // Month 2 needed 28,000 (x2) -> only 14,000 left -> PARTIAL
    const m1 = result.apartmentStatuses['apt-9'].find((m) => m.month === '2026-01');
    const m2 = result.apartmentStatuses['apt-9'].find((m) => m.month === '2026-02');

    assert.equal(m1?.status, 'PAID');
    assert.equal(m2?.status, 'PARTIAL');
    assert.equal(m2?.allocatedAmountAgorot, 14000);
    assert.equal(m2?.remainingDebtAgorot, 14000);
  });
});
