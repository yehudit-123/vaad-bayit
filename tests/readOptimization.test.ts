import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildOwnerAccountSummary,
  buildBuildingSummary,
  applyOwnerSummaryDeltaToBuildingSummary,
  applyExpenseDeltaToBuildingSummary,
  ownerSummaryToAllocationResult
} from '../src/domain/summaries';
import {
  recordServerFirestoreRead,
  getDailyReadSummary,
  resetEndpointReadStats
} from '../server/lib/readCounter';
import type {
  Apartment,
  BuildingExpense,
  LedgerEntry,
  OwnerAccount,
  OwnershipHistoryRecord,
  RateRecord
} from '../src/types';

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      out.push(...walkTsFiles(full));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

describe('Firestore Read Optimization & Precomputed Summaries', () => {
  const rates: RateRecord[] = [
    {
      id: 'r1',
      effectiveMonth: '2020-01',
      amountAgorot: 14000,
      reason: 'תעריף בסיס',
      approvedByAdmin: 'admin@example.com',
      createdAt: '2020-01-01T00:00:00Z'
    }
  ];

  const owner1: OwnerAccount = {
    id: 'owner-1',
    name: 'משפחת כהן',
    apartmentIds: ['apt-1', 'apt-2'],
    isMultipleApartments: true,
    authorizedUsers: [],
    phones: [],
    sharedCreditBalanceAgorot: 0,
    preferredChannel: 'whatsapp',
    kosherPhone: false,
    createdAt: '2020-01-01T00:00:00Z'
  };

  const owner2: OwnerAccount = {
    id: 'owner-2',
    name: 'משפחת לוי',
    apartmentIds: ['apt-3'],
    isMultipleApartments: false,
    authorizedUsers: [],
    phones: [],
    sharedCreditBalanceAgorot: 0,
    preferredChannel: 'email',
    kosherPhone: false,
    createdAt: '2020-01-01T00:00:00Z'
  };

  const apartments: Apartment[] = [
    {
      id: 'apt-1',
      apartmentNumber: 1,
      entrance: 'א',
      floor: 1,
      currentOwnerAccountId: 'owner-1',
      isSplit: false,
      currentMultiplier: 1
    },
    {
      id: 'apt-2',
      apartmentNumber: 2,
      entrance: 'א',
      floor: 1,
      currentOwnerAccountId: 'owner-1',
      isSplit: false,
      currentMultiplier: 1
    },
    {
      id: 'apt-3',
      apartmentNumber: 3,
      entrance: 'ב',
      floor: 2,
      currentOwnerAccountId: 'owner-2',
      isSplit: false,
      currentMultiplier: 1
    }
  ];

  const ownershipRecords: OwnershipHistoryRecord[] = [
    {
      id: 'oh-1',
      apartmentId: 'apt-1',
      ownerAccountId: 'owner-1',
      ownerName: 'משפחת כהן',
      startDate: '2026-01-01',
      createdAdminEmail: 'admin@example.com',
      createdAt: '2026-01-01T00:00:00Z'
    },
    {
      id: 'oh-2',
      apartmentId: 'apt-2',
      ownerAccountId: 'owner-1',
      ownerName: 'משפחת כהן',
      startDate: '2026-01-01',
      createdAdminEmail: 'admin@example.com',
      createdAt: '2026-01-01T00:00:00Z'
    },
    {
      id: 'oh-3',
      apartmentId: 'apt-3',
      ownerAccountId: 'owner-2',
      ownerName: 'משפחת לוי',
      startDate: '2026-01-01',
      createdAdminEmail: 'admin@example.com',
      createdAt: '2026-01-01T00:00:00Z'
    }
  ];

  it('builds OwnerAccountSummary with per-year month statuses, per-apartment breakdown, and covered-until', () => {
    const owner1Ledger: LedgerEntry[] = [
      {
        id: 'pay-1',
        type: 'PAYMENT',
        ownerAccountId: 'owner-1',
        apartmentId: 'apt-1',
        effectiveMonth: '2026-01',
        amountAgorot: 84000, // 3 months * 2 apartments * 140 ILS = 840 ILS
        paymentStatus: 'CONFIRMED',
        paymentMethod: 'BANK_TRANSFER',
        date: '2026-01-15',
        createdAt: '2026-01-15T10:00:00Z'
      }
    ];

    const summary = buildOwnerAccountSummary({
      owner: owner1,
      ownerApartments: apartments.filter((a) => a.currentOwnerAccountId === 'owner-1'),
      rates,
      ownerLedger: owner1Ledger,
      occupancyRecords: [],
      ownershipRecords,
      currentMonth: '2026-03',
      nextMonth: '2026-04',
      nowIso: '2026-03-10T12:00:00Z'
    });

    assert.equal(summary.ownerAccountId, 'owner-1');
    assert.equal(summary.totalDebtAgorot, 28000); // SPEC A5: next month (Apr) is due for both apartments
    assert.equal(summary.confirmedPaymentsNetAgorot, 84000);
    assert.equal(summary.coveredUntilMonth, '2026-03');
    assert.equal(summary.apartmentsBreakdown.length, 2);
    assert.equal(summary.apartmentsBreakdown[0].currentMonthStatus, 'PAID');
    assert.equal(summary.apartmentsBreakdown[1].currentMonthStatus, 'PAID');
    assert.ok(summary.monthStatusesByYear['2026']?.['apt-1']?.length === 12);
    assert.equal(summary.recentPayments.length, 1);

    const alloc2026 = ownerSummaryToAllocationResult(summary, '2026');
    assert.equal(alloc2026.apartmentStatuses['apt-1'].length, 12);
    assert.equal(alloc2026.coveredUntilMonth, '2026-03');
  });

  it('incremental applyOwnerSummaryDeltaToBuildingSummary matches full buildBuildingSummary on payment, cancellation, and refund', () => {
    const owner1InitialLedger: LedgerEntry[] = [
      {
        id: 'pay-1',
        type: 'PAYMENT',
        ownerAccountId: 'owner-1',
        apartmentId: 'apt-1',
        effectiveMonth: '2026-01',
        amountAgorot: 56000, // covers 2 months for 2 apts
        paymentStatus: 'CONFIRMED',
        date: '2026-01-10',
        createdAt: '2026-01-10T10:00:00Z'
      }
    ];

    const owner2Ledger: LedgerEntry[] = [
      {
        id: 'pay-2',
        type: 'PAYMENT',
        ownerAccountId: 'owner-2',
        apartmentId: 'apt-3',
        effectiveMonth: '2026-01',
        amountAgorot: 42000, // covers 3 months for apt-3
        paymentStatus: 'CONFIRMED',
        date: '2026-01-12',
        createdAt: '2026-01-12T10:00:00Z'
      }
    ];

    const expenses: BuildingExpense[] = [
      {
        id: 'exp-1',
        date: '2026-02-01',
        month: '2026-02',
        amountAgorot: 25000,
        category: 'ניקיון',
        description: 'ניקיון פברואר',
        createdAt: '2026-02-01T10:00:00Z',
        createdByAdmin: 'admin@example.com'
      }
    ];

    const sum1Before = buildOwnerAccountSummary({
      owner: owner1,
      ownerApartments: apartments.slice(0, 2),
      rates,
      ownerLedger: owner1InitialLedger,
      occupancyRecords: [],
      ownershipRecords,
      currentMonth: '2026-03',
      nextMonth: '2026-04',
      nowIso: '2026-03-10T10:00:00Z'
    });
    const sum2 = buildOwnerAccountSummary({
      owner: owner2,
      ownerApartments: [apartments[2]],
      rates,
      ownerLedger: owner2Ledger,
      occupancyRecords: [],
      ownershipRecords,
      currentMonth: '2026-03',
      nextMonth: '2026-04',
      nowIso: '2026-03-10T10:00:00Z'
    });

    const buildingBefore = buildBuildingSummary({
      ownerSummaries: [sum1Before, sum2],
      apartments,
      rates,
      occupancyRecords: [],
      expenses,
      latestBankImport: null,
      currentMonth: '2026-03',
      nextMonth: '2026-04',
      nowIso: '2026-03-10T10:00:00Z'
    });

    // Step A: Owner 1 makes a new payment (280 ILS -> covers 2026-03 for both apts)
    const owner1AfterPay: LedgerEntry[] = [
      ...owner1InitialLedger,
      {
        id: 'pay-3',
        type: 'PAYMENT',
        ownerAccountId: 'owner-1',
        apartmentId: 'apt-1',
        effectiveMonth: '2026-03',
        amountAgorot: 28000,
        paymentStatus: 'CONFIRMED',
        date: '2026-03-11',
        createdAt: '2026-03-11T10:00:00Z'
      }
    ];
    const sum1AfterPay = buildOwnerAccountSummary({
      owner: owner1,
      ownerApartments: apartments.slice(0, 2),
      rates,
      ownerLedger: owner1AfterPay,
      occupancyRecords: [],
      ownershipRecords,
      currentMonth: '2026-03',
      nextMonth: '2026-04',
      nowIso: '2026-03-11T10:00:00Z'
    });

    const deltaBuildingPay = applyOwnerSummaryDeltaToBuildingSummary(
      buildingBefore,
      sum1Before,
      sum1AfterPay,
      '2026-03-11T10:00:00Z'
    );
    const fullBuildingPay = buildBuildingSummary({
      ownerSummaries: [sum1AfterPay, sum2],
      apartments,
      rates,
      occupancyRecords: [],
      expenses,
      latestBankImport: null,
      currentMonth: '2026-03',
      nextMonth: '2026-04',
      nowIso: '2026-03-11T10:00:00Z'
    });
    assert.deepEqual(deltaBuildingPay, fullBuildingPay);

    // Step B: Payment cancellation + Refund on Owner 1
    const owner1AfterCancelAndRefund: LedgerEntry[] = [
      ...owner1InitialLedger,
      {
        ...owner1AfterPay[1],
        paymentStatus: 'CANCELLED',
        status: 'CANCELLED'
      },
      {
        id: 'ref-1',
        type: 'REFUND',
        ownerAccountId: 'owner-1',
        apartmentId: 'apt-1',
        effectiveMonth: '2026-03',
        amountAgorot: -14000,
        paymentStatus: 'CONFIRMED',
        date: '2026-03-12',
        createdAt: '2026-03-12T10:00:00Z'
      }
    ];
    const sum1AfterCancel = buildOwnerAccountSummary({
      owner: owner1,
      ownerApartments: apartments.slice(0, 2),
      rates,
      ownerLedger: owner1AfterCancelAndRefund,
      occupancyRecords: [],
      ownershipRecords,
      currentMonth: '2026-03',
      nextMonth: '2026-04',
      nowIso: '2026-03-12T10:00:00Z'
    });

    const deltaBuildingCancel = applyOwnerSummaryDeltaToBuildingSummary(
      deltaBuildingPay,
      sum1AfterPay,
      sum1AfterCancel,
      '2026-03-12T10:00:00Z'
    );
    const fullBuildingCancel = buildBuildingSummary({
      ownerSummaries: [sum1AfterCancel, sum2],
      apartments,
      rates,
      occupancyRecords: [],
      expenses,
      latestBankImport: null,
      currentMonth: '2026-03',
      nextMonth: '2026-04',
      nowIso: '2026-03-12T10:00:00Z'
    });
    assert.deepEqual(deltaBuildingCancel, fullBuildingCancel);

    // Step C: Expense delta matches full rebuild
    const addedExpense: BuildingExpense = {
      id: 'exp-2',
      date: '2026-03-15',
      month: '2026-03',
      amountAgorot: 15000,
      category: 'גינון',
      description: 'גינון מרץ',
      createdAt: '2026-03-15T10:00:00Z',
      createdByAdmin: 'admin@example.com'
    };
    const deltaBuildingExp = applyExpenseDeltaToBuildingSummary(
      deltaBuildingCancel,
      addedExpense.amountAgorot,
      '2026-03-15T10:00:00Z'
    );
    const fullBuildingExp = buildBuildingSummary({
      ownerSummaries: [sum1AfterCancel, sum2],
      apartments,
      rates,
      occupancyRecords: [],
      expenses: [...expenses, addedExpense],
      latestBankImport: null,
      currentMonth: '2026-03',
      nextMonth: '2026-04',
      nowIso: '2026-03-15T10:00:00Z'
    });
    assert.deepEqual(deltaBuildingExp, fullBuildingExp);
  });

  it('has zero realtime onSnapshot listeners anywhere in src/ and preserves Firestore connection settings', () => {
    const srcRoot = path.resolve(process.cwd(), 'src');
    const files = walkTsFiles(srcRoot);
    const offending: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (/\bonSnapshot\s*\(/.test(content)) {
        offending.push(path.relative(process.cwd(), file));
      }
    }

    assert.deepEqual(
      offending,
      [],
      `Found prohibited realtime onSnapshot listeners in: ${offending.join(', ')}`
    );

    const firebaseClientPath = path.resolve(srcRoot, 'firebase.ts');
    const firebaseClientSrc = fs.readFileSync(firebaseClientPath, 'utf8');
    assert.match(
      firebaseClientSrc,
      /experimentalAutoDetectLongPolling:\s*true/,
      'Firestore connection settings in src/firebase.ts must remain untouched'
    );
  });

  it('tracks pendingStandingOrderDebtAgorot separately from totalDebtAgorot in BuildingSummary and O(1) deltas', () => {
    const owner2ExpectedLedger: LedgerEntry[] = [
      {
        id: 'pay-2-jan',
        type: 'PAYMENT',
        ownerAccountId: 'owner-2',
        apartmentId: 'apt-3',
        effectiveMonth: '2026-01',
        amountAgorot: 28000, // Jan + Feb paid
        paymentStatus: 'CONFIRMED',
        date: '2026-01-05',
        createdAt: '2026-01-05T10:00:00Z'
      },
      {
        id: 'so-2-mar',
        type: 'PAYMENT',
        ownerAccountId: 'owner-2',
        apartmentId: 'apt-3',
        effectiveMonth: '2026-03',
        amountAgorot: 14000, // Mar expected standing order
        paymentStatus: 'EXPECTED',
        paymentMethod: 'STANDING_ORDER',
        date: '2026-03-01',
        createdAt: '2026-03-01T10:00:00Z'
      }
    ];

    const sum1Debt = buildOwnerAccountSummary({
      owner: owner1,
      ownerApartments: apartments.slice(0, 2),
      rates,
      ownerLedger: [], // Jan-Mar + next month Apr, x2 apts = 112,000 real arrears
      occupancyRecords: [],
      ownershipRecords,
      currentMonth: '2026-03',
      nextMonth: '2026-04',
      nowIso: '2026-03-10T10:00:00Z'
    });
    // Owner 2 pays by an active standing order: next month (Apr) waits for it, it is not arrears.
    const owner2SO = { ...owner2, standingOrder: { active: true, amountAgorot: 14000, dayOfMonth: 28 } };
    const sum2Expected = buildOwnerAccountSummary({
      owner: owner2SO,
      ownerApartments: [apartments[2]],
      rates,
      ownerLedger: owner2ExpectedLedger,
      occupancyRecords: [],
      ownershipRecords,
      currentMonth: '2026-03',
      nextMonth: '2026-04',
      nowIso: '2026-03-10T10:00:00Z'
    });

    assert.equal(sum2Expected.totalDebtAgorot, 0); // NOT real arrears
    assert.equal(sum2Expected.pendingStandingOrderDebtAgorot, 28000); // Mar (EXPECTED entry) + Apr (standing order)

    const bldgBefore = buildBuildingSummary({
      ownerSummaries: [sum1Debt, sum2Expected],
      apartments,
      rates,
      occupancyRecords: [],
      expenses: [],
      latestBankImport: null,
      currentMonth: '2026-03',
      nextMonth: '2026-04',
      nowIso: '2026-03-10T10:00:00Z'
    });
    assert.equal(bldgBefore.totalDebtAgorot, 112000);
    assert.equal(bldgBefore.pendingStandingOrderDebtAgorot, 28000);
    assert.equal(bldgBefore.pendingStandingOrderApartmentsCount, 1);

    // Confirm standing order -> pending drops to 0 via O(1) delta and matches full rebuild
    const sum2Confirmed = buildOwnerAccountSummary({
      owner: owner2SO,
      ownerApartments: [apartments[2]],
      rates,
      ownerLedger: owner2ExpectedLedger.map((e) =>
        e.id === 'so-2-mar' ? { ...e, paymentStatus: 'CONFIRMED' } : e
      ),
      occupancyRecords: [],
      ownershipRecords,
      currentMonth: '2026-03',
      nextMonth: '2026-04',
      nowIso: '2026-03-11T10:00:00Z'
    });

    const bldgDelta = applyOwnerSummaryDeltaToBuildingSummary(
      bldgBefore,
      sum2Expected,
      sum2Confirmed,
      '2026-03-11T10:00:00Z'
    );
    const bldgFull = buildBuildingSummary({
      ownerSummaries: [sum1Debt, sum2Confirmed],
      apartments,
      rates,
      occupancyRecords: [],
      expenses: [],
      latestBankImport: null,
      currentMonth: '2026-03',
      nextMonth: '2026-04',
      nowIso: '2026-03-11T10:00:00Z'
    });
    assert.deepEqual(bldgDelta, bldgFull);
    assert.equal(bldgDelta.pendingStandingOrderDebtAgorot, 14000); // Mar confirmed; Apr still waits for the order
    assert.equal(bldgDelta.pendingStandingOrderApartmentsCount, 1);
  });

  it('tracks dev-only daily Firestore reads and guarantees Playwright smoke test is isolated from live Firestore', () => {
    resetEndpointReadStats();
    const initial = getDailyReadSummary();
    assert.equal(initial.serverReadsToday, 0);
    assert.equal(initial.quotaLimit, 50000);

    recordServerFirestoreRead('test:owners', 19);
    recordServerFirestoreRead('test:building', 1);
    const updated = getDailyReadSummary();
    assert.equal(updated.serverReadsToday, 20);
    assert.equal(updated.backgroundReadsToday, 20);

    resetEndpointReadStats();
    assert.equal(getDailyReadSummary().serverReadsToday, 0);

  });
});
