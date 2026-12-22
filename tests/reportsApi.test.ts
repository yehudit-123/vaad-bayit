import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import ExcelJS from 'exceljs';
import { createApp } from '../server/app';
import { adminDb } from '../server/lib/firebase';
import { REAUTH_WINDOW_MS } from '../server/lib/adminSession';
import { processNotificationQueue } from '../server/lib/notificationDispatcher';
import { createDefaultChannelRegistry } from '../server/lib/notificationChannels';
import { buildMonthlyAggregates, emptyMonthlyAggregate, normalizeAggregate, type MonthlyAggregate } from '../src/domain/monthlyAggregates';
import { openingAdjustmentAgorot } from '../src/domain/summaries';
import type { BuildingExpense, LedgerEntry } from '../src/types';
import { getEmulatorIdToken } from './helpers/emulatorAuth';
import { enrollAndVerifyAdmin } from './helpers/adminTotpSession';

/**
 * Stage 9 end to end on the emulators: real money writes through the API keep the monthly
 * aggregates exact (same transaction), reports and exports, the opening balance (re-auth +
 * audit), the anonymous monthly report (draft -> publish -> transparency + dispatcher, PDF on
 * email only), and the owner's personal report (own account only).
 * Uses its own months (2032) because test files share the emulator database.
 */
const ADMIN_EMAIL = 'admin-reports@example.com';
const A = { id: 'rpt-owner-a', email: 'rpt-a@example.com', apt: 'apt-rpt-1', name: 'בעלים אלפא רפורט' };
const B = { id: 'rpt-owner-b', email: 'rpt-b@example.com', apt: 'apt-rpt-2', name: 'בעלים בטא רפורט' };
const Y = '2032';

describe('Stage 9 reports API (emulators)', () => {
  let server: http.Server;
  let baseUrl = '';
  let adminToken = '';
  let cookie = '';
  const owner = { a: '', b: '' };
  const realNow = Date.now;

  async function api(method: string, path: string, body?: any, token = adminToken, withCookie = true) {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (withCookie && token === adminToken) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const resp = await fetch(baseUrl + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const json: any = await resp.json().catch(() => null);
    return { status: resp.status, json };
  }

  async function storedVsRecomputed(): Promise<{ stored: Map<string, MonthlyAggregate>; computed: Map<string, MonthlyAggregate> }> {
    const [ledgerSnap, expSnap, monthsSnap] = await Promise.all([
      adminDb.collection('ledger').where('date', '>=', `${Y}-01-01`).where('date', '<=', `${Y}-12-31`).get(),
      adminDb.collection('expenses').where('date', '>=', `${Y}-01-01`).where('date', '<=', `${Y}-12-31`).get(),
      adminDb.collection('report_months').where('month', '>=', `${Y}-01`).where('month', '<=', `${Y}-12`).get()
    ]);
    const computed = buildMonthlyAggregates(
      ledgerSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LedgerEntry)),
      expSnap.docs.map((d) => ({ id: d.id, ...d.data() } as BuildingExpense))
    );
    const stored = new Map(monthsSnap.docs.map((d) => [d.id, { ...emptyMonthlyAggregate(d.id), ...(d.data() as MonthlyAggregate) }]));
    return { stored, computed };
  }

  before(async () => {
    const now = new Date().toISOString();
    for (const [o, entrance, num] of [[A, 'א', 901], [B, 'ב', 902]] as const) {
      await adminDb.collection('owner_accounts').doc(o.id).set({ id: o.id, name: o.name, apartmentIds: [o.apt], authorizedUsers: [{ email: o.email, fullName: o.name }], createdAt: now });
      await adminDb.collection('authorized_users').doc(o.email).set({ email: o.email, role: 'OWNER', ownerAccountId: o.id });
      await adminDb.collection('apartments').doc(o.apt).set({ id: o.apt, apartmentNumber: num, entrance, floor: 1, currentOwnerAccountId: o.id, isSplit: false });
    }
    // Precondition: the owners' transparency area is enabled (other test files may switch it off).
    await adminDb.collection('buildings').doc('building_main').set({ transparencyEnabled: true }, { merge: true });
    adminToken = await getEmulatorIdToken(ADMIN_EMAIL);
    owner.a = await getEmulatorIdToken(A.email);
    owner.b = await getEmulatorIdToken(B.email);
    server = http.createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    cookie = (await enrollAndVerifyAdmin(baseUrl, adminToken)).cookie;
  });

  after(async () => {
    Date.now = realNow;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('money writes through the API keep the monthly aggregates exact (transactional)', async () => {
    const p1 = await api('POST', '/api/ledger/record-payment', { ownerAccountId: A.id, apartmentId: A.apt, amountAgorot: 14000, paymentDate: `${Y}-03-05`, effectiveMonth: `${Y}-03` });
    assert.equal(p1.status, 200, JSON.stringify(p1.json));
    const p2 = await api('POST', '/api/ledger/record-payment', { ownerAccountId: B.id, apartmentId: B.apt, amountAgorot: 28000, paymentDate: `${Y}-03-06`, effectiveMonth: `${Y}-03` });
    assert.equal(p2.status, 200);
    const cancel = await api('POST', '/api/ledger/cancel-payment', { paymentEntryId: p2.json.paymentId, reason: 'בדיקה' });
    assert.equal(cancel.status, 200, JSON.stringify(cancel.json));
    const refund = await api('POST', '/api/ledger/refund', { ownerAccountId: A.id, apartmentId: A.apt, amountAgorot: 2000, refundDate: `${Y}-03-20`, effectiveMonth: `${Y}-03`, reason: 'החזר' });
    assert.equal(refund.status, 200, JSON.stringify(refund.json));
    const e1 = await api('POST', '/api/expenses', { date: `${Y}-03-10`, amountAgorot: 3000, category: 'ניקיון', description: 'ניקיון מרץ' });
    assert.equal(e1.status, 200, JSON.stringify(e1.json));
    const e2 = await api('POST', '/api/expenses', { date: `${Y}-03-11`, amountAgorot: 1500, category: 'גינון', description: 'גינון' });
    const edit = await api('PUT', `/api/expenses/${e2.json.expense.id}`, { date: `${Y}-04-02`, amountAgorot: 1800, category: 'גינון', description: 'גינון' });
    assert.equal(edit.status, 200, JSON.stringify(edit.json));
    const e3 = await api('POST', '/api/expenses', { date: `${Y}-03-12`, amountAgorot: 999, category: 'עמלות בנק', description: 'עמלה' });
    assert.equal((await api('DELETE', `/api/expenses/${e3.json.expense.id}`)).status, 200);

    const { stored, computed } = await storedVsRecomputed();
    for (const month of new Set([...stored.keys(), ...computed.keys()])) {
      assert.equal(normalizeAggregate(stored.get(month) || emptyMonthlyAggregate(month)), normalizeAggregate(computed.get(month) || emptyMonthlyAggregate(month)), month);
    }
    const march = stored.get(`${Y}-03`)!;
    assert.equal(march.incomeAgorot, 14000, 'the cancelled payment is not income');
    assert.equal(march.refundsAgorot, 2000);
    assert.deepEqual(march.expensesByCategory, { 'ניקיון': 3000 });
    assert.equal(stored.get(`${Y}-04`)!.expensesByCategory['גינון'], 1800, 'an edited expense moves to its new month');
  });

  it('reports return the expected figures; PDF and RTL Excel exports are valid', async () => {
    const q = `fromMonth=${Y}-03&toMonth=${Y}-04`;
    const ie = await api('GET', `/api/admin/reports/income-expenses?${q}`);
    assert.equal(ie.status, 200);
    assert.deepEqual(ie.json.result.totals, { incomeAgorot: 14000, chargesAgorot: 0, refundsAgorot: 2000, expensesAgorot: 4800, netAgorot: 7200 });
    const byEntrance = await api('GET', `/api/admin/reports/income-expenses?${q}&entrance=ב`);
    assert.equal(byEntrance.json.result.totals.incomeAgorot, 0, 'entrance ב had only the cancelled payment');
    const types = await api('GET', `/api/admin/reports/expenses-by-type?${q}`);
    assert.deepEqual(types.json.result.rows.map((r: any) => [r.category, r.amountAgorot]), [['ניקיון', 3000], ['החזרים לדיירים', 2000], ['גינון', 1800]]);
    for (const type of ['debtors', 'special-charges', 'budget', 'bank-reconciliation']) {
      const r = await api('GET', `/api/admin/reports/${type}?${q}&year=${Y}`);
      assert.equal(r.status, 200, `${type}: ${JSON.stringify(r.json)}`);
    }
    assert.equal((await api('GET', '/api/admin/reports/no-such-report')).status, 404);

    const pdf = await api('GET', `/api/admin/reports/income-expenses/export?format=pdf&${q}`);
    assert.equal(Buffer.from(pdf.json.base64, 'base64').subarray(0, 5).toString('latin1'), '%PDF-');
    const xlsx = await api('GET', `/api/admin/reports/expenses-by-type/export?format=xlsx&${q}`);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(xlsx.json.base64, 'base64') as any);
    assert.ok(wb.worksheets.length >= 2);
    for (const ws of wb.worksheets) assert.equal((ws.views[0] as any)?.rightToLeft, true, `${ws.name} is RTL`);
    const sheet = wb.worksheets[1];
    assert.equal(sheet.getRow(2).getCell(2).value, 30, 'amounts exported in shekels');
    assert.match(String(sheet.getRow(2).getCell(2).numFmt), /₪/);
  });

  it('detail lists are paginated (max 50 per page)', async () => {
    const r = await api('GET', `/api/admin/reports/details?kind=ledger&fromMonth=${Y}-01&toMonth=${Y}-12`);
    assert.equal(r.status, 200);
    assert.ok(r.json.items.length <= 50);
    assert.ok(r.json.items.some((x: any) => x.type === 'PAYMENT'));
  });

  it('opening balance: needs recent re-authentication, is audit-logged, and enters the committee balance', async () => {
    Date.now = () => realNow() + REAUTH_WINDOW_MS + 60_000;
    try {
      const stale = await api('POST', '/api/admin/opening-balance', { amountAgorot: 100000, date: '2020-01-01' });
      assert.equal(stale.status, 403);
      assert.equal(stale.json.error, 'reauth_required');
    } finally {
      Date.now = realNow;
    }
    assert.equal((await api('POST', '/api/admin/opening-balance', { amountAgorot: 12.5, date: '2020-01-01' })).status, 400);
    const ok = await api('POST', '/api/admin/opening-balance', { amountAgorot: 100000, date: '2020-01-01' });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    const summary = (await adminDb.collection('building_summary').doc('main').get()).data() as any;
    if (summary) {
      assert.equal(summary.openingBalanceAgorot, 100000);
      assert.equal(summary.committeeBalanceAgorot, summary.ledgerNetAgorot - summary.nonRefundExpensesTotalAgorot + openingAdjustmentAgorot(summary));
    }
    const audit = await adminDb.collection('audit_logs').where('action', '==', 'SET_OPENING_BANK_BALANCE').get();
    assert.ok(audit.docs.some((d) => d.data().afterValue?.amountAgorot === 100000));
    const got = await api('GET', '/api/admin/opening-balance');
    assert.equal(got.json.amountAgorot, 100000);
  });

  it('anonymous monthly report: draft has no names; publish -> transparency + dispatcher (PDF on email only)', async () => {
    const draft = await api('POST', `/api/admin/monthly-reports/${Y}-03/draft`, {});
    assert.equal(draft.status, 200);
    assert.equal(draft.json.report.status, 'DRAFT');
    assert.equal(draft.json.report.report.incomeAgorot, 14000);
    const text = JSON.stringify(draft.json);
    for (const forbidden of [A.name, B.name, A.email, B.email, A.id, B.id, A.apt, B.apt]) assert.ok(!text.includes(forbidden), forbidden);

    // Not visible to owners before approval
    const before = await api('GET', '/api/owner/monthly-reports', undefined, owner.a);
    assert.ok(!before.json.reports.some((r: any) => r.month === `${Y}-03`));
    assert.equal((await api('GET', `/api/owner/monthly-reports/${Y}-03/file`, undefined, owner.a)).status, 404);

    const pub = await api('POST', `/api/admin/monthly-reports/${Y}-03/publish`, {});
    assert.equal(pub.status, 200);
    assert.equal(pub.json.report.status, 'PUBLISHED');
    const again = await api('POST', `/api/admin/monthly-reports/${Y}-03/publish`, {});
    assert.equal(again.json.report.publishedAt, pub.json.report.publishedAt, 'publishing twice changes nothing');
    const queued = await adminDb.collection('notification_queue').doc(`monthly-report_${Y}-03_${A.id}`).get();
    assert.equal(queued.data()?.type, 'monthly-report');
    assert.ok(!JSON.stringify(queued.data()).includes(A.name));

    const ownerList = await api('GET', '/api/owner/monthly-reports', undefined, owner.a);
    assert.ok(ownerList.json.reports.some((r: any) => r.month === `${Y}-03`));
    const file = await api('GET', `/api/owner/monthly-reports/${Y}-03/file`, undefined, owner.a);
    assert.equal(Buffer.from(file.json.base64, 'base64').subarray(0, 5).toString('latin1'), '%PDF-');

    // Dispatcher on a weekday noon (outside Shabbat and quiet hours): text + PDF for email only.
    const sent: any[] = [];
    const registry = createDefaultChannelRegistry();
    registry.mock = {
      channelName: 'mock', providerName: 'capture', isConfigured: () => true,
      send: async (payload: any) => { sent.push(payload); return { ok: true, channel: 'mock', requestedChannel: 'mock', provider: 'capture', status: 'mock' } as any; }
    } as any;
    await processNotificationQueue({ now: new Date(`${Y}-03-16T10:00:00Z`), registry, maxBatch: 50 });
    const mine = sent.find((p) => p.eventType === 'monthly-report' && p.ownerAccountId === A.id);
    assert.ok(mine, 'monthly-report message dispatched to owner A');
    assert.match(mine.body, /אזור השקיפות/);
    assert.ok(mine.pdfAttachment?.base64Content, 'PDF attached as base64 (email channel)');
    assert.equal(mine.pdfAttachment?.documentUrl, undefined, 'no documentUrl: WhatsApp never attaches it');
    assert.ok(!mine.body.includes(A.name) && !mine.body.includes(B.name));
  });

  it('personal report: owner gets own PDF; another account is 403', async () => {
    const own = await api('GET', `/api/owner/personal-report?ownerAccountId=${A.id}&fromMonth=${Y}-01&toMonth=${Y}-12`, undefined, owner.a);
    assert.equal(own.status, 200, JSON.stringify(own.json));
    assert.equal(Buffer.from(own.json.base64, 'base64').subarray(0, 5).toString('latin1'), '%PDF-');
    const other = await api('GET', `/api/owner/personal-report?ownerAccountId=${B.id}&fromMonth=${Y}-01&toMonth=${Y}-12`, undefined, owner.a);
    assert.equal(other.status, 403);
    const adminOnly = await api('GET', `/api/admin/reports/debtors`, undefined, owner.a);
    assert.equal(adminOnly.status, 403);
  });
});
