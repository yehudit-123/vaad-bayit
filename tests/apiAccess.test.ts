import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app';
import { adminDb } from '../server/lib/firebase';
import { ACCESS_RULES, accessLevelFor, findAccessRule, type AccessLevel } from '../server/lib/accessPolicy';
import { getEmulatorIdToken } from './helpers/emulatorAuth';
import { enrollAndVerifyAdmin, verifyForSession, type AdminTotpSession } from './helpers/adminTotpSession';

/**
 * Automated access test over EVERY route the server registers (Auth + Firestore emulators,
 * real ID tokens, no auth bypass). Admin requests need the server-side TOTP session. Fails automatically when a route is added without an explicit policy,
 * when a non-public route answers without a token, when an owner reaches an admin route,
 * when owner A can read or change owner B's data, or when a non-admin response reveals an
 * admin email.
 *
 * Set ACCESS_TABLE_OUT=<file> to also write the result table as Markdown.
 */

const ADMIN_EMAIL = 'admin@example.com'; // ADMIN_EMAILS in tests/setup/requireEmulators.ts
const OWNER_A = { id: 'acct-alpha-41c', email: 'alpha-owner@example.com' };
const OWNER_B = { id: 'acct-bravo-7f3', email: 'bravo-owner@example.com' };

const EXPECTED_PUBLIC = [
  'GET /api/health',
  'GET /api/public/verify/:token',
  'GET,POST /api/webhooks/whatsapp',
  'POST /api/jobs/dispatch-notifications',
  'POST /api/webhooks/payments/:provider', // Stage 10: provider signature verified in the handler
  'GET /api/payments/mock/checkout/:intentId', // Stage 10 fake hosted page: 404 in production
  'POST /api/payments/mock/checkout/:intentId/complete' // Stage 10 fake hosted page: 404 in production
];

// ---------- Registered routes from the real app ----------
function mountPrefix(layer: any): string {
  if (layer.regexp?.fast_slash) return '';
  return String(layer.regexp?.source || '')
    .replace(/^\^/, '')
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
    .replace(/\\\//g, '/');
}

function collectRoutes(stack: any[], prefix: string, out: { method: string; path: string }[]) {
  for (const layer of stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) {
        out.push({ method: method.toUpperCase(), path: prefix + layer.route.path });
      }
    } else if (layer.name === 'router' && layer.handle?.stack) {
      collectRoutes(layer.handle.stack, prefix + mountPrefix(layer), out);
    }
  }
}

function concretePath(routePath: string, ownerId: string, variant: 'own' | 'other'): string {
  return routePath
    .replace(':ownerAccountId', ownerId)
    .replace(':receiptId', variant === 'other' ? 'rec-bravo' : 'rec-alpha')
    .replace(':certId', 'cert-probe')
    .replace(':token', 'not-a-real-token')
    .replace(':filename', 'probe-file.jpg')
    .replace(/:id\b/, variant === 'other' ? 'call-bravo' : 'call-alpha')
    .replace(/:[A-Za-z]+/g, 'probe-id');
}

// ---------- Emulator data: two owners, one admin, data with admin attribution ----------
async function seed() {
  const now = new Date().toISOString();
  for (const o of [OWNER_A, OWNER_B]) {
    await adminDb.collection('owner_accounts').doc(o.id).set({
      id: o.id,
      name: `Owner ${o.id}`,
      authorizedUsers: [{ email: o.email, fullName: 'Owner', relationship: 'בעלים' }],
      createdAt: now
    });
    await adminDb.collection('authorized_users').doc(o.email).set({
      email: o.email,
      role: 'OWNER',
      ownerAccountId: o.id
    });
    await adminDb.collection('owner_summaries').doc(o.id).set({ ownerAccountId: o.id, updatedAt: now });
    await adminDb.collection('ledger').doc(`pay-${o.id}`).set({
      id: `pay-${o.id}`,
      ownerAccountId: o.id,
      type: 'PAYMENT',
      amountAgorot: 28000,
      effectiveMonth: '2026-01',
      date: '2026-01-05',
      createdAt: now,
      createdByAdmin: ADMIN_EMAIL
    });
  }
  await adminDb.collection('receipts').doc('rec-alpha').set({ id: 'rec-alpha', ownerAccountId: OWNER_A.id, createdAt: now });
  await adminDb.collection('receipts').doc('rec-bravo').set({ id: 'rec-bravo', ownerAccountId: OWNER_B.id, createdAt: now });
  for (const [id, owner] of [['call-alpha', OWNER_A], ['call-bravo', OWNER_B]] as const) {
    await adminDb.collection('service_calls').doc(id).set({
      id,
      description: 'נורה שרופה בלובי',
      entrance: 'א',
      location: 'לובי',
      status: 'IN_PROGRESS',
      openedByEmail: owner.email,
      openedByName: 'Owner',
      ownerAccountId: owner.id,
      meTooCount: 1,
      meTooUserIds: [owner.email],
      statusHistory: [{ status: 'IN_PROGRESS', changedBy: ADMIN_EMAIL, at: now }],
      createdAt: now,
      updatedAt: now
    });
  }
  await adminDb.collection('announcements').doc('ann-1').set({
    id: 'ann-1',
    title: 'הודעה',
    content: 'תוכן',
    createdAt: now,
    createdBy: ADMIN_EMAIL
  });
}

interface Row {
  route: string;
  level: AccessLevel;
  noToken: number;
  owner: number;
  otherOwner: number | null;
  adminNoTotp: number;
  admin: number;
  note?: string;
}

describe('API access control (every registered route, emulator tokens)', () => {
  const app = createApp();
  const routes: { method: string; path: string }[] = [];
  collectRoutes((app as any)._router.stack, '', routes);
  const apiRoutes = routes
    .filter((r) => r.path.startsWith('/api/') && r.path !== '/api/*')
    .sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));

  let server: http.Server;
  let baseUrl = '';
  const tokens: Record<'admin' | 'ownerA' | 'ownerB' | 'stranger', string> = {
    admin: '',
    ownerA: '',
    ownerB: '',
    stranger: ''
  };
  const rows: Row[] = [];
  let adminCookie = '';
  let adminSession: AdminTotpSession;

  // Owner A's own requests use owner A's account, payment and a new family-member email;
  // "other owner" requests target owner B's account, payment and owner B's email.
  function bodyFor(ownerId: string) {
    const own = ownerId === OWNER_A.id;
    return {
      ownerAccountId: ownerId,
      email: own ? 'alpha-family@example.com' : OWNER_B.email,
      fullName: 'X',
      paymentId: `pay-${ownerId}`
    };
  }

  async function call(method: string, path: string, token: string | null, ownerId: string, cookie?: string) {
    const isGet = method === 'GET';
    const query = isGet ? `?ownerAccountId=${encodeURIComponent(ownerId)}&month=2026-01` : '';
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (cookie) headers.Cookie = cookie;
    let body: string | undefined;
    if (!isGet) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(bodyFor(ownerId));
    }
    const resp = await fetch(baseUrl + path + query, { method, headers, body });
    const text = await resp.text();
    return { status: resp.status, text };
  }

  function assertNoLeak(text: string, context: string, forbidden: string[]) {
    const lower = text.toLowerCase();
    for (const f of forbidden) {
      assert.ok(!lower.includes(f.toLowerCase()), `${context}: response reveals "${f}"`);
    }
  }

  before(async () => {
    await seed();
    tokens.admin = await getEmulatorIdToken(ADMIN_EMAIL);
    tokens.ownerA = await getEmulatorIdToken(OWNER_A.email);
    tokens.ownerB = await getEmulatorIdToken(OWNER_B.email);
    tokens.stranger = await getEmulatorIdToken('stranger@example.com');
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    adminSession = await enrollAndVerifyAdmin(baseUrl, tokens.admin);
    adminCookie = adminSession.cookie;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const out = process.env.ACCESS_TABLE_OUT;
    if (out && rows.length) {
      const lines = [
        '| Route | Level | No token | Owner (own) | Other owner | Admin, no TOTP | Admin (TOTP) |',
        '|---|---|---|---|---|---|---|',
        ...rows.map(
          (r) =>
            `| \`${r.route}\` | ${r.level} | ${r.noToken} | ${r.owner} | ${r.otherOwner ?? '—'} | ${r.adminNoTotp} | ${r.admin}${r.note ? ` (${r.note})` : ''} |`
        )
      ];
      fs.writeFileSync(out, lines.join('\n') + '\n');
    }
  });

  it('every registered /api route has an explicit access rule', () => {
    assert.ok(apiRoutes.length > 100, `only ${apiRoutes.length} routes collected`);
    const missing = apiRoutes
      .filter((r) => !findAccessRule(r.method, r.path))
      .map((r) => `${r.method} ${r.path}`);
    assert.deepEqual(missing, [], 'Add these routes to ACCESS_RULES in server/lib/accessPolicy.ts');
  });

  it('the public allowlist is exactly the approved short list', () => {
    const publicRules = ACCESS_RULES.filter((r) => r.level === 'public').map(
      (r) => `${(r.methods || ['*']).join(',')} ${r.path}`
    );
    assert.deepEqual(publicRules.sort(), [...EXPECTED_PUBLIC].sort());
  });

  it('enforces no-token / owner / other-owner rules on every route', async () => {
    const failures: string[] = [];

    // Pass 1: no token, owner A (own data), owner A asking for owner B's data.
    for (const r of apiRoutes) {
      const level = accessLevelFor(r.method, r.path);
      const name = `${r.method} ${r.path}`;
      const ownPath = concretePath(r.path, OWNER_A.id, 'own');
      const otherPath = concretePath(r.path, OWNER_B.id, 'other');

      const noToken = await call(r.method, ownPath, null, OWNER_A.id);
      if (level !== 'public' && noToken.status !== 401) failures.push(`${name}: no token -> ${noToken.status} (expected 401)`);
      if (level === 'public') {
        try {
          assertNoLeak(noToken.text, `${name} (public)`, [ADMIN_EMAIL, OWNER_A.email, OWNER_B.email]);
        } catch (e: any) {
          failures.push(e.message);
        }
      }

      const owner = await call(r.method, ownPath, tokens.ownerA, OWNER_A.id);
      if ((level === 'admin' || level === 'devAdmin' || level === 'adminPreTotp') && owner.status !== 403) {
        failures.push(`${name}: owner token -> ${owner.status} (expected 403)`);
      }
      if ((level === 'member' || level === 'signedIn') && owner.status === 401) {
        failures.push(`${name}: owner token -> 401 (expected access)`);
      }
      if (level !== 'admin' && level !== 'devAdmin' && level !== 'adminPreTotp') {
        try {
          assertNoLeak(owner.text, `${name} (owner)`, [ADMIN_EMAIL, OWNER_B.email, OWNER_B.id]);
        } catch (e: any) {
          failures.push(e.message);
        }
      }

      let otherOwner: number | null = null;
      if (level === 'member') {
        const other = await call(r.method, otherPath, tokens.ownerA, OWNER_B.id);
        otherOwner = other.status;
        if (other.status >= 500) failures.push(`${name}: owner A -> owner B -> ${other.status} (server error)`);
        if (other.status !== 403) {
          // Routes that do not take an account id must still never return owner B's data.
          try {
            assertNoLeak(other.text, `${name} (owner A -> owner B)`, [ADMIN_EMAIL, OWNER_B.email, OWNER_B.id]);
          } catch (e: any) {
            failures.push(e.message);
          }
          if (other.status < 400 && r.method !== 'GET' && /owner\/|authorized-users/.test(r.path)) {
            failures.push(`${name}: owner A changed owner B's account (status ${other.status})`);
          }
        }
      }

      // The admin's Google token without the server-side TOTP session.
      const adminNoTotp = await call(r.method, ownPath, tokens.admin, OWNER_A.id);
      if (level === 'member' || level === 'admin' || level === 'devAdmin') {
        let error = '';
        try {
          error = JSON.parse(adminNoTotp.text).error;
        } catch {
          // not JSON
        }
        if (adminNoTotp.status !== 403 || error !== 'totp_required') {
          failures.push(`${name}: admin without TOTP session -> ${adminNoTotp.status} ${error} (expected 403 totp_required)`);
        }
      } else if ((level === 'signedIn' || level === 'adminPreTotp') && adminNoTotp.status === 401) {
        failures.push(`${name}: admin without TOTP session -> 401 (expected access)`);
      }

      for (const [who, status] of [['no token', noToken.status], ['owner', owner.status], ['admin without TOTP', adminNoTotp.status]] as const) {
        if (status >= 500) failures.push(`${name}: ${who} -> ${status} (server error)`);
      }

      rows.push({
        route: name,
        level,
        noToken: noToken.status,
        owner: owner.status,
        otherOwner,
        adminNoTotp: adminNoTotp.status,
        admin: 0
      });
    }

    // A signed-in user who is not registered in the building gets no member/admin access.
    for (const path of ['/api/owner/portal-data', '/api/service-calls', '/api/admin/overview']) {
      const resp = await call('GET', path, tokens.stranger, OWNER_A.id);
      if (resp.status !== 403) failures.push(`GET ${path}: unregistered user -> ${resp.status} (expected 403)`);
    }

    // A token whose email is not verified never counts as that email (not even the admin's).
    const unverified = await getEmulatorIdToken('unverified-owner@example.com', false);
    await adminDb.collection('authorized_users').doc('unverified-owner@example.com').set({
      email: 'unverified-owner@example.com',
      role: 'OWNER',
      ownerAccountId: OWNER_A.id
    });
    const unverifiedResp = await call('GET', '/api/owner/portal-data', unverified, OWNER_A.id);
    if (unverifiedResp.status !== 403) failures.push(`unverified email token -> ${unverifiedResp.status} (expected 403)`);

    // Pass 1 called POST /api/auth/logout with the admin's token, which revokes the admin's
    // sessions on the server: verify a fresh code for a new session.
    adminCookie = await verifyForSession(baseUrl, tokens.admin, adminSession);

    // Pass 2 (last, may change emulator data): the admin with a TOTP session is never refused.
    // Not called: the demo seed writers (they would rewrite the demo building) and, until the
    // end, the sign-out (it revokes the session used here).
    const isSeedWriter = (path: string) => path.startsWith('/api/admin/seed');
    const signOutRow = rows.find((r) => r.route === 'POST /api/auth/logout');
    for (const row of rows) {
      const [method, path] = row.route.split(' ');
      if (isSeedWriter(path)) {
        row.note = 'not called (writes the demo building)';
        continue;
      }
      if (row === signOutRow) continue;
      const resp = await call(method, concretePath(path, OWNER_A.id, 'own'), tokens.admin, OWNER_A.id, adminCookie);
      row.admin = resp.status;
      if (resp.status >= 500) failures.push(`${row.route}: admin token + TOTP session -> ${resp.status} (server error)`);
      if (row.level !== 'public' && (resp.status === 401 || resp.status === 403)) {
        failures.push(`${row.route}: admin token + TOTP session -> ${resp.status} (expected access)`);
      }
    }
    if (signOutRow) {
      const resp = await call('POST', '/api/auth/logout', tokens.admin, OWNER_A.id, adminCookie);
      signOutRow.admin = resp.status;
      if (resp.status !== 200) failures.push(`POST /api/auth/logout: admin -> ${resp.status} (expected 200)`);
      const after = await call('GET', '/api/admin/overview', tokens.admin, OWNER_A.id, adminCookie);
      if (after.status !== 403) failures.push(`after sign-out the old session still works (${after.status})`);
      adminCookie = await verifyForSession(baseUrl, tokens.admin, adminSession);
    }

    assert.deepEqual(failures, [], `Access-control violations:\n${failures.join('\n')}`);
  });

  it('GET /api/health is { ok: true } publicly and detailed only for the admin with TOTP', async () => {
    const pub = await fetch(`${baseUrl}/api/health`);
    assert.deepEqual(await pub.json(), { ok: true });
    const asOwner = await fetch(`${baseUrl}/api/health`, { headers: { Authorization: `Bearer ${tokens.ownerA}` } });
    assert.deepEqual(await asOwner.json(), { ok: true });
    const adminNoTotp = await fetch(`${baseUrl}/api/health`, { headers: { Authorization: `Bearer ${tokens.admin}` } });
    assert.deepEqual(await adminNoTotp.json(), { ok: true });
    const asAdmin = await fetch(`${baseUrl}/api/health`, {
      headers: { Authorization: `Bearer ${tokens.admin}`, Cookie: adminCookie }
    });
    const details = await asAdmin.json();
    assert.equal(details.ok, true);
    assert.equal(typeof details.adminSdkCanReadWrite, 'boolean');
  });

  it('POST /api/auth/resolve-role answers only for the caller, never for a body email', async () => {
    const resp = await fetch(`${baseUrl}/api/auth/resolve-role`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.ownerA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL })
    });
    const body = await resp.json();
    assert.equal(resp.status, 200);
    assert.equal(body.isAdmin, false);
    assert.equal(body.email, OWNER_A.email);
  });

  it('unknown /api paths: 401 without a token, JSON 404 for the admin', async () => {
    const anon = await fetch(`${baseUrl}/api/this-route-does-not-exist`);
    assert.equal(anon.status, 401);
    assert.match(anon.headers.get('content-type') || '', /application\/json/);
    const admin = await fetch(`${baseUrl}/api/this-route-does-not-exist`, {
      headers: { Authorization: `Bearer ${tokens.admin}`, Cookie: adminCookie }
    });
    assert.equal(admin.status, 404);
    assert.equal((await admin.json()).error, 'not_found');
  });

  it('development-only routes do not exist in production, even for the admin', async () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      for (const path of ['/api/admin/demo-data', '/api/admin/pdf-samples/receipt']) {
        const resp = await fetch(baseUrl + path, { headers: { Authorization: `Bearer ${tokens.admin}` } });
        assert.equal(resp.status, 404, path);
      }
      const seed = await fetch(`${baseUrl}/api/admin/seed/prepare`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokens.admin}` }
      });
      assert.equal(seed.status, 404);
    } finally {
      if (original === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = original;
    }
  });
});
