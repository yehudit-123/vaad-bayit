import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rebuildAllSummaries } from '../server/lib/summaryService';
import { adminDb } from '../server/lib/firebase';
import ledgerRouter from '../server/routes/ledger';
import ownershipRouter from '../server/routes/ownership';
import verifiedDocsRouter from '../server/routes/verifiedDocs';
import {
  invokeRouter,
  ADMIN_USER,
  trackDoc,
  seedSyntheticOwner,
  assertAll5ScreensConsistent,
  setupQaHarness,
  teardownQaHarness
} from './helpers/qaHarness';

/**
 * QA end-to-end Scenarios 10-11 (ownership change, no-debt certificate).
 * Real route handlers, in-memory Firestore + Storage (tests/helpers/qaHarness.ts).
 */
describe('QA End-to-End Scenarios 10-11 (ownership change, no-debt certificate)', { concurrency: false }, () => {
  before(setupQaHarness);
  after(teardownQaHarness);


  // -------------------------------------------------------------------------
  // Scenario 10: Ownership change with debt, with credit (REFUND),
  //              and with credit (TRANSFER for multi-apartment owner)
  // -------------------------------------------------------------------------
  it('Ownership change: the new owner\'s phone is validated against the phone type before anything is written', async () => {
    const settle = (newOwnerData: Record<string, unknown>) =>
      invokeRouter(ownershipRouter, {
        method: 'POST',
        urlPath: '/admin/ownership-change/settle',
        body: {
          apartmentId: 'apt-qa-none',
          newOwnerMode: 'NEW',
          newOwnerData: { name: 'QA טלפון', email: 'qa-phone@example.com', ...newOwnerData },
          transitionDate: '2026-12-01'
        },
        buildingUser: ADMIN_USER
      });
    const landlineAsSmartphone = await settle({ phone: '03-0000001', phoneType: 'smartphone' });
    assert.equal(landlineAsSmartphone.status, 400);
    assert.ok(String(landlineAsSmartphone.body.error).includes('קווי'));
    const notANumber = await settle({ phone: '12345', phoneType: 'kosher_or_landline' });
    assert.equal(notANumber.status, 400);
    const badType = await settle({ phone: '050-0000001', phoneType: 'sms' });
    assert.equal(badType.status, 400);
    // Valid details pass validation and reach the apartment lookup (404: the apartment does not exist)
    const valid = await settle({ phone: '03-0000001', phoneType: 'kosher_or_landline' });
    assert.equal(valid.status, 404);
  });

  it('Scenario 10: Ownership change settles debt, single-apt refund, and multi-apt credit transfer cleanly', async () => {
    // --- 10A: Departing owner WITH DEBT (-₪280) ---
    await seedSyntheticOwner({
      ownerId: 'owner-qa-10a',
      ownerName: 'QA יוצא בחוב',
      email: 'qa-owner-10a@example.com',
      apartments: [{ aptId: 'apt-qa-10a', aptNum: 101, ownershipStartDate: '2026-10-01' }]
    });
    await rebuildAllSummaries();

    const settleDebt = await invokeRouter(ownershipRouter, {
      method: 'POST',
      urlPath: '/admin/ownership-change/settle',
      body: {
        apartmentId: 'apt-qa-10a',
        departingOwnerAccountId: 'owner-qa-10a',
        newOwnerMode: 'NEW',
        newOwnerData: { name: 'QA נכנס נקי 10A', email: 'qa-new-10a@example.com', phone: '0500000009', phoneType: 'kosher_or_landline' },
        transitionDate: '2026-12-01',
        reason: 'מכירת דירה QA'
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(settleDebt.status, 200);
    const newOwner10aId = settleDebt.body.newOwnerAccountId;
    trackDoc('owner_accounts', newOwner10aId);
    trackDoc('owner_summaries', newOwner10aId);
    trackDoc('authorized_users', 'qa-new-10a@example.com');

    assert.equal(settleDebt.body.settlement.openDebtAgorot, 28000);
    const dep10aDoc = await adminDb.collection('owner_accounts').doc('owner-qa-10a').get();
    assert.equal(dep10aDoc.data()?.archived, true);
    // The phone type chosen in the wizard is kept (a kosher mobile, not the suggested smartphone)
    const new10aDoc = (await adminDb.collection('owner_accounts').doc(newOwner10aId).get()).data();
    assert.equal(new10aDoc?.phoneType, 'kosher_or_landline');
    assert.deepEqual(new10aDoc?.phones, ['050-0000009']);

    // Departing owner retains -₪280 debt; new owner has ₪0 balance & NOT_RELEVANT prior to Dec
    await assertAll5ScreensConsistent({
      ownerId: 'owner-qa-10a',
      ownerEmail: 'qa-owner-10a@example.com',
      expectedBalanceAgorot: -28000,
      expectedDebtAgorot: 28000,
      expectedCoveredUntil: null,
      monthChecks: [{ aptId: 'apt-qa-10a', month: '2026-11', status: 'DEBT', remainingDebtAgorot: 14000 }]
    });
    await assertAll5ScreensConsistent({
      ownerId: newOwner10aId,
      ownerEmail: 'qa-new-10a@example.com',
      // SPEC A5: the new owner's first month (Dec) is next month, so it is already due.
      expectedBalanceAgorot: -14000,
      expectedDebtAgorot: 14000,
      expectedCoveredUntil: null,
      monthChecks: [
        { aptId: 'apt-qa-10a', month: '2026-11', status: 'NOT_RELEVANT' },
        { aptId: 'apt-qa-10a', month: '2026-12', status: 'DEBT', remainingDebtAgorot: 14000 }
      ]
    });

    // --- 10B: Single-apartment owner WITH CREDIT (+₪420) -> REFUND ---
    await seedSyntheticOwner({
      ownerId: 'owner-qa-10b',
      ownerName: 'QA יוצא בזכות החזר',
      email: 'qa-owner-10b@example.com',
      apartments: [{ aptId: 'apt-qa-10b', aptNum: 102, ownershipStartDate: '2026-11-01' }]
    });
    await rebuildAllSummaries();

    await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/record-payment',
      body: {
        ownerAccountId: 'owner-qa-10b',
        apartmentId: 'apt-qa-10b',
        amountAgorot: 56000, // ₪140 for Nov + ₪420 credit
        paymentDate: '2026-11-05',
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'QA-10B',
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });

    const settleRefund = await invokeRouter(ownershipRouter, {
      method: 'POST',
      urlPath: '/admin/ownership-change/settle',
      body: {
        apartmentId: 'apt-qa-10b',
        departingOwnerAccountId: 'owner-qa-10b',
        newOwnerMode: 'NEW',
        newOwnerData: { name: 'QA נכנס 10B', email: 'qa-new-10b@example.com' },
        transitionDate: '2026-12-01',
        reason: 'מכירת דירה QA',
        creditAction: 'REFUND',
        refundBankDetails: 'בנק 20 סניף 400 ח-ן 12345'
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(settleRefund.status, 200);
    const newOwner10bId = settleRefund.body.newOwnerAccountId;
    trackDoc('owner_accounts', newOwner10bId);
    trackDoc('owner_summaries', newOwner10bId);
    trackDoc('authorized_users', 'qa-new-10b@example.com');

    assert.equal(settleRefund.body.settlement.creditAgorot, 42000);
    assert.equal(settleRefund.body.settlement.creditAction, 'REFUND');
    assert.ok(settleRefund.body.settlement.refundEntryId);
    assert.ok(settleRefund.body.settlement.refundExpenseId);

    const refExpSnap = await adminDb.collection('expenses').doc(settleRefund.body.settlement.refundExpenseId).get();
    assert.equal(refExpSnap.exists, true);
    assert.equal(refExpSnap.data()?.category, 'החזר לדייר');
    assert.equal(refExpSnap.data()?.amountAgorot, 42000);

    await assertAll5ScreensConsistent({
      ownerId: 'owner-qa-10b',
      ownerEmail: 'qa-owner-10b@example.com',
      expectedBalanceAgorot: 0,
      expectedDebtAgorot: 0,
      expectedCoveredUntil: '2026-11',
      monthChecks: [{ aptId: 'apt-qa-10b', month: '2026-11', status: 'PAID', allocatedAgorot: 14000 }]
    });

    // --- 10C: Multi-apartment owner WITH CREDIT (+₪280) -> TRANSFER_TO_REMAINING_APARTMENT ---
    await seedSyntheticOwner({
      ownerId: 'owner-qa-10c',
      ownerName: 'QA יוצא מרובה זכות',
      email: 'qa-owner-10c@example.com',
      apartments: [
        { aptId: 'apt-qa-10c1', aptNum: 103, ownershipStartDate: '2026-11-01' },
        { aptId: 'apt-qa-10c2', aptNum: 104, ownershipStartDate: '2026-11-01' }
      ]
    });
    await rebuildAllSummaries();

    await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/record-payment',
      body: {
        ownerAccountId: 'owner-qa-10c',
        apartmentId: 'apt-qa-10c1',
        amountAgorot: 56000, // ₪280 for Nov (both apts) + ₪280 credit
        paymentDate: '2026-11-05',
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'QA-10C',
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });

    const settleTransfer = await invokeRouter(ownershipRouter, {
      method: 'POST',
      urlPath: '/admin/ownership-change/settle',
      body: {
        apartmentId: 'apt-qa-10c1',
        departingOwnerAccountId: 'owner-qa-10c',
        newOwnerMode: 'NEW',
        newOwnerData: { name: 'QA נכנס 10C', email: 'qa-new-10c@example.com' },
        transitionDate: '2026-12-01',
        reason: 'מכירת דירה אחת מתוך שתיים QA',
        creditAction: 'TRANSFER_TO_REMAINING_APARTMENT',
        creditTransferApartmentId: 'apt-qa-10c2'
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(settleTransfer.status, 200);
    const newOwner10cId = settleTransfer.body.newOwnerAccountId;
    trackDoc('owner_accounts', newOwner10cId);
    trackDoc('owner_summaries', newOwner10cId);
    trackDoc('authorized_users', 'qa-new-10c@example.com');

    assert.equal(settleTransfer.body.settlement.creditAgorot, 28000);
    assert.equal(settleTransfer.body.settlement.creditAction, 'TRANSFER_TO_REMAINING_APARTMENT');
    assert.equal(settleTransfer.body.settlement.refundExpenseId, undefined);

    // Remaining apartment #104 receives the +₪280 credit -> 2026-12 & 2027-01 PREPAID!
    await assertAll5ScreensConsistent({
      ownerId: 'owner-qa-10c',
      ownerEmail: 'qa-owner-10c@example.com',
      expectedBalanceAgorot: 14000, // Dec is due (paid); only Jan is credit beyond the due window
      expectedDebtAgorot: 0,
      expectedCoveredUntil: '2027-01',
      monthChecks: [
        { aptId: 'apt-qa-10c2', month: '2026-11', status: 'PAID', allocatedAgorot: 14000 },
        { aptId: 'apt-qa-10c2', month: '2026-12', status: 'PAID', allocatedAgorot: 14000 },
        { aptId: 'apt-qa-10c2', month: '2027-01', status: 'PREPAID', allocatedAgorot: 14000 }
      ]
    });
  });

  // -------------------------------------------------------------------------
  // Scenario 11: No-debt certificate blocked with debt, issued without debt
  // -------------------------------------------------------------------------
  it('Scenario 11: No-debt certificate blocked with debt (400), issued cleanly when debt is ₪0 (201 + PDF + QR)', async () => {
    const ownerId = 'owner-qa-11';
    await seedSyntheticOwner({
      ownerId,
      ownerName: 'QA אישור היעדר חובות',
      email: 'qa-owner-11@example.com',
      apartments: [{ aptId: 'apt-qa-11', aptNum: 105, ownershipStartDate: '2026-10-01' }]
    });
    await rebuildAllSummaries();

    // Blocked while owing ₪280
    const blocked = await invokeRouter(verifiedDocsRouter, {
      method: 'POST',
      urlPath: '/certificates/no-debt',
      body: { apartmentId: 'apt-qa-11', asOfDate: '2026-11-24' },
      buildingUser: ADMIN_USER
    });
    assert.equal(blocked.status, 400, 'No-debt certificate must be blocked when apartment has debt');

    // Pay off the debt: Oct + Nov + next month Dec (SPEC A5) = ₪420
    const p = await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/record-payment',
      body: {
        ownerAccountId: ownerId,
        apartmentId: 'apt-qa-11',
        amountAgorot: 42000,
        paymentDate: '2026-11-24',
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'QA-S11-CLEAR',
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(p.status, 200);

    await assertAll5ScreensConsistent({
      ownerId,
      ownerEmail: 'qa-owner-11@example.com',
      expectedBalanceAgorot: 0,
      expectedDebtAgorot: 0,
      expectedCoveredUntil: '2026-12',
      monthChecks: [
        { aptId: 'apt-qa-11', month: '2026-10', status: 'PAID', allocatedAgorot: 14000 },
        { aptId: 'apt-qa-11', month: '2026-11', status: 'PAID', allocatedAgorot: 14000 },
        { aptId: 'apt-qa-11', month: '2026-12', status: 'PAID', allocatedAgorot: 14000 }
      ]
    });

    // Now issue No-Debt Certificate
    const issued = await invokeRouter(verifiedDocsRouter, {
      method: 'POST',
      urlPath: '/certificates/no-debt',
      body: { apartmentId: 'apt-qa-11', asOfDate: '2026-11-24' },
      buildingUser: ADMIN_USER
    });
    assert.equal(issued.status, 201);
    const cert = issued.body.certificate;
    assert.match(cert.certificateNumber, /^CERT-\d{4}-\d{5}$/);

    // Verify JSON base64 PDF file download works
    const fileRes = await invokeRouter(verifiedDocsRouter, {
      method: 'GET',
      urlPath: `/certificates/${cert.id}/file`,
      buildingUser: ADMIN_USER
    });
    assert.equal(fileRes.status, 200);
    const pdfBuf = Buffer.from(fileRes.body.base64, 'base64');
    assert.equal(pdfBuf.subarray(0, 5).toString(), '%PDF-');

    // Verify public QR returns VALID & zero PII
    const certDoc = await adminDb.collection('no_debt_certificates').doc(cert.id).get();
    const token = certDoc.data()?.verificationToken as string;
    const qrRes = await invokeRouter(verifiedDocsRouter, {
      method: 'GET',
      urlPath: `/public/verify/${encodeURIComponent(token)}`
    });
    assert.equal(qrRes.status, 200);
    assert.equal(qrRes.body.status, 'VALID');
    assert.equal(qrRes.body.documentType, 'NO_DEBT_CERTIFICATE');
    assert.equal(qrRes.body.documentNumber, cert.certificateNumber);
    assert.equal('ownerName' in qrRes.body, false, 'Public QR must contain ZERO PII');
  });
});
