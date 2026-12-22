import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app';
import { adminDb } from '../server/lib/firebase';
import { getEmulatorIdToken } from './helpers/emulatorAuth';
import { enrollAndVerifyAdmin } from './helpers/adminTotpSession';

/**
 * Receipts end to end on the emulators (Firestore + Storage + Auth): a real receipt is issued
 * for a confirmed payment and downloads for its owner and for the admin; another owner gets
 * 403; a missing receipt or file is 404 (never 500); ownership is checked before the payload.
 */
const ADMIN_EMAIL = 'admin-receipts@example.com';
const OWNER = { id: 'acct-rcpt-owner', email: 'rcpt-owner@example.com' };
const OTHER = { id: 'acct-rcpt-other', email: 'rcpt-other@example.com' };
const PAYMENT_ID = 'pay-rcpt-owner-1';

describe('receipt download and generation', () => {
  let server: http.Server;
  let baseUrl = '';
  const tokens = { admin: '', owner: '', other: '' };
  let adminCookie = '';
  let receiptId = '';

  function req(method: string, path: string, token: string, opts: { cookie?: string; body?: any } = {}) {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (opts.cookie) headers.Cookie = opts.cookie;
    let body: string | undefined;
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body ?? {});
    }
    return fetch(baseUrl + path, { method, headers, body });
  }

  async function expectPdf(resp: Response, context: string) {
    assert.equal(resp.status, 200, context);
    const body: any = await resp.json();
    const pdf = Buffer.from(body.base64, 'base64');
    assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-', context);
    assert.ok(pdf.length > 1000, `${context}: PDF too small (${pdf.length} bytes)`);
  }

  before(async () => {
    const now = new Date().toISOString();
    for (const o of [OWNER, OTHER]) {
      await adminDb.collection('owner_accounts').doc(o.id).set({
        id: o.id,
        name: `בעלים ${o.id}`,
        authorizedUsers: [{ email: o.email, fullName: 'בעלים', relationship: 'בעלים' }],
        apartmentIds: [],
        createdAt: now
      });
      await adminDb.collection('authorized_users').doc(o.email).set({ email: o.email, role: 'OWNER', ownerAccountId: o.id });
    }
    await adminDb.collection('ledger').doc(PAYMENT_ID).set({
      id: PAYMENT_ID,
      ownerAccountId: OWNER.id,
      type: 'PAYMENT',
      paymentStatus: 'CONFIRMED',
      status: 'CONFIRMED',
      amountAgorot: 28000,
      method: 'BANK_TRANSFER',
      date: '2026-11-05',
      effectiveMonth: '2026-11',
      createdAt: now
    });
    tokens.admin = await getEmulatorIdToken(ADMIN_EMAIL);
    tokens.owner = await getEmulatorIdToken(OWNER.email);
    tokens.other = await getEmulatorIdToken(OTHER.email);
    server = http.createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    adminCookie = (await enrollAndVerifyAdmin(baseUrl, tokens.admin)).cookie;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('generate-for-payment checks ownership before the payload (403 for another owner)', async () => {
    for (const body of [{ paymentId: PAYMENT_ID }, { paymentId: 'no-such-payment' }, {}]) {
      const resp = await req('POST', '/api/receipts/generate-for-payment', tokens.other, { body });
      assert.equal(resp.status, 403, JSON.stringify(body));
    }
  });

  it('the owner issues a real receipt for their own confirmed payment', async () => {
    const resp = await req('POST', '/api/receipts/generate-for-payment', tokens.owner, { body: { paymentId: PAYMENT_ID } });
    const body: any = await resp.json();
    assert.equal(resp.status, 200, JSON.stringify(body));
    receiptId = body.receipt?.id;
    assert.ok(receiptId, 'receipt id returned');
  });

  it('the receipt downloads for its owner and for the admin (file and pdf)', async () => {
    await expectPdf(await req('GET', `/api/receipts/${receiptId}/file`, tokens.owner), 'owner file');
    await expectPdf(await req('GET', `/api/receipts/${receiptId}/file`, tokens.admin, { cookie: adminCookie }), 'admin file');
    const pdf = await req('GET', `/api/receipts/${receiptId}/pdf`, tokens.owner);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString('latin1'), '%PDF-');
  });

  it('another owner gets 403 for the receipt', async () => {
    assert.equal((await req('GET', `/api/receipts/${receiptId}/file`, tokens.other)).status, 403);
    assert.equal((await req('GET', `/api/receipts/${receiptId}/pdf`, tokens.other)).status, 403);
  });

  it('a missing receipt, or a receipt whose file is gone and cannot be rebuilt, is 404 (not 500)', async () => {
    for (const kind of ['file', 'pdf']) {
      const missing = await req('GET', `/api/receipts/no-such-receipt/${kind}`, tokens.admin, { cookie: adminCookie });
      assert.equal(missing.status, 404, `missing receipt ${kind}`);
    }
    await adminDb.collection('receipts').doc('rec-stub').set({
      id: 'rec-stub',
      ownerAccountId: OWNER.id,
      storagePath: 'receipts/rec-stub-missing.pdf'
    });
    for (const kind of ['file', 'pdf']) {
      const asOwner = await req('GET', `/api/receipts/rec-stub/${kind}`, tokens.owner);
      assert.equal(asOwner.status, 404, `stub receipt ${kind}`);
      assert.match((await asOwner.json()).error, /לא נמצא/);
    }
  });
});
