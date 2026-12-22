import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rebuildAllSummaries } from '../server/lib/summaryService';
import { adminDb, storageBucket } from '../server/lib/firebase';
import { addMonths } from '../src/domain/allocation';
import ledgerRouter from '../server/routes/ledger';
import verifiedDocsRouter from '../server/routes/verifiedDocs';
import {
  invokeRouter,
  ADMIN_USER,
  CURRENT_MONTH,
  CURRENT_YEAR,
  seedSyntheticOwner,
  assertAll5ScreensConsistent,
  getSavedBuildingsMain,
  setupQaHarness,
  teardownQaHarness,
  type ExpectedMonthCheck
} from './helpers/qaHarness';

/**
 * QA end-to-end Scenarios 3-6 (prepaid months, cancellation, split owner, rate increase).
 * Real route handlers, in-memory Firestore + Storage (tests/helpers/qaHarness.ts).
 */
describe('QA End-to-End Scenarios 3-6 (prepaid months, cancellation, split owner, rate increase)', { concurrency: false }, () => {
  before(setupQaHarness);
  after(teardownQaHarness);


  // -------------------------------------------------------------------------
  // Scenario 3: Owner with no debt pays ₪1,680 -> next 12 months PREPAID
  // -------------------------------------------------------------------------
  it('Scenario 3: Owner with no debt pays ₪1,680 -> next 12 months PREPAID across all 5 screens', async () => {
    const ownerId = 'owner-qa-3';
    await seedSyntheticOwner({
      ownerId,
      ownerName: 'QA דייר 3',
      email: 'qa-owner-3@example.com',
      apartments: [{ aptId: 'apt-qa-3', aptNum: 93, ownershipStartDate: `${CURRENT_MONTH}-01` }]
    });
    await rebuildAllSummaries();

    // Clear current month (₪140) so owner has 0 debt
    const pBase = await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/record-payment',
      body: {
        ownerAccountId: ownerId,
        apartmentId: 'apt-qa-3',
        amountAgorot: 14000,
        paymentDate: `${CURRENT_MONTH}-05`,
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'QA-S3-BASE',
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(pBase.status, 200);

    // Pay ₪1,680 (12 * ₪140)
    const pYear = await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/record-payment',
      body: {
        ownerAccountId: ownerId,
        apartmentId: 'apt-qa-3',
        amountAgorot: 168000,
        paymentDate: `${CURRENT_MONTH}-10`,
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'QA-S3-1680',
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(pYear.status, 200);

    const expectedCovered = addMonths(CURRENT_MONTH, 12); // '2027-11'
    const checks: ExpectedMonthCheck[] = [
      { aptId: 'apt-qa-3', month: CURRENT_MONTH, status: 'PAID', allocatedAgorot: 14000, remainingDebtAgorot: 0 }
    ];
    for (let i = 1; i <= 12; i++) {
      checks.push({
        aptId: 'apt-qa-3',
        month: addMonths(CURRENT_MONTH, i),
        // Next month paid is "שולם" (PAID); "שולם מראש" from two months ahead (SPEC A5, feedback #5).
        status: i === 1 ? 'PAID' : 'PREPAID',
        allocatedAgorot: 14000,
        remainingDebtAgorot: 0
      });
    }

    await assertAll5ScreensConsistent({
      ownerId,
      ownerEmail: 'qa-owner-3@example.com',
      expectedBalanceAgorot: 154000, // SPEC A5: Dec is due (paid); Jan-Nov 2027 = 11 months of credit
      expectedDebtAgorot: 0,
      expectedCoveredUntil: expectedCovered,
      monthChecks: checks
    });
  });

  // -------------------------------------------------------------------------
  // Scenario 4: Cancel a payment -> months & balance return to previous state;
  //             receipt marked cancelled; QR shows cancelled; Month Details shows cancelled
  // -------------------------------------------------------------------------
  it('Scenario 4: Cancel payment -> restores months & balance, cancels receipt, QR returns CANCELLED', async () => {
    const ownerId = 'owner-qa-4';
    await seedSyntheticOwner({
      ownerId,
      ownerName: 'QA דייר 4',
      email: 'qa-owner-4@example.com',
      apartments: [{ aptId: 'apt-qa-4', aptNum: 94, ownershipStartDate: `${CURRENT_YEAR}-01-01` }]
    });
    await rebuildAllSummaries();

    // Record ₪140 payment
    const payRes = await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/record-payment',
      body: {
        ownerAccountId: ownerId,
        apartmentId: 'apt-qa-4',
        amountAgorot: 14000,
        paymentDate: '2026-11-15',
        paymentMethod: 'CHECK',
        paymentReference: 'CHK-444',
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(payRes.status, 200);
    const paymentId = payRes.body.paymentId;
    const receiptId = payRes.body.receipt?.id;
    assert.ok(receiptId, 'Expected auto-receipt');

    // Verify receipt doc & QR VALID before cancellation
    const rcBeforeSnap = await adminDb.collection('receipts').doc(receiptId).get();
    assert.equal(rcBeforeSnap.data()?.status, 'VALID');
    const token = rcBeforeSnap.data()?.verificationToken as string;
    assert.ok(token);

    const qrBefore = await invokeRouter(verifiedDocsRouter, {
      method: 'GET',
      urlPath: `/public/verify/${encodeURIComponent(token)}`
    });
    assert.equal(qrBefore.status, 200);
    assert.equal(qrBefore.body.status, 'VALID');

    // Cancel payment
    const cancelReason = 'צ׳ק חזר אכ״מ - QA';
    const cancelRes = await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/cancel-payment',
      body: {
        paymentEntryId: paymentId,
        reason: cancelReason,
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.body.cancelledReceipt?.cancelled, true);

    // All 5 screens return to the full -₪1,680 debt (Jan-Nov + next month Dec) and 2026-01 returns to DEBT
    const { monthDetailsByMonth } = await assertAll5ScreensConsistent({
      ownerId,
      ownerEmail: 'qa-owner-4@example.com',
      expectedBalanceAgorot: -168000,
      expectedDebtAgorot: 168000,
      expectedCoveredUntil: null,
      monthChecks: [
        { aptId: 'apt-qa-4', month: '2026-01', status: 'DEBT', allocatedAgorot: 0, remainingDebtAgorot: 14000 },
        { aptId: 'apt-qa-4', month: '2026-11', status: 'DEBT', allocatedAgorot: 0, remainingDebtAgorot: 14000 }
      ]
    });

    // Month Details for payment month (2026-11) explicitly displays the CANCELLED payment
    const novEntries = monthDetailsByMonth.get('2026-11')?.entries || [];
    const cancelledEntry = novEntries.find((e: any) => e.id === paymentId);
    assert.ok(cancelledEntry, 'Cancelled payment must appear in Month Details');
    assert.equal(cancelledEntry.paymentStatus, 'CANCELLED');
    assert.equal(cancelledEntry.cancellationReason, cancelReason);

    // Receipt in Firestore marked CANCELLED and PDF preserved in Cloud Storage
    const rcAfterSnap = await adminDb.collection('receipts').doc(receiptId).get();
    assert.equal(rcAfterSnap.data()?.status, 'CANCELLED');
    const [pdfExists] = await storageBucket.file(rcAfterSnap.data()?.storagePath).exists();
    assert.equal(pdfExists, true, 'Cancelled receipt PDF must remain stored in Cloud Storage');

    // Public QR verification now shows CANCELLED with zero PII
    const qrAfter = await invokeRouter(verifiedDocsRouter, {
      method: 'GET',
      urlPath: `/public/verify/${encodeURIComponent(token)}`
    });
    assert.equal(qrAfter.status, 200);
    assert.equal(qrAfter.body.status, 'CANCELLED');
    assert.equal(qrAfter.body.documentNumber, rcAfterSnap.data()?.receiptNumber);
    assert.equal('accountName' in qrAfter.body, false, 'Public QR must contain ZERO PII');
  });

  // -------------------------------------------------------------------------
  // Scenario 5: Multi-apartment owner (2 split apts, x4 = ₪560/mo) owing Oct & Nov:
  //             pay ₪560 -> Oct paid for both; pay ₪280 -> Nov paid for lower apt only
  // -------------------------------------------------------------------------
  it('Scenario 5: Multi-apt split owner (x4=₪560/mo) owing Oct & Nov -> pay ₪560 -> pay ₪280 (lower apt only)', async () => {
    const ownerId = 'owner-qa-5';
    await seedSyntheticOwner({
      ownerId,
      ownerName: 'QA מרובה מפוצלות 5',
      email: 'qa-owner-5@example.com',
      apartments: [
        { aptId: 'apt-qa-5a', aptNum: 95, isSplit: true, ownershipStartDate: '2026-10-01' },
        { aptId: 'apt-qa-5b', aptNum: 96, isSplit: true, ownershipStartDate: '2026-10-01' }
      ]
    });
    await rebuildAllSummaries();

    // Baseline: Oct + Nov + next month Dec = 3 months * ₪560 = -₪1,680 (-168,000)
    await assertAll5ScreensConsistent({
      ownerId,
      ownerEmail: 'qa-owner-5@example.com',
      expectedBalanceAgorot: -168000,
      expectedDebtAgorot: 168000,
      expectedCoveredUntil: null,
      monthChecks: [
        { aptId: 'apt-qa-5a', month: '2026-10', status: 'DEBT', requiredAgorot: 28000, allocatedAgorot: 0 },
        { aptId: 'apt-qa-5b', month: '2026-10', status: 'DEBT', requiredAgorot: 28000, allocatedAgorot: 0 },
        { aptId: 'apt-qa-5a', month: '2026-11', status: 'DEBT', requiredAgorot: 28000, allocatedAgorot: 0 },
        { aptId: 'apt-qa-5b', month: '2026-11', status: 'DEBT', requiredAgorot: 28000, allocatedAgorot: 0 }
      ]
    });

    // Pay ₪560 -> October PAID for BOTH apartments
    const p1 = await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/record-payment',
      body: {
        ownerAccountId: ownerId,
        apartmentId: 'apt-qa-5a',
        amountAgorot: 56000,
        paymentDate: '2026-11-10',
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'QA-S5-560',
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(p1.status, 200);

    await assertAll5ScreensConsistent({
      ownerId,
      ownerEmail: 'qa-owner-5@example.com',
      expectedBalanceAgorot: -112000,
      expectedDebtAgorot: 112000,
      expectedCoveredUntil: '2026-10',
      monthChecks: [
        { aptId: 'apt-qa-5a', month: '2026-10', status: 'PAID', allocatedAgorot: 28000, remainingDebtAgorot: 0 },
        { aptId: 'apt-qa-5b', month: '2026-10', status: 'PAID', allocatedAgorot: 28000, remainingDebtAgorot: 0 },
        { aptId: 'apt-qa-5a', month: '2026-11', status: 'DEBT', allocatedAgorot: 0, remainingDebtAgorot: 28000 },
        { aptId: 'apt-qa-5b', month: '2026-11', status: 'DEBT', allocatedAgorot: 0, remainingDebtAgorot: 28000 }
      ]
    });

    // Pay ₪280 -> November PAID for lower apartment number (#95) ONLY; #96 remains DEBT
    const p2 = await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/record-payment',
      body: {
        ownerAccountId: ownerId,
        apartmentId: 'apt-qa-5b', // Even if admin chose apt #96, Spec A5 allocates lower apartment number first!
        amountAgorot: 28000,
        paymentDate: '2026-11-12',
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'QA-S5-280',
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(p2.status, 200);

    await assertAll5ScreensConsistent({
      ownerId,
      ownerEmail: 'qa-owner-5@example.com',
      expectedBalanceAgorot: -84000,
      expectedDebtAgorot: 84000,
      expectedCoveredUntil: '2026-10',
      monthChecks: [
        { aptId: 'apt-qa-5a', month: '2026-11', status: 'PAID', allocatedAgorot: 28000, remainingDebtAgorot: 0 },
        { aptId: 'apt-qa-5b', month: '2026-11', status: 'DEBT', allocatedAgorot: 0, remainingDebtAgorot: 28000 }
      ]
    });
  });

  // -------------------------------------------------------------------------
  // Scenario 6: Rate increase ₪140 -> ₪150 while 6 months are prepaid ->
  //             coverage shortened from farthest months, notification event recorded
  // -------------------------------------------------------------------------
  it('Scenario 6: Rate increase ₪140 -> ₪150 shortens 6 prepaid months and queues coverage-shortened notification', async () => {
    const ownerId = 'owner-qa-6';
    await seedSyntheticOwner({
      ownerId,
      ownerName: 'QA דייר 6',
      email: 'qa-owner-6@example.com',
      apartments: [{ aptId: 'apt-qa-6', aptNum: 97, ownershipStartDate: '2026-11-01' }]
    });
    await rebuildAllSummaries();

    // Pay current month + 6 months prepaid = 7 * ₪140 = ₪980
    const p = await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/record-payment',
      body: {
        ownerAccountId: ownerId,
        apartmentId: 'apt-qa-6',
        amountAgorot: 98000,
        paymentDate: '2026-11-05',
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'QA-S6-980',
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(p.status, 200);

    // Verify 6 months prepaid (2026-12..2027-05)
    await assertAll5ScreensConsistent({
      ownerId,
      ownerEmail: 'qa-owner-6@example.com',
      expectedBalanceAgorot: 70000, // Dec is due (paid); Jan-May 2027 = 5 months of credit
      expectedDebtAgorot: 0,
      expectedCoveredUntil: '2027-05',
      monthChecks: [
        { aptId: 'apt-qa-6', month: '2026-12', status: 'PAID', allocatedAgorot: 14000 },
        { aptId: 'apt-qa-6', month: '2027-05', status: 'PREPAID', allocatedAgorot: 14000 }
      ]
    });

    try {
      // Raise rate to ₪150 effective 2026-12
      const rateRes = await invokeRouter(ledgerRouter, {
        method: 'POST',
        urlPath: '/ledger/set-rate',
        body: {
          effectiveMonth: '2026-12',
          amountAgorot: 15000,
          reason: '[QA-S6] העלאת תעריף ל-150 ש״ח',
          adminEmail: ADMIN_USER.email
        },
        buildingUser: ADMIN_USER
      });
      assert.equal(rateRes.status, 200);

      // ₪840 at ₪150/month -> 5 full months (2026-12..2027-04 = ₪750) + 2027-05 PARTIAL (₪90/₪150)
      await assertAll5ScreensConsistent({
        ownerId,
        ownerEmail: 'qa-owner-6@example.com',
        expectedBalanceAgorot: 69000, // ₪840 - Dec ₪150 (due) = Jan-Apr ₪600 + May ₪90 of credit
        expectedDebtAgorot: 0,
        expectedCoveredUntil: '2027-04',
        monthChecks: [
          { aptId: 'apt-qa-6', month: '2026-12', status: 'PAID', requiredAgorot: 15000, allocatedAgorot: 15000 },
          { aptId: 'apt-qa-6', month: '2027-04', status: 'PREPAID', requiredAgorot: 15000, allocatedAgorot: 15000 },
          // 6 months ahead: partly covered and open for payment (not debt)
          { aptId: 'apt-qa-6', month: '2027-05', status: 'OPEN', requiredAgorot: 15000, allocatedAgorot: 9000, remainingDebtAgorot: 6000 }
        ]
      });

      // Verify coverage-shortened event recorded in notification_queue
      const nqSnap = await adminDb
        .collection('notification_queue')
        .where('ownerAccountId', '==', ownerId)
        .get();
      const events = nqSnap.docs.map((d) => d.data());
      const shortened = events.find((e) => e.type === 'coverage-shortened');
      assert.ok(shortened, 'Expected coverage-shortened event in notification_queue');
      assert.equal(shortened.payload?.previousCoveredUntilMonth, '2027-05');
      assert.equal(shortened.payload?.newCoveredUntilMonth, '2027-04');
    } finally {
      // Immediately revert rate so subsequent scenarios use standard ₪140 rate
      await adminDb.collection('rates').doc('rate-2026-12').delete().catch(() => {});
      if (getSavedBuildingsMain()) {
        await adminDb.collection('buildings').doc('building_main').set(getSavedBuildingsMain());
      }
      await rebuildAllSummaries();
    }
  });
});
