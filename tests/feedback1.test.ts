import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildMonthMovements, movementTotalsByDay, isValidMonth, lastDayOfMonth } from '../src/domain/monthMovements';
import { apiErrorMessage, plainHebrewError, plainHebrewText, messageForStatus } from '../src/utils/errorMessages';
import { bankDetailsFrom, bankDetailsLine, validateBankDetails, DEFAULT_BANK_NAME } from '../src/domain/bankDetails';
import type { BuildingExpense, LedgerEntry } from '../src/types';

/** fix/feedback-1 (manual testing feedback): items #1, #2 (error wording) and #3 (bank details). */

const pay = (id: string, date: string, amountAgorot: number, extra: Partial<LedgerEntry> = {}): LedgerEntry =>
  ({ id, type: 'PAYMENT', paymentStatus: 'CONFIRMED', date, amountAgorot, ownerAccountId: 'o1', apartmentId: 'a1', effectiveMonth: date.slice(0, 7), ...extra } as LedgerEntry);
const exp = (id: string, month: string, date: string | undefined, amountAgorot: number): BuildingExpense =>
  ({ id, month, date, amountAgorot, description: `הוצאה ${id}`, category: 'ניקיון' } as BuildingExpense);

describe('#1 month movements: every payment and expense of the month, with dates', () => {
  const ledger = [
    pay('p1', '2026-11-01', 14000),
    pay('p2', '2026-11-17', 28000),
    pay('p3', '2026-11-30', 14000),
    pay('p-oct', '2026-10-31', 14000),
    pay('p-cancel', '2026-11-05', 14000, { paymentStatus: 'CANCELLED' } as any),
    pay('p-expected', '2026-11-06', 14000, { paymentStatus: 'EXPECTED' } as any),
    { id: 'c1', type: 'CHARGE', date: '2026-11-01', amountAgorot: 14000 } as unknown as LedgerEntry
  ];
  const expenses = [exp('e1', '2026-11', '2026-11-12', 50000), exp('e2', '2026-11', undefined, 9000), exp('e-dec', '2026-12', '2026-12-02', 1000)];
  const movements = buildMonthMovements('2026-11', ledger, expenses);

  it('lists all the days of the month, not only the first day', () => {
    assert.deepEqual(
      movements.map((m) => `${m.kind}:${m.id}:${m.date}`),
      ['EXPENSE:e2:2026-11-01', 'PAYMENT:p1:2026-11-01', 'EXPENSE:e1:2026-11-12', 'PAYMENT:p2:2026-11-17', 'PAYMENT:p3:2026-11-30']
    );
  });
  it('excludes other months, cancelled and expected payments and charges', () => {
    for (const id of ['p-oct', 'p-cancel', 'p-expected', 'c1', 'e-dec']) assert.ok(!movements.some((m) => m.id === id), id);
  });
  it('totals per day in agorot', () => {
    const t = movementTotalsByDay(movements);
    assert.deepEqual(t['2026-11-01'], { incomeAgorot: 14000, expensesAgorot: 9000, count: 2 });
    assert.deepEqual(t['2026-11-30'], { incomeAgorot: 14000, expensesAgorot: 0, count: 1 });
  });
  it('validates months and knows the last day', () => {
    assert.equal(isValidMonth('2026-11'), true);
    assert.equal(isValidMonth('2026-13'), false);
    assert.equal(lastDayOfMonth('2028-02'), '2028-02-29');
    assert.equal(lastDayOfMonth('2026-11'), '2026-11-30');
  });
});

describe('#2 errors are plain Hebrew sentences, never a status code or an API path', () => {
  it('removes "שגיאת שרת 400", HTTP codes and paths', () => {
    assert.equal(plainHebrewText('שגיאת שרת 400 בפנייה ל-/api/verified-docs/certificates'), '');
    assert.equal(plainHebrewText('לא ניתן להפיק אישור (HTTP 400)'), 'לא ניתן להפיק אישור');
    assert.equal(plainHebrewText('שגיאה בטעינה: Error: deadline exceeded'), 'שגיאה בטעינה');
  });
  it('uses the server Hebrew message, otherwise a sentence by status', () => {
    assert.equal(apiErrorMessage(400, { error: 'בדירה קיים חוב פתוח.' }), 'בדירה קיים חוב פתוח.');
    assert.equal(apiErrorMessage(400, { error: 'invalid_month' }), messageForStatus(400));
    for (const status of [400, 401, 403, 404, 409, 429, 500, 503]) {
      const msg = apiErrorMessage(status, null);
      assert.match(msg, /[֐-׿]/);
      assert.doesNotMatch(msg, /\d{3}|\/api\//, `status ${status}`);
    }
  });
  it('technical exceptions fall back to the Hebrew sentence', () => {
    assert.equal(plainHebrewError(new Error('Failed to fetch'), 'לא הצלחנו לטעון.'), 'לא הצלחנו לטעון.');
    assert.equal(plainHebrewError(new Error('הקובץ גדול מדי.'), 'x'), 'הקובץ גדול מדי.');
  });
});

describe('#3 committee bank details ("איך משלמים")', () => {
  it('reads the building settings with the default bank', () => {
    assert.deepEqual(bankDetailsFrom({}), { bankName: DEFAULT_BANK_NAME });
    assert.deepEqual(bankDetailsFrom({ bankName: ' מזרחי-טפחות ', bankBranch: '123', bankAccountNumber: '456789', bankAccountName: 'ועד הבית' }), {
      bankName: 'מזרחי-טפחות', bankBranch: '123', bankAccountNumber: '456789', bankAccountName: 'ועד הבית'
    });
    assert.equal(bankDetailsLine(bankDetailsFrom({ bankBranch: '123', bankAccountNumber: '456789' })), 'בנק מזרחי-טפחות, סניף 123, חשבון 456789');
  });
  it('validates branch and account number with Hebrew messages', () => {
    assert.equal(validateBankDetails({ bankBranch: '123', bankAccountNumber: '12-345678' }), null);
    assert.match(validateBankDetails({ bankBranch: '12345' }) || '', /סניף/);
    assert.match(validateBankDetails({ bankAccountNumber: 'abc' }) || '', /חשבון/);
  });
});
