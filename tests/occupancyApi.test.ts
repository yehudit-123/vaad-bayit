import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rebuildAllSummaries } from '../server/lib/summaryService';
import { adminDb } from '../server/lib/firebase';
import adminApartmentsRouter from '../server/routes/adminApartments';
import ledgerRouter from '../server/routes/ledger';
import ownerRouter from '../server/routes/owner';
import { ownerSummaryToAllocationResult } from '../src/domain/summaries';
import type { OwnerAccountSummary } from '../src/types';
import {
  invokeRouter,
  ADMIN_USER,
  seedSyntheticOwner,
  assertAll5ScreensConsistent,
  setupQaHarness,
  teardownQaHarness
} from './helpers/qaHarness';

/**
 * Split-unit occupancy change from a month (POST /api/admin/apartments/:id/occupancy) through the
 * real route handlers on the isolated in-memory dataset (tests/helpers/qaHarness.ts; the clock is
 * pinned to 2026-11-15). The charges change from the chosen month on, earlier months stay as they
 * were, the history is kept, the audit log is written, prepaid coverage that shrinks queues a
 * notification, and every screen's data agrees.
 */
const OWNER = 'owner-qa-occ';
const EMAIL = 'qa-owner-occ@example.com';
const APT = 'apt-qa-occ';

async function requiredByMonth(): Promise<Record<string, number>> {
  const snap = await adminDb.collection('owner_summaries').doc(OWNER).get();
  const alloc = ownerSummaryToAllocationResult(snap.data() as OwnerAccountSummary);
  return Object.fromEntries((alloc.apartmentStatuses[APT] || []).map((m) => [m.month, m.requiredAmountAgorot]));
}

async function changeOccupancy(body: Record<string, unknown>) {
  return invokeRouter(adminApartmentsRouter, {
    method: 'POST',
    urlPath: `/admin/apartments/${APT}/occupancy`,
    body,
    buildingUser: ADMIN_USER
  });
}

describe('Split-unit occupancy change from a month (server)', { concurrency: false }, () => {
  before(setupQaHarness);
  after(teardownQaHarness);

  it('recalculates from the chosen month, keeps earlier months and the history, writes the audit log', async () => {
    await seedSyntheticOwner({
      ownerId: OWNER,
      ownerName: 'QA תפוסה',
      email: EMAIL,
      apartments: [{ aptId: APT, aptNum: 97, isSplit: true, ownershipStartDate: '2026-07-01' }]
    });
    await rebuildAllSummaries();
    const initial = await requiredByMonth();
    assert.equal(initial['2026-08'], 28000);

    // 1. Past month (retroactive): unit b empty from September.
    const r1 = await changeOccupancy({ unitId: 'unit-2', newStatus: 'EMPTY', effectiveMonth: '2026-09', reason: 'הדייר עזב' });
    assert.equal(r1.status, 200, JSON.stringify(r1.body));

    const after1 = await requiredByMonth();
    assert.equal(after1['2026-07'], initial['2026-07']);
    assert.equal(after1['2026-08'], initial['2026-08']);
    for (const m of ['2026-09', '2026-10', '2026-11', '2026-12']) assert.equal(after1[m], 14000, m);

    await assertAll5ScreensConsistent({
      ownerId: OWNER,
      ownerEmail: EMAIL,
      expectedBalanceAgorot: -112000, // Jul-Aug x2 + Sep-Dec x1 (December is next month, due)
      expectedDebtAgorot: 112000,
      expectedCoveredUntil: null,
      monthChecks: [
        { aptId: APT, month: '2026-08', status: 'DEBT', requiredAgorot: 28000 },
        { aptId: APT, month: '2026-09', status: 'DEBT', requiredAgorot: 14000 },
        { aptId: APT, month: '2026-11', status: 'DEBT', requiredAgorot: 14000 }
      ]
    });

    const occ = (await adminDb.collection('occupancy_history').where('apartmentId', '==', APT).get()).docs.map((d) => d.data());
    const added = occ.find((r) => r.effectiveMonth === '2026-09');
    assert.ok(added, 'new occupancy record with its effective month');
    assert.equal(added.status, 'EMPTY');
    assert.equal(occ.length, 3, 'earlier records are kept');

    const audits = (await adminDb.collection('audit_logs').where('entityId', '==', APT).get()).docs.map((d) => d.data());
    const audit = audits.find((a) => a.action === 'OCCUPANCY_CHANGE');
    assert.ok(audit, 'audit log entry');
    assert.equal(audit.afterValue.retroactive, true);
    assert.equal(audit.beforeValue.multiplier, 2);
    assert.equal(audit.afterValue.multiplier, 1);

    // The owner portal gets the same records and this month's multiplier from the summary.
    const portal = await invokeRouter(ownerRouter, {
      method: 'GET',
      urlPath: '/owner/portal-data',
      query: { ownerAccountId: OWNER },
      buildingUser: { uid: `uid-${OWNER}`, email: EMAIL, isAdmin: false, ownerAccountId: OWNER }
    });
    assert.equal(portal.status, 200);
    assert.equal(portal.body.occupancyRecords.filter((r: any) => r.apartmentId === APT).length, 3);
    assert.equal(portal.body.apartments.find((a: any) => a.id === APT).currentMultiplier, 1);
  });

  it('a unit occupied again while months are prepaid shortens the coverage and queues a notice', async () => {
    // Pay the debt (₪1,120) and three months ahead at x1 (Jan-Mar 2027): covered until 2027-03.
    const pay = await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/record-payment',
      body: {
        ownerAccountId: OWNER,
        apartmentId: APT,
        amountAgorot: 154000,
        paymentDate: '2026-11-10',
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'QA-OCC-1540',
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(pay.status, 200);
    const before = (await adminDb.collection('owner_summaries').doc(OWNER).get()).data() as OwnerAccountSummary;
    assert.equal(before.coveredUntilMonth, '2027-03');

    const r2 = await changeOccupancy({ unitId: 'unit-2', newStatus: 'OCCUPIED', effectiveMonth: '2026-11' });
    assert.equal(r2.status, 200, JSON.stringify(r2.body));

    const req = await requiredByMonth();
    assert.equal(req['2026-10'], 14000, 'October unchanged');
    assert.equal(req['2026-11'], 28000);
    const after = (await adminDb.collection('owner_summaries').doc(OWNER).get()).data() as OwnerAccountSummary;
    assert.equal(after.coveredUntilMonth, '2026-12');

    const nq = (await adminDb.collection('notification_queue').where('ownerAccountId', '==', OWNER).get()).docs.map((d) => d.data());
    const shortened = nq.find((e) => e.type === 'coverage-shortened');
    assert.ok(shortened, 'coverage-shortened event');
    assert.equal(shortened.payload.previousCoveredUntilMonth, '2027-03');
    assert.equal(shortened.payload.newCoveredUntilMonth, '2026-12');
  });

  it('an earlier change replaces the later one, which stays in the history as superseded', async () => {
    const r3 = await changeOccupancy({ unitId: 'unit-2', newStatus: 'EMPTY', effectiveMonth: '2026-10' });
    assert.equal(r3.status, 200, JSON.stringify(r3.body));

    const occ = (await adminDb.collection('occupancy_history').where('apartmentId', '==', APT).get()).docs.map((d) => d.data());
    const nov = occ.find((r) => r.effectiveMonth === '2026-11');
    assert.ok(nov?.supersededAt, 'the November record is kept and marked superseded');
    const req = await requiredByMonth();
    assert.equal(req['2026-11'], 14000, 'November follows the October change');
    assert.equal(req['2026-08'], 28000, 'August unchanged');
  });

  it('refuses a month before the split, a plain apartment and a bad month', async () => {
    const early = await changeOccupancy({ unitId: 'unit-2', newStatus: 'EMPTY', effectiveMonth: '2026-03' });
    assert.equal(early.status, 400);
    const bad = await changeOccupancy({ unitId: 'unit-2', newStatus: 'EMPTY', effectiveMonth: '2026-13x' });
    assert.equal(bad.status, 400);
    await seedSyntheticOwner({
      ownerId: 'owner-qa-occ-plain',
      ownerName: 'QA רגילה',
      email: 'qa-occ-plain@example.com',
      apartments: [{ aptId: 'apt-qa-occ-plain', aptNum: 96, ownershipStartDate: '2026-07-01' }]
    });
    const plain = await invokeRouter(adminApartmentsRouter, {
      method: 'POST',
      urlPath: '/admin/apartments/apt-qa-occ-plain/occupancy',
      body: { unitId: 'unit-2', newStatus: 'EMPTY', effectiveMonth: '2026-09' },
      buildingUser: ADMIN_USER
    });
    assert.equal(plain.status, 400);
    await rebuildAllSummaries();
  });
});
