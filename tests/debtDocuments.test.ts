import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { adminDb } from '../server/lib/firebase';
import debtDocumentsRouter from '../server/routes/debtDocuments';
import verifiedDocsRouter from '../server/routes/verifiedDocs';
import ledgerRouter from '../server/routes/ledger';
import { rebuildAllSummaries } from '../server/lib/summaryService';
import { evaluateNoDebtEligibility, buildPublicVerificationPayload } from '../src/domain/verifiedDocuments';
import {
  OWNER_DAILY_DOCUMENT_LIMIT,
  debtStatementTexts,
  formatDebtStatementNumber
} from '../src/domain/debtStatement';
import type { Apartment, LedgerEntry, OwnerAccount, RateRecord } from '../src/types';
import type { BuildingUserContext } from '../server/lib/authMiddleware';
import { invokeRouter, ADMIN_USER, seedSyntheticOwner, setupQaHarness, teardownQaHarness } from './helpers/qaHarness';

/**
 * Owner-issued debt-status documents (SPEC: no-debt certificate or debt statement, DEBT-YYYY-NNNNN).
 * Real route handlers on the in-memory Firestore + Storage harness; the clock is pinned to
 * 2026-11-15, so "today" is 2026-11-15 and next month is December.
 */
const ownerUser = (ownerAccountId: string, email: string): BuildingUserContext => ({
  uid: `uid-${ownerAccountId}`,
  email,
  isAdmin: false,
  ownerAccountId
});
const DEBTOR = { id: 'owner-dd-debt', email: 'dd-debt@example.com', apt: 'apt-dd-1', num: 201 };
const PAYER = { id: 'owner-dd-paid', email: 'dd-paid@example.com', apt: 'apt-dd-2', num: 202 };
const OTHER = { id: 'owner-dd-other', email: 'dd-other@example.com', apt: 'apt-dd-3', num: 203 };

async function ownerIssue(o: { id: string; email: string }, apartmentId: string) {
  return invokeRouter(debtDocumentsRouter, {
    method: 'POST',
    urlPath: '/owner/debt-documents',
    body: { apartmentId },
    buildingUser: ownerUser(o.id, o.email)
  });
}

describe('Debt-status documents issued by owners and by the admin', { concurrency: false }, () => {
  before(async () => {
    await setupQaHarness();
    for (const o of [DEBTOR, PAYER, OTHER]) {
      await seedSyntheticOwner({
        ownerId: o.id,
        ownerName: `QA ${o.num}`,
        email: o.email,
        apartments: [{ aptId: o.apt, aptNum: o.num, ownershipStartDate: '2026-10-01' }]
      });
    }
    await rebuildAllSummaries();
    // PAYER pays October, November and next month December (SPEC A5): no debt.
    const paid = await invokeRouter(ledgerRouter, {
      method: 'POST',
      urlPath: '/ledger/record-payment',
      body: {
        ownerAccountId: PAYER.id,
        apartmentId: PAYER.apt,
        amountAgorot: 42000,
        paymentDate: '2026-11-10',
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'QA-DD-PAID',
        adminEmail: ADMIN_USER.email
      },
      buildingUser: ADMIN_USER
    });
    assert.equal(paid.status, 200);
  });
  after(teardownQaHarness);

  it('numbers debt statements DEBT-YYYY-NNNNN', () => {
    assert.equal(formatDebtStatementNumber(1, 2026), 'DEBT-2026-00001');
    assert.equal(formatDebtStatementNumber(42, 2027), 'DEBT-2027-00042');
  });

  it('owner with no debt gets the no-debt certificate, dated today, verifiable by QR', async () => {
    const res = await ownerIssue(PAYER, PAYER.apt);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.kind, 'NO_DEBT_CERTIFICATE');
    const cert = res.body.certificate;
    assert.match(cert.certificateNumber, /^CERT-2026-\d{5}$/);
    assert.equal(cert.asOfDate, '2026-11-15');

    const stored = (await adminDb.collection('no_debt_certificates').doc(cert.id).get()).data()!;
    assert.equal(stored.issuedByRole, 'OWNER');
    assert.equal(stored.createdBy, PAYER.email);
    assert.equal(stored.createdByAdmin, undefined, 'not attributed to the admin');

    const file = await invokeRouter(debtDocumentsRouter, {
      method: 'GET',
      urlPath: `/owner/documents/certificate/${cert.id}/file`,
      buildingUser: ownerUser(PAYER.id, PAYER.email)
    });
    assert.equal(file.status, 200);
    assert.equal(Buffer.from(file.body.base64, 'base64').subarray(0, 5).toString(), '%PDF-');

    const qr = await invokeRouter(verifiedDocsRouter, { method: 'GET', urlPath: `/public/verify/${encodeURIComponent(stored.verificationToken)}` });
    assert.equal(qr.body.documentType, 'NO_DEBT_CERTIFICATE');

    const audit = await adminDb.collection('audit_logs').where('entityId', '==', cert.id).get();
    assert.equal(audit.size, 1);
    assert.equal(audit.docs[0].data().action, 'ISSUE_NO_DEBT_CERTIFICATE');
    assert.equal(audit.docs[0].data().actorRole, 'OWNER');
  });

  it('owner with debt gets a debt statement with the open months, total and payment details', async () => {
    const res = await ownerIssue(DEBTOR, DEBTOR.apt);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.kind, 'DEBT_STATEMENT');
    const st = res.body.statement;
    assert.equal(st.statementNumber, 'DEBT-2026-00001');
    assert.equal(st.asOfDate, '2026-11-15');
    // October, November and next month December (debt includes next month): 3 x ₪140.
    assert.deepEqual(st.rows.map((r: any) => r.month), ['2026-10', '2026-11', '2026-12']);
    assert.ok(st.rows.every((r: any) => r.status === 'ARREARS' && r.requiredAgorot === 14000 && r.paidAgorot === 0 && r.remainingAgorot === 14000));
    assert.equal(st.totalDebtAgorot, 42000);

    const stored = (await adminDb.collection('debt_statements').doc(st.id).get()).data()!;
    assert.equal(stored.issuedByRole, 'OWNER');
    assert.equal(stored.bankName, 'מזרחי-טפחות');
    assert.equal(stored.onlinePaymentAvailable, false, 'online payment is off in this harness');

    const file = await invokeRouter(debtDocumentsRouter, {
      method: 'GET',
      urlPath: `/owner/documents/statement/${st.id}/file`,
      buildingUser: ownerUser(DEBTOR.id, DEBTOR.email)
    });
    assert.equal(file.status, 200);
    assert.equal(Buffer.from(file.body.base64, 'base64').subarray(0, 5).toString(), '%PDF-');

    // The QR page: same level of detail as a certificate (type, number, amount, dates), no PII.
    const qr = await invokeRouter(verifiedDocsRouter, { method: 'GET', urlPath: `/public/verify/${encodeURIComponent(stored.verificationToken)}` });
    assert.deepEqual(Object.keys(qr.body).sort(), ['amountAgorot', 'asOfDate', 'date', 'documentNumber', 'documentType', 'documentTypeLabel', 'status']);
    assert.equal(qr.body.documentType, 'DEBT_STATEMENT');
    assert.equal(qr.body.documentTypeLabel, 'מסמך מצב חובות');
    assert.equal(qr.body.documentNumber, 'DEBT-2026-00001');
    assert.equal(qr.body.amountAgorot, 42000);
    assert.ok(!JSON.stringify(qr.body).includes(DEBTOR.email) && !JSON.stringify(qr.body).includes('QA 201'));

    const audit = await adminDb.collection('audit_logs').where('entityId', '==', st.id).get();
    assert.equal(audit.docs[0].data().action, 'ISSUE_DEBT_STATEMENT');
    assert.equal(audit.docs[0].data().actorRole, 'OWNER');
  });

  it('the statement texts say open debts exist and can never read as a no-debt certificate', () => {
    const t = debtStatementTexts({
      asOfDateIso: '2026-11-15', apartmentNumber: 201, entrance: 'א', floor: 1, ownerName: 'QA',
      totalDebtAgorot: 42000, buildingName: 'ועד הבית בניין לדוגמה', bankName: 'מזרחי-טפחות', onlinePaymentAvailable: true
    });
    assert.match(t.declaration, /קיימים חובות פתוחים לוועד הבית/);
    assert.match(t.notCertificate, /אינו אישור היעדר חובות/);
    assert.ok(!/אין כל חוב/.test(t.declaration));
    assert.match(t.bankTransfer, /מזרחי-טפחות/);
    assert.match(t.onlinePayment || '', /פורטל/);
    assert.equal(debtStatementTexts({ asOfDateIso: '2026-11-15', apartmentNumber: 1, entrance: 'א', floor: 1, ownerName: 'x', totalDebtAgorot: 1, buildingName: 'b', bankName: 'k', onlinePaymentAvailable: false }).onlinePayment, null);
  });

  it('a pending standing order month is listed as "ממתין להוראת קבע", arrears as "בפיגור"', () => {
    const owner: OwnerAccount = {
      id: 'o-so', name: 'QA', apartmentIds: ['apt-so'], isMultipleApartments: false, authorizedUsers: [], phones: [],
      preferredChannel: 'email', kosherPhone: false, sharedCreditBalanceAgorot: 0,
      standingOrder: { active: true, amountAgorot: 14000, dayOfMonth: 28 }
    };
    const apartment = { id: 'apt-so', apartmentNumber: 5, entrance: 'א', floor: 1, currentOwnerAccountId: 'o-so', isSplit: false, currentMultiplier: 1 } as Apartment;
    const rates: RateRecord[] = [{ id: 'r', effectiveMonth: '2020-01', amountAgorot: 14000, reason: 'x', approvedByAdmin: 'a', createdAt: '2020-01-01' }];
    const ownershipRecords = [{ id: 'own', apartmentId: 'apt-so', ownerAccountId: 'o-so', ownerName: 'QA', startDate: '2026-10-01', endDate: null, createdAdminEmail: 'a' }];
    const ledger: LedgerEntry[] = [];
    const ev = evaluateNoDebtEligibility({ apartment, owner, ownerApartments: [apartment], rates, ownerLedger: ledger, occupancyRecords: [], ownershipRecords, asOfDateIso: '2026-11-15' });
    assert.equal(ev.eligible, false);
    assert.deepEqual(ev.debtMonths.map((r) => [r.month, r.status]), [
      ['2026-10', 'ARREARS'],
      ['2026-11', 'ARREARS'],
      ['2026-12', 'PENDING_STANDING_ORDER']
    ]);
    assert.equal(ev.debtMonths.reduce((s, r) => s + r.remainingAgorot, 0), ev.apartmentDebtAgorot);
  });

  it('ownership is checked on the server: another owner\'s or an unknown apartment is refused', async () => {
    const before = (await adminDb.collection('counters').doc('debt_statements').get()).data()?.lastNumber;
    for (const apartmentId of [DEBTOR.apt, 'apt-does-not-exist']) {
      const res = await ownerIssue(OTHER, apartmentId);
      assert.equal(res.status, 403, apartmentId);
      assert.match(res.body.error, /רק עבור דירה בבעלותך/);
    }
    // No account on the token (e.g. a forged body) is refused too.
    const noAccount = await invokeRouter(debtDocumentsRouter, {
      method: 'POST', urlPath: '/owner/debt-documents', body: { apartmentId: DEBTOR.apt, ownerAccountId: DEBTOR.id },
      buildingUser: { uid: 'x', email: 'x@example.com', isAdmin: false }
    });
    assert.equal(noAccount.status, 403);
    assert.equal((await adminDb.collection('counters').doc('debt_statements').get()).data()?.lastNumber, before, 'no number used');

    // Another owner's PDF: the same 403 as for a missing one.
    const list = await adminDb.collection('debt_statements').where('ownerAccountId', '==', DEBTOR.id).get();
    for (const id of [list.docs[0].id, 'missing-doc']) {
      const file = await invokeRouter(debtDocumentsRouter, {
        method: 'GET', urlPath: `/owner/documents/statement/${id}/file`, buildingUser: ownerUser(OTHER.id, OTHER.email)
      });
      assert.equal(file.status, 403);
    }
  });

  it(`at most ${OWNER_DAILY_DOCUMENT_LIMIT} documents per owner per day, then a clear Hebrew message`, async () => {
    // DEBTOR already issued 1 today (previous test); 4 more are allowed.
    for (let i = 0; i < OWNER_DAILY_DOCUMENT_LIMIT - 1; i++) {
      const ok = await ownerIssue(DEBTOR, DEBTOR.apt);
      assert.equal(ok.status, 201, `document ${i + 2}`);
    }
    const counter = (await adminDb.collection('counters').doc('debt_statements').get()).data()?.lastNumber;
    const refused = await ownerIssue(DEBTOR, DEBTOR.apt);
    assert.equal(refused.status, 429);
    assert.match(refused.body.error, /הגעת למגבלה היומית: ניתן להפיק עד 5 מסמכי מצב חוב ביום/);
    assert.equal((await adminDb.collection('counters').doc('debt_statements').get()).data()?.lastNumber, counter, 'refused request uses no number');
    const quota = await adminDb.collection('owner_document_limits').doc(`${DEBTOR.id}__2026-11-15`).get();
    assert.equal(quota.data()?.count, OWNER_DAILY_DOCUMENT_LIMIT);

    // The limit is per owner: another owner and the admin are not affected.
    assert.equal((await ownerIssue(PAYER, PAYER.apt)).status, 201);
    const admin = await invokeRouter(debtDocumentsRouter, {
      method: 'POST', urlPath: '/debt-statements', body: { apartmentId: DEBTOR.apt, asOfDate: '2026-11-15' }, buildingUser: ADMIN_USER
    });
    assert.equal(admin.status, 201);
  });

  it('admin: debt statement from the owner card only for an apartment with debt; both kinds listed', async () => {
    const refused = await invokeRouter(debtDocumentsRouter, {
      method: 'POST', urlPath: '/debt-statements', body: { apartmentId: PAYER.apt, asOfDate: '2026-11-15' }, buildingUser: ADMIN_USER
    });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /אין חוב פתוח/);

    const statements = await invokeRouter(debtDocumentsRouter, { method: 'GET', urlPath: '/debt-statements', buildingUser: ADMIN_USER });
    assert.equal(statements.status, 200);
    const roles = new Set(statements.body.statements.map((s: any) => s.issuedByRole));
    assert.deepEqual([...roles].sort(), ['ADMIN', 'OWNER']);

    const certs = await invokeRouter(verifiedDocsRouter, { method: 'GET', urlPath: '/certificates', buildingUser: ADMIN_USER });
    assert.ok(certs.body.certificates.some((c: any) => c.issuedByRole === 'OWNER'), 'owner-issued certificate in the admin list');

    const file = await invokeRouter(debtDocumentsRouter, {
      method: 'GET', urlPath: `/debt-statements/${statements.body.statements[0].id}/file`, buildingUser: ADMIN_USER
    });
    assert.equal(Buffer.from(file.body.base64, 'base64').subarray(0, 5).toString(), '%PDF-');
  });

  it('fix/feedback-1 #2: the admin single button issues the right document automatically', async () => {
    const issue = (apartmentId: string) =>
      invokeRouter(debtDocumentsRouter, { method: 'POST', urlPath: '/debt-documents', body: { apartmentId, asOfDate: '2026-11-15' }, buildingUser: ADMIN_USER });
    const noDebt = await issue(PAYER.apt);
    assert.equal(noDebt.status, 201, JSON.stringify(noDebt.body));
    assert.equal(noDebt.body.kind, 'NO_DEBT_CERTIFICATE');
    assert.match(noDebt.body.certificate.certificateNumber, /^CERT-/);
    const withDebt = await issue(DEBTOR.apt);
    assert.equal(withDebt.status, 201, JSON.stringify(withDebt.body));
    assert.equal(withDebt.body.kind, 'DEBT_STATEMENT');
    assert.match(withDebt.body.statement.statementNumber, /^DEBT-2026-\d{5}$/);
    assert.ok(withDebt.body.statement.totalDebtAgorot > 0);
    const missing = await issue('apt-does-not-exist');
    assert.ok(missing.status >= 400 && missing.status < 500);
    assert.match(missing.body.error, /[֐-׿]/, 'Hebrew error');
    assert.doesNotMatch(missing.body.error, /\/api\/|שגיאת שרת|\d{3}/, 'no path or status code');
  });

  it('public verification payload for a debt statement (pure)', () => {
    assert.deepEqual(
      buildPublicVerificationPayload({ kind: 'DEBT_STATEMENT', status: 'VALID', statementNumber: 'DEBT-2026-00007', totalDebtAgorot: 28000, asOfDate: '2026-11-15', issueDate: '2026-11-15' }),
      { status: 'VALID', documentType: 'DEBT_STATEMENT', documentTypeLabel: 'מסמך מצב חובות', documentNumber: 'DEBT-2026-00007', amountAgorot: 28000, date: '2026-11-15', asOfDate: '2026-11-15' }
    );
  });
});
