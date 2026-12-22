import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app';
import { adminDb } from '../server/lib/firebase';
import { buildMonthlyAggregates, emptyMonthlyAggregate, normalizeAggregate, type MonthlyAggregate } from '../src/domain/monthlyAggregates';
import type { BuildingExpense, LedgerEntry } from '../src/types';
import { getEmulatorIdToken } from './helpers/emulatorAuth';
import { enrollAndVerifyAdmin } from './helpers/adminTotpSession';

/**
 * Bank statement commit (Stage 9): one transaction per row, resumable and idempotent.
 * An interrupted commit leaves the import PARTIAL; running the same commit again continues from
 * the first uncommitted row and never records a row twice. Uses its own months (2033).
 */
const ADMIN_EMAIL = 'admin-bank@example.com';
const Y = '2033';

function bankRow(index: number, date: string, amountAgorot: number, description: string) {
  return {
    index, date, rawDate: date, description, reference: `ref-${index}`,
    amountAgorot, amountShekels: amountAgorot / 100, fingerprint: `fp-bank-test-${Y}-${index}`
  };
}

function classified(row: ReturnType<typeof bankRow>, extra: Record<string, any>) {
  return { row, classification: 'INCOME_MATCHED', statusBadgeText: '', isDuplicate: false, isExpectedStandingOrderMatch: false, approved: true, ...extra };
}

describe('bank commit: per-row transactions, resumable, idempotent', () => {
  let server: http.Server;
  let baseUrl = '';
  let token = '';
  let cookie = '';

  const rows = [bankRow(1, `${Y}-02-03`, 14000, 'העברה דירה 1'), bankRow(2, `${Y}-02-05`, -3000, 'עמלה'), bankRow(3, `${Y}-02-07`, 28000, 'העברה מפוצלת'), bankRow(4, `${Y}-02-08`, -500, 'לא אושרה')];
  const approvedRows = [
    classified(rows[0], { selectedApartmentId: 'apt-bank-1', selectedOwnerAccountId: 'owner-bank-1' }),
    classified(rows[1], { classification: 'EXPENSE', selectedCategory: 'עמלות בנק' }),
    classified(rows[2], {
      splits: [
        { apartmentId: 'apt-bank-1', apartmentNumber: 951, ownerAccountId: 'owner-bank-1', amountAgorot: 14000 },
        { apartmentId: 'apt-bank-2', apartmentNumber: 952, ownerAccountId: 'owner-bank-2', amountAgorot: 14000 }
      ]
    })
  ];
  const body = { approvedRows, statementRows: rows, dateRangeStart: `${Y}-02-01`, dateRangeEnd: `${Y}-02-28` };

  function commit() {
    return fetch(`${baseUrl}/api/bank/commit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(async (r) => ({ status: r.status, json: (await r.json()) as any }));
  }

  async function yearData() {
    const [ledgerSnap, expSnap] = await Promise.all([
      adminDb.collection('ledger').where('date', '>=', `${Y}-01-01`).where('date', '<=', `${Y}-12-31`).get(),
      adminDb.collection('expenses').where('date', '>=', `${Y}-01-01`).where('date', '<=', `${Y}-12-31`).get()
    ]);
    return {
      ledger: ledgerSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LedgerEntry)),
      expenses: expSnap.docs.map((d) => ({ id: d.id, ...d.data() } as BuildingExpense))
    };
  }

  before(async () => {
    for (const [id, apt, num, entrance] of [['owner-bank-1', 'apt-bank-1', 951, 'א'], ['owner-bank-2', 'apt-bank-2', 952, 'ב']] as const) {
      await adminDb.collection('owner_accounts').doc(id).set({ id, name: `בעלים ${num}`, apartmentIds: [apt], authorizedUsers: [] });
      await adminDb.collection('apartments').doc(apt).set({ id: apt, apartmentNumber: num, entrance, floor: 1, currentOwnerAccountId: id, isSplit: false });
    }
    token = await getEmulatorIdToken(ADMIN_EMAIL);
    server = http.createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    cookie = (await enrollAndVerifyAdmin(baseUrl, token)).cookie;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('an interrupted commit leaves a PARTIAL import; rerunning completes it without duplicates', async () => {
    // Interrupt: the second row's transaction fails.
    const realRunTransaction = adminDb.runTransaction.bind(adminDb);
    let calls = 0;
    (adminDb as any).runTransaction = (fn: any, opts?: any) => {
      calls++;
      if (calls === 2) return Promise.reject(new Error('simulated interruption'));
      return realRunTransaction(fn, opts);
    };
    let first;
    try {
      first = await commit();
    } finally {
      (adminDb as any).runTransaction = realRunTransaction;
    }
    assert.equal(first.status, 500);
    assert.match(first.json.error, /חלקי/);

    const importsAfterFailure = await adminDb.collection('bank_imports').where('dateRangeStart', '==', `${Y}-02-01`).get();
    assert.equal(importsAfterFailure.size, 1);
    const partial = importsAfterFailure.docs[0].data();
    assert.equal(partial.status, 'PARTIAL');
    assert.equal(partial.closingBalanceAgorot, null, 'no invented closing balance');
    assert.equal(partial.statementRows.length, 4, 'all statement rows are stored, approved or not');
    let data = await yearData();
    assert.equal(data.ledger.filter((e) => e.type === 'PAYMENT').length, 1, 'only row 1 was committed');

    // Resume
    const second = await commit();
    assert.equal(second.status, 200, JSON.stringify(second.json));
    assert.equal(second.json.status, 'COMPLETED');
    assert.equal(second.json.alreadyCommittedRows, 1);
    assert.equal(second.json.committedIncomes, 1);
    assert.equal(second.json.committedExpenses, 1);
    assert.equal(second.json.importId, importsAfterFailure.docs[0].id, 'same import continues');

    // A third run records nothing new.
    const third = await commit();
    assert.equal(third.json.alreadyCommittedRows, 3);

    data = await yearData();
    const payments = data.ledger.filter((e) => e.type === 'PAYMENT');
    assert.equal(payments.length, 3, 'row 1 + two split payments, each once');
    assert.equal(data.expenses.length, 1);
    assert.equal((await adminDb.collection('bank_imports').doc(second.json.importId).get()).data()?.status, 'COMPLETED');

    // The payment committed before the interruption still gets its receipt on resume.
    const row1Payment = payments.find((p) => p.apartmentId === 'apt-bank-1' && p.amountAgorot === 14000 && p.date === `${Y}-02-03`)!;
    const receipts = await adminDb.collection('receipts').where('paymentId', '==', row1Payment.id).get();
    assert.equal(receipts.size, 1);

    // Monthly aggregates are exact for the committed rows.
    const computed = buildMonthlyAggregates(data.ledger, data.expenses);
    const stored = await adminDb.collection('report_months').doc(`${Y}-02`).get();
    assert.equal(
      normalizeAggregate({ ...emptyMonthlyAggregate(`${Y}-02`), ...(stored.data() as MonthlyAggregate) }),
      normalizeAggregate(computed.get(`${Y}-02`)!)
    );
    assert.equal((stored.data() as MonthlyAggregate).incomeAgorot, 42000);
    assert.equal((stored.data() as MonthlyAggregate).expensesAgorot, 3000);
  });
});
