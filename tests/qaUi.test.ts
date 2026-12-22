import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getSeedExpenses } from '../server/lib/seedExpenses';
import { DEFAULT_EXPENSE_CATEGORIES } from '../src/domain/bankClassification';
import { HISTORY_START_MONTH } from '../src/domain/historyStart';
import { addMonths } from '../src/domain/allocation';

/** QA 2026-12-06 #19: realistic monthly demo expenses, no misleading spike. */
describe('QA #19: demo seed expenses', () => {
  const today = '2026-12-07';
  const expenses = getSeedExpenses('admin@example.com', `${today}T08:00:00.000Z`, today);
  const byMonth = new Map<string, number>();
  for (const e of expenses) byMonth.set(e.month, (byMonth.get(e.month) || 0) + e.amountAgorot);

  it('every month from the history start to today has expenses, none dated after today', () => {
    for (let m = HISTORY_START_MONTH; m <= today.slice(0, 7); m = addMonths(m, 1)) assert.ok(byMonth.get(m), m);
    assert.deepEqual(expenses.filter((e) => e.date > today).map((e) => e.id), []);
    assert.ok(expenses.every((e) => e.date.startsWith(e.month)), 'each expense dated in its month');
  });

  it('no month is a spike: at most 4x the median month (full months only)', () => {
    const full = [...byMonth.entries()].filter(([m]) => m < today.slice(0, 7)).map(([, v]) => v).sort((a, b) => a - b);
    const median = full[Math.floor(full.length / 2)];
    assert.ok(full[full.length - 1] <= median * 4, `max ${full[full.length - 1]} vs median ${median}`);
    assert.ok(full[full.length - 1] < 1_000_000, 'no month above ₪10,000');
  });

  it('only known categories, integer agorot, unique ids; recurring items match their templates', () => {
    assert.ok(expenses.every((e) => DEFAULT_EXPENSE_CATEGORIES.includes(e.category)));
    assert.ok(expenses.every((e) => Number.isInteger(e.amountAgorot) && e.amountAgorot > 0));
    assert.equal(new Set(expenses.map((e) => e.id)).size, expenses.length);
    const latest = expenses.filter((e) => e.month === '2026-11');
    assert.equal(latest.find((e) => e.recurringExpenseId === 'rec_demo_garden_cleaning')?.amountAgorot, 200000);
  });
});
