import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getCompleteSeedDataset, getSeedLedgerEntries } from '../server/lib/seedData';
import { getSeedExpenses } from '../server/lib/seedExpenses';
import { israelTodayIso } from '../server/lib/seedDates';
import { buildOwnerAccountSummary } from '../src/domain/summaries';
import { addMonths, resolveApartmentsForOwner } from '../src/domain/allocation';
import { evaluateNoDebtEligibility } from '../src/domain/verifiedDocuments';
import {
  clampViewableYear,
  gridMonthStatus,
  israelMonthOf,
  viewableYearRange
} from '../src/domain/paymentWindow';
import { emptyMonthlyAggregate, yearOutflows } from '../src/domain/monthlyAggregates';
import { HISTORY_START_YEAR } from '../src/domain/historyStart';
import type { LedgerEntry } from '../src/types';

/**
 * QA 2026-12-06, items #2, #5, #6, #7, #8 and #11. #1, #9 and #10 are UI
 * behaviour and are covered by the browser tests (e2e/app.e2e.ts).
 */

describe('QA #2: months without a stored row follow the payment window', () => {
  const CURRENT = '2026-12';
  it('beyond 12 months ahead is "סגור", 2-12 ahead is "פתוח", never "—"', () => {
    assert.equal(gridMonthStatus(null, '2028-01', CURRENT), 'CLOSED');
    assert.equal(gridMonthStatus(undefined, '2028-06', CURRENT), 'CLOSED');
    assert.equal(gridMonthStatus(null, '2027-12', CURRENT), 'OPEN'); // exactly 12 ahead
    assert.equal(gridMonthStatus(null, '2027-02', CURRENT), 'OPEN');
  });
  it('a stored status wins; outside ownership and the due window stay "not relevant"', () => {
    assert.equal(gridMonthStatus({ status: 'PREPAID' }, '2027-03', CURRENT), 'PREPAID');
    assert.equal(gridMonthStatus({ status: 'CLOSED' }, '2028-02', CURRENT), 'CLOSED');
    assert.equal(gridMonthStatus({ status: 'DEBT', isOutsideOwnership: true }, '2026-03', CURRENT), 'NOT_RELEVANT');
    assert.equal(gridMonthStatus(null, '2026-05', CURRENT), 'NOT_RELEVANT');
    assert.equal(gridMonthStatus(null, '2027-01', CURRENT), 'NOT_RELEVANT'); // next month: due window
  });
  it('a summary computed last month still shows next year correctly this month', () => {
    // Summary stored in 2026-12 ends at 2027-12; in 2027-01 the year 2028 is viewable.
    const now = '2027-01';
    const statuses = Array.from({ length: 12 }, (_, i) => gridMonthStatus(null, `2028-${String(i + 1).padStart(2, '0')}`, now));
    assert.equal(statuses[0], 'OPEN'); // 2028-01 = 12 months ahead
    assert.deepEqual(new Set(statuses.slice(1)), new Set(['CLOSED']));
  });
  it('the current month is taken in Asia/Jerusalem, not UTC', () => {
    assert.equal(israelMonthOf(new Date('2026-11-30T22:30:00Z')), '2026-12'); // 00:30 in Israel
    assert.equal(israelMonthOf(new Date('2026-12-31T21:59:00Z')), '2026-12');
  });
});

describe('QA #6: year arrows from the history start to next year', () => {
  it('range and clamping', () => {
    assert.deepEqual(viewableYearRange('2026-12'), { minYear: HISTORY_START_YEAR, maxYear: 2027 });
    assert.equal(clampViewableYear(2040, '2026-12'), 2027);
    assert.equal(clampViewableYear(2019, '2026-12'), HISTORY_START_YEAR);
    assert.equal(clampViewableYear(HISTORY_START_YEAR, '2026-12'), HISTORY_START_YEAR);
  });
});

describe('QA #5: the demo seed has nothing dated in the future', () => {
  for (const today of ['2026-12-06', '2026-12-02', '2026-12-31', '2027-01-01']) {
    it(`payments and expenses, today = ${today}`, () => {
      const month = today.slice(0, 7);
      const ledger = getSeedLedgerEntries('admin@example.com', month, today);
      const late = ledger.filter((e) => String(e.date) > today || String(e.createdAt) > `${today}T23:59:59.999Z`);
      assert.deepEqual(late.map((e) => `${e.id} ${e.date}`), []);
      // Next month's fees exist (paid one month ahead) but are dated in the current month.
      const nextMonth = addMonths(month, 1);
      const ahead = ledger.filter((e) => e.type === 'PAYMENT' && e.effectiveMonth === nextMonth);
      assert.ok(ahead.length >= 15, `next-month payments: ${ahead.length}`);
      assert.ok(ahead.every((e) => String(e.date).startsWith(month)));

      const expenses = getSeedExpenses('admin@example.com', `${today}T08:00:00.000Z`, today);
      assert.ok(expenses.length > 0);
      assert.deepEqual(expenses.filter((e) => e.date > today).map((e) => e.id), []);
    });
  }
  it('expense dates after "today" are left out', () => {
    const ids = getSeedExpenses('admin@example.com', '2026-03-01T08:00:00.000Z', '2026-03-01').map((e) => e.id);
    assert.ok(!ids.includes('exp_gc_202603'), 'the 5.3.2026 gardening and cleaning expense is in the future on 1.3.2026');
    assert.ok(ids.includes('exp_gc_202602'));
  });
  it('today defaults to the real date in Israel', () => {
    const ledger = getSeedLedgerEntries('admin@example.com');
    const today = israelTodayIso();
    assert.deepEqual(ledger.filter((e) => String(e.date) > today).map((e) => e.id), []);
  });
});

describe('QA #7: the no-debt certificate agrees with the owner card (debt includes next month)', () => {
  const TODAY = '2026-12-06';
  const MONTH = TODAY.slice(0, 7);
  const data = getCompleteSeedDataset('admin@example.com');
  const ledger = getSeedLedgerEntries('admin@example.com', MONTH, TODAY);

  function check(aptId: string, ownerLedger: LedgerEntry[]) {
    const apartment = data.apartments.find((a: any) => a.id === aptId)!;
    const owner = data.owners.find((o: any) => o.id === apartment.currentOwnerAccountId)!;
    const ownerApartments = resolveApartmentsForOwner(owner, data.apartments, data.ownershipRecords);
    const own = ownerLedger.filter((e) => e.ownerAccountId === owner.id);
    const summary = buildOwnerAccountSummary({
      owner, ownerApartments, rates: data.rates, ownerLedger: own,
      occupancyRecords: data.occupancyRecords, ownershipRecords: data.ownershipRecords,
      currentMonth: MONTH, nowIso: `${TODAY}T12:00:00.000Z`
    });
    const eligibility = evaluateNoDebtEligibility({
      apartment, owner, ownerApartments, rates: data.rates, ownerLedger: own,
      occupancyRecords: data.occupancyRecords, ownershipRecords: data.ownershipRecords, asOfDateIso: TODAY
    });
    return { summary, eligibility };
  }

  it('apartment 5 (paid one month ahead): card ₪0 debt and the certificate is allowed', () => {
    const { summary, eligibility } = check('apt-5', ledger);
    assert.equal(summary.totalDebtAgorot, 0);
    assert.equal(eligibility.apartmentDebtAgorot, 0);
    assert.equal(eligibility.eligible, true, eligibility.reason);
  });

  it('apartment 2 (in arrears through next month): both show the same debt and the certificate is refused', () => {
    const { summary, eligibility } = check('apt-2', ledger);
    assert.ok(summary.totalDebtAgorot > 0);
    assert.equal(eligibility.accountTotalDebtAgorot, summary.totalDebtAgorot);
    assert.equal(eligibility.eligible, false);
  });

  it('the cause: a next-month payment dated after the cut-off date is not counted by the certificate', () => {
    const nextMonth = addMonths(MONTH, 1);
    const futureDated = ledger.map((e) => (e.apartmentId === 'apt-5' && e.effectiveMonth === nextMonth ? { ...e, date: `${nextMonth}-05` } : e));
    const { eligibility } = check('apt-5', futureDated);
    assert.equal(eligibility.eligible, false, 'old seed shape reproduces the QA refusal');
  });
});

describe('QA #8: calendar expenses come from the report aggregates', () => {
  it('expenses + refunds per month, zero for months without data', () => {
    const agg = (month: string, expensesAgorot: number, refundsAgorot: number) => ({ ...emptyMonthlyAggregate(month), expensesAgorot, refundsAgorot });
    const out = yearOutflows([agg('2026-08', 2813000, 0), agg('2026-11', 65000 + 90000 + 42000, 0), agg('2026-03', 0, 14000), agg('2025-12', 999, 0)], 2026);
    assert.equal(out.months.length, 12);
    assert.equal(out.months[7].totalAgorot, 2813000);
    assert.equal(out.months[10].totalAgorot, 197000);
    assert.equal(out.months[2].totalAgorot, 14000); // refunds count as money paid out
    assert.equal(out.months[0].totalAgorot, 0);
    assert.equal(out.totalAgorot, 2813000 + 197000 + 14000); // other years ignored
  });
});

describe('QA #11: the read meter counts every server read once (emulator)', () => {
  it('document, getAll, query, empty query and transaction reads', async () => {
    const { adminDb } = await import('../server/lib/firebase');
    const { getDailyReadSummary } = await import('../server/lib/readCounter');
    const col = adminDb.collection('_qa_read_meter');
    const ids = ['a', 'b', 'c', 'd'];
    await Promise.all(ids.map((id) => col.doc(id).set({ n: 1 })));
    const total = () => getDailyReadSummary().serverReadsToday;

    let before = total();
    await col.doc('a').get();
    assert.equal(total() - before, 1, 'doc.get = 1 read (counted once, not again inside getAll)');

    before = total();
    await adminDb.getAll(col.doc('a'), col.doc('b'), col.doc('c'));
    assert.equal(total() - before, 3, 'getAll of 3 = 3 reads');

    before = total();
    await col.get();
    assert.equal(total() - before, 4, 'query of 4 documents = 4 reads');

    before = total();
    await col.where('n', '==', 99).get();
    assert.equal(total() - before, 1, 'empty query = 1 read (billed minimum)');

    before = total();
    await adminDb.runTransaction(async (tx) => {
      await tx.get(col.doc('a'));
      await tx.get(col);
      await tx.getAll(col.doc('b'), col.doc('c'));
    });
    assert.equal(total() - before, 1 + 4 + 2, 'transaction reads are counted');

    assert.equal(getDailyReadSummary().dataMode, 'emulator');
    await Promise.all(ids.map((id) => col.doc(id).delete()));
  });
});
