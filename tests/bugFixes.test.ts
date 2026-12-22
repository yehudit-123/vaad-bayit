import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeAllocation,
  resolveApartmentsForOwner
} from '../src/domain/allocation';
import {
  buildOwnerAccountSummary,
  ownerSummaryToAllocationResult,
  combineOwnerMonthStatuses
} from '../src/domain/summaries';
import { computePaymentMonthsBreakdown } from '../src/domain/verifiedDocuments';
import type {
  Apartment,
  ApartmentMonthStatus,
  LedgerEntry,
  OwnerAccount,
  OwnershipHistoryRecord,
  RateRecord
} from '../src/types';

const BASE_RATE_2026: RateRecord[] = [
  {
    id: 'rate-2026',
    effectiveMonth: '2026-01',
    amountAgorot: 14000,
    reason: 'תעריף בסיס 2026',
    approvedByAdmin: 'admin@test',
    createdAt: '2026-01-01T00:00:00.000Z'
  }
];

function makeTestApartment(id = 'apt-10', num = 10, ownerId = 'owner-10'): Apartment {
  return {
    id,
    apartmentNumber: num,
    entrance: 'א',
    floor: 2,
    isSplit: false,
    currentMultiplier: 1,
    currentOwnerAccountId: ownerId
  };
}

function makeTestOwner(id = 'owner-10', aptIds = ['apt-10']): OwnerAccount {
  return {
    id,
    name: 'משפחת בדיקה',
    apartmentIds: aptIds,
    isMultipleApartments: aptIds.length > 1,
    authorizedUsers: [],
    phones: [],
    preferredChannel: 'whatsapp',
    kosherPhone: false,
    sharedCreditBalanceAgorot: 0
  };
}

describe('Critical Bug Fixes — Allocation, Single Source of Truth, and Cancellations', () => {
  it('Exact scenario: ₪140 payment on 24/11/2026 covers ONLY Jan 2026 (oldest debt first) and cancel restores Jan 2026 to DEBT', () => {
    const owner = makeTestOwner('owner-jan-nov', ['apt-10']);
    const apt = makeTestApartment('apt-10', 10, owner.id);
    const ownership: OwnershipHistoryRecord[] = [
      {
        id: 'own-1',
        apartmentId: apt.id,
        ownerAccountId: owner.id,
        ownerName: owner.name,
        startDate: '2026-01-01',
        endDate: null,
        createdAdminEmail: 'admin@test'
      }
    ];

    // Step 0: Jan-Nov 2026 open debt = 11 * 140 = 1,540 ILS (154,000 agorot)
    const before = computeAllocation(owner, [apt], BASE_RATE_2026, [], [], ownership, {
      targetMonth: '2026-11',
      startMonth: '2026-01',
      endMonth: '2026-12'
    });
    // SPEC A5 payment window: Jan-Nov + next month (Dec) are due = 12 x ₪140
    assert.equal(before.totalBalanceAgorot, -168000);
    assert.equal(before.totalDebtAgorot, 168000);
    for (let m = 1; m <= 11; m++) {
      const ym = `2026-${String(m).padStart(2, '0')}`;
      const st = before.apartmentStatuses[apt.id].find((x) => x.month === ym);
      assert.equal(st?.status, 'DEBT', `Before payment ${ym} must be DEBT`);
    }

    // Step 1: Record ₪140 payment on 2026-11-24 (even if effectiveMonth is tagged '2026-11')
    const payment: LedgerEntry = {
      id: 'pay-nov-24',
      type: 'PAYMENT',
      ownerAccountId: owner.id,
      apartmentId: apt.id,
      effectiveMonth: '2026-11',
      date: '2026-11-24',
      amountAgorot: 14000,
      paymentMethod: 'BANK_TRANSFER',
      paymentReference: 'REF-140',
      paymentStatus: 'CONFIRMED',
      createdAt: '2026-11-24T10:00:00.000Z',
      createdByAdmin: 'admin@test'
    };

    const afterPay = computeAllocation(owner, [apt], BASE_RATE_2026, [payment], [], ownership, {
      targetMonth: '2026-11',
      startMonth: '2026-01',
      endMonth: '2026-12'
    });

    assert.equal(afterPay.totalBalanceAgorot, -154000, 'Balance must be -₪1,540 (Feb-Dec)');
    assert.equal(afterPay.totalDebtAgorot, 154000); // Feb-Nov + next month Dec
    assert.equal(afterPay.coveredUntilMonth, '2026-01');

    const janAfter = afterPay.apartmentStatuses[apt.id].find((x) => x.month === '2026-01');
    assert.equal(janAfter?.status, 'PAID', 'ONLY Jan 2026 must be PAID');
    assert.equal(janAfter?.allocatedAmountAgorot, 14000);

    for (let m = 2; m <= 11; m++) {
      const ym = `2026-${String(m).padStart(2, '0')}`;
      const st = afterPay.apartmentStatuses[apt.id].find((x) => x.month === ym);
      assert.equal(st?.status, 'DEBT', `${ym} MUST remain DEBT`);
      assert.equal(st?.allocatedAmountAgorot, 0);
    }

    // Single source of truth: owner_summaries matches computeAllocation identically
    const summary = buildOwnerAccountSummary({
      owner,
      ownerApartments: [apt],
      rates: BASE_RATE_2026,
      ownerLedger: [payment],
      occupancyRecords: [],
      ownershipRecords: ownership,
      currentMonth: '2026-11',
      nowIso: '2026-11-24T10:00:00.000Z'
    });
    assert.equal(summary.totalBalanceAgorot, -154000);
    assert.equal(summary.coveredUntilMonth, '2026-01');

    const roundTrip = ownerSummaryToAllocationResult(summary);
    assert.equal(roundTrip.totalBalanceAgorot, -154000);
    assert.equal(
      roundTrip.apartmentStatuses[apt.id].find((x) => x.month === '2026-01')?.status,
      'PAID'
    );
    assert.equal(
      roundTrip.apartmentStatuses[apt.id].find((x) => x.month === '2026-02')?.status,
      'DEBT'
    );
    assert.equal(
      roundTrip.apartmentStatuses[apt.id].find((x) => x.month === '2026-11')?.status,
      'DEBT'
    );

    // Receipt months breakdown must list ONLY January 2026 (₪140)
    const breakdownRows = computePaymentMonthsBreakdown({
      payment,
      owner,
      ownerApartments: [apt],
      rates: BASE_RATE_2026,
      ownerLedger: [payment],
      occupancyRecords: [],
      ownershipRecords: ownership
    });
    assert.equal(breakdownRows.length, 1, 'Receipt must cover exactly 1 month');
    assert.equal(breakdownRows[0].month, '2026-01');
    assert.equal(breakdownRows[0].amountAgorot, 14000);

    // Step 2: Cancel the payment (marks original CANCELLED + writes negative PAYMENT_CANCELLATION)
    const cancelledPayment: LedgerEntry = {
      ...payment,
      paymentStatus: 'CANCELLED',
      cancellationReason: 'טעות ברישום'
    };
    const cancellationEntry: LedgerEntry = {
      id: 'cancel-pay-nov-24',
      type: 'PAYMENT_CANCELLATION',
      ownerAccountId: owner.id,
      apartmentId: apt.id,
      effectiveMonth: '2026-11',
      date: '2026-11-24',
      amountAgorot: -14000,
      originalEntryId: payment.id,
      cancellationReason: 'טעות ברישום',
      createdAt: '2026-11-24T10:05:00.000Z',
      createdByAdmin: 'admin@test'
    };

    const afterCancel = computeAllocation(
      owner,
      [apt],
      BASE_RATE_2026,
      [cancelledPayment, cancellationEntry],
      [],
      ownership,
      {
        targetMonth: '2026-11',
        startMonth: '2026-01',
        endMonth: '2026-12'
      }
    );

    assert.equal(afterCancel.totalBalanceAgorot, -168000, 'After cancel, balance must return to -₪1,680');
    assert.equal(afterCancel.totalDebtAgorot, 168000);
    assert.equal(afterCancel.coveredUntilMonth, null);
    assert.equal(
      afterCancel.apartmentStatuses[apt.id].find((x) => x.month === '2026-01')?.status,
      'DEBT',
      'After cancel, Jan 2026 must return to DEBT'
    );

    const summaryAfterCancel = buildOwnerAccountSummary({
      owner,
      ownerApartments: [apt],
      rates: BASE_RATE_2026,
      ownerLedger: [cancelledPayment, cancellationEntry],
      occupancyRecords: [],
      ownershipRecords: ownership,
      currentMonth: '2026-11',
      nowIso: '2026-11-24T10:05:00.000Z'
    });
    assert.equal(summaryAfterCancel.totalBalanceAgorot, -168000);
    assert.equal(summaryAfterCancel.coveredUntilMonth, null);
    assert.equal(
      summaryAfterCancel.monthStatusesByYear['2026'][apt.id].find((x) => x.month === '2026-01')?.status,
      'DEBT'
    );
  });

  it('REFUND (negative or positive amountAgorot) always reduces credit and never inflates it', () => {
    const owner = makeTestOwner('owner-ref', ['apt-10']);
    const apt = makeTestApartment('apt-10', 10, owner.id);
    const ownership: OwnershipHistoryRecord[] = [
      {
        id: 'own-r',
        apartmentId: apt.id,
        ownerAccountId: owner.id,
        ownerName: owner.name,
        startDate: '2026-01-01',
        endDate: null,
        createdAdminEmail: 'admin@test'
      }
    ];

    const pay280: LedgerEntry = {
      id: 'p-280',
      type: 'PAYMENT',
      ownerAccountId: owner.id,
      apartmentId: apt.id,
      effectiveMonth: '2026-01',
      date: '2026-01-10',
      amountAgorot: 28000,
      paymentStatus: 'CONFIRMED',
      createdAt: '2026-01-10T10:00:00.000Z',
      createdByAdmin: 'admin@test'
    };

    const refundNeg: LedgerEntry = {
      id: 'r-neg',
      type: 'REFUND',
      ownerAccountId: owner.id,
      apartmentId: apt.id,
      effectiveMonth: '2026-01',
      date: '2026-01-15',
      amountAgorot: -14000,
      createdAt: '2026-01-15T10:00:00.000Z',
      createdByAdmin: 'admin@test'
    };

    const refundPos: LedgerEntry = {
      ...refundNeg,
      id: 'r-pos',
      amountAgorot: 14000
    };

    const resNeg = computeAllocation(owner, [apt], BASE_RATE_2026, [pay280, refundNeg], [], ownership, {
      targetMonth: '2026-02',
      startMonth: '2026-01',
      endMonth: '2026-03'
    });
    const resPos = computeAllocation(owner, [apt], BASE_RATE_2026, [pay280, refundPos], [], ownership, {
      targetMonth: '2026-02',
      startMonth: '2026-01',
      endMonth: '2026-03'
    });

    // Net paid = 280 - 140 = 140 -> covers Jan only, Feb is DEBT (-140)
    // Refund leaves one month unpaid, plus next month (Mar) is due under the payment window.
    assert.equal(resNeg.totalBalanceAgorot, -28000);
    assert.equal(resPos.totalBalanceAgorot, -28000);
    assert.equal(resNeg.apartmentStatuses[apt.id].find((x) => x.month === '2026-01')?.status, 'PAID');
    assert.equal(resNeg.apartmentStatuses[apt.id].find((x) => x.month === '2026-02')?.status, 'DEBT');
  });

  it('resolveApartmentsForOwner ignores stale apartmentIds owned by another account while keeping ownership_history apartments', () => {
    const apt1 = makeTestApartment('apt-1', 1, 'owner-real');
    const apt2 = makeTestApartment('apt-2', 2, 'owner-new');

    const staleOwner = makeTestOwner('owner-stale', ['apt-1']);
    const departingOwner = makeTestOwner('owner-departing', []);
    const history: OwnershipHistoryRecord[] = [
      {
        id: 'own-hist-1',
        apartmentId: 'apt-2',
        ownerAccountId: 'owner-departing',
        ownerName: 'בעלים יוצא',
        startDate: '2024-01-01',
        endDate: '2025-12-31',
        createdAdminEmail: 'admin@test'
      },
      {
        id: 'own-hist-2',
        apartmentId: 'apt-2',
        ownerAccountId: 'owner-new',
        ownerName: 'בעלים חדש',
        startDate: '2026-01-01',
        endDate: null,
        createdAdminEmail: 'admin@test'
      }
    ];

    assert.deepEqual(
      resolveApartmentsForOwner(staleOwner, [apt1, apt2], history).map((a) => a.id),
      [],
      'Stale owner must NOT claim apt-1 owned by owner-real'
    );
    assert.deepEqual(
      resolveApartmentsForOwner(departingOwner, [apt1, apt2], history).map((a) => a.id),
      ['apt-2'],
      'Departing owner must retain apt-2 via ownership_history'
    );
  });

  it('combineOwnerMonthStatuses preserves all 6 MonthStatus states cleanly', () => {
    const mk = (
      status: ApartmentMonthStatus['status'],
      allocated = 0,
      required = 14000,
      outside = false
    ): ApartmentMonthStatus => ({
      apartmentId: 'a',
      apartmentNumber: 1,
      month: '2026-06',
      status,
      requiredAmountAgorot: required,
      allocatedAmountAgorot: allocated,
      remainingDebtAgorot: Math.max(0, required - allocated),
      multiplier: 1,
      baseRateAgorot: 14000,
      specialChargesAgorot: 0,
      adjustmentsAgorot: 0,
      hasExpectedPayment: status === 'EXPECTED',
      isOutsideOwnership: outside
    });

    assert.equal(combineOwnerMonthStatuses([], '2026-06', '2026-11'), 'NOT_RELEVANT');
    assert.equal(combineOwnerMonthStatuses([mk('NOT_RELEVANT', 0, 0, true)], '2026-06', '2026-11'), 'NOT_RELEVANT');
    assert.equal(combineOwnerMonthStatuses([mk('PAID', 14000), mk('PAID', 14000)], '2026-06', '2026-11'), 'PAID');
    assert.equal(combineOwnerMonthStatuses([mk('PREPAID', 14000), mk('PREPAID', 14000)], '2027-01', '2026-11'), 'PREPAID');
    assert.equal(combineOwnerMonthStatuses([mk('PAID', 14000), mk('PAID', 14000)], '2026-12', '2026-11'), 'PAID'); // next month
    assert.equal(combineOwnerMonthStatuses([mk('PAID', 14000), mk('DEBT', 0)], '2026-06', '2026-11'), 'PARTIAL');
    assert.equal(combineOwnerMonthStatuses([mk('EXPECTED', 0), mk('EXPECTED', 0)], '2026-12', '2026-11'), 'EXPECTED');
    assert.equal(combineOwnerMonthStatuses([mk('EXPECTED', 0), mk('DEBT', 0)], '2026-12', '2026-11'), 'DEBT');
    assert.equal(combineOwnerMonthStatuses([mk('DEBT', 0), mk('DEBT', 0)], '2026-06', '2026-11'), 'DEBT');
  });

  it('Regular payment forms do not render "חודש תחולה" selector', () => {
    const dedicatedForms = [
      'src/components/common/PaymentDialog.tsx',
      'src/components/admin/dataEntry/SinglePaymentForm.tsx'
    ];
    for (const rel of dedicatedForms) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');
      assert.ok(
        !content.includes('חודש תחולה'),
        `${rel} must not contain "חודש תחולה" for regular payments`
      );
    }
  });
});
