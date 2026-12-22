import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app';
import { adminDb } from '../server/lib/firebase';
import { clientIp, resetAllRateLimits } from '../server/lib/rateLimit';
import { getEmulatorIdToken } from './helpers/emulatorAuth';

/**
 * Rate limits (SPEC A12) on the emulators: sign-in, the public verify page, card payment webhooks
 * and owner document issuing answer 429 with a plain Hebrew message and Retry-After once the
 * limit is reached. (TOTP and recovery-code limits: tests/adminTotp.test.ts.)
 */
const OWNER = { id: 'acct-ratelimit-1', email: 'ratelimit-owner@example.com' };
const OWNER_2 = { id: 'acct-ratelimit-2', email: 'ratelimit-owner2@example.com' };

describe('rate limits', () => {
  let server: http.Server;
  let baseUrl = '';
  let ownerToken = '';
  let secondToken = '';

  before(async () => {
    await adminDb.collection('owner_accounts').doc(OWNER.id).set({ id: OWNER.id, name: 'Owner', apartmentIds: [] });
    await adminDb.collection('authorized_users').doc(OWNER.email).set({ email: OWNER.email, role: 'OWNER', ownerAccountId: OWNER.id });
    ownerToken = await getEmulatorIdToken(OWNER.email);
    await adminDb.collection('owner_accounts').doc(OWNER_2.id).set({ id: OWNER_2.id, name: 'Owner 2', apartmentIds: [] });
    await adminDb.collection('authorized_users').doc(OWNER_2.email).set({ email: OWNER_2.email, role: 'OWNER', ownerAccountId: OWNER_2.id });
    secondToken = await getEmulatorIdToken(OWNER_2.email);
    server = http.createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(() => resetAllRateLimits());

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function hitUntil429(times: number, send: () => Promise<Response>): Promise<{ count: number; last: Response }> {
    let last: Response | null = null;
    for (let i = 1; i <= times; i++) {
      last = await send();
      if (last.status === 429) return { count: i, last };
    }
    return { count: times, last: last! };
  }

  async function assertHebrew429(resp: Response, pattern: RegExp) {
    assert.equal(resp.status, 429);
    assert.ok(Number(resp.headers.get('retry-after')) >= 1);
    const body: any = await resp.json();
    assert.match(body.error, pattern);
    assert.equal(body.code, 'rate_limited');
  }

  it('sign-in (role resolution): 60 per 10 minutes per user, 300 per IP', async () => {
    const { count, last } = await hitUntil429(70, () =>
      fetch(`${baseUrl}/api/auth/resolve-role`, { method: 'POST', headers: { Authorization: `Bearer ${ownerToken}` } })
    );
    assert.equal(count, 61);
    await assertHebrew429(last, /יותר מדי ניסיונות כניסה/);
    // Another user on the same connection is not blocked by the first one.
    const other = await fetch(`${baseUrl}/api/auth/resolve-role`, { method: 'POST', headers: { Authorization: `Bearer ${secondToken}` } });
    assert.equal(other.status, 200);
  });

  it('the public document verification page: 30 per minute per IP', async () => {
    const { count, last } = await hitUntil429(40, () => fetch(`${baseUrl}/api/public/verify/not-a-token`));
    assert.equal(count, 31);
    await assertHebrew429(last, /אימות מסמך/);
  });

  it('card payment webhooks: 60 per minute per IP (before the signature check)', async () => {
    const { count, last } = await hitUntil429(70, () =>
      fetch(`${baseUrl}/api/webhooks/payments/mock`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    );
    assert.equal(count, 61);
    await assertHebrew429(last, /[א-ת]/);
  });

  it('owner document issuing: 10 per 10 minutes per owner', async () => {
    const { count, last } = await hitUntil429(15, () =>
      fetch(`${baseUrl}/api/owner/debt-documents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ apartmentId: '' })
      })
    );
    assert.equal(count, 11);
    await assertHebrew429(last, /הפקתם מסמכים רבים/);
  });

  it('the client address cannot be spoofed with X-Forwarded-For in production', () => {
    const fake = (xff: string) => ({ headers: { 'x-forwarded-for': xff }, socket: { remoteAddress: '10.0.0.9' } }) as any;
    const saved = { env: process.env.NODE_ENV, hops: process.env.TRUSTED_PROXY_HOPS };
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.TRUSTED_PROXY_HOPS;
      assert.equal(clientIp(fake('6.6.6.6, 1.2.3.4')), '1.2.3.4'); // the entry the Google front end appended
      process.env.TRUSTED_PROXY_HOPS = '2';
      assert.equal(clientIp(fake('6.6.6.6, 1.2.3.4, 35.1.1.1')), '1.2.3.4');
      process.env.NODE_ENV = 'development';
      assert.equal(clientIp(fake('6.6.6.6')), '10.0.0.9'); // outside production the header is ignored
    } finally {
      if (saved.env === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = saved.env;
      if (saved.hops === undefined) delete process.env.TRUSTED_PROXY_HOPS;
      else process.env.TRUSTED_PROXY_HOPS = saved.hops;
    }
  });
});
