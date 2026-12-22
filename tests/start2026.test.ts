import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { adminDb } from '../server/lib/firebase';
import { DEFAULT_OPENING_BALANCE_DATE } from '../server/lib/monthlyAggregates';
import { removeStoredOwnerIdNumbers } from '../server/lib/ownerIdCleanup';
import { getCompleteSeedDataset, getSeedLedgerEntries } from '../server/lib/seedData';
import { getSeedExpenses, SEED_GARDEN_CLEANING } from '../server/lib/seedExpenses';
import { DEFAULT_EXPENSE_CATEGORIES, GARDEN_CLEANING_CATEGORY, suggestExpenseCategory } from '../src/domain/bankClassification';
import { createBuildingExcelTemplate } from '../src/domain/excelTemplate';
import { HISTORY_START_DATE, HISTORY_START_MONTH, historyYears, isBeforeHistoryStart } from '../src/domain/historyStart';
import { addMonths } from '../src/domain/allocation';

/** chore/start-2026: history from January 2026, no owner ID number, one gardening-and-cleaning category. */
describe('History starts in January 2026', () => {
  it('one setting drives the start month, the opening balance date and the year pickers', () => {
    assert.equal(HISTORY_START_MONTH, '2026-01');
    assert.equal(HISTORY_START_DATE, '2026-01-01');
    assert.equal(DEFAULT_OPENING_BALANCE_DATE, '2026-01-01');
    assert.deepEqual(historyYears(2027), [2027, 2026]);
    assert.equal(isBeforeHistoryStart('2025-12-31'), true);
    assert.equal(isBeforeHistoryStart('2026-01-01'), false);
  });

  it('the Excel template has no date before the history start and no ID number column', async () => {
    const wb = await createBuildingExcelTemplate();
    const early: string[] = [];
    for (const ws of wb.worksheets) {
      ws.eachRow((row) => row.eachCell((cell) => {
        const text = String(cell.value ?? '');
        assert.ok(!/ת\.ז|תעודת זהות/.test(text), `${ws.name}: ${text}`);
        if (/^\d{4}-\d{2}(-\d{2})?$/.test(text) && isBeforeHistoryStart(text)) early.push(`${ws.name}: ${text}`);
      }));
    }
    assert.deepEqual(early, []);
  });
});

describe('Demo seed from January 2026', () => {
  const data = getCompleteSeedDataset('admin@example.com');
  const ledger = getSeedLedgerEntries('admin@example.com', '2026-11');

  it('starts in January 2026 and every owner starts with a zero balance', () => {
    const months = [...new Set(ledger.map((e) => e.effectiveMonth))].sort();
    assert.equal(months[0], '2026-01');
    assert.ok(data.owners.every((o: any) => o.sharedCreditBalanceAgorot === 0));
    assert.ok(data.ownershipRecords.every((o: any) => String(o.startDate).startsWith(HISTORY_START_DATE)));
    assert.deepEqual(data.rates.map((r: any) => [r.effectiveMonth, r.amountAgorot]), [['2026-01', 14000]]);
  });

  it('stores no owner ID number', () => {
    for (const o of data.owners) {
      assert.ok(!Object.keys(o).some((k) => /idNumber/i.test(k)), o.id);
    }
  });

  it('a few apartments pay by standing order', () => {
    const byStandingOrder = new Set(ledger.filter((e) => e.paymentMethod === 'STANDING_ORDER').map((e) => e.apartmentId));
    assert.deepEqual([...byStandingOrder].sort(), ['apt-1', 'apt-16', 'apt-18']);
  });

  it('gardening and cleaning: one ₪2,000 expense every month from January 2026', () => {
    const today = '2026-12-08';
    const gc = getSeedExpenses('admin@example.com', `${today}T08:00:00.000Z`, today).filter((e) => e.category === GARDEN_CLEANING_CATEGORY);
    const expected: string[] = [];
    for (let m = HISTORY_START_MONTH; m <= '2026-12'; m = addMonths(m, 1)) expected.push(m);
    assert.deepEqual(gc.map((e) => e.month), expected);
    assert.ok(gc.every((e) => e.amountAgorot === 200000 && e.recurringExpenseId === SEED_GARDEN_CLEANING.recurringExpenseId));
    assert.equal(SEED_GARDEN_CLEANING.amountAgorot, 200000);
  });
});

describe('Gardening and cleaning are one category', () => {
  it('the category list has "גינון וניקיון" and no separate gardening or cleaning', () => {
    assert.ok(DEFAULT_EXPENSE_CATEGORIES.includes('גינון וניקיון'));
    assert.ok(!DEFAULT_EXPENSE_CATEGORIES.includes('גינון'));
    assert.ok(!DEFAULT_EXPENSE_CATEGORIES.includes('ניקיון'));
    assert.equal(suggestExpenseCategory('ניקיון חדר מדרגות'), GARDEN_CLEANING_CATEGORY);
    assert.equal(suggestExpenseCategory('גנן — גיזום'), GARDEN_CLEANING_CATEGORY);
  });
});

describe('Removing stored owner ID numbers (emulators)', () => {
  it('reports without changing, then deletes only the ID fields', async () => {
    const ref = adminDb.collection('owner_accounts').doc('start2026-owner-with-id');
    await ref.set({ id: ref.id, name: 'בדיקה', phones: ['050-0000000'], idNumberMasked: '***-**-1234', idNumberEncrypted: 'x' });
    const clean = adminDb.collection('owner_accounts').doc('start2026-owner-clean');
    await clean.set({ id: clean.id, name: 'נקי' });

    const report = await removeStoredOwnerIdNumbers(false);
    assert.ok(report.accountsWithIdNumber.includes(ref.id));
    assert.ok(!report.accountsWithIdNumber.includes(clean.id));
    assert.equal(report.cleared, 0);
    assert.equal((await ref.get()).get('idNumberMasked'), '***-**-1234', 'report only');

    const applied = await removeStoredOwnerIdNumbers(true);
    assert.ok(applied.cleared >= 1);
    const after = (await ref.get()).data()!;
    assert.equal(after.idNumberMasked, undefined);
    assert.equal(after.idNumberEncrypted, undefined);
    assert.equal(after.name, 'בדיקה');
    assert.deepEqual(after.phones, ['050-0000000']);
    assert.deepEqual((await removeStoredOwnerIdNumbers(false)).accountsWithIdNumber.filter((id) => id.startsWith('start2026')), []);
    await ref.delete();
    await clean.delete();
  });
});

