import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app';
import { adminDb } from '../server/lib/firebase';
import { DEFAULT_OPENING_BALANCE_DATE } from '../server/lib/monthlyAggregates';
import { HISTORY_START_DATE } from '../src/domain/historyStart';
import { getEmulatorIdToken } from './helpers/emulatorAuth';
import { enrollAndVerifyAdmin } from './helpers/adminTotpSession';

/**
 * History start (SPEC A3) on the emulators: the import endpoint does not trust the browser
 * validation and refuses data dated before the history start without writing anything.
 */
const ADMIN_EMAIL = 'admin-history@example.com';

describe('History start (emulators)', () => {
  let server: http.Server;
  let baseUrl = '';
  let token = '';
  let cookie = '';

  before(async () => {
    token = await getEmulatorIdToken(ADMIN_EMAIL);
    server = http.createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    cookie = (await enrollAndVerifyAdmin(baseUrl, token)).cookie;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('the opening bank balance defaults to the history start date', () => {
    assert.equal(DEFAULT_OPENING_BALANCE_DATE, HISTORY_START_DATE);
    assert.equal(HISTORY_START_DATE, '2026-01-01');
  });

  it('the import endpoint rejects data before the history start and writes nothing', async () => {
    const validatedData = {
      ratesHistory: [{ effectiveMonth: '2021-11', amountAgorot: 13000, reason: 'מוקדם מדי' }],
      ownershipPeriods: [],
      paymentsHistory: [],
      specialCharges: [],
      splitOccupancy: [],
      ownerAccounts: []
    };
    const resp = await fetch(`${baseUrl}/api/ledger/batch-import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ validatedData })
    });
    const json: any = await resp.json();
    assert.equal(resp.status, 400, JSON.stringify(json));
    assert.match(json.error, /"2021-11" קודם לתחילת היסטוריית המערכת \(ינואר 2026\)/);
    assert.equal((await adminDb.collection('rates').doc('rate-2021-11').get()).exists, false);
  });
});
