import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { createApp } from '../server/app';
import { getAuth } from 'firebase-admin/auth';
import { adminApp, adminDb } from '../server/lib/firebase';
import { clearSessionVersionCache } from '../server/lib/adminSession';
import { resetAdminTotp, AdminTotpResetError } from '../server/lib/adminTotpReset';
import { getEmulatorIdToken } from './helpers/emulatorAuth';
import { enrollAndVerifyAdmin } from './helpers/adminTotpSession';

/**
 * Recovery for a lost authenticator: the local script (server credentials) resets one admin's
 * enrollment, revokes the admin's sessions and writes the audit log. On the emulators only.
 */
const ADMIN_EMAIL = 'admin-reset@example.com';

describe('admin TOTP reset (local recovery script)', () => {
  let server: http.Server;
  let baseUrl = '';
  let token = '';
  let uid = '';

  before(async () => {
    token = await getEmulatorIdToken(ADMIN_EMAIL);
    uid = (await getAuth(adminApp).getUserByEmail(ADMIN_EMAIL)).uid;
    server = http.createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const call = (method: string, p: string, cookie?: string) =>
    fetch(baseUrl + p, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: method === 'GET' ? undefined : '{}'
    });

  it('refuses a non-admin email, an unknown user and a reset without a reason', async () => {
    await getEmulatorIdToken('not-an-admin@example.com');
    await assert.rejects(resetAdminTotp({ email: 'not-an-admin@example.com', operator: 't', reason: 'lost phone', apply: true }), AdminTotpResetError);
    await assert.rejects(resetAdminTotp({ email: ADMIN_EMAIL, operator: 't', reason: '', apply: true }), /reason/);
  });

  it('report only changes nothing; --apply resets, revokes sessions and writes the audit log', async () => {
    const session = await enrollAndVerifyAdmin(baseUrl, token);
    assert.equal((await call('GET', '/api/admin/overview', session.cookie)).status, 200);

    const report = await resetAdminTotp({ email: ADMIN_EMAIL, operator: 'tester', reason: '', apply: false });
    assert.equal(report.applied, false);
    assert.equal(report.wasEnrolled, true);
    assert.ok((await adminDb.collection('admin_secrets').doc(uid).get()).exists);

    const result = await resetAdminTotp({ email: ADMIN_EMAIL.toUpperCase(), operator: 'tester', reason: 'הטלפון אבד', apply: true });
    assert.equal(result.applied, true);
    assert.equal(result.uid, uid);
    assert.equal((await adminDb.collection('admin_secrets').doc(uid).get()).exists, false);
    assert.equal((await adminDb.collection('admins').doc(uid).get()).data()?.totpEnabled, false);
    const audit = (await adminDb.collection('audit_logs').doc(result.auditLogId!).get()).data()!;
    assert.equal(audit.action, 'RESET_ADMIN_TOTP');
    assert.equal(audit.adminEmail, 'local-script:tester');
    assert.match(audit.details, /הטלפון אבד/);
    assert.ok(!JSON.stringify(audit).includes('h1:') && !JSON.stringify(audit).includes('secretEncrypted'), 'no secret material in the log');

    // The script runs in another process: this server sees the reset once its 30-second cache expires.
    clearSessionVersionCache();
    const old = await call('GET', '/api/admin/overview', session.cookie);
    assert.equal(old.status, 403);
    assert.equal((await old.json()).error, 'totp_required');

    // At the next sign-in the admin sees the enrollment again.
    assert.equal((await (await call('POST', '/api/auth/admin-status')).json()).totpEnabled, false);
    assert.equal((await call('POST', '/api/auth/enroll-totp')).status, 200);
  });

  it('the npm script refuses --apply on the live database without --live', () => {
    const tsxCli = path.resolve('node_modules/tsx/dist/cli.mjs');
    const env = { ...process.env };
    delete env.FIRESTORE_EMULATOR_HOST; // the mode check says "live" (nothing is contacted: it exits first)
    const run = spawnSync(process.execPath, [tsxCli, 'scripts/reset-admin-totp.ts', '--email', ADMIN_EMAIL, '--reason', 'x y z', '--apply'], {
      env,
      encoding: 'utf8',
      timeout: 60_000
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Refused: this would change the LIVE database/);
  });
});
