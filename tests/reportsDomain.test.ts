import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDelta,
  buildMonthlyAggregates,
  deltasForChanges,
  emptyMonthlyAggregate,
  ledgerContribution,
  netFlowBefore,
  netFlowThrough,
  normalizeAggregate,
  specialChargeIdOf,
  type MonthlyAggregate
} from '../src/domain/monthlyAggregates';
import {
  buildAnonymousMonthlyReport,
  buildDebtorsReport,
  buildExpensesByTypeReport,
  buildIncomeExpenseReport,
  buildSpecialChargesReport,
  REFUNDS_LABEL
} from '../src/domain/reports';
import { reconcile, systemBalanceAt } from '../src/domain/bankReconciliation';
import type { Apartment, BuildingExpense, LedgerEntry, OwnerAccountSummary } from '../src/types';

/** Stage 9 pure logic: monthly aggregates, report builders, reconciliation (no Firestore). */

const pay = (id: string, apt: string, amount: number, date: string, extra: Partial<LedgerEntry> = {}): LedgerEntry => ({
  id, type: 'PAYMENT', paymentStatus: 'CONFIRMED', apartmentId: apt, ownerAccountId: `owner-${apt}`,
  effectiveMonth: date.slice(0, 7), amountAgorot: amount, date, createdAt: '', ...extra
});
const exp = (id: string, amount: number, date: string, category: string, extra: Partial<BuildingExpense> = {}): BuildingExpense => ({
  id, month: date.slice(0, 7), date, amountAgorot: amount, category, description: '', createdAt: '', ...extra
});
const apartments = [
  { id: 'apt-1', apartmentNumber: 1, entrance: 'א' },
  { id: 'apt-7', apartmentNumber: 7, entrance: 'ב' },
  { id: 'apt-14', apartmentNumber: 14, entrance: 'ג' }
] as Apartment[];

function applyAll(changes: Parameters<typeof deltasForChanges>, start = new Map<string, MonthlyAggregate>()) {
  for (const [month, d] of deltasForChanges(...changes)) {
    applyDelta(start.get(month) || start.set(month, emptyMonthlyAggregate(month)).get(month)!, d, 1);
  }
  return start;
}

describe('monthly aggregates', () => {
  it('counts confirmed payments by payment date; ignores EXPECTED and CANCELLED; refunds reduce cash', () => {
    const map = buildMonthlyAggregates(
      [
        pay('p1', 'apt-1', 14000, '2026-03-05'),
        pay('p2', 'apt-7', 28000, '2026-03-20', { effectiveMonth: '2026-01' }),
        pay('p3', 'apt-7', 14000, '2026-03-21', { paymentStatus: 'EXPECTED' }),
        pay('p4', 'apt-1', 9000, '2026-03-22', { paymentStatus: 'CANCELLED' }),
        { ...pay('r1', 'apt-1', -5000, '2026-03-25'), type: 'REFUND' }
      ],
      [exp('e1', 3000, '2026-03-10', 'ניקיון'), exp('e2', 5000, '2026-03-25', 'החזר לדייר', { relatedRefundEntryId: 'r1' })]
    );
    const m = map.get('2026-03')!;
    assert.equal(m.incomeAgorot, 42000);
    assert.equal(m.paymentsCount, 2);
    assert.equal(m.refundsAgorot, 5000);
    assert.equal(m.expensesAgorot, 3000, 'refund expense documents are not counted twice');
    assert.deepEqual(m.expensesByCategory, { 'ניקיון': 3000 });
    assert.deepEqual(m.incomeByApartment, { 'apt-1': 14000, 'apt-7': 28000 });
    assert.deepEqual(m.dailyNetAgorot, { '05': 14000, '10': -3000, '20': 28000, '25': -5000 });
    assert.equal(map.has('2026-01'), false, 'income goes to the payment month, not the effective month');
  });

  it('records charges per apartment in the effective month, with special charges per charge id', () => {
    const map = buildMonthlyAggregates(
      [
        { id: 'charge-apt-1-2026-04', type: 'MONTHLY_CHARGE', apartmentId: 'apt-1', ownerAccountId: 'o', effectiveMonth: '2026-04', amountAgorot: 14000, createdAt: '' },
        { id: 'sc-sc_9_ab-apt-1', type: 'SPECIAL_CHARGE', apartmentId: 'apt-1', ownerAccountId: 'o', effectiveMonth: '2026-04', amountAgorot: 50000, createdAt: '' }
      ],
      []
    );
    const m = map.get('2026-04')!;
    assert.deepEqual(m.chargesByApartment['apt-1'], { monthlyAgorot: 14000, specialAgorot: 50000, adjustmentsAgorot: 0 });
    assert.deepEqual(m.specialChargesById, { sc_9_ab: 50000 });
    assert.equal(specialChargeIdOf({ id: 'sc-sc_1-x-apt-14', apartmentId: 'apt-14' }), 'sc_1-x');
  });

  it('incremental before/after deltas equal a full rebuild (payment, cancel, confirm, expense edit/delete)', () => {
    const p1 = pay('p1', 'apt-1', 14000, '2026-05-02');
    const so = pay('so', 'apt-7', 28000, '2026-05-10', { paymentStatus: 'EXPECTED' });
    const e1 = exp('e1', 2000, '2026-05-03', 'גינון');
    const map = applyAll([[{ before: null, after: p1 }, { before: null, after: so }], [{ before: null, after: e1 }]]);
    applyAll([[{ before: p1, after: { ...p1, paymentStatus: 'CANCELLED' } }]], map);
    applyAll([[{ before: so, after: { ...so, paymentStatus: 'CONFIRMED' } }]], map);
    const e1b = { ...e1, amountAgorot: 2500, category: 'ניקיון', date: '2026-06-01', month: '2026-06' };
    applyAll([[], [{ before: e1, after: e1b }]], map);
    const e2 = exp('e2', 900, '2026-06-02', 'עמלות בנק');
    applyAll([[], [{ before: null, after: e2 }]], map);
    applyAll([[], [{ before: e2, after: null }]], map);

    const full = buildMonthlyAggregates([{ ...p1, paymentStatus: 'CANCELLED' }, { ...so, paymentStatus: 'CONFIRMED' }], [e1b]);
    for (const month of new Set([...map.keys(), ...full.keys()])) {
      assert.equal(
        normalizeAggregate(map.get(month) || emptyMonthlyAggregate(month)),
        normalizeAggregate(full.get(month) || emptyMonthlyAggregate(month)),
        month
      );
    }
  });

  it('net flows before / through a date use the per-day map', () => {
    const aggs = [...buildMonthlyAggregates([pay('a', 'apt-1', 100, '2026-01-05'), pay('b', 'apt-1', 200, '2026-02-10')], [exp('x', 50, '2026-02-15', 'ניקיון')]).values()];
    assert.equal(netFlowBefore(aggs, '2026-02-10'), 100);
    assert.equal(netFlowThrough(aggs, '2026-02-10'), 300);
    assert.equal(netFlowThrough(aggs, '2026-02-28'), 250);
    assert.equal(ledgerContribution(null).size, 0);
  });
});

describe('report builders', () => {
  const aggs = [...buildMonthlyAggregates(
    [pay('a', 'apt-1', 14000, '2026-01-05'), pay('b', 'apt-7', 28000, '2026-01-06'), { ...pay('r', 'apt-7', -3000, '2026-02-01'), type: 'REFUND' }],
    [exp('x', 4000, '2026-01-09', 'ניקיון'), exp('y', 1000, '2026-02-09', 'עמלות בנק')]
  ).values()];

  it('income and expenses: entrance filter applies to income only; totals add up', () => {
    const all = buildIncomeExpenseReport(aggs, apartments, { fromMonth: '2026-01', toMonth: '2026-02' });
    assert.deepEqual(all.totals, { incomeAgorot: 42000, chargesAgorot: 0, refundsAgorot: 3000, expensesAgorot: 5000, netAgorot: 34000 });
    const entranceB = buildIncomeExpenseReport(aggs, apartments, { fromMonth: '2026-01', toMonth: '2026-02', entrance: 'ב' });
    assert.equal(entranceB.totals.incomeAgorot, 28000);
    assert.equal(entranceB.buildingLevelExpenses, true);
  });

  it('expenses by type includes refunds as their own row, sorted by amount', () => {
    const { rows, totalAgorot } = buildExpensesByTypeReport(aggs, { fromMonth: '2026-01', toMonth: '2026-02' });
    assert.deepEqual(rows.map((r) => r.category), ['ניקיון', REFUNDS_LABEL, 'עמלות בנק']);
    assert.equal(totalAgorot, 8000);
    assert.equal(rows[0].sharePct, 50);
  });

  it('debtors: arrears and pending standing orders are separate lists; sort by amount or months', () => {
    const s = (id: string, debt: number, pending: number, debtMonths: string[]): OwnerAccountSummary => ({
      ownerAccountId: id, ownerName: `Owner ${id}`, apartmentIds: [`apt-${id}`], apartmentNumbers: [Number(id)],
      totalDebtAgorot: debt, pendingStandingOrderDebtAgorot: pending, coveredUntilMonth: null,
      apartmentsBreakdown: [{ apartmentId: `apt-${id}`, apartmentNumber: Number(id), entrance: 'א', debtAgorot: debt, pendingStandingOrderDebtAgorot: pending } as any],
      monthStatusesByYear: { '2026': { [`apt-${id}`]: debtMonths.map((m) => ({ month: m, status: 'DEBT', isOutsideOwnership: false } as any)) } }
    } as any);
    const summaries = [s('1', 14000, 0, ['2026-01']), s('7', 9000, 0, ['2026-01', '2026-02', '2026-03']), s('14', 0, 14000, [])];
    const byAmount = buildDebtorsReport(summaries, apartments, {}, '2026-06', 'amount');
    assert.deepEqual(byAmount.arrears.map((r) => r.ownerAccountId), ['1', '7']);
    assert.deepEqual(byAmount.pendingStandingOrders.map((r) => r.ownerAccountId), ['14']);
    const byMonths = buildDebtorsReport(summaries, apartments, {}, '2026-06', 'months');
    assert.deepEqual(byMonths.arrears.map((r) => [r.ownerAccountId, r.monthsInArrears]), [['7', 3], ['1', 1]]);
    assert.equal(byAmount.totals.arrearsAgorot, 23000);
  });

  it('special charges: collection comes from the stored month status (base first, then special)', () => {
    const summary = {
      ownerAccountId: 'o1', apartmentsBreakdown: [],
      monthStatusesByYear: { '2026': { 'apt-1': [{ month: '2026-04', requiredAmountAgorot: 64000, specialChargesAgorot: 50000, adjustmentsAgorot: 0, allocatedAmountAgorot: 34000 }] } }
    } as any;
    const rows = buildSpecialChargesReport(
      [{ id: 'sc_1', name: 'מעלית', effectiveMonth: '2026-04', amountAgorotPerApartment: 50000 }],
      [{ id: 'sc-sc_1-apt-1', type: 'SPECIAL_CHARGE', apartmentId: 'apt-1', ownerAccountId: 'o1', effectiveMonth: '2026-04', amountAgorot: 50000, createdAt: '' }],
      [summary], apartments, { fromMonth: '2026-01', toMonth: '2026-12' }
    );
    assert.equal(rows[0].collectedAgorot, 20000, '34000 allocated - 14000 base = 20000 of the special charge');
    assert.equal(rows[0].apartments[0].status, 'PARTIAL');
    assert.equal(rows[0].outstandingAgorot, 30000);
  });

  it('the anonymous monthly report carries no names, account ids or apartment numbers', () => {
    const agg = buildMonthlyAggregates([pay('a', 'apt-1', 14000, '2026-01-05', { description: 'Owner Alpha' })], [exp('x', 4000, '2026-01-09', 'ניקיון')]).get('2026-01')!;
    const report = buildAnonymousMonthlyReport(agg, 99000);
    const json = JSON.stringify(report);
    for (const forbidden of ['apt-1', 'owner-apt-1', 'Owner Alpha']) assert.ok(!json.includes(forbidden), forbidden);
    assert.equal(report.closingBalanceAgorot, 99000);
    assert.equal(report.netAgorot, 10000);
  });
});

describe('bank reconciliation', () => {
  const aggs = [...buildMonthlyAggregates([pay('a', 'apt-1', 14000, '2026-03-02'), pay('b', 'apt-7', 28000, '2026-03-04')], [exp('x', 3000, '2026-03-09', 'ניקיון')]).values()];

  it('system balance includes the opening balance and skips flows before its date', () => {
    assert.deepEqual(systemBalanceAt(aggs, { amountAgorot: null, date: '2020-01-01' }, '2026-03-31'), { balanceAgorot: 39000, includesOpeningBalance: false });
    assert.equal(systemBalanceAt(aggs, { amountAgorot: 100000, date: '2020-01-01' }, '2026-03-31').balanceAgorot, 139000);
    assert.equal(systemBalanceAt(aggs, { amountAgorot: 100000, date: '2026-03-03' }, '2026-03-31').balanceAgorot, 125000, 'the 03-02 payment is inside the opening balance');
  });

  it('matches by amount and date within 3 days and lists both kinds of differences', () => {
    const result = reconcile({
      bankLines: [
        { date: '2026-03-03', amountAgorot: 14000, description: 'העברה' },
        { date: '2026-03-09', amountAgorot: -3000, description: 'ניקיון' },
        { date: '2026-03-15', amountAgorot: -700, description: 'עמלה' }
      ],
      systemMovements: [
        { id: 'a', kind: 'PAYMENT', date: '2026-03-02', amountAgorot: 14000, description: '' },
        { id: 'b', kind: 'PAYMENT', date: '2026-03-04', amountAgorot: 28000, description: '' },
        { id: 'x', kind: 'EXPENSE', date: '2026-03-09', amountAgorot: -3000, description: '' }
      ],
      closingBalanceAgorot: 138300,
      statementEndDate: '2026-03-31',
      aggregates: aggs,
      opening: { amountAgorot: 100000, date: '2020-01-01' }
    });
    assert.equal(result.matchedCount, 2);
    assert.deepEqual(result.unmatchedBankLines.map((l) => l.amountAgorot), [-700]);
    assert.deepEqual(result.unmatchedSystemMovements.map((m) => m.id), ['b']);
    assert.equal(result.systemBalanceAgorot, 139000);
    assert.equal(result.differenceAgorot, -700);
    assert.equal(result.openingBalanceMissing, false);
  });
});
