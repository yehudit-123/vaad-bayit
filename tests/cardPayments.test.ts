import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app';
import { adminDb } from '../server/lib/firebase';
import { getIsraelTodayIso } from '../server/lib/summaryService';
import { checkSummaryConsistency } from '../server/lib/summaryConsistency';
import { MOCK_SIGNATURE_HEADER, signMockWebhook } from '../server/lib/payments/mockProvider';
import { availablePaymentProviders, getPaymentProvider } from '../server/lib/payments/provider';
import { cardPaymentIdFor } from '../server/lib/payments/cardPayments';
import '../server/lib/payments/paymentSettings'; // registers the mock provider
import {
  computeCardCharge,
  MAX_CARD_NET_AGOROT,
  maxCardNetAgorot,
  percentToBasisPoints
} from '../src/domain/cardFees';
import { HISTORY_START_MONTH } from '../src/domain/historyStart';
import { composeOwnerNotification, formatAgorotILS } from '../src/domain/sendRules';
import { getEmulatorIdToken } from './helpers/emulatorAuth';
import { enrollAndVerifyAdmin } from './helpers/adminTotpSession';

/**
 * Stage 10 card payments on the emulators: fee gross-up, payment off, amount validation,
 * bad signature, amount mismatch, the recorded NET payment (source CARD, summaries, monthly
 * totals, receipt, dispatcher message), webhook idempotency, and the mock blocked in production.
 */
const ADMIN_EMAIL = 'admin-payments@example.com';
const A = { id: 'card-owner-a', email: 'card-a@example.com', apt: 'apt-card-1', num: 971, name: 'בעלים כרטיס א' };
const B = { id: 'card-owner-b', email: 'card-b@example.com', apt: 'apt-card-2', num: 972, name: 'בעלים כרטיס ב' };
const RATE_ID = `rate-${HISTORY_START_MONTH}`;

describe('Stage 10 card payments (emulators)', () => {
  let server: http.Server;
  let baseUrl = '';
  let adminToken = '';
  let cookie = '';
  let ownerA = '';
  let ownerB = '';
  let createdRate = false;

  async function api(method: string, path: string, body?: unknown, opts: { token?: string; cookie?: boolean } = {}) {
    const token = opts.token ?? adminToken;
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    if (token === adminToken && opts.cookie !== false) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const resp = await fetch(baseUrl + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    const text = await resp.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* HTML */ }
    return { status: resp.status, json, text, location: resp.headers.get('location') };
  }

  function webhook(event: Record<string, unknown>, signature?: string) {
    const raw = JSON.stringify(event);
    return fetch(`${baseUrl}/api/webhooks/payments/mock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [MOCK_SIGNATURE_HEADER]: signature ?? signMockWebhook(raw) },
      body: raw
    }).then(async (r) => ({ status: r.status, json: (await r.json()) as any }));
  }

  const settings = (body: Record<string, unknown>) => api('PUT', '/api/admin/payments/settings', body);
  const newIntent = (body: Record<string, unknown>, token = ownerA) => api('POST', '/api/owner/payments/intents', body, { token });
  const intentDoc = async (id: string) => (await adminDb.collection('payment_intents').doc(id).get()).data() as any;
  const success = (intent: any, overrides: Record<string, unknown> = {}) => ({
    intentId: intent.id, providerTransactionId: `tx_${intent.id}`, outcome: 'SUCCEEDED', amountAgorot: intent.grossAgorot, currency: 'ILS', ...overrides
  });

  before(async () => {
    const now = new Date().toISOString();
    if (!(await adminDb.collection('rates').doc(RATE_ID).get()).exists) {
      createdRate = true;
      await adminDb.collection('rates').doc(RATE_ID).set({ id: RATE_ID, effectiveMonth: HISTORY_START_MONTH, amountAgorot: 12000, reason: 'בדיקה', approvedByAdmin: ADMIN_EMAIL, createdAt: now });
    }
    for (const o of [A, B]) {
      await adminDb.collection('owner_accounts').doc(o.id).set({ id: o.id, name: o.name, apartmentIds: [o.apt], authorizedUsers: [{ email: o.email, fullName: o.name }], createdAt: now });
      await adminDb.collection('authorized_users').doc(o.email).set({ email: o.email, role: 'OWNER', ownerAccountId: o.id });
      await adminDb.collection('apartments').doc(o.apt).set({ id: o.apt, apartmentNumber: o.num, entrance: 'א', floor: 1, currentOwnerAccountId: o.id, isSplit: false });
    }
    adminToken = await getEmulatorIdToken(ADMIN_EMAIL);
    ownerA = await getEmulatorIdToken(A.email);
    ownerB = await getEmulatorIdToken(B.email);
    server = http.createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    cookie = (await enrollAndVerifyAdmin(baseUrl, adminToken)).cookie;
    const rebuild = await api('POST', '/api/admin/summaries/rebuild');
    assert.equal(rebuild.status, 200, JSON.stringify(rebuild.json));
  });

  after(async () => {
    await adminDb.collection('payment_config').doc('settings').delete();
    if (createdRate) await adminDb.collection('rates').doc(RATE_ID).delete();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('fee gross-up: gross = ceil(net / (1 - feeRate) + fixedFee), exact in integer agorot', () => {
    assert.deepEqual(computeCardCharge(14000, { feeRateBasisPoints: 150, fixedFeeAgorot: 0 }), { netAgorot: 14000, feeAgorot: 214, grossAgorot: 14214 });
    assert.deepEqual(computeCardCharge(14000, { feeRateBasisPoints: 150, fixedFeeAgorot: 120 }), { netAgorot: 14000, feeAgorot: 334, grossAgorot: 14334 });
    assert.deepEqual(computeCardCharge(14000, { feeRateBasisPoints: 0, fixedFeeAgorot: 0 }), { netAgorot: 14000, feeAgorot: 0, grossAgorot: 14000 });
    assert.equal(computeCardCharge(9850, { feeRateBasisPoints: 150, fixedFeeAgorot: 0 }).grossAgorot, 10000, 'exact division is not rounded up');
    // Property: gross - fixed is the smallest integer g with g * (1 - rate) >= net.
    for (const bp of [1, 99, 150, 250, 349, 1999]) {
      for (const net of [1, 100, 14000, 28001, 1_999_999]) {
        const g = computeCardCharge(net, { feeRateBasisPoints: bp, fixedFeeAgorot: 0 }).grossAgorot;
        assert.ok(g * (10000 - bp) >= net * 10000 && (g - 1) * (10000 - bp) < net * 10000, `bp=${bp} net=${net}`);
      }
    }
    assert.equal(percentToBasisPoints('1.5'), 150);
    assert.equal(percentToBasisPoints('2.35'), 235);
    assert.equal(percentToBasisPoints('20'), null);
    assert.equal(percentToBasisPoints('-1'), null);
    assert.equal(percentToBasisPoints('1.555'), null);
    assert.throws(() => computeCardCharge(0, { feeRateBasisPoints: 150, fixedFeeAgorot: 0 }));
    assert.throws(() => computeCardCharge(100.5, { feeRateBasisPoints: 150, fixedFeeAgorot: 0 }));
    assert.equal(maxCardNetAgorot(10_000_000), MAX_CARD_NET_AGOROT, 'the ₪20,000 ceiling stays');
    // Payment window: the maximum is everything payable now (debt through next month + open months).
    assert.equal(maxCardNetAgorot(50_000 + 11 * 14000), 50_000 + 11 * 14000);
    assert.equal(maxCardNetAgorot(0), 0, 'already 12 months ahead: nothing more');
    assert.equal(maxCardNetAgorot(-5), 0);
  });

  it('payment off: the owner sees it disabled and the server refuses to create a payment', async () => {
    const noTotp = await api('PUT', '/api/admin/payments/settings', { enabled: true, provider: 'mock', feeRatePercent: '1.5', fixedFeeAgorot: 0 }, { cookie: false });
    assert.equal(noTotp.status, 403, 'settings need the server-side TOTP session');
    const off = await settings({ enabled: false, provider: 'mock', feeRatePercent: '1.5', fixedFeeAgorot: 100 });
    assert.equal(off.status, 200, JSON.stringify(off.json));
    const options = await api('GET', '/api/owner/payments/options', undefined, { token: ownerA });
    assert.equal(options.status, 200);
    assert.equal(options.json.enabled, false);
    const refused = await newIntent({ mode: 'CUSTOM', amountAgorot: 10000 });
    assert.equal(refused.status, 409);
    assert.match(refused.json.error, /אינו פעיל/);
    const forOwner = await api('GET', '/api/admin/payments/settings', undefined, { token: ownerA });
    assert.equal(forOwner.status, 403, 'owners cannot read or change payment settings');
    const badFee = await settings({ enabled: true, provider: 'mock', feeRatePercent: '25', fixedFeeAgorot: 0 });
    assert.equal(badFee.status, 400);
  });

  it('rejects zero, negative, fractional, unreasonable amounts and another owner\'s account', async () => {
    assert.equal((await settings({ enabled: true, provider: 'mock', feeRatePercent: '1.5', fixedFeeAgorot: 100 })).status, 200);
    const options = await api('GET', '/api/owner/payments/options', undefined, { token: ownerA });
    assert.equal(options.json.enabled, true);
    assert.equal(options.json.testProvider, true);
    assert.ok(options.json.debtAgorot > 0, 'the new account owes since the history start');
    assert.deepEqual(options.json.quotes.FULL_DEBT, computeCardCharge(options.json.debtAgorot, { feeRateBasisPoints: 150, fixedFeeAgorot: 100 }));
    for (const amountAgorot of [0, -500, 99, 100.5, 'abc', options.json.maxNetAgorot + 1, MAX_CARD_NET_AGOROT * 10]) {
      const r = await newIntent({ mode: 'CUSTOM', amountAgorot });
      assert.equal(r.status, 400, `amount ${amountAgorot}: ${JSON.stringify(r.json)}`);
    }
    assert.equal((await newIntent({ mode: 'BOGUS' })).status, 400);
    const otherOwner = await newIntent({ ownerAccountId: B.id, mode: 'CUSTOM', amountAgorot: 10000 });
    assert.equal(otherOwner.status, 403);
  });

  it('12-month prepayment limit: card maximum shown and enforced; money that arrived is recorded with a warning', async () => {
    const a = (await api('GET', '/api/owner/payments/options', undefined, { token: ownerA })).json;
    assert.equal(a.maxPrepaidMonths, 12);
    assert.ok(a.oneMonthAgorot > 0);
    // Debt includes next month; open months are 2-12 months ahead (11 months); closed months are never payable.
    assert.equal(a.openForPaymentAgorot, 11 * a.oneMonthAgorot);
    assert.equal(a.maxNetAgorot, Math.min(MAX_CARD_NET_AGOROT, a.debtAgorot + a.openForPaymentAgorot));
    assert.equal((await newIntent({ mode: 'CUSTOM', amountAgorot: a.maxNetAgorot + 1 })).status, 400);

    // Owner B pays the debt (through next month) plus 13 more months by bank transfer: 11 open
    // months are covered and 2 months' worth lies beyond month 12. Recorded, and the admin is warned.
    const b = (await api('GET', '/api/owner/payments/options', undefined, { token: ownerB })).json;
    const amount = b.debtAgorot + 13 * b.oneMonthAgorot;
    const manual = await api('POST', '/api/ledger/record-payment', { ownerAccountId: B.id, apartmentId: B.apt, amountAgorot: amount, paymentMethod: 'BANK_TRANSFER' });
    assert.equal(manual.status, 200, JSON.stringify(manual.json));
    assert.ok(manual.json.paymentId, 'the payment is recorded, never refused');
    assert.equal(manual.json.prepaymentWarnings.length, 1);
    assert.match(manual.json.prepaymentWarnings[0], new RegExp(`"${B.name}".*\\(כ-2 חודשים\\) מעבר ל-12 החודשים`));

    // B is now paid beyond 12 months ahead: no card payment is possible.
    const after = (await api('GET', '/api/owner/payments/options', undefined, { token: ownerB })).json;
    assert.equal(after.prepaidCreditAgorot, 13 * b.oneMonthAgorot);
    assert.equal(after.maxNetAgorot, 0);
    assert.equal(after.quotes.ONE_MONTH, null);
    const refused = await newIntent({ mode: 'CUSTOM', amountAgorot: 100 }, ownerB);
    assert.equal(refused.status, 400);
    assert.match(refused.json.error, /12 חודשים מראש/);

    // A payment that stays within the limit gives no warning.
    const small = await api('POST', '/api/ledger/record-payment', { ownerAccountId: A.id, apartmentId: A.apt, amountAgorot: 1000, paymentMethod: 'BANK_TRANSFER' });
    assert.deepEqual(small.json.prepaymentWarnings, []);
  });

  it('bad signature and amount mismatch record nothing', async () => {
    const created = await newIntent({ mode: 'CUSTOM', amountAgorot: 10000 });
    assert.equal(created.status, 200, JSON.stringify(created.json));
    const intent = await intentDoc(created.json.intentId);
    assert.equal(intent.status, 'PENDING');
    assert.equal(intent.netAgorot, 10000);
    assert.equal(intent.grossAgorot, computeCardCharge(10000, { feeRateBasisPoints: 150, fixedFeeAgorot: 100 }).grossAgorot);

    const forged = await webhook(success(intent), 'deadbeef');
    assert.equal(forged.status, 401);
    const wrongKey = await webhook(success(intent), signMockWebhook('{"other":"body"}'));
    assert.equal(wrongKey.status, 401);
    // A browser-sent or tampered amount is never trusted: only intent.grossAgorot is accepted.
    const mismatch = await webhook(success(intent, { amountAgorot: intent.grossAgorot - 1 }));
    assert.equal(mismatch.status, 409);
    assert.equal(mismatch.json.result, 'AMOUNT_MISMATCH');
    assert.equal((await intentDoc(intent.id)).status, 'AMOUNT_MISMATCH');
    const wrongCurrency = await webhook(success(intent, { currency: 'USD' }));
    assert.notEqual(wrongCurrency.json.result, 'RECORDED');
    assert.equal((await adminDb.collection('ledger').doc(cardPaymentIdFor(intent.id)).get()).exists, false);
    const audit = await adminDb.collection('audit_logs').where('entityId', '==', intent.id).where('action', '==', 'CARD_AMOUNT_MISMATCH').get();
    assert.ok(audit.size >= 1);
  });

  it('a confirmed payment records the NET amount once (source CARD), with summaries, monthly totals, receipt and message', async () => {
    const month = getIsraelTodayIso().slice(0, 7);
    const incomeBefore = Number((await adminDb.collection('report_months').doc(month).get()).data()?.incomeAgorot || 0);
    const summaryBefore = (await adminDb.collection('owner_summaries').doc(A.id).get()).data() as any;

    const created = await newIntent({ mode: 'ONE_MONTH' });
    assert.equal(created.status, 200, JSON.stringify(created.json));
    assert.match(created.json.redirectUrl, /\/api\/payments\/mock\/checkout\/pi_/);
    const intent = await intentDoc(created.json.intentId);
    const hosted = await api('GET', `/api/payments/mock/checkout/${intent.id}`, undefined, { token: '' });
    assert.equal(hosted.status, 200);
    assert.match(hosted.text, /דף בדיקה בלבד/);

    // The same confirmation delivered three times concurrently, then once more: one payment.
    const results = await Promise.all([webhook(success(intent)), webhook(success(intent)), webhook(success(intent))]);
    assert.ok(results.every((r) => r.status === 200), JSON.stringify(results));
    assert.equal(results.filter((r) => r.json.result === 'RECORDED').length, 1, JSON.stringify(results));
    const again = await webhook(success(intent));
    assert.equal(again.json.result, 'DUPLICATE');

    const payments = await adminDb.collection('ledger').where('cardPayment.intentId', '==', intent.id).get();
    assert.equal(payments.size, 1, 'never two payments for the same transaction');
    const entry = payments.docs[0].data();
    assert.equal(payments.docs[0].id, cardPaymentIdFor(intent.id));
    assert.equal(entry.type, 'PAYMENT');
    assert.equal(entry.paymentStatus, 'CONFIRMED');
    assert.equal(entry.source, 'CARD');
    assert.equal(entry.paymentMethod, 'CREDIT_CARD');
    assert.equal(entry.amountAgorot, intent.netAgorot, 'the ledger gets the NET amount');
    assert.deepEqual(
      { net: entry.cardPayment.netAgorot, fee: entry.cardPayment.feeAgorot, gross: entry.cardPayment.grossAgorot },
      { net: intent.netAgorot, fee: intent.feeAgorot, gross: intent.grossAgorot },
      'the payment record keeps net, fee and gross'
    );
    assert.equal(entry.ownerAccountId, A.id);

    const done = await intentDoc(intent.id);
    assert.equal(done.status, 'SUCCEEDED');
    const summaryAfter = (await adminDb.collection('owner_summaries').doc(A.id).get()).data() as any;
    assert.equal(summaryAfter.confirmedPaymentsNetAgorot - summaryBefore.confirmedPaymentsNetAgorot, intent.netAgorot);
    const incomeAfter = Number((await adminDb.collection('report_months').doc(month).get()).data()?.incomeAgorot || 0);
    assert.equal(incomeAfter - incomeBefore, intent.netAgorot, 'monthly totals updated in the same transaction');

    const receipts = await adminDb.collection('receipts').where('paymentId', '==', entry.id).get();
    assert.equal(receipts.size, 1, 'exactly one receipt');
    const receipt = receipts.docs[0].data();
    assert.equal(receipt.amountAgorot, intent.grossAgorot, 'the receipt shows the full amount paid');
    assert.deepEqual(receipt.cardBreakdown, { netAgorot: intent.netAgorot, feeAgorot: intent.feeAgorot, grossAgorot: intent.grossAgorot });
    const queued = await adminDb.collection('notification_queue').where('payload.paymentId', '==', entry.id).get();
    assert.equal(queued.size, 1, 'one owner message, queued for the Stage 8 dispatcher');
    const event = queued.docs[0].data();
    assert.equal(event.type, 'receipt-issued');
    const message = composeOwnerNotification({ eventType: event.type, payload: event.payload, owner: { id: A.id, name: A.name, apartmentIds: [A.apt] } });
    const f = formatAgorotILS;
    assert.ok(
      message.body.includes(`בסך ${f(intent.grossAgorot)} (דמי ועד ${f(intent.netAgorot)} + עמלת סליקה ${f(intent.feeAgorot)} = סה״כ ${f(intent.grossAgorot)})`),
      message.body
    );

    const status = await api('GET', `/api/owner/payments/intents/${intent.id}`, undefined, { token: ownerA });
    assert.equal(status.json.intent.status, 'SUCCEEDED');
    assert.equal(status.json.intent.grossAgorot, intent.grossAgorot);
    assert.ok(status.json.intent.receiptNumber);
    assert.equal((await api('GET', `/api/owner/payments/intents/${intent.id}`, undefined, { token: ownerB })).status, 404);

    const check = await checkSummaryConsistency();
    assert.equal(check.consistent, true, JSON.stringify(check));
  });

  it('the fake hosted page failure button marks the intent FAILED and returns the payer', async () => {
    const created = await newIntent({ mode: 'CUSTOM', amountAgorot: 5000 });
    const done = await api('POST', `/api/payments/mock/checkout/${created.json.intentId}/complete?outcome=FAILED`, undefined, { token: '' });
    assert.equal(done.status, 303);
    assert.match(String(done.location), new RegExp(`\\?cardPayment=${created.json.intentId}$`));
    assert.equal((await intentDoc(created.json.intentId)).status, 'FAILED');
    assert.equal((await adminDb.collection('ledger').doc(cardPaymentIdFor(created.json.intentId)).get()).exists, false);
  });

  it('the mock provider and its page are unusable in production, even when selected', async () => {
    const created = await newIntent({ mode: 'CUSTOM', amountAgorot: 5000 });
    const intent = await intentDoc(created.json.intentId);
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      assert.equal(getPaymentProvider('mock'), null);
      assert.ok(!availablePaymentProviders().some((p) => p.id === 'mock'));
      // Settings still say enabled + mock: the owner sees payment off, and creation is refused.
      assert.equal((await api('GET', '/api/owner/payments/options', undefined, { token: ownerA })).json.enabled, false);
      assert.equal((await newIntent({ mode: 'CUSTOM', amountAgorot: 5000 })).status, 409);
      assert.equal((await settings({ enabled: true, provider: 'mock', feeRatePercent: '1', fixedFeeAgorot: 0 })).status, 400);
      assert.equal((await api('GET', `/api/payments/mock/checkout/${intent.id}`, undefined, { token: '' })).status, 404);
      assert.equal((await api('POST', `/api/payments/mock/checkout/${intent.id}/complete?outcome=SUCCEEDED`, undefined, { token: '' })).status, 404);
      const signed = await webhook(success(intent));
      assert.equal(signed.status, 404, 'a correctly signed mock webhook is refused in production');
    } finally {
      process.env.NODE_ENV = previous;
    }
    assert.equal((await adminDb.collection('ledger').doc(cardPaymentIdFor(intent.id)).get()).exists, false);
  });
});
