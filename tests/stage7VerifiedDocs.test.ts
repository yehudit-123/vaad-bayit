import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import {
  formatReceiptNumber,
  formatCertificateNumber,
  computePaymentMonthsBreakdown,
  evaluateNoDebtEligibility,
  buildPublicVerificationPayload,
  RECEIPT_NON_TAX_NOTICE
} from '../src/domain/verifiedDocuments';
import {
  signVerificationToken,
  verifyVerificationToken,
  SlidingWindowRateLimiter
} from '../server/lib/verifyTokens';
import type {
  Apartment,
  LedgerEntry,
  OwnerAccount,
  RateRecord
} from '../src/types';

const TEST_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('Stage 7: Receipts, No-Debt Certificates, HMAC Verification & Legacy Ledger Cleanup', () => {
  it('formats sequential receipt and certificate numbers with zero gaps/duplicates', () => {
    const seqs = [1, 2, 3, 42, 1000];
    const recNums = seqs.map((n) => formatReceiptNumber(n, 2026));
    const certNums = seqs.map((n) => formatCertificateNumber(n, 2026));

    assert.deepEqual(recNums, [
      'REC-2026-00001',
      'REC-2026-00002',
      'REC-2026-00003',
      'REC-2026-00042',
      'REC-2026-01000'
    ]);
    assert.deepEqual(certNums, [
      'CERT-2026-00001',
      'CERT-2026-00002',
      'CERT-2026-00003',
      'CERT-2026-00042',
      'CERT-2026-01000'
    ]);
    assert.equal(new Set(recNums).size, recNums.length);
    assert.equal(RECEIPT_NON_TAX_NOTICE, 'קבלה זו אינה חשבונית מס');
  });

  it('signs and verifies HMAC-SHA256 verification tokens and rejects tampered or malformed tokens', () => {
    const signed = signVerificationToken(undefined, TEST_SECRET);
    assert.match(signed.token, /^[a-f0-9]{32}\.[a-f0-9]{32}$/);

    const ok = verifyVerificationToken(signed.token, TEST_SECRET);
    assert.equal(ok.valid, true);
    if (ok.valid) {
      assert.equal(ok.tokenId, signed.tokenId);
    }

    // Tampered signature byte must fail
    const lastChar = signed.token.slice(-1);
    const flipped = lastChar === 'a' ? 'b' : 'a';
    const tampered = signed.token.slice(0, -1) + flipped;
    const badSig = verifyVerificationToken(tampered, TEST_SECRET);
    assert.equal(badSig.valid, false);

    // Wrong secret must fail
    const wrongSecret = verifyVerificationToken(
      signed.token,
      'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210'
    );
    assert.equal(wrongSecret.valid, false);

    // Malformed token rejected immediately
    const malformed = verifyVerificationToken('not-a-valid-token', TEST_SECRET);
    assert.equal(malformed.valid, false);
  });

  it('enforces sliding-window IP rate limiting on public verification endpoint', () => {
    const limiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 3 });
    const t0 = 1_700_000_000_000;

    assert.equal(limiter.check('1.2.3.4', t0).allowed, true);
    assert.equal(limiter.check('1.2.3.4', t0 + 1000).allowed, true);
    assert.equal(limiter.check('1.2.3.4', t0 + 2000).allowed, true);

    // 4th request inside window blocked
    const blocked = limiter.check('1.2.3.4', t0 + 3000);
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSeconds > 0);

    // Different IP still allowed
    assert.equal(limiter.check('5.6.7.8', t0 + 3000).allowed, true);

    // After window passes, original IP allowed again
    assert.equal(limiter.check('1.2.3.4', t0 + 61_000).allowed, true);
  });

  it('builds strictly PII-free public verification payloads for VALID, CANCELLED, and NOT_FOUND documents', () => {
    const validPayload = buildPublicVerificationPayload({
      kind: 'RECEIPT',
      status: 'VALID',
      receiptNumber: 'REC-2026-00007',
      amountAgorot: 56000,
      paymentDate: '2026-04-05',
      issueDate: '2026-04-05'
    });
    assert.equal(validPayload.status, 'VALID');
    assert.equal(validPayload.documentNumber, 'REC-2026-00007');
    assert.equal(validPayload.amountAgorot, 56000);
    assert.equal(validPayload.date, '2026-04-05');

    const cancelledPayload = buildPublicVerificationPayload({
      kind: 'RECEIPT',
      status: 'CANCELLED',
      receiptNumber: 'REC-2026-00007',
      amountAgorot: 56000,
      paymentDate: '2026-04-05',
      issueDate: '2026-04-05',
      cancelledAt: '2026-04-06T10:00:00.000Z'
    });
    assert.equal(cancelledPayload.status, 'CANCELLED');
    assert.equal(cancelledPayload.cancelledAt, '2026-04-06T10:00:00.000Z');

    const notFoundPayload = buildPublicVerificationPayload(null);
    assert.deepEqual(notFoundPayload, { status: 'NOT_FOUND' });

    // Strict zero-PII assertion: none of these keys may ever exist in public response
    const forbiddenKeys = [
      'ownerName',
      'accountName',
      'ownerEmail',
      'email',
      'phone',
      'phones',
      'apartmentNumber',
      'apartmentId',
      'apartmentsSummary',
      'ownerAccountId',
      'idNumber'
    ];
    for (const payload of [validPayload, cancelledPayload, notFoundPayload]) {
      const keys = Object.keys(payload);
      for (const forbidden of forbiddenKeys) {
        assert.ok(!keys.includes(forbidden), `Forbidden PII key leaked: ${forbidden}`);
      }
    }
  });

  it('computes per-apartment, per-month receipt breakdown for multi-apartment accounts', () => {
    const owner: OwnerAccount = {
      id: 'owner-multi',
      name: 'משפחת כהן',
      apartmentIds: ['apt-1', 'apt-2'],
      isMultipleApartments: true,
      authorizedUsers: [],
      phones: [],
      preferredChannel: 'whatsapp',
      kosherPhone: false,
      sharedCreditBalanceAgorot: 0
    };
    const apartments: Apartment[] = [
      {
        id: 'apt-1',
        apartmentNumber: 1,
        entrance: 'א',
        floor: 1,
        currentOwnerAccountId: 'owner-multi',
        isSplit: false,
        currentMultiplier: 1
      },
      {
        id: 'apt-2',
        apartmentNumber: 2,
        entrance: 'א',
        floor: 1,
        currentOwnerAccountId: 'owner-multi',
        isSplit: false,
        currentMultiplier: 1
      }
    ];
    const rates: RateRecord[] = [
      {
        id: 'rate-1',
        effectiveMonth: '2020-01',
        amountAgorot: 14000,
        reason: 'בסיס',
        approvedByAdmin: 'admin',
        createdAt: '2020-01-01T00:00:00Z'
      }
    ];
    const ownershipRecords = apartments.map((a) => ({
      id: `own-${a.id}`,
      apartmentId: a.id,
      ownerAccountId: owner.id,
      ownerName: owner.name,
      startDate: '2026-01-01',
      endDate: null,
      createdAdminEmail: 'admin'
    }));

    const payment: LedgerEntry = {
      id: 'pay-multi-1',
      type: 'PAYMENT',
      paymentStatus: 'CONFIRMED',
      ownerAccountId: owner.id,
      apartmentId: 'apt-1',
      effectiveMonth: '2026-01',
      date: '2026-01-10',
      amountAgorot: 56000, // Covers 2026-01 & 2026-02 for BOTH apt-1 and apt-2 (4 * 140 ILS)
      paymentMethod: 'BANK_TRANSFER',
      createdAt: '2026-01-10T10:00:00Z'
    };

    const rows = computePaymentMonthsBreakdown({
      payment,
      owner,
      ownerApartments: apartments,
      rates,
      ownerLedger: [payment],
      occupancyRecords: [],
      ownershipRecords
    });

    assert.equal(rows.length, 4);
    assert.equal(rows.reduce((sum, r) => sum + r.amountAgorot, 0), 56000);
    assert.deepEqual(
      rows.map((r) => `${r.month}:${r.apartmentLabel}`),
      [
        '2026-01:דירה א׳-1',
        '2026-01:דירה א׳-2',
        '2026-02:דירה א׳-1',
        '2026-02:דירה א׳-2'
      ]
    );
  });

  it('enforces no-debt certificate eligibility rule strictly as of the chosen date', () => {
    const owner: OwnerAccount = {
      id: 'owner-5',
      name: 'דוד לוי',
      apartmentIds: ['apt-5'],
      isMultipleApartments: false,
      authorizedUsers: [],
      phones: [],
      preferredChannel: 'whatsapp',
      kosherPhone: false,
      sharedCreditBalanceAgorot: 0
    };
    const apt: Apartment = {
      id: 'apt-5',
      apartmentNumber: 5,
      entrance: 'א',
      floor: 2,
      currentOwnerAccountId: 'owner-5',
      isSplit: false,
      currentMultiplier: 1
    };
    const rates: RateRecord[] = [
      {
        id: 'rate-1',
        effectiveMonth: '2020-01',
        amountAgorot: 14000,
        reason: 'בסיס',
        approvedByAdmin: 'admin',
        createdAt: '2020-01-01T00:00:00Z'
      }
    ];
    const ownershipRecords = [
      {
        id: 'own-5',
        apartmentId: 'apt-5',
        ownerAccountId: 'owner-5',
        ownerName: owner.name,
        startDate: '2026-01-01',
        endDate: null,
        createdAdminEmail: 'admin'
      }
    ];
    // Paid 3 months (Jan + Feb + Mar 2026 = 420 ILS) on 2026-02-05. SPEC A5: a no-debt certificate
    // requires every month up to and including NEXT month to be paid.
    const ledger: LedgerEntry[] = [
      {
        id: 'pay-5-1',
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        ownerAccountId: 'owner-5',
        apartmentId: 'apt-5',
        effectiveMonth: '2026-01',
        date: '2026-02-05',
        amountAgorot: 42000,
        paymentMethod: 'BANK_TRANSFER',
        createdAt: '2026-02-05T10:00:00Z'
      }
    ];

    // As of 2026-02-28: Jan, Feb and next month Mar paid -> ELIGIBLE (0 debt)
    const okFeb = evaluateNoDebtEligibility({
      apartment: apt,
      owner,
      ownerApartments: [apt],
      rates,
      ownerLedger: ledger,
      occupancyRecords: [],
      ownershipRecords,
      asOfDateIso: '2026-02-28'
    });
    assert.equal(okFeb.eligible, true);
    assert.equal(okFeb.apartmentDebtAgorot, 0);

    // As of 2026-03-15: next month April is unpaid (140 ILS debt) -> REJECTED
    const debtMar = evaluateNoDebtEligibility({
      apartment: apt,
      owner,
      ownerApartments: [apt],
      rates,
      ownerLedger: ledger,
      occupancyRecords: [],
      ownershipRecords,
      asOfDateIso: '2026-03-15'
    });
    assert.equal(debtMar.eligible, false);
    assert.equal(debtMar.apartmentDebtAgorot, 14000);
    assert.ok((debtMar.reason || '').includes('חוב פתוח'));

    // As of 2026-01-31 (before the Feb 5 payment arrived): Jan and next month Feb unpaid -> REJECTED
    const debtBeforePayment = evaluateNoDebtEligibility({
      apartment: apt,
      owner,
      ownerApartments: [apt],
      rates,
      ownerLedger: ledger,
      occupancyRecords: [],
      ownershipRecords,
      asOfDateIso: '2026-01-31'
    });
    assert.equal(debtBeforePayment.eligible, false);
    assert.equal(debtBeforePayment.apartmentDebtAgorot, 28000);
  });

  it('verifies zero legacy ledger_entries references remain in active code or rules and Firestore connection settings are untouched', () => {
    const root = process.cwd();
    const rulesText = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
    const blueprintText = fs.readFileSync(path.join(root, 'firebase-blueprint.json'), 'utf8');
    const firebaseClientText = fs.readFileSync(path.join(root, 'src', 'firebase.ts'), 'utf8');

    assert.ok(!rulesText.includes('ledger_entries'));
    assert.ok(!blueprintText.includes('ledger_entries'));
    assert.ok(rulesText.includes('match /counters/{counterId}'));
    assert.match(rulesText, /match \/no_debt_certificates\/\{certId\}[\s\S]*allow read: if isAdmin\(\)/);

    // Confirm src/firebase.ts connection settings remain untouched
    assert.ok(firebaseClientText.includes('experimentalAutoDetectLongPolling: true'));
  });
});
