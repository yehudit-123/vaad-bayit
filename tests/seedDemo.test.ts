import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getCompleteSeedDataset, getSeedLedgerEntries } from '../server/lib/seedData';
import { buildOwnerAccountSummary } from '../src/domain/summaries';
import { addMonths, resolveApartmentsForOwner } from '../src/domain/allocation';
import { countMonthsInArrears } from '../src/domain/reports';
import { accountMonthlyChargeAgorot, MAX_PREPAID_MONTHS, prepaidCreditAgorot } from '../src/domain/prepaymentLimit';
import { HISTORY_START_MONTH } from '../src/domain/historyStart';

/**
 * The demo seed (built in memory, nothing written) gives a realistic picture from the history
 * start: most owners paid up, a few in arrears for 1-6 months, a few on EXPECTED standing orders,
 * and at most one small prepayment (never more than 12 months).
 */
const MONTH = '2026-11';

describe('Demo seed picture (from the history start)', () => {
  const data = getCompleteSeedDataset('admin@example.com');
  const ledger = getSeedLedgerEntries('admin@example.com', MONTH);
  const aptNumber = new Map(data.apartments.map((a: any) => [a.id, a.apartmentNumber]));
  const summaries = data.owners.map((owner: any) => {
    const ownerApartments = resolveApartmentsForOwner(owner, data.apartments, data.ownershipRecords);
    return buildOwnerAccountSummary({
      owner,
      ownerApartments,
      rates: data.rates,
      ownerLedger: ledger.filter((e) => e.ownerAccountId === owner.id),
      occupancyRecords: data.occupancyRecords,
      ownershipRecords: data.ownershipRecords,
      currentMonth: MONTH,
      nowIso: `${MONTH}-15T10:00:00.000Z`
    });
  });
  const aptsOf = (s: any) => (s.apartmentIds || []).map((id: string) => aptNumber.get(id)).sort((a: number, b: number) => a - b);

  it('seeds nothing before the history start, and one rate per month', () => {
    assert.ok(ledger.length > 0);
    assert.deepEqual(ledger.filter((e) => e.effectiveMonth < HISTORY_START_MONTH || String(e.date || '') < HISTORY_START_MONTH), []);
    const months = data.rates.map((r: any) => r.effectiveMonth);
    assert.equal(new Set(months).size, months.length, 'no duplicate rate months');
    assert.equal(new Set(data.rates.map((r: any) => r.id)).size, data.rates.length, 'no duplicate rate ids');
    assert.equal(months[0], HISTORY_START_MONTH);
    assert.ok(data.ownershipRecords.every((o: any) => String(o.startDate).slice(0, 7) >= HISTORY_START_MONTH));
  });

  it('a few owners are in arrears, each for 1-6 months', () => {
    const inArrears = summaries.filter((s) => s.totalDebtAgorot > 0);
    assert.deepEqual(inArrears.map(aptsOf).flat().sort((a: number, b: number) => a - b), [2, 10, 15]);
    const months = Object.fromEntries(inArrears.map((s) => [aptsOf(s).join(','), countMonthsInArrears(s, MONTH)]));
    // SPEC A5: debt runs through next month; apt 15 owes half of the current month + next month.
    assert.deepEqual(months, { '2': 5, '10': 3, '15': 2 });
    assert.ok(Object.values(months).every((m) => m >= 1 && m <= 6));
  });

  it('a few owners are waiting for an EXPECTED standing order (not arrears)', () => {
    const pending = summaries.filter((s) => (s.pendingStandingOrderDebtAgorot || 0) > 0);
    assert.deepEqual(pending.map(aptsOf).flat().sort((a: number, b: number) => a - b), [16, 18]);
    assert.ok(pending.every((s) => s.totalDebtAgorot === 0));
  });

  it('at most one owner has a small prepayment, never more than 12 months', () => {
    const prepaid = summaries.filter((s) => prepaidCreditAgorot(s) > 0);
    assert.ok(prepaid.length <= 1, `prepaid owners: ${prepaid.map(aptsOf).join(' | ')}`);
    for (const s of prepaid) {
      const months = prepaidCreditAgorot(s) / accountMonthlyChargeAgorot(s, MONTH);
      assert.ok(months > 0 && months <= MAX_PREPAID_MONTHS, `prepaid months: ${months}`);
    }
    assert.deepEqual(prepaid.map(aptsOf), [[7]]);
    assert.equal(prepaidCreditAgorot(prepaid[0]) / accountMonthlyChargeAgorot(prepaid[0], MONTH), 3);
  });

  it('everyone else is paid up exactly through next month (one month ahead)', () => {
    const special = new Set([2, 10, 15, 16, 18, 7]);
    const others = summaries.filter((s) => !aptsOf(s).some((n: number) => special.has(n)));
    assert.ok(others.length >= 10, 'most owners');
    for (const s of others) {
      assert.equal(s.totalDebtAgorot, 0, `debt for ${aptsOf(s)}`);
      assert.equal(prepaidCreditAgorot(s), 0, `credit for ${aptsOf(s)}`);
      assert.equal(s.coveredUntilMonth, addMonths(MONTH, 1), `covered until for ${aptsOf(s)}`);
    }
  });
});
