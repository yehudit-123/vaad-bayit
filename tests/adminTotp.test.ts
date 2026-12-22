import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app';
import { getAuth } from 'firebase-admin/auth';
import { adminApp, adminDb } from '../server/lib/firebase';
import { REAUTH_WINDOW_MS, encodeAdminSession } from '../server/lib/adminSession';
import { resetAllRateLimits } from '../server/lib/rateLimit';
import { getEmulatorIdToken } from './helpers/emulatorAuth';
import {
  enrollAndVerifyAdmin,
  nextTotpCode,
  recoveryCodesOf,
  sessionCookieFrom,
  verifyForSession,
  type AdminTotpSession
} from './helpers/adminTotpSession';

/**
 * Server-side admin second factor (SPEC A8) on the emulators. There is no bypass in any mode:
 * - admin routes need the Google token AND the TOTP session issued by /api/auth/verify-totp;
 * - a never-enrolled admin gets an enrollment (QR code, manual key, one-time recovery codes stored
 *   only as hashes); an enrolled admin cannot re-enroll from the app;
 * - each code works once; wrong codes lock the factor; recovery codes work once;
 * - the session is bound to the admin's uid, signed, expires, and sign-out revokes it on the server;
 * - sensitive actions need a TOTP re-authentication within the last 5 minutes (or a code).
 */
const ADMIN_EMAIL = 'admin-totp@example.com';
const SECOND_ADMIN_EMAIL = 'second-admin@example.com'; // admin via authorized_users role ADMIN

const SENSITIVE: { method: string; path: string; body: Record<string, any> }[] = [
  { method: 'POST', path: '/api/ledger/set-rate', body: { effectiveMonth: '2031-01', amountAgorot: 15000, reason: 'test' } },
  { method: 'POST', path: '/api/ledger/cancel-payment', body: { paymentEntryId: 'no-such-payment', reason: 'test' } },
  {
    method: 'POST',
    path: '/api/admin/notifications/debtor-publish/approve',
    body: { ownerAccountId: 'no-such-account', confirmed: true }
  },
  { method: 'DELETE', path: '/api/bank/rules/no-such-rule', body: {} },
  { method: 'POST', path: '/api/admin/apartments/no-such-apartment/cancel-split', body: { reason: 'test' } },
  {
    method: 'POST',
    path: '/api/admin/apartments/no-such-apartment/occupancy',
    body: { unitId: 'unit-1', newStatus: 'EMPTY', effectiveMonth: '2026-01', reason: 'retroactive test' }
  }
];

describe('admin TOTP: enrollment, session and re-authentication (server-side)', () => {
  let server: http.Server;
  let baseUrl = '';
  let token = '';
  let secondAdminToken = '';
  let uid = '';
  let session: AdminTotpSession;

  function req(method: string, path: string, opts: { cookie?: string; token?: string; body?: any } = {}) {
    const headers: Record<string, string> = { Authorization: `Bearer ${opts.token ?? token}` };
    if (opts.cookie) headers.Cookie = opts.cookie;
    let body: string | undefined;
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body ?? {});
    }
    return fetch(baseUrl + path, { method, headers, body });
  }

  const secretDoc = async () => (await adminDb.collection('admin_secrets').doc(uid).get()).data() as any;

  before(async () => {
    token = await getEmulatorIdToken(ADMIN_EMAIL);
    uid = (await getAuth(adminApp).getUserByEmail(ADMIN_EMAIL)).uid;
    await adminDb.collection('authorized_users').doc(SECOND_ADMIN_EMAIL).set({ email: SECOND_ADMIN_EMAIL, role: 'ADMIN' });
    secondAdminToken = await getEmulatorIdToken(SECOND_ADMIN_EMAIL);
    server = http.createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  // Every attempt below is legitimate test traffic: start each test with fresh in-memory limits.
  beforeEach(() => resetAllRateLimits());

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('before TOTP: admin routes and the owner preview are refused, sign-in routes are open', async () => {
    for (const path of ['/api/admin/overview', '/api/owner/portal-data', '/api/ledger/notification-queue']) {
      const resp = await req('GET', path);
      assert.equal(resp.status, 403, path);
      assert.equal((await resp.json()).error, 'totp_required', path);
    }
    assert.equal((await req('POST', '/api/auth/bootstrap-admin')).status, 200);
    const status = await (await req('POST', '/api/auth/admin-status')).json();
    assert.equal(status.totpEnabled, false);
    // There is no reset in the app (recovery is the local script only).
    assert.equal((await req('POST', '/api/auth/reset-totp')).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/auth/config`)).status, 401);
  });

  it('a never-enrolled admin gets an enrollment: QR code, manual key and one-time recovery codes stored only as hashes', async () => {
    const resp = await req('POST', '/api/auth/enroll-totp');
    assert.equal(resp.status, 200);
    assert.match(resp.headers.get('cache-control') || '', /no-store/);
    const body: any = await resp.json();
    assert.match(body.qrDataUrl, /^data:image\/png;base64,/);
    assert.match(body.manualKey, /^[A-Z2-7]{32}$/);
    assert.match(body.uri, /^otpauth:\/\/totp\//);
    assert.equal(body.recoveryCodes.length, 8);
    for (const c of body.recoveryCodes) assert.match(c, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);

    const stored = await secretDoc();
    assert.equal(stored.enrolled, false);
    assert.ok(!JSON.stringify(stored).includes(body.manualKey), 'the secret is stored encrypted');
    for (const code of body.recoveryCodes) assert.ok(!JSON.stringify(stored).includes(code), 'recovery codes are not stored');
    assert.equal(stored.recoveryCodeHashes.length, 8);
    for (const h of stored.recoveryCodeHashes) assert.match(h, /^h1:[0-9a-f]{64}$/);

    // A recovery code cannot complete (or skip) an enrollment.
    const early = await req('POST', '/api/auth/verify-totp', { body: { token: body.recoveryCodes[0] } });
    assert.equal((await early.json()).valid, false);
    assert.equal((await secretDoc()).enrolled, false);
  });

  it('a wrong code issues no session; a valid code completes the enrollment and opens admin routes', async () => {
    session = await enrollAndVerifyAdmin(baseUrl, token); // a new enrollment replaces the unfinished one
    const wrong = await req('POST', '/api/auth/verify-totp', { body: { token: '000000' } });
    const wrongBody = await wrong.json();
    assert.equal(wrongBody.valid, false);
    assert.match(wrongBody.error, /[א-ת]/);
    assert.equal(sessionCookieFrom(wrong), null);

    assert.match(session.cookie, /^vaad_admin_session=/);
    assert.equal((await req('GET', '/api/admin/overview', { cookie: session.cookie })).status, 200);
    assert.notEqual((await req('GET', '/api/owner/portal-data', { cookie: session.cookie })).status, 403);
    assert.equal((await (await req('POST', '/api/auth/admin-status')).json()).totpEnabled, true);
    const audit = await adminDb.collection('audit_logs').where('action', '==', 'ENROLL_ADMIN_TOTP').where('adminUid', '==', uid).get();
    assert.equal(audit.size, 1);
  });

  it('the session cookie is HttpOnly, SameSite=Strict and scoped to /api', async () => {
    const resp = await req('POST', '/api/auth/verify-totp', { body: { token: await nextTotpCode(session) } });
    const header = resp.headers.get('set-cookie') || '';
    assert.match(header, /HttpOnly/);
    assert.match(header, /SameSite=Strict/);
    assert.match(header, /Path=\/api/);
  });

  it('an enrolled admin cannot re-enroll from the app, not even with a session; there is no reset route', async () => {
    for (const cookie of [undefined, session.cookie]) {
      const resp = await req('POST', '/api/auth/enroll-totp', { cookie });
      assert.equal(resp.status, 409);
      assert.match((await resp.json()).error, /[א-ת]/);
    }
    assert.equal((await req('POST', '/api/auth/reset-totp', { cookie: session.cookie })).status, 404);
  });

  it('each TOTP code works once', async () => {
    const code = await nextTotpCode(session);
    const first = await req('POST', '/api/auth/verify-totp', { body: { token: code } });
    assert.equal((await first.json()).valid, true);
    const replay = await req('POST', '/api/auth/verify-totp', { body: { token: code } });
    const replayBody = await replay.json();
    assert.equal(replayBody.valid, false);
    assert.match(replayBody.error, /כבר נוצל/);
    assert.equal(sessionCookieFrom(replay), null);
  });

  it('a session is bound to its admin, cannot be forged, and expires', async () => {
    const other = await req('GET', '/api/admin/overview', { token: secondAdminToken, cookie: session.cookie });
    assert.equal(other.status, 403);
    const tampered = session.cookie.slice(0, -2) + (session.cookie.endsWith('AA') ? 'BB' : 'AA');
    assert.equal((await req('GET', '/api/admin/overview', { cookie: tampered })).status, 403);

    const sv = (await secretDoc()).sessionVersion;
    const past = Date.now() - 60_000;
    const expired = `vaad_admin_session=${encodeURIComponent(
      encodeAdminSession({ uid, iat: past - 3_600_000, exp: past, reauthAt: past - 3_600_000, sv })
    )}`;
    const expiredResp = await req('GET', '/api/admin/overview', { cookie: expired });
    assert.equal(expiredResp.status, 403);
    assert.equal((await expiredResp.json()).error, 'totp_required');
    // Control: the same construction with a future expiry is accepted (so 403 above is the expiry).
    const valid = `vaad_admin_session=${encodeURIComponent(
      encodeAdminSession({ uid, iat: past, exp: Date.now() + 60_000, reauthAt: past, sv })
    )}`;
    assert.equal((await req('GET', '/api/admin/overview', { cookie: valid })).status, 200);
    // A signed session with an old session version is refused.
    const oldVersion = `vaad_admin_session=${encodeURIComponent(
      encodeAdminSession({ uid, iat: past, exp: Date.now() + 60_000, reauthAt: past, sv: 'old-version' })
    )}`;
    assert.equal((await req('GET', '/api/admin/overview', { cookie: oldVersion })).status, 403);
  });

  it('sign-out revokes the session on the server, not only in the browser', async () => {
    const copied = session.cookie;
    assert.equal((await req('GET', '/api/admin/overview', { cookie: copied })).status, 200);
    // A reload keeps a valid session: bootstrap reports it, so the browser skips the code prompt.
    assert.equal((await (await req('POST', '/api/auth/bootstrap-admin', { cookie: copied })).json()).sessionActive, true);
    assert.equal((await (await req('POST', '/api/auth/bootstrap-admin')).json()).sessionActive, false);
    const resp = await req('POST', '/api/auth/logout', { cookie: copied });
    assert.equal(resp.status, 200);
    assert.match(resp.headers.get('set-cookie') || '', /vaad_admin_session=;.*Max-Age=0/);
    const reused = await req('GET', '/api/admin/overview', { cookie: copied });
    assert.equal(reused.status, 403);
    assert.equal((await reused.json()).error, 'totp_required');
    assert.equal((await (await req('POST', '/api/auth/bootstrap-admin', { cookie: copied })).json()).sessionActive, false);
    // Signing in again works.
    await verifyForSession(baseUrl, token, session);
    assert.equal((await req('GET', '/api/admin/overview', { cookie: session.cookie })).status, 200);
  });

  it('a recovery code signs in once and is written to the audit log', async () => {
    const code = recoveryCodesOf(session)[0];
    const first = await req('POST', '/api/auth/verify-totp', { body: { token: code.toLowerCase() } });
    const firstBody = await first.json();
    assert.equal(firstBody.valid, true);
    assert.equal(firstBody.remainingCodesCount, 7);
    assert.ok(sessionCookieFrom(first));
    const again = await req('POST', '/api/auth/verify-totp', { body: { token: code } });
    assert.equal((await again.json()).valid, false);
    const audit = await adminDb.collection('audit_logs').where('action', '==', 'USE_ADMIN_RECOVERY_CODE').where('adminUid', '==', uid).get();
    assert.equal(audit.size, 1);
  });

  it('5 wrong codes in a row lock the second factor (stored on the server) with a Hebrew 429', async () => {
    let last: Response | null = null;
    for (let i = 0; i < 5; i++) last = await req('POST', '/api/auth/verify-totp', { body: { token: '000000' } });
    assert.equal(last!.status, 429);
    const body = await last!.json();
    assert.match(body.error, /יותר מדי ניסיונות שגויים/);
    assert.ok(Number(last!.headers.get('retry-after')) > 0);
    assert.ok((await secretDoc()).lockedUntil > Date.now(), 'the lock is stored in Firestore');
    // The right code is refused while locked; so is re-authentication with a code.
    const right = await req('POST', '/api/auth/verify-totp', { body: { token: await nextTotpCode(session) } });
    assert.equal(right.status, 429);
    // Unlock for the next tests.
    await adminDb.collection('admin_secrets').doc(uid).set({ lockedUntil: 0, failedAttempts: 0 }, { merge: true });
  });

  it('too many attempts from one admin get a Hebrew 429 before any check (in-memory limit)', async () => {
    let last: Response | null = null;
    for (let i = 0; i < 16; i++) {
      last = await req('POST', '/api/auth/verify-totp', { body: { token: 'ZZZZZ-ZZZZZ' } });
      if (last.status === 429) break;
    }
    assert.equal(last!.status, 429);
    assert.match((await last!.json()).error, /[א-ת]/);
    await adminDb.collection('admin_secrets').doc(uid).set({ lockedUntil: 0, failedAttempts: 0 }, { merge: true });
  });

  it('sensitive actions pass right after TOTP and are refused once re-auth is older than 5 minutes', async () => {
    const cookie = await verifyForSession(baseUrl, token, session);
    for (const action of SENSITIVE) {
      const resp = await req(action.method, action.path, { cookie, body: action.body });
      const body = await resp.json();
      assert.notEqual(body.error, 'reauth_required', `${action.path} right after TOTP`);
      assert.notEqual(resp.status, 401, action.path);
    }

    // A correctly signed, current session whose last TOTP verification is 6 minutes old.
    const sv = (await secretDoc()).sessionVersion;
    const now = Date.now();
    const stale = `vaad_admin_session=${encodeURIComponent(
      encodeAdminSession({ uid, iat: now - 3_600_000, exp: now + 3_600_000, reauthAt: now - REAUTH_WINDOW_MS - 60_000, sv })
    )}`;
    assert.equal((await req('GET', '/api/admin/overview', { cookie: stale })).status, 200, 'the session itself is valid');
    for (const action of SENSITIVE) {
      const resp = await req(action.method, action.path, { cookie: stale, body: action.body });
      assert.equal(resp.status, 403, `${action.path} with stale re-auth`);
      assert.equal((await resp.json()).error, 'reauth_required', action.path);
    }
    // A wrong code sent with the request is refused; a valid one re-authenticates it.
    const badCode = await req('POST', '/api/ledger/set-rate', { cookie: stale, body: { ...SENSITIVE[0].body, totpCode: '000000' } });
    assert.equal(badCode.status, 403);
    assert.equal((await badCode.json()).error, 'invalid_totp');
    const withCode = await req('DELETE', '/api/bank/rules/no-such-rule', { cookie: stale, body: { totpCode: await nextTotpCode(session) } });
    assert.notEqual(withCode.status, 403);
    assert.ok(sessionCookieFrom(withCode), 'the re-authenticated session is refreshed');
  });
});
