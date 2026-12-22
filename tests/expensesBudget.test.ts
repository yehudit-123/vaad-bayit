import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateRecurringExpenseAlerts,
  getUpcomingRecurringItems,
  computeAnnualBudget
} from '../src/domain/expensesAndBudget';
import {
  generateUnguessableInvoiceFilename,
  isValidInvoiceFilename
} from '../server/lib/storageHelpers';
import { DEFAULT_EXPENSE_CATEGORIES } from '../src/domain/bankClassification';
import type {
  Apartment,
  BuildingExpense,
  LedgerEntry,
  OccupancyHistoryRecord,
  RateRecord,
  RecurringExpense
} from '../src/types';

test('Stage 6b: Expenses, Recurring Alerts & Annual Budget Tests', async (t) => {
  await t.test('1. alerts when recurring expense is missing from month bank rows after expected day', () => {
    const recurring: RecurringExpense[] = [
      {
        id: 'rec_gard',
        title: 'גינון חודשי',
        category: 'גינון',
        expectedAmountAgorot: 65000,
        expectedDayOfMonth: 5,
        active: true
      },
      {
        id: 'rec_clean',
        title: 'ניקיון',
        category: 'ניקיון',
        expectedAmountAgorot: 90000,
        expectedDayOfMonth: 10,
        active: true
      },
      {
        id: 'rec_elev',
        title: 'אחזקת מעלית',
        category: 'מעלית',
        expectedAmountAgorot: 50000,
        expectedDayOfMonth: 25,
        active: true
      }
    ];

    const expenses: BuildingExpense[] = [
      // Gardening imported from bank -> FOUND_IN_BANK
      {
        id: 'exp_1',
        month: '2026-11',
        date: '2026-11-06',
        amountAgorot: 65000,
        category: 'גינון',
        description: 'תשלום גנן חודשי',
        recordedFromBankImport: true,
        createdAt: '2026-11-06T10:00:00Z'
      },
      // Cleaning recorded manually only (not in bank rows) -> still MISSING_ALERT after day 10
      {
        id: 'exp_2',
        month: '2026-11',
        date: '2026-11-10',
        amountAgorot: 90000,
        category: 'ניקיון',
        description: 'ניקיון מדרגות',
        recordedFromBankImport: false,
        createdAt: '2026-11-10T10:00:00Z'
      }
    ];

    const alerts = evaluateRecurringExpenseAlerts(recurring, expenses, '2026-11', '2026-11-15');
    const byId = Object.fromEntries(alerts.map((a) => [a.recurring.id, a]));

    assert.equal(byId.rec_gard.status, 'FOUND_IN_BANK');
    assert.equal(byId.rec_gard.matchedExpenseId, 'exp_1');
    assert.equal(byId.rec_clean.status, 'MISSING_ALERT');
    assert.equal(byId.rec_elev.status, 'UPCOMING');
  });

  await t.test('2. computes upcoming recurring items ordered by due date', () => {
    const recurring: RecurringExpense[] = [
      {
        id: 'rec_1',
        title: 'גינון',
        category: 'גינון',
        expectedAmountAgorot: 60000,
        expectedDayOfMonth: 5,
        active: true
      },
      {
        id: 'rec_2',
        title: 'ניקיון',
        category: 'ניקיון',
        expectedAmountAgorot: 80000,
        expectedDayOfMonth: 20,
        active: true
      }
    ];

    const upcoming = getUpcomingRecurringItems(recurring, [], '2026-11-12');
    assert.equal(upcoming.length, 2);
    // Day 20 is still in Nov 2026; day 5 rolls over to Dec 2026
    assert.equal(upcoming[0].dueDate, '2026-11-20');
    assert.equal(upcoming[1].dueDate, '2026-12-05');
  });

  await t.test('3. computes automatic annual budget income = rate x apartment multipliers per month', () => {
    const apartments: Apartment[] = [
      {
        id: 'apt-1',
        apartmentNumber: 1,
        entrance: 'א',
        floor: 1,
        currentOwnerAccountId: 'own-1',
        isSplit: false,
        currentMultiplier: 1
      },
      {
        id: 'apt-9',
        apartmentNumber: 9,
        entrance: 'ב',
        floor: 2,
        currentOwnerAccountId: 'own-9',
        isSplit: true,
        units: [
          { id: 'unit-1', name: '9א' },
          { id: 'unit-2', name: '9ב' }
        ],
        currentMultiplier: 2
      }
    ];

    const occupancy: OccupancyHistoryRecord[] = [
      {
        id: 'occ-1',
        apartmentId: 'apt-9',
        unitId: 'unit-1',
        unitName: '9א',
        status: 'OCCUPIED',
        startDate: '2020-01-01',
        endDate: null,
        createdAdminEmail: 'admin@test'
      },
      {
        id: 'occ-2',
        apartmentId: 'apt-9',
        unitId: 'unit-2',
        unitName: '9ב',
        status: 'OCCUPIED',
        startDate: '2020-01-01',
        endDate: null,
        createdAdminEmail: 'admin@test'
      }
    ];

    // Rate rises mid-year from ₪100 to ₪150 starting July 2026
    const rates: RateRecord[] = [
      {
        id: 'r1',
        effectiveMonth: '2024-01',
        amountAgorot: 10000,
        reason: 'initial',
        approvedByAdmin: 'admin@test',
        createdAt: '2024-01-01'
      },
      {
        id: 'r2',
        effectiveMonth: '2026-07',
        amountAgorot: 15000,
        reason: 'increase',
        approvedByAdmin: 'admin@test',
        createdAt: '2026-06-01'
      }
    ];

    const budget = computeAnnualBudget({
      year: 2026,
      apartments,
      rates,
      occupancyRecords: occupancy,
      ledgerEntries: [],
      expenses: [],
      recurringExpenses: [],
      expenseCategories: DEFAULT_EXPENSE_CATEGORIES,
      referenceMonth: '2026-11'
    });

    // Total multiplier = 1 + 2 = 3
    // Jan-Jun: 3 * 10000 = 30000 / month; Jul-Dec: 3 * 15000 = 45000 / month
    assert.equal(budget.monthlyRows[0].expectedIncomeAgorot, 30000);
    assert.equal(budget.monthlyRows[5].expectedIncomeAgorot, 30000);
    assert.equal(budget.monthlyRows[6].expectedIncomeAgorot, 45000);
    assert.equal(budget.monthlyRows[11].expectedIncomeAgorot, 45000);
    assert.equal(budget.totals.expectedIncomeAgorot, 6 * 30000 + 6 * 45000);
  });

  await t.test('4. computes expected expenses = recurring + 12-month variable average without double counting', () => {
    const recurring: RecurringExpense[] = [
      {
        id: 'rec_clean',
        title: 'ניקיון',
        category: 'ניקיון',
        expectedAmountAgorot: 100000, // ₪1,000/month
        expectedDayOfMonth: 10,
        active: true
      }
    ];

    const expenses: BuildingExpense[] = [
      // Recurring actual in window -> must NOT be counted again in variable average
      {
        id: 'e1',
        month: '2026-02',
        date: '2026-02-10',
        amountAgorot: 100000,
        category: 'ניקיון',
        description: 'ניקיון פברואר',
        recordedFromBankImport: true,
        createdAt: '2026-02-10'
      },
      // Variable expenses in 12-month window totaling ₪1,200 (120000 agorot -> avg 10000/month)
      {
        id: 'e2',
        month: '2026-03',
        date: '2026-03-15',
        amountAgorot: 72000,
        category: 'חשמל',
        description: 'חשמל מרץ',
        recordedFromBankImport: true,
        createdAt: '2026-03-15'
      },
      {
        id: 'e3',
        month: '2026-05',
        date: '2026-05-15',
        amountAgorot: 48000,
        category: 'חשמל',
        description: 'חשמל מאי',
        recordedFromBankImport: true,
        createdAt: '2026-05-15'
      },
      // Outside 12-month trailing window (older than 2025-12 when ref is 2026-11)
      {
        id: 'e_old',
        month: '2025-01',
        date: '2025-01-15',
        amountAgorot: 500000,
        category: 'תיקונים ואחזקה',
        description: 'תיקון ישן מחוץ לטווח',
        recordedFromBankImport: false,
        createdAt: '2025-01-15'
      }
    ];

    const ledgerEntries: LedgerEntry[] = [
      {
        id: 'p1',
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        apartmentId: 'apt-1',
        ownerAccountId: 'own-1',
        effectiveMonth: '2026-02',
        amountAgorot: 140000,
        createdAt: '2026-02-02'
      }
    ];

    const budget = computeAnnualBudget({
      year: 2026,
      apartments: [],
      rates: [],
      occupancyRecords: [],
      ledgerEntries,
      expenses,
      recurringExpenses: recurring,
      expenseCategories: DEFAULT_EXPENSE_CATEGORIES,
      referenceMonth: '2026-11'
    });

    // Expected per month = 100000 (recurring) + 10000 (variable 12m avg) = 110000
    assert.equal(budget.monthlyRows[0].expectedRecurringAgorot, 100000);
    assert.equal(budget.monthlyRows[0].expectedVariableAgorot, 10000);
    assert.equal(budget.monthlyRows[0].expectedExpensesAgorot, 110000);
    assert.equal(budget.totals.expectedExpensesAgorot, 110000 * 12);
    assert.equal(budget.totals.actualExpensesAgorot, 220000);
    assert.equal(budget.totals.actualIncomeAgorot, 140000);

    const cleanRow = budget.categoryRows.find((r) => r.category === 'ניקיון');
    const elecRow = budget.categoryRows.find((r) => r.category === 'חשמל');
    assert.ok(cleanRow);
    assert.equal(cleanRow.kind, 'RECURRING');
    assert.equal(cleanRow.expectedAnnualAgorot, 1200000);
    assert.equal(cleanRow.actualAnnualAgorot, 100000);

    assert.ok(elecRow);
    assert.equal(elecRow.kind, 'VARIABLE');
    assert.equal(elecRow.expectedMonthlyAgorot, 10000);
    assert.equal(elecRow.expectedAnnualAgorot, 120000);
    assert.equal(elecRow.actualAnnualAgorot, 120000);
  });

  await t.test('5. invoice Cloud Storage filenames are random, unguessable, allow PDF/images and block traversal', () => {
    const fPdf = generateUnguessableInvoiceFilename('invoice-2026.pdf', 'application/pdf');
    const fPng = generateUnguessableInvoiceFilename('receipt.png', 'image/png');
    assert.notEqual(fPdf, fPng);
    assert.ok(fPdf.endsWith('.pdf'));
    assert.ok(fPng.endsWith('.png'));
    assert.ok(isValidInvoiceFilename(fPdf));
    assert.ok(isValidInvoiceFilename(fPng));
    assert.equal(isValidInvoiceFilename('../secret.pdf'), false);
    assert.equal(isValidInvoiceFilename('evil.exe'), false);
  });
});
