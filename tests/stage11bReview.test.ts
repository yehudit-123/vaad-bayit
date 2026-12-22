import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app';
import { adminDb } from '../server/lib/firebase';
import { getEmulatorIdToken } from './helpers/emulatorAuth';
import { enrollAndVerifyAdmin } from './helpers/adminTotpSession';

/**
 * Stage 11b security review, against the real app on the emulators:
 * - owner accounts and authorized emails are saved only through the server, in one transaction
 *   with the audit entry; an apartment never changes owner here; the ADMIN role is never granted;
 * - quick-grid payments and standing-order EXPECTED payments: validated, written per account
 *   together with the summaries and an audit entry;
 * - the Excel import refuses amounts that are not whole agorot;
 * - service calls: a photo must be an uploaded image of this app; another resident's apartment
 *   is never shown; an uploaded HTML "photo" is refused;
 * - an owner without a linked account gets nothing.
 * Its own ids (rv-*) and apartment numbers (971-975).
 */
const ADMIN_EMAIL = 'admin-review@example.com';
const OWNER_A = { email: 'rv-owner-a@example.com', account: 'rv-acct-a', apt: 'apt-971', num: 971 };
const OWNER_B = { email: 'rv-owner-b@example.com', account: 'rv-acct-b', apt: 'apt-972', num: 972 };
const FREE_APT = { id: 'apt-973', num: 973 };
const UNLINKED_EMAIL = 'rv-unlinked@example.com';

describe('Stage 11b: server endpoints review', () => {
  let server: http.Server;
  let baseUrl = '';
  let adminToken = '';
  let cookie = '';
  const tokens: Record<string, string> = {};

  async function call(method: string, path: string, body?: unknown, who: 'admin' | string = 'admin') {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (who === 'admin') {
      headers.Authorization = `Bearer ${adminToken}`;
      headers.Cookie = cookie;
    } else {
      headers.Authorization = `Bearer ${tokens[who]}`;
    }
    const r = await fetch(`${baseUrl}/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: (await r.json().catch(() => null)) as any };
  }

  async function auditActions(entityId: string): Promise<string[]> {
    const snap = await adminDb.collection('audit_logs').where('entityId', '==', entityId).get();
    return snap.docs.map((d) => String(d.data().action));
  }

  before(async () => {
    for (const o of [OWNER_A, OWNER_B]) {
      await adminDb.collection('owner_accounts').doc(o.account).set({
        id: o.account, name: `בעלים ${o.num}`, apartmentIds: [o.apt], phones: ['0500000001'], phoneType: 'smartphone',
        authorizedUsers: [{ email: o.email, fullName: `בעלים ${o.num}`, relationship: 'בעל/ת הדירה' }], sharedCreditBalanceAgorot: 0
      });
      await adminDb.collection('authorized_users').doc(o.email).set({ email: o.email, role: 'OWNER', ownerAccountId: o.account });
      await adminDb.collection('apartments').doc(o.apt).set({
        id: o.apt, apartmentNumber: o.num, entrance: 'א', entranceNumber: o.num, floor: 1, currentOwnerAccountId: o.account, isSplit: false
      });
      tokens[o.email] = await getEmulatorIdToken(o.email);
    }
    await adminDb.collection('apartments').doc(FREE_APT.id).set({
      id: FREE_APT.id, apartmentNumber: FREE_APT.num, entrance: 'ב', entranceNumber: FREE_APT.num, floor: 2, isSplit: false
    });
    // A registered email whose account link is missing.
    await adminDb.collection('authorized_users').doc(UNLINKED_EMAIL).set({ email: UNLINKED_EMAIL, role: 'OWNER' });
    tokens[UNLINKED_EMAIL] = await getEmulatorIdToken(UNLINKED_EMAIL);

    adminToken = await getEmulatorIdToken(ADMIN_EMAIL);
    server = http.createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    cookie = (await enrollAndVerifyAdmin(baseUrl, adminToken)).cookie;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  describe('owner accounts (server-only writes)', () => {
    it('creates an account with a free apartment, its emails and the audit entry together', async () => {
      const res = await call('POST', '/admin/owner-accounts/save', {
        name: 'משפחת סקירה', apartmentIds: [FREE_APT.id], phones: ['050-0000002'], phoneType: 'smartphone',
        authorizedUsers: [{ email: 'RV-New@Example.com', fullName: 'סקירה' }],
        sharedCreditBalanceAgorot: 99999 // ignored: never taken from the browser
      });
      assert.equal(res.status, 200, JSON.stringify(res.json));
      const id = res.json.ownerAccountId;
      const acct = (await adminDb.collection('owner_accounts').doc(id).get()).data()!;
      assert.equal(acct.sharedCreditBalanceAgorot, 0);
      assert.deepEqual(acct.apartmentIds, [FREE_APT.id]);
      assert.equal((await adminDb.collection('apartments').doc(FREE_APT.id).get()).data()!.currentOwnerAccountId, id);
      const user = (await adminDb.collection('authorized_users').doc('rv-new@example.com').get()).data()!;
      assert.equal(user.role, 'OWNER');
      assert.equal(user.ownerAccountId, id);
      assert.deepEqual(await auditActions(id), ['CREATE_OWNER_ACCOUNT']);
    });

    it("refuses to move another owner's apartment or to unlink one (ownership change wizard only)", async () => {
      const steal = await call('POST', '/admin/owner-accounts/save', {
        ownerAccountId: OWNER_A.account, name: 'בעלים 971', apartmentIds: [OWNER_A.apt, OWNER_B.apt], phones: ['0500000001'], phoneType: 'smartphone'
      });
      assert.equal(steal.status, 409);
      assert.match(steal.json.error, /העברת בעלות/);
      const unlink = await call('POST', '/admin/owner-accounts/save', {
        ownerAccountId: OWNER_A.account, name: 'בעלים 971', apartmentIds: [], phones: ['0500000001'], phoneType: 'smartphone'
      });
      assert.equal(unlink.status, 409);
      assert.equal((await adminDb.collection('apartments').doc(OWNER_B.apt).get()).data()!.currentOwnerAccountId, OWNER_B.account);
    });

    it("refuses an email that belongs to another account", async () => {
      const res = await call('POST', '/admin/owner-accounts/save', {
        ownerAccountId: OWNER_A.account, name: 'בעלים 971', apartmentIds: [OWNER_A.apt], phones: ['0500000001'], phoneType: 'smartphone',
        authorizedUsers: [{ email: OWNER_A.email }, { email: OWNER_B.email }]
      });
      assert.equal(res.status, 409);
      assert.equal((await adminDb.collection('authorized_users').doc(OWNER_B.email).get()).data()!.ownerAccountId, OWNER_B.account);
    });

    it('manage-authorized-email never grants the ADMIN role and keeps the account list in step', async () => {
      const res = await call('POST', '/admin/manage-authorized-email', {
        action: 'ADD', email: 'rv-spouse@example.com', ownerAccountId: OWNER_A.account, role: 'ADMIN'
      });
      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal((await adminDb.collection('authorized_users').doc('rv-spouse@example.com').get()).data()!.role, 'OWNER');
      const users = (await adminDb.collection('owner_accounts').doc(OWNER_A.account).get()).data()!.authorizedUsers;
      assert.ok(users.some((u: any) => u.email === 'rv-spouse@example.com'));
      const takeover = await call('POST', '/admin/manage-authorized-email', { action: 'REMOVE', email: OWNER_B.email, ownerAccountId: OWNER_A.account });
      assert.equal(takeover.status, 409);
      const bad = await call('POST', '/admin/manage-authorized-email', { action: 'ADD', email: 'not-an-email', ownerAccountId: OWNER_A.account });
      assert.equal(bad.status, 400);
    });
  });

  describe('money operations: validation, one transaction per account with summaries and audit', () => {
    it('quick-grid payments are refused when a month, an amount or an apartment is wrong', async () => {
      const month = { ownerAccountId: OWNER_A.account, apartmentId: OWNER_A.apt, amountAgorot: 14000 };
      assert.equal((await call('POST', '/ledger/batch-payments', { payments: [{ ...month, effectiveMonth: '2026-13' }] })).status, 400);
      assert.equal((await call('POST', '/ledger/batch-payments', { payments: [{ ...month, effectiveMonth: '2026-11', amountAgorot: 140.5 }] })).status, 400);
      const foreign = await call('POST', '/ledger/batch-payments', { payments: [{ ...month, apartmentId: OWNER_B.apt, effectiveMonth: '2026-11' }] });
      assert.equal(foreign.status, 409);
      const ledger = await adminDb.collection('ledger').where('ownerAccountId', '==', OWNER_A.account).get();
      assert.equal(ledger.size, 0, 'nothing was written');
    });

    it('quick-grid payments write ledger, summary and audit for each account', async () => {
      const res = await call('POST', '/ledger/batch-payments', {
        payments: [
          { ownerAccountId: OWNER_A.account, apartmentId: OWNER_A.apt, amountAgorot: 14000, effectiveMonth: '2026-11' },
          { ownerAccountId: OWNER_B.account, apartmentId: OWNER_B.apt, amountAgorot: 28000, effectiveMonth: '2026-11' }
        ]
      });
      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.count, 2);
      for (const [o, amount] of [[OWNER_A, 14000], [OWNER_B, 28000]] as const) {
        const ledger = await adminDb.collection('ledger').where('ownerAccountId', '==', o.account).where('type', '==', 'PAYMENT').get();
        assert.equal(ledger.size, 1);
        assert.equal(ledger.docs[0].data().amountAgorot, amount);
        const summary = await adminDb.collection('owner_summaries').doc(o.account).get();
        assert.ok(summary.exists, 'owner summary written in the same transaction');
        assert.ok((await auditActions(o.account)).includes('BATCH_PAYMENTS_RECORDED'));
      }
    });

    it('EXPECTED standing-order payments: one per account and month, with summary and audit', async () => {
      const so = await call('POST', '/ledger/standing-orders/configure', { ownerAccountId: OWNER_B.account, amountAgorot: 14000, dayOfMonth: 10, active: true });
      assert.equal(so.status, 200, JSON.stringify(so.json));
      assert.ok((await auditActions(OWNER_B.account)).includes('CONFIGURE_STANDING_ORDER'));
      assert.equal((await call('POST', '/ledger/standing-orders/configure', { ownerAccountId: OWNER_B.account, amountAgorot: 1.5, dayOfMonth: 10, active: true })).status, 400);
      assert.equal((await call('POST', '/ledger/standing-orders/generate-expected', { month: 'next' })).status, 400);

      const first = await call('POST', '/ledger/standing-orders/generate-expected', { month: '2026-12' });
      assert.equal(first.status, 200, JSON.stringify(first.json));
      const id = `so-expected-${OWNER_B.account}-2026-12`;
      const entry = await adminDb.collection('ledger').doc(id).get();
      assert.equal(entry.data()!.paymentStatus, 'EXPECTED');
      assert.deepEqual(await auditActions(id), ['GENERATE_EXPECTED_PAYMENT']);
      const again = await call('POST', '/ledger/standing-orders/generate-expected', { month: '2026-12' });
      assert.equal(again.status, 200);
      assert.deepEqual(await auditActions(id), ['GENERATE_EXPECTED_PAYMENT'], 'idempotent: no second entry');
    });

    it('the Excel import refuses amounts that are not whole agorot, before writing anything', async () => {
      const res = await call('POST', '/ledger/batch-import', {
        validatedData: {
          paymentsHistory: [{ apartmentNumber: 971, effectiveMonth: '2026-02', amountAgorot: 14000.5, paymentDate: '2026-02-03', paymentMethod: 'BANK_TRANSFER', reference: 'x', notes: '' }]
        }
      });
      assert.equal(res.status, 400);
      assert.match(res.json.error, /היסטוריית תשלומים/);
      assert.equal((await adminDb.collection('ledger').where('effectiveMonth', '==', '2026-02').where('apartmentId', '==', 'apt-971').get()).size, 0);
    });
  });

  describe('owners and service calls', () => {
    it('an owner without a linked account gets nothing', async () => {
      const res = await call('GET', '/owner/portal-data', undefined, UNLINKED_EMAIL);
      assert.equal(res.status, 403);
      assert.equal((await call('GET', '/receipts', undefined, UNLINKED_EMAIL)).status, 403);
    });

    it("a service call takes only this app's photo URLs, and only the owner's own apartment", async () => {
      const base = { description: 'נורה שרופה בלובי', entrance: 'א', location: 'לובי' };
      const evil = await call('POST', '/service-calls', { ...base, photoUrl: 'https://evil.example/x.jpg' }, OWNER_A.email);
      assert.equal(evil.status, 400);
      const nonString = await call('POST', '/service-calls', { ...base, description: { $gt: '' } }, OWNER_A.email);
      assert.equal(nonString.status, 400);
      const ok = await call('POST', '/service-calls', { ...base, apartmentNumber: OWNER_B.num }, OWNER_A.email);
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.call.apartmentNumber, null, "another owner's apartment is dropped");

      const mine = await call('POST', '/service-calls', { ...base, apartmentNumber: OWNER_A.num }, OWNER_A.email);
      await adminDb.collection('service_calls').doc(mine.json.call.id).set({
        internalNotes: 'הערה פנימית: הספק יקר',
        statusHistory: [{ status: 'IN_PROGRESS', previousStatus: 'NEW', changedAt: '2026-11-15T10:00:00.000Z', changedBy: ADMIN_EMAIL, notes: 'הערה פנימית: הספק יקר' }]
      }, { merge: true });
      for (const who of [OWNER_A.email, OWNER_B.email]) {
        const list = await call('GET', '/service-calls', undefined, who);
        const portal = await call('GET', '/owner/portal-data', undefined, who);
        for (const body of [list.json, portal.json]) {
          assert.ok(!JSON.stringify(body).includes('הערה פנימית'), `internal notes reached ${who}`);
          assert.ok(!JSON.stringify(body).includes(ADMIN_EMAIL), `admin email reached ${who}`);
        }
      }
      const seenByB = await call('GET', '/service-calls', undefined, OWNER_B.email);
      const call_ = seenByB.json.serviceCalls.find((c: any) => c.id === mine.json.call.id);
      assert.equal(call_.apartmentNumber, null);
      assert.equal(call_.apartmentLabel, undefined);
      assert.equal(call_.openedByEmail, '');
    });

    it('an uploaded "photo" that is not an image is refused', async () => {
      const fd = new FormData();
      fd.append('photo', new Blob(['<html><script>alert(document.cookie)</script></html>'], { type: 'image/jpeg' }), 'x.jpg');
      const r = await fetch(`${baseUrl}/api/uploads/service-call-photo`, { method: 'POST', headers: { Authorization: `Bearer ${tokens[OWNER_A.email]}` }, body: fd });
      assert.equal(r.status, 400);
      const body: any = await r.json();
      assert.match(body.error, /תמונה/);
    });
  });
});
