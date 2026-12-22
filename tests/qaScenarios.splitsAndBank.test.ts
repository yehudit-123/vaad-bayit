import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rebuildAllSummaries } from '../server/lib/summaryService';
import { adminDb } from '../server/lib/firebase';
import { addMonths } from '../src/domain/allocation';
import fs from 'node:fs';
import path from 'node:path';
import ledgerRouter from '../server/routes/ledger';
import adminApartmentsRouter from '../server/routes/adminApartments';
import bankRouter from '../server/routes/bank';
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
 * QA end-to-end Scenarios 7-9 (split-unit occupancy, special charge, bank import).
 * Real route handlers, in-memory Firestore + Storage (tests/helpers/qaHarness.ts).
 */
describe('QA End-to-End Scenarios 7-9 (split-unit occupancy, special charge, bank import)', { concurrency: false }, () => {
  before(setupQaHarness);
  after(teardownQaHarness);


  // -------------------------------------------------------------------------
  // Scenario 7: Split unit becomes empty on the 20th of a month ->
  //             that month x2 (cutoff > 15) or x1.5 (HALF rule), next month x1
  // -------------------------------------------------------------------------
  it('Scenario 7: Split unit becomes EMPTY on 20th -> transition month x2 / x1.5, next month x1', async () => {
    const ownerId = 'owner-qa-7';
    await seedSyntheticOwner({
      ownerId,
      ownerName: 'QA מפוצלת 7',
      email: 'qa-owner-7@example.com',
      apartments: [{ aptId: 'apt-qa-7', aptNum: 98, isSplit: true, ownershipStartDate: '2026-11-01' }]
    });
    await rebuildAllSummaries();

    // 7A: Default cutoff (day 20 > 15 -> FULL = x2 in 2026-11, x1 in 2026-12)
    const occFull = await invokeRouter(adminApartmentsRouter, {
      method: 'POST',
      urlPath: '/admin/apartments/apt-qa-7/occupancy',
      body: {
        unitId: 'unit-2',
        newStatus: 'EMPTY',
        changeDate: '2026-11-20',
        reason: 'יציאת דייר ב-20 לחודש (כלל חיתוך ברירת מחדל)'
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(occFull.status, 200);

    await assertAll5ScreensConsistent({
      ownerId,
      ownerEmail: 'qa-owner-7@example.com',
      expectedBalanceAgorot: -42000, // Nov x2 + next month Dec x1 (SPEC A5: next month is due)
      expectedDebtAgorot: 42000,
      expectedCoveredUntil: null,
      monthChecks: [
        { aptId: 'apt-qa-7', month: '2026-11', status: 'DEBT', requiredAgorot: 28000 },
        { aptId: 'apt-qa-7', month: '2026-12', status: 'DEBT', requiredAgorot: 14000, allocatedAgorot: 0 }
      ]
    });

    // 7B: Explicit HALF transition rule (x1.5 = ₪210 in 2026-11, x1 = ₪140 in 2026-12)
    const occHalf = await invokeRouter(adminApartmentsRouter, {
      method: 'POST',
      urlPath: '/admin/apartments/apt-qa-7/occupancy',
      body: {
        unitId: 'unit-2',
        newStatus: 'EMPTY',
        changeDate: '2026-11-20',
        transitionMonthRule: 'HALF',
        reason: 'חצי חודש מעבר (x1.5)'
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(occHalf.status, 200);

    await assertAll5ScreensConsistent({
      ownerId,
      ownerEmail: 'qa-owner-7@example.com',
      expectedBalanceAgorot: -35000, // Nov x1.5 + next month Dec x1
      expectedDebtAgorot: 35000,
      expectedCoveredUntil: null,
      monthChecks: [
        { aptId: 'apt-qa-7', month: '2026-11', status: 'DEBT', requiredAgorot: 21000 },
        { aptId: 'apt-qa-7', month: '2026-12', status: 'DEBT', requiredAgorot: 14000, allocatedAgorot: 0 }
      ]
    });
  });

  // -------------------------------------------------------------------------
  // Scenario 8: Special charge ₪500 with existing credit -> pulled from farthest prepaid months
  // -------------------------------------------------------------------------
  it('Scenario 8: Special charge ₪500 with existing credit pulls from farthest prepaid months', async () => {
    const ownerId = 'owner-qa-8';
    await seedSyntheticOwner({
      ownerId,
      ownerName: 'QA חיוב מיוחד 8',
      email: 'qa-owner-8@example.com',
      apartments: [{ aptId: 'apt-qa-8', aptNum: 99, ownershipStartDate: '2026-11-01' }]
    });
    await rebuildAllSummaries();

    // Pay ₪980 -> 2026-11 PAID + 2026-12..2027-05 PREPAID (balance +₪840, coveredUntil 2027-05)
    const p = await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/record-payment',
      body: {
        ownerAccountId: ownerId,
        apartmentId: 'apt-qa-8',
        amountAgorot: 98000,
        paymentDate: '2026-11-05',
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'QA-S8-980',
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(p.status, 200);

    // Add ₪500 special charge scoped ONLY to apt-qa-8
    const scRes = await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/add-special-charge',
      body: {
        name: 'תיקון איטום גג QA',
        effectiveMonth: '2026-11',
        amountAgorotPerApartment: 50000,
        reason: 'QA Scenario 8',
        apartmentIds: ['apt-qa-8'],
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(scRes.status, 200);
    assert.equal(scRes.body.createdCount, 1);

    // 2026-11 PAID (64,000), 2026-12 (due) & 2027-01 PREPAID (28,000), 2027-02 partly covered (6,000/14,000),
    // 2027-03..2027-05 unpaid. SPEC A5: those future months are OPEN (not debt), and Dec is due, so the
    // credit beyond the due window is 2027-01 + 2027-02 part = ₪200 (20,000).
    await assertAll5ScreensConsistent({
      ownerId,
      ownerEmail: 'qa-owner-8@example.com',
      expectedBalanceAgorot: 20000,
      expectedDebtAgorot: 0,
      expectedCoveredUntil: '2027-01',
      monthChecks: [
        { aptId: 'apt-qa-8', month: '2026-11', status: 'PAID', requiredAgorot: 64000, allocatedAgorot: 64000 },
        { aptId: 'apt-qa-8', month: '2026-12', status: 'PAID', allocatedAgorot: 14000 },
        { aptId: 'apt-qa-8', month: '2027-01', status: 'PREPAID', allocatedAgorot: 14000 },
        { aptId: 'apt-qa-8', month: '2027-02', status: 'OPEN', allocatedAgorot: 6000, remainingDebtAgorot: 8000 },
        { aptId: 'apt-qa-8', month: '2027-03', status: 'OPEN', allocatedAgorot: 0, remainingDebtAgorot: 14000 },
        { aptId: 'apt-qa-8', month: '2027-05', status: 'OPEN', allocatedAgorot: 0, remainingDebtAgorot: 14000 }
      ]
    });

    // Notification coverage-shortened queued
    const nqSnap = await adminDb
      .collection('notification_queue')
      .where('ownerAccountId', '==', ownerId)
      .get();
    const shortened = nqSnap.docs.map((d) => d.data()).find((e) => e.type === 'coverage-shortened');
    assert.ok(shortened, 'Expected coverage-shortened event after special charge consumed prepaid credit');
    assert.equal(shortened.payload?.previousCoveredUntilMonth, '2027-05');
    assert.equal(shortened.payload?.newCoveredUntilMonth, '2027-01');
  });

  // -------------------------------------------------------------------------
  // Scenario 9: Bank import: commit payment row -> PAYMENT + receipt;
  //             re-upload same file -> all rows DUPLICATE ("כבר נרשם")
  // -------------------------------------------------------------------------
  it('Scenario 9: Bank import commits PAYMENT + auto-receipt; re-upload classifies ALL rows as DUPLICATE', async () => {
    const ownerId = 'owner-qa-9';
    await seedSyntheticOwner({
      ownerId,
      ownerName: 'QA בנק 9',
      email: 'qa-owner-9@example.com',
      apartments: [{ aptId: 'apt-qa-9', aptNum: 100, ownershipStartDate: '2026-01-01' }]
    });
    await rebuildAllSummaries();

    const samplePdfPath = path.resolve(process.cwd(), 'tests/fixtures/sample_mizrahi_statement.pdf');
    const samplePdfBase64 = fs.readFileSync(samplePdfPath).toString('base64');

    // First upload & parse
    const parse1 = await invokeRouter(bankRouter, {
      method: 'POST',
      urlPath: '/bank/upload-and-parse',
      body: { fileBase64: samplePdfBase64, fileName: 'sample_mizrahi_statement.pdf' },
      buildingUser: ADMIN_USER
    });
    assert.equal(parse1.status, 200);
    const rows1: any[] = parse1.body.rows || [];
    assert.ok(rows1.length > 0, 'Sample bank PDF must parse at least 1 row');

    // Ensure clean fingerprints before commit (track for cleanup)
    for (const r of rows1) {
      if (r.row?.fingerprint) {
        trackDoc('bank_fingerprints', r.row.fingerprint);
        await adminDb.collection('bank_fingerprints').doc(r.row.fingerprint).delete().catch(() => {});
      }
    }

    // Re-parse clean to guarantee fresh non-duplicate rows
    const parseClean = await invokeRouter(bankRouter, {
      method: 'POST',
      urlPath: '/bank/upload-and-parse',
      body: { fileBase64: samplePdfBase64, fileName: 'sample_mizrahi_statement.pdf' },
      buildingUser: ADMIN_USER
    });
    assert.equal(parseClean.status, 200);
    const freshRows: any[] = parseClean.body.rows;

    // Assign all positive income rows to our synthetic QA owner & approve all rows
    let totalIncomeAgorot = 0;
    let incomeRowsCount = 0;
    const approvedRows = freshRows.map((item) => {
      if (item.row.amountAgorot > 0) {
        totalIncomeAgorot += item.row.amountAgorot;
        incomeRowsCount++;
        return {
          ...item,
          classification: 'INCOME_MATCHED',
          isExpectedStandingOrderMatch: false,
          matchedStandingOrderEntryId: undefined,
          splits: undefined,
          selectedApartmentId: 'apt-qa-9',
          selectedApartmentNumber: 100,
          selectedOwnerAccountId: ownerId,
          approved: true
        };
      }
      return {
        ...item,
        classification: 'EXPENSE',
        selectedCategory: item.selectedCategory || 'שונות',
        approved: true
      };
    });
    assert.ok(incomeRowsCount > 0, 'Sample bank statement must have at least one positive income row');

    // Commit
    const commitRes = await invokeRouter(bankRouter, {
      method: 'POST',
      urlPath: '/bank/commit',
      body: {
        approvedRows,
        closingBalanceAgorot: parseClean.body.metadata?.closingBalanceAgorot || 641235,
        dateRangeStart: parseClean.body.metadata?.dateRangeStart || '2026-09-01',
        dateRangeEnd: parseClean.body.metadata?.dateRangeEnd || '2026-09-30',
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(commitRes.status, 200);
    assert.equal(commitRes.body.committedIncomes, incomeRowsCount);
    assert.equal(commitRes.body.issuedReceiptsCount, incomeRowsCount, 'Each bank payment must auto-issue a receipt');

    // Verify PAYMENT entries & Receipts exist in Firestore
    const paySnap = await adminDb
      .collection('ledger')
      .where('ownerAccountId', '==', ownerId)
      .where('type', '==', 'PAYMENT')
      .get();
    assert.equal(paySnap.size, incomeRowsCount);

    const rcSnap = await adminDb
      .collection('receipts')
      .where('ownerAccountId', '==', ownerId)
      .get();
    assert.equal(rcSnap.size, incomeRowsCount);

    // Verify all 5 screens reflect the bank payments accurately
    const expectedBalance = totalIncomeAgorot - 168000; // due: Jan-Nov + next month Dec (SPEC A5)
    const expectedDebt = expectedBalance < 0 ? Math.abs(expectedBalance) : 0;
    const fullMonthsPaid = Math.floor(totalIncomeAgorot / 14000);
    const expectedCovered = fullMonthsPaid > 0 ? addMonths('2026-01', fullMonthsPaid - 1) : null;
    await assertAll5ScreensConsistent({
      ownerId,
      ownerEmail: 'qa-owner-9@example.com',
      expectedBalanceAgorot: expectedBalance,
      expectedDebtAgorot: expectedDebt,
      expectedCoveredUntil: expectedCovered,
      monthChecks:
        fullMonthsPaid >= 1
          ? [{ aptId: 'apt-qa-9', month: '2026-01', status: 'PAID', allocatedAgorot: 14000 }]
          : []
    });

    // Re-upload EXACT SAME file -> ALL rows must be classified as DUPLICATE ("כבר נרשם")
    const parse2 = await invokeRouter(bankRouter, {
      method: 'POST',
      urlPath: '/bank/upload-and-parse',
      body: { fileBase64: samplePdfBase64, fileName: 'sample_mizrahi_statement.pdf' },
      buildingUser: ADMIN_USER
    });
    assert.equal(parse2.status, 200);
    const reRows: any[] = parse2.body.rows || [];
    assert.equal(reRows.length, freshRows.length);
    for (const r of reRows) {
      assert.equal(r.classification, 'DUPLICATE', `Expected DUPLICATE for row ${r.row.description}`);
      assert.equal(r.isDuplicate, true);
      assert.equal(r.approved, false);
    }
  });
});
