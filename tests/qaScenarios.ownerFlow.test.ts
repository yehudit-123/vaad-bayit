import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Router } from 'express';
import { rebuildAllSummaries } from '../server/lib/summaryService';
import fs from 'node:fs';
import path from 'node:path';
import type { BuildingUserContext } from '../server/lib/authMiddleware';
import { requireBuildingUser } from '../server/lib/authMiddleware';
import ledgerRouter from '../server/routes/ledger';
import dashboardSummaryRouter from '../server/routes/dashboardSummary';
import ownerRouter from '../server/routes/owner';
import ownerAuthorizedUsersRouter from '../server/routes/ownerAuthorizedUsers';
import verifiedDocsRouter from '../server/routes/verifiedDocs';
import {
  invokeRouter,
  ADMIN_USER,
  CURRENT_YEAR,
  seedSyntheticOwner,
  assertAll5ScreensConsistent,
  setupQaHarness,
  teardownQaHarness
} from './helpers/qaHarness';

/**
 * QA end-to-end Scenarios 1, 2 and 12 (owner payments and owner isolation).
 * Real route handlers, in-memory Firestore + Storage (tests/helpers/qaHarness.ts).
 */
describe('QA End-to-End Scenarios 1, 2 and 12 (owner payments and owner isolation)', { concurrency: false }, () => {
  let s1OwnerId = 'owner-qa-1';
  let s1Payment1Id = '';
  let s1Receipt1Id = '';
  let s2OwnerId = 'owner-qa-2';
  let s2PaymentId = '';
  let s2ReceiptId = '';

  before(setupQaHarness);
  after(teardownQaHarness);


  // -------------------------------------------------------------------------
  // Scenario 1: Single apartment, debt Jan-Nov 2026: pay ₪140 -> only Jan paid;
  //             pay ₪280 -> Feb and Mar paid.
  // -------------------------------------------------------------------------
  it('Scenario 1: Single apartment debt Jan-Nov 2026 -> pay ₪140 (Jan only) -> pay ₪280 (Feb & Mar)', async () => {
    await seedSyntheticOwner({
      ownerId: s1OwnerId,
      ownerName: 'QA דייר 1',
      email: 'qa-owner-1@example.com',
      apartments: [{ aptId: 'apt-qa-1', aptNum: 91, ownershipStartDate: `${CURRENT_YEAR}-01-01` }]
    });
    await rebuildAllSummaries();

    // Baseline (SPEC A5 payment window): Jan-Nov + next month Dec = 12 months = -₪1,680
    await assertAll5ScreensConsistent({
      ownerId: s1OwnerId,
      ownerEmail: 'qa-owner-1@example.com',
      expectedBalanceAgorot: -168000,
      expectedDebtAgorot: 168000,
      expectedCoveredUntil: null,
      monthChecks: [
        { aptId: 'apt-qa-1', month: '2026-01', status: 'DEBT', allocatedAgorot: 0, remainingDebtAgorot: 14000 },
        { aptId: 'apt-qa-1', month: '2026-11', status: 'DEBT', allocatedAgorot: 0, remainingDebtAgorot: 14000 },
        { aptId: 'apt-qa-1', month: '2026-12', status: 'DEBT', allocatedAgorot: 0, remainingDebtAgorot: 14000 }
      ]
    });

    // Pay ₪140 (even with paymentDate in November — must cover ONLY January!)
    const pay1 = await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/record-payment',
      body: {
        ownerAccountId: s1OwnerId,
        apartmentId: 'apt-qa-1',
        amountAgorot: 14000,
        paymentDate: '2026-11-24',
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'QA-S1-1',
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(pay1.status, 200);
    s1Payment1Id = pay1.body.paymentId;
    s1Receipt1Id = pay1.body.receipt?.id || '';
    assert.ok(s1Payment1Id);
    assert.ok(s1Receipt1Id, 'Auto-receipt should be issued for confirmed payment');

    await assertAll5ScreensConsistent({
      ownerId: s1OwnerId,
      ownerEmail: 'qa-owner-1@example.com',
      expectedBalanceAgorot: -154000,
      expectedDebtAgorot: 154000,
      expectedCoveredUntil: '2026-01',
      monthChecks: [
        { aptId: 'apt-qa-1', month: '2026-01', status: 'PAID', allocatedAgorot: 14000, remainingDebtAgorot: 0 },
        { aptId: 'apt-qa-1', month: '2026-02', status: 'DEBT', allocatedAgorot: 0, remainingDebtAgorot: 14000 },
        { aptId: 'apt-qa-1', month: '2026-11', status: 'DEBT', allocatedAgorot: 0, remainingDebtAgorot: 14000 },
        { aptId: 'apt-qa-1', month: '2026-12', status: 'DEBT', allocatedAgorot: 0, remainingDebtAgorot: 14000 }
      ]
    });

    // Pay ₪280 -> February & March paid, April-Dec still DEBT
    const pay2 = await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/record-payment',
      body: {
        ownerAccountId: s1OwnerId,
        apartmentId: 'apt-qa-1',
        amountAgorot: 28000,
        paymentDate: '2026-11-24',
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'QA-S1-2',
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(pay2.status, 200);

    await assertAll5ScreensConsistent({
      ownerId: s1OwnerId,
      ownerEmail: 'qa-owner-1@example.com',
      expectedBalanceAgorot: -126000,
      expectedDebtAgorot: 126000,
      expectedCoveredUntil: '2026-03',
      monthChecks: [
        { aptId: 'apt-qa-1', month: '2026-01', status: 'PAID', allocatedAgorot: 14000, remainingDebtAgorot: 0 },
        { aptId: 'apt-qa-1', month: '2026-02', status: 'PAID', allocatedAgorot: 14000, remainingDebtAgorot: 0 },
        { aptId: 'apt-qa-1', month: '2026-03', status: 'PAID', allocatedAgorot: 14000, remainingDebtAgorot: 0 },
        { aptId: 'apt-qa-1', month: '2026-04', status: 'DEBT', allocatedAgorot: 0, remainingDebtAgorot: 14000 },
        { aptId: 'apt-qa-1', month: '2026-11', status: 'DEBT', allocatedAgorot: 0, remainingDebtAgorot: 14000 },
        { aptId: 'apt-qa-1', month: '2026-12', status: 'DEBT', allocatedAgorot: 0, remainingDebtAgorot: 14000 }
      ]
    });
  });

  // -------------------------------------------------------------------------
  // Scenario 2: Partial payment ₪70 -> oldest open month PARTIAL
  // -------------------------------------------------------------------------
  it('Scenario 2: Partial payment ₪70 -> oldest open month PARTIAL across all 5 screens', async () => {
    await seedSyntheticOwner({
      ownerId: s2OwnerId,
      ownerName: 'QA דייר 2',
      email: 'qa-owner-2@example.com',
      apartments: [{ aptId: 'apt-qa-2', aptNum: 92, ownershipStartDate: `${CURRENT_YEAR}-01-01` }]
    });
    await rebuildAllSummaries();

    const pay = await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/record-payment',
      body: {
        ownerAccountId: s2OwnerId,
        apartmentId: 'apt-qa-2',
        amountAgorot: 7000,
        paymentDate: '2026-11-24',
        paymentMethod: 'CASH',
        paymentReference: 'QA-S2-70',
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(pay.status, 200);
    s2PaymentId = pay.body.paymentId;
    s2ReceiptId = pay.body.receipt?.id || '';
    assert.ok(s2ReceiptId);

    await assertAll5ScreensConsistent({
      ownerId: s2OwnerId,
      ownerEmail: 'qa-owner-2@example.com',
      expectedBalanceAgorot: -161000,
      expectedDebtAgorot: 161000,
      expectedCoveredUntil: null,
      monthChecks: [
        { aptId: 'apt-qa-2', month: '2026-01', status: 'PARTIAL', allocatedAgorot: 7000, remainingDebtAgorot: 7000 },
        { aptId: 'apt-qa-2', month: '2026-02', status: 'DEBT', allocatedAgorot: 0, remainingDebtAgorot: 14000 }
      ]
    });
  });

  // -------------------------------------------------------------------------
  // Scenario 12: Owner A cannot read anything of Owner B (API and rules)
  // -------------------------------------------------------------------------
  it('Scenario 12: Owner A cannot read or act on Owner B data (API 401/403 + firestore.rules)', async () => {
    const ownerA: BuildingUserContext = {
      uid: 'uid-owner-qa-1',
      email: 'qa-owner-1@example.com',
      isAdmin: false,
      ownerAccountId: s1OwnerId
    };

    // 1. Unauthenticated 401 checks (real requireBuildingUser middleware + route guards)
    const unauthEndpoints: Array<{ router: Router; urlPath: string; query?: Record<string, string> }> = [
      { router: ownerRouter, urlPath: '/owner/portal-data', query: { ownerAccountId: s2OwnerId } },
      { router: ownerRouter, urlPath: '/owner/month-details', query: { ownerAccountId: s2OwnerId, month: '2026-01' } },
      { router: ownerRouter, urlPath: '/owner/payments-history', query: { ownerAccountId: s2OwnerId } },
      { router: verifiedDocsRouter, urlPath: '/receipts' },
      { router: dashboardSummaryRouter, urlPath: '/admin/overview' }
    ];
    for (const ep of unauthEndpoints) {
      const res401 = await invokeRouter(ep.router, {
        method: 'GET',
        urlPath: ep.urlPath,
        query: ep.query,
        buildingUser: null
      });
      assert.equal(res401.status, 401, `Unauthenticated GET ${ep.urlPath} must return 401`);
    }
    // Also exercise the REAL requireBuildingUser middleware directly with missing Authorization header
    let mwStatus = 200;
    await requireBuildingUser(
      { headers: {} } as any,
      { status(code: number) { mwStatus = code; return this; }, json() { return this; } } as any,
      () => {}
    );
    assert.equal(mwStatus, 401, 'Real requireBuildingUser must reject requests without Bearer token with 401');

    // 2. Authenticated Owner A trying to access Owner B endpoints -> ALL 403
    const portalCross = await invokeRouter(ownerRouter, {
      method: 'GET',
      urlPath: '/owner/portal-data',
      query: { ownerAccountId: s2OwnerId },
      buildingUser: ownerA
    });
    assert.equal(portalCross.status, 403, 'Owner A reading Owner B portal-data must be 403');

    const monthCross = await invokeRouter(ownerRouter, {
      method: 'GET',
      urlPath: '/owner/month-details',
      query: { ownerAccountId: s2OwnerId, month: '2026-01' },
      buildingUser: ownerA
    });
    assert.equal(monthCross.status, 403, 'Owner A reading Owner B month-details must be 403');

    const histCross = await invokeRouter(ownerRouter, {
      method: 'GET',
      urlPath: '/owner/payments-history',
      query: { ownerAccountId: s2OwnerId },
      buildingUser: ownerA
    });
    assert.equal(histCross.status, 403, 'Owner A reading Owner B payments-history must be 403');

    const profileCross = await invokeRouter(ownerRouter, {
      method: 'POST',
      urlPath: '/owner/profile',
      body: { ownerAccountId: s2OwnerId, name: 'Hacked' },
      buildingUser: ownerA
    });
    assert.equal(profileCross.status, 403, 'Owner A mutating Owner B profile must be 403');

    const authAddCross = await invokeRouter(ownerAuthorizedUsersRouter, {
      method: 'POST',
      urlPath: '/owner/authorized-users/add',
      body: { ownerAccountId: s2OwnerId, email: 'attacker@example.com', fullName: 'Attacker' },
      buildingUser: ownerA
    });
    assert.equal(authAddCross.status, 403, 'Owner A adding authorized user to Owner B must be 403');

    // 3. Receipts isolation: list returns ONLY Owner A; direct file/pdf/generate on Owner B -> 403
    const listReceiptsCross = await invokeRouter(verifiedDocsRouter, {
      method: 'GET',
      urlPath: '/receipts',
      query: { ownerAccountId: s2OwnerId }, // asking for another owner's receipts is refused
      buildingUser: ownerA
    });
    assert.equal(listReceiptsCross.status, 403, 'Owner A listing Owner B receipts must be 403');

    const listReceiptsA = await invokeRouter(verifiedDocsRouter, {
      method: 'GET',
      urlPath: '/receipts',
      buildingUser: ownerA
    });
    assert.equal(listReceiptsA.status, 200);
    const receiptsA: any[] = listReceiptsA.body.receipts || [];
    assert.ok(receiptsA.every((r) => r.ownerAccountId === s1OwnerId), 'Owner A must only see own receipts');
    assert.ok(!receiptsA.some((r) => r.id === s2ReceiptId), 'Owner B receipt must never leak in list');

    const fileCross = await invokeRouter(verifiedDocsRouter, {
      method: 'GET',
      urlPath: `/receipts/${s2ReceiptId}/file`,
      buildingUser: ownerA
    });
    assert.equal(fileCross.status, 403, 'Owner A downloading Owner B receipt /file must be 403');

    const pdfCross = await invokeRouter(verifiedDocsRouter, {
      method: 'GET',
      urlPath: `/receipts/${s2ReceiptId}/pdf`,
      buildingUser: ownerA
    });
    assert.equal(pdfCross.status, 403, 'Owner A downloading Owner B receipt /pdf must be 403');

    const genCross = await invokeRouter(verifiedDocsRouter, {
      method: 'POST',
      urlPath: '/receipts/generate-for-payment',
      body: { paymentId: s2PaymentId },
      buildingUser: ownerA
    });
    assert.equal(genCross.status, 403, 'Owner A generating receipt for Owner B payment must be 403');

    // Owner A CAN download own receipt
    const fileOwn = await invokeRouter(verifiedDocsRouter, {
      method: 'GET',
      urlPath: `/receipts/${s1Receipt1Id}/file`,
      buildingUser: ownerA
    });
    assert.equal(fileOwn.status, 200, 'Owner A must be able to download own receipt');

    // Owner A blocked from admin-only endpoints
    const adminOverview = await invokeRouter(dashboardSummaryRouter, {
      method: 'GET',
      urlPath: '/admin/overview',
      buildingUser: ownerA
    });
    assert.equal(adminOverview.status, 403);

    const certAttempt = await invokeRouter(verifiedDocsRouter, {
      method: 'POST',
      urlPath: '/certificates/no-debt',
      body: { apartmentId: 'apt-qa-1' },
      buildingUser: ownerA
    });
    assert.equal(certAttempt.status, 403);

    // 4. Verify firestore.rules enforces identical strict tenant isolation
    const rulesSrc = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    assert.match(rulesSrc, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
    assert.match(rulesSrc, /function isOwnerOfAccount\(accountId\)[\s\S]*request\.auth\.token\.email_verified == true[\s\S]*\.data\.ownerAccountId == accountId/);
    assert.match(rulesSrc, /match \/owner_accounts\/\{accountId\}[\s\S]*allow read: if isSignedIn\(\) && \(isAdmin\(\) \|\| isOwnerOfAccount\(accountId\)\);/);
    assert.match(rulesSrc, /match \/owner_summaries\/\{accountId\}[\s\S]*allow get: if isSignedIn\(\) && isValidId\(accountId\) && \(isAdmin\(\) \|\| isOwnerOfAccount\(accountId\)\);[\s\S]*allow list: if isAdmin\(\);/);
    assert.match(rulesSrc, /match \/ledger\/\{entryId\}[\s\S]*allow get: if isSignedIn\(\) && isValidId\(entryId\) && \(isAdmin\(\) \|\| isOwnerOfAccount\(resource\.data\.ownerAccountId\)\);[\s\S]*allow write: if false;/);
    assert.match(rulesSrc, /match \/receipts\/\{receiptId\}[\s\S]*allow read: if isSignedIn\(\) && \(isAdmin\(\) \|\| isOwnerOfAccount\(resource\.data\.ownerAccountId\)\);[\s\S]*allow write: if false;/);
    assert.match(rulesSrc, /match \/no_debt_certificates\/\{certId\}[\s\S]*allow read: if isAdmin\(\);[\s\S]*allow write: if false;/);
    assert.match(rulesSrc, /match \/building_summary\/\{summaryId\}[\s\S]*allow get: if isAdmin\(\)/);
  });
});
