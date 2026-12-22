import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app';
import { adminDb } from '../server/lib/firebase';
import { getEmulatorIdToken } from './helpers/emulatorAuth';

/**
 * The owner's payment history is no longer cut at 150: 50 per page, newest month first, a cursor
 * for "טען עוד", an optional year, and totals of the whole selection on the first page.
 */
const OWNER = { id: 'acct-history-paging', email: 'history-paging@example.com' };
const OTHER = { id: 'acct-history-other', email: 'history-other@example.com' };

interface Seeded {
  id: string;
  effectiveMonth: string;
  amountAgorot: number;
  paymentStatus: string;
}

describe('owner payments history paging (emulators)', () => {
  let server: http.Server;
  let baseUrl = '';
  let token = '';
  const seeded: Seeded[] = [];

  before(async () => {
    for (const o of [OWNER, OTHER]) {
      await adminDb.collection('owner_accounts').doc(o.id).set({ id: o.id, name: o.email, apartmentIds: [] });
      await adminDb.collection('authorized_users').doc(o.email).set({ email: o.email, role: 'OWNER', ownerAccountId: o.id });
    }
    // 170 payments over 2024-2026 (more than the old 150 cap), some cancelled or expected.
    const batch = adminDb.batch();
    for (let i = 0; i < 170; i++) {
      const year = 2024 + (i % 3);
      const month = String((i % 12) + 1).padStart(2, '0');
      const status = i % 17 === 0 ? 'CANCELLED' : i % 23 === 0 ? 'EXPECTED' : 'CONFIRMED';
      const row: Seeded = { id: `hist-${String(i).padStart(3, '0')}`, effectiveMonth: `${year}-${month}`, amountAgorot: 1000 + i, paymentStatus: status };
      seeded.push(row);
      batch.set(adminDb.collection('ledger').doc(row.id), {
        ...row,
        type: 'PAYMENT',
        ownerAccountId: OWNER.id,
        apartmentId: 'apt-x',
        createdAt: '2026-01-01T00:00:00.000Z'
      });
    }
    batch.set(adminDb.collection('ledger').doc('hist-other'), {
      id: 'hist-other', type: 'PAYMENT', ownerAccountId: OTHER.id, effectiveMonth: '2026-05', amountAgorot: 5, paymentStatus: 'CONFIRMED'
    });
    batch.set(adminDb.collection('ledger').doc('hist-charge'), {
      id: 'hist-charge', type: 'MONTHLY_CHARGE', ownerAccountId: OWNER.id, effectiveMonth: '2026-05', amountAgorot: 7
    });
    await batch.commit();
    token = await getEmulatorIdToken(OWNER.email);
    server = http.createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const get = async (query: Record<string, string>) => {
    const resp = await fetch(`${baseUrl}/api/owner/payments-history?${new URLSearchParams({ ownerAccountId: OWNER.id, ...query })}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    return { status: resp.status, body: (await resp.json()) as any };
  };

  const expectedOrder = (rows: Seeded[]) =>
    [...rows].sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth) || b.id.localeCompare(a.id)).map((r) => r.id);

  it('pages of 50, newest month first, until every payment is loaded (no 150 cap)', async () => {
    const ids: string[] = [];
    let cursor = '';
    let pages = 0;
    let totals: any = null;
    do {
      const { status, body } = await get(cursor ? { cursor } : { withTotals: '1' });
      assert.equal(status, 200);
      if (!cursor) totals = body.totals;
      else assert.equal(body.totals, undefined, 'totals come with the first page only');
      assert.ok(body.payments.length <= 50);
      ids.push(...body.payments.map((p: any) => p.id));
      cursor = body.nextCursor || '';
      pages++;
    } while (cursor && pages < 10);

    assert.equal(pages, 4); // 50 + 50 + 50 + 20
    assert.deepEqual(ids, expectedOrder(seeded));
    assert.equal(new Set(ids).size, 170);
    assert.ok(!ids.includes('hist-other') && !ids.includes('hist-charge'));

    const confirmed = seeded.filter((r) => r.paymentStatus === 'CONFIRMED');
    assert.equal(totals.count, confirmed.length);
    assert.equal(totals.amountAgorot, confirmed.reduce((s, r) => s + r.amountAgorot, 0));
    assert.equal(typeof totals.receiptsIssued, 'number');
  });

  it('a year selection pages and totals only that year', async () => {
    const year = seeded.filter((r) => r.effectiveMonth.startsWith('2025'));
    const first = await get({ year: '2025', withTotals: '1' });
    assert.equal(first.body.payments.length, 50);
    const second = await get({ year: '2025', cursor: first.body.nextCursor });
    assert.equal(second.body.nextCursor, null);
    const ids = [...first.body.payments, ...second.body.payments].map((p: any) => p.id);
    assert.deepEqual(ids, expectedOrder(year));
    const confirmed = year.filter((r) => r.paymentStatus === 'CONFIRMED');
    assert.equal(first.body.totals.count, confirmed.length);
    assert.equal(first.body.totals.amountAgorot, confirmed.reduce((s, r) => s + r.amountAgorot, 0));
  });

  it("a broken cursor starts from the first page; another owner's history stays closed", async () => {
    const broken = await get({ cursor: 'not-a-cursor' });
    assert.deepEqual(broken.body.payments.map((p: any) => p.id), expectedOrder(seeded).slice(0, 50));
    const other = await fetch(`${baseUrl}/api/owner/payments-history?ownerAccountId=${OTHER.id}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(other.status, 403);
  });
});
