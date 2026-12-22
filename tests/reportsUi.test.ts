import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { createApp } from '../server/app';
import { adminDb } from '../server/lib/firebase';
import {
  NO_DATA_TEXT,
  ReportErrorBoundary,
  ReportPreview,
  Table,
  type ReportType
} from '../src/components/admin/reports/ReportPreview';
import { getEmulatorIdToken } from './helpers/emulatorAuth';
import { enrollAndVerifyAdmin } from './helpers/adminTotpSession';

/**
 * Reports screen UI on the emulators: every report type is fetched from the real endpoint and
 * its JSON is rendered with the real ReportPreview component (react-dom/server), both before any
 * monthly totals exist and after the "rebuild summaries" backfill. Also covers the bug where a
 * report rendered the previous report's result (debtors / bank reconciliation crashed in Table),
 * the Table empty state, and the error boundary.
 * Uses its own year (2041) and ids (rui-*) because test files share the emulator database.
 */
const ADMIN_EMAIL = 'admin-reports-ui@example.com';
const Y = '2041';
const TYPES: ReportType[] = ['income-expenses', 'expenses-by-type', 'debtors', 'special-charges', 'budget', 'bank-reconciliation'];
const O1 = { id: 'rui-owner-1', apt: 'apt-rui-1', num: 961, entrance: 'א', name: 'בעלים ראשון דוחות' };
const O2 = { id: 'rui-owner-2', apt: 'apt-rui-2', num: 962, entrance: 'ב', name: 'בעלים שני דוחות' };
const LEDGER_IDS = ['rui-pay-1', 'rui-so-1', 'rui-ref-1', 'sc-sc-rui-apt-rui-1', 'sc-sc-rui-apt-rui-2'];
const IMPORT_ID = 'import-rui';
const LEGACY_IMPORT_ID = 'import-rui-legacy';

/** The array fields ReportPreview reads, per report type (the contract this test pins). */
function assertShape(type: ReportType, result: any) {
  assert.ok(result !== undefined && result !== null, `${type}: result is missing`);
  const arrays: Record<ReportType, string[]> = {
    'income-expenses': ['rows'],
    'expenses-by-type': ['rows'],
    debtors: ['arrears', 'pendingStandingOrders'],
    'special-charges': [],
    budget: ['monthlyRows', 'categoryRows'],
    'bank-reconciliation': result.import ? ['unmatchedBankLines', 'unmatchedSystemMovements'] : []
  };
  for (const key of arrays[type]) assert.ok(Array.isArray(result[key]), `${type}: result.${key} must be an array`);
  if (type === 'special-charges') {
    assert.ok(Array.isArray(result), 'special-charges: result must be an array');
    for (const c of result) assert.ok(Array.isArray(c.apartments), 'special-charges: apartments must be an array');
  }
  if (type === 'debtors') assert.equal(typeof result.totals?.arrearsAgorot, 'number');
  if (type === 'income-expenses' || type === 'budget') assert.equal(typeof result.totals, 'object');
  if (type === 'expenses-by-type') assert.equal(typeof result.totalAgorot, 'number');
  if (type === 'bank-reconciliation' && result.import) assert.equal(typeof result.systemBalanceAgorot, 'number');
}

function render(type: ReportType, result: any): string {
  return renderToString(React.createElement(ReportPreview, { type, result }));
}

describe('Reports screen UI against the real endpoints (emulators)', () => {
  let server: http.Server;
  let baseUrl = '';
  let token = '';
  let cookie = '';
  let createdRate = false;
  const responses = new Map<string, any>();

  async function api(method: string, path: string) {
    const resp = await fetch(baseUrl + path, { method, headers: { Authorization: `Bearer ${token}`, Cookie: cookie } });
    return { status: resp.status, json: (await resp.json().catch(() => null)) as any };
  }

  async function fetchAndRender(type: ReportType, query: string): Promise<{ result: any; html: string }> {
    const r = await api('GET', `/api/admin/reports/${type}?${query}`);
    assert.equal(r.status, 200, `${type}: ${JSON.stringify(r.json)}`);
    assert.ok(Array.isArray(r.json.notices), `${type}: notices must be an array`);
    assertShape(type, r.json.result);
    const html = render(type, r.json.result); // throws if the preview crashes
    assert.ok(html.length > 0);
    return { result: r.json.result, html };
  }

  before(async () => {
    const now = new Date().toISOString();
    if (!(await adminDb.collection('rates').doc('rate-2020-01').get()).exists) {
      createdRate = true;
      await adminDb.collection('rates').doc('rate-2020-01').set({ id: 'rate-2020-01', effectiveMonth: '2020-01', amountAgorot: 12000, reason: 'בדיקה', approvedByAdmin: ADMIN_EMAIL, createdAt: now });
    }
    for (const o of [O1, O2]) {
      await adminDb.collection('owner_accounts').doc(o.id).set({ id: o.id, name: o.name, apartmentIds: [o.apt], authorizedUsers: [], createdAt: now });
      await adminDb.collection('apartments').doc(o.apt).set({ id: o.apt, apartmentNumber: o.num, entrance: o.entrance, floor: 1, currentOwnerAccountId: o.id, isSplit: false });
    }
    token = await getEmulatorIdToken(ADMIN_EMAIL);
    server = http.createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    cookie = (await enrollAndVerifyAdmin(baseUrl, token)).cookie;
  });

  after(async () => {
    const batch = adminDb.batch();
    for (const id of LEDGER_IDS) batch.delete(adminDb.collection('ledger').doc(id));
    batch.delete(adminDb.collection('expenses').doc('rui-exp-1'));
    batch.delete(adminDb.collection('special_charges').doc('sc-rui'));
    batch.delete(adminDb.collection('bank_imports').doc(IMPORT_ID));
    batch.delete(adminDb.collection('bank_imports').doc(LEGACY_IMPORT_ID));
    for (const o of [O1, O2]) {
      batch.delete(adminDb.collection('owner_accounts').doc(o.id));
      batch.delete(adminDb.collection('apartments').doc(o.apt));
      batch.delete(adminDb.collection('owner_summaries').doc(o.id));
    }
    if (createdRate) batch.delete(adminDb.collection('rates').doc('rate-2020-01'));
    await batch.commit();
    // Leave the shared emulator consistent for the next test files (also drops the 2041 totals).
    await api('POST', '/api/admin/summaries/rebuild');
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('renders every report with no monthly totals yet (empty period, before the backfill)', async () => {
    const months = await adminDb.collection('report_months').where('month', '>=', `${Y}-01`).where('month', '<=', `${Y}-12`).get();
    assert.equal(months.size, 0, 'precondition: no monthly totals for the test year');
    const place = `fromMonth=${Y}-01&toMonth=${Y}-12&apartmentId=${O1.apt}`;

    const income = await fetchAndRender('income-expenses', place);
    assert.equal(income.result.totals.incomeAgorot, 0);
    await fetchAndRender('expenses-by-type', `fromMonth=${Y}-01&toMonth=${Y}-12`);
    const debtors = await fetchAndRender('debtors', `apartmentId=${O1.apt}`);
    assert.equal(debtors.result.arrears.length, 0, 'no owner summary yet for the new apartment');
    assert.match(debtors.html, /אין חשבונות בפיגור/);
    const special = await fetchAndRender('special-charges', `fromMonth=${Y}-01&toMonth=${Y}-12`);
    assert.match(special.html, /אין חיובים מיוחדים/);
    await fetchAndRender('budget', `year=${Y}`);
    const recon = await fetchAndRender('bank-reconciliation', 'importId=no-such-import');
    assert.equal(recon.result.import, null);
    // QA #23: the "no completed import" notice is shown once above the report; the card says what to do.
    assert.match(recon.html, /ההתאמה תוצג כאן אחרי ייבוא דף בנק/);
    assert.doesNotMatch(recon.html, /לא נמצא ייבוא דף בנק/);
    // The default reconciliation (latest completed import, whatever exists) also renders.
    await fetchAndRender('bank-reconciliation', '');
    for (const type of TYPES) responses.set(`empty:${type}`, (await api('GET', `/api/admin/reports/${type}?${place}`)).json.result);
  });

  it('renders every report with data after the "rebuild summaries" backfill', async () => {
    const now = new Date().toISOString();
    const entry = (id: string, o: typeof O1, fields: Record<string, unknown>) =>
      adminDb.collection('ledger').doc(id).set({ id, ownerAccountId: o.id, apartmentId: o.apt, createdAt: now, ...fields });
    // Income, an expected standing order, a refund, a special charge on both apartments, an expense.
    await entry('rui-pay-1', O1, { type: 'PAYMENT', paymentStatus: 'CONFIRMED', amountAgorot: 14000, date: `${Y}-01-10`, effectiveMonth: `${Y}-01`, description: 'תשלום בדיקה' });
    await entry('rui-so-1', O1, { type: 'PAYMENT', paymentStatus: 'EXPECTED', paymentMethod: 'STANDING_ORDER', amountAgorot: 12000, date: '2020-01-01', effectiveMonth: '2020-01' });
    await entry('rui-ref-1', O1, { type: 'REFUND', amountAgorot: 2000, date: `${Y}-01-20`, effectiveMonth: `${Y}-01`, description: 'החזר בדיקה' });
    await adminDb.collection('special_charges').doc('sc-rui').set({ id: 'sc-rui', name: 'צביעת חדר מדרגות', effectiveMonth: `${Y}-02`, amountAgorotPerApartment: 5000, createdAt: now });
    for (const o of [O1, O2]) {
      await entry(`sc-sc-rui-${o.apt}`, o, { type: 'SPECIAL_CHARGE', specialChargeId: 'sc-rui', amountAgorot: 5000, date: `${Y}-02-01`, effectiveMonth: `${Y}-02`, description: 'צביעת חדר מדרגות' });
    }
    await adminDb.collection('expenses').doc('rui-exp-1').set({ id: 'rui-exp-1', date: `${Y}-01-15`, month: `${Y}-01`, amountAgorot: 3000, category: 'ניקיון', description: 'ניקיון ינואר', createdAt: now });
    // A Stage 9 import (statement rows, closing balance) and a pre-Stage-9 import (no rows, no status, no dates).
    await adminDb.collection('bank_imports').doc(IMPORT_ID).set({
      id: IMPORT_ID, status: 'COMPLETED', dateRangeStart: `${Y}-01-01`, dateRangeEnd: `${Y}-01-31`, closingBalanceAgorot: 11000, createdAt: `${Y}-02-01T00:00:00.000Z`,
      statementRows: [
        { date: `${Y}-01-10`, amountAgorot: 14000, description: 'העברה מבעלים', reference: '101' },
        { date: `${Y}-01-25`, amountAgorot: -700, description: 'עמלת חשבון', reference: '102' }
      ]
    });
    await adminDb.collection('bank_imports').doc(LEGACY_IMPORT_ID).set({
      id: LEGACY_IMPORT_ID, bankName: 'מזרחי-טפחות', dateRangeStart: '', dateRangeEnd: '', closingBalanceAgorot: 641235, totalRowsApproved: 3, createdAt: '2025-06-01T00:00:00.000Z'
    });

    const rebuild = await api('POST', '/api/admin/summaries/rebuild');
    assert.equal(rebuild.status, 200, JSON.stringify(rebuild.json));
    const jan = await adminDb.collection('report_months').doc(`${Y}-01`).get();
    assert.ok(jan.exists, 'the backfill created the monthly totals');

    const income = await fetchAndRender('income-expenses', `fromMonth=${Y}-01&toMonth=${Y}-03&apartmentId=${O1.apt}`);
    assert.equal(income.result.totals.incomeAgorot, 14000);
    assert.match(income.html, /<table/);
    const byType = await fetchAndRender('expenses-by-type', `fromMonth=${Y}-01&toMonth=${Y}-01&category=${encodeURIComponent('ניקיון')}`);
    assert.ok(byType.result.rows.some((r: any) => r.category === 'ניקיון'));
    assert.match(byType.html, /ניקיון/);

    const debtors = await fetchAndRender('debtors', `entrance=${encodeURIComponent('ב')}`);
    assert.ok(debtors.result.arrears.some((r: any) => r.apartmentNumbers.includes(O2.num)), 'apartment 962 has never paid');
    assert.match(debtors.html, new RegExp(O2.name));
    const debtorsByMonths = await fetchAndRender('debtors', `sort=months&apartmentId=${O1.apt}`);
    assert.ok(debtorsByMonths.result.pendingStandingOrders.length + debtorsByMonths.result.arrears.length > 0);

    const special = await fetchAndRender('special-charges', `fromMonth=${Y}-01&toMonth=${Y}-12`);
    const charge = special.result.find((c: any) => c.chargeId === 'sc-rui');
    assert.ok(charge, 'the special charge is listed');
    assert.equal(charge.apartments.length, 2);
    assert.match(special.html, /צביעת חדר מדרגות/);

    const budget = await fetchAndRender('budget', `year=${Y}`);
    assert.equal(budget.result.monthlyRows.length, 12);

    const recon = await fetchAndRender('bank-reconciliation', `importId=${IMPORT_ID}`);
    assert.equal(recon.result.import.id, IMPORT_ID);
    assert.equal(recon.result.closingBalanceAgorot, 11000);
    assert.ok(recon.result.unmatchedBankLines.some((l: any) => l.reference === '102'), 'the bank fee is not in the system');
    assert.match(recon.html, /עמלת חשבון/);
    const legacy = await fetchAndRender('bank-reconciliation', `importId=${LEGACY_IMPORT_ID}`);
    assert.equal(legacy.result.unmatchedBankLines.length, 0);
    assert.match(legacy.html, /יתרת סגירה בבנק/);

    for (const type of TYPES) responses.set(`data:${type}`, (await api('GET', `/api/admin/reports/${type}?fromMonth=${Y}-01&toMonth=${Y}-12&year=${Y}&importId=${IMPORT_ID}`)).json.result);
  });

  it("never crashes when a report is rendered with another report's result (the reported bug)", () => {
    // Before the fix, switching from one report to another rendered the previous result with the
    // new layout for one frame: debtors read result.arrears.length on an income result and the
    // whole screen went blank. Every combination must render (as an empty state at worst).
    assert.ok(responses.size >= TYPES.length * 2, 'responses from the previous tests');
    for (const [key, result] of responses) {
      for (const type of TYPES) {
        assert.doesNotThrow(() => render(type, result), `${type} rendered with ${key}`);
      }
    }
    for (const type of TYPES) {
      for (const junk of [{}, [], { rows: null, arrears: 'x', totals: null, import: {} }]) {
        assert.doesNotThrow(() => render(type, junk), `${type} rendered with ${JSON.stringify(junk)}`);
      }
      assert.match(render(type, null), new RegExp(NO_DATA_TEXT));
    }
  });

  it('Table shows "אין נתונים להצגה" for missing rows instead of crashing', () => {
    const columns = [{ key: 'a', label: 'עמודה' }];
    for (const rows of [undefined, null]) {
      const html = renderToString(React.createElement(Table, { columns, rows, empty: 'ריק' }));
      assert.match(html, new RegExp(NO_DATA_TEXT));
    }
    assert.match(renderToString(React.createElement(Table, { columns, rows: [], empty: 'ריק' })), /ריק/);
  });

  it('the error boundary replaces a broken preview with a Hebrew error', () => {
    assert.deepEqual(ReportErrorBoundary.getDerivedStateFromError(), { failed: true });
    const boundary = new ReportErrorBoundary({ children: React.createElement('span', null, 'תקין') });
    assert.match(renderToString(boundary.render() as React.ReactElement), /תקין/);
    boundary.state = { failed: true };
    const html = renderToString(boundary.render() as React.ReactElement);
    assert.match(html, /role="alert"/);
    assert.match(html, /לא ניתן להציג את הדוח/);
  });
});
