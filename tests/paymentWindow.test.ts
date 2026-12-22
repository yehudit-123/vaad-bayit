import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeAllocation } from '../src/domain/allocation';
import { buildOwnerAccountSummary, combineOwnerMonthStatuses } from '../src/domain/summaries';
import { countMonthsInArrears } from '../src/domain/reports';
import { countOwnerMonthsInArrears } from '../src/domain/notificationRules';
import { evaluateNoDebtEligibility } from '../src/domain/verifiedDocuments';
import { payableNowAgorot, beyondLimitCreditAgorot } from '../src/domain/prepaymentLimit';
import { maxCardNetAgorot } from '../src/domain/cardFees';
import { coveredStatusFor, lastDueMonth, lastOpenMonth, paymentWindowOf, statusForMissingMonth } from '../src/domain/paymentWindow';
import type { Apartment, LedgerEntry, OwnerAccount, OwnershipHistoryRecord, RateRecord } from '../src/types';

/**
 * SPEC A5 payment window, boundaries: current month and NEXT month are due (debt when unpaid),
 * 2..12 months ahead are OPEN ("פתוח לתשלום", not debt), 13+ ahead are CLOSED ("סגור לתשלום").
 * Current month in these tests: 2026-06 (next 2026-07, month 12 = 2027-06, month 13 = 2027-07).
 */
const CURRENT = '2026-06';
const RATE = 14000;

const rates: RateRecord[] = [{ id: 'r', effectiveMonth: '2022-01', amountAgorot: RATE, reason: 'בסיס', approvedByAdmin: 'a', createdAt: '' }];
const apt: Apartment = { id: 'apt-w', apartmentNumber: 31, entrance: 'א', floor: 1, currentOwnerAccountId: 'own-w', isSplit: false, currentMultiplier: 1 };
const owner = (standingOrder = false): OwnerAccount => ({
  id: 'own-w', name: 'בעלים חלון', apartmentIds: ['apt-w'], isMultipleApartments: false, authorizedUsers: [], phones: [],
  preferredChannel: 'whatsapp', kosherPhone: false, sharedCreditBalanceAgorot: 0,
  ...(standingOrder ? { standingOrder: { active: true, amountAgorot: RATE, dayOfMonth: 28 } } : {})
} as OwnerAccount);
const ownership: OwnershipHistoryRecord[] = [
  { id: 'o', apartmentId: 'apt-w', ownerAccountId: 'own-w', ownerName: 'בעלים חלון', startDate: '2026-01-01', endDate: null } as any
];
const pay = (months: number, extra = 0): LedgerEntry[] => [{
  id: 'p1', type: 'PAYMENT', paymentStatus: 'CONFIRMED', ownerAccountId: 'own-w', apartmentId: 'apt-w',
  effectiveMonth: '2026-01', date: '2026-01-05', amountAgorot: months * RATE + extra, createdAt: '2026-01-05'
}];

function alloc(ledger: LedgerEntry[], standingOrder = false) {
  return computeAllocation(owner(standingOrder), [apt], rates, ledger, [], ownership, { targetMonth: CURRENT });
}
const statusOf = (a: ReturnType<typeof alloc>, month: string) => a.apartmentStatuses['apt-w'].find((m) => m.month === month);
function summary(ledger: LedgerEntry[], standingOrder = false) {
  return buildOwnerAccountSummary({
    owner: owner(standingOrder), ownerApartments: [apt], rates, ownerLedger: ledger, occupancyRecords: [], ownershipRecords: ownership,
    currentMonth: CURRENT, nowIso: '2026-06-15T10:00:00Z'
  });
}

describe('Payment window: debt through next month, open to month 12, closed from month 13', () => {
  it('window boundaries: current, next, two ahead, month 12, month 13 (and the past)', () => {
    assert.equal(lastDueMonth(CURRENT), '2026-07');
    assert.equal(lastOpenMonth(CURRENT), '2027-06');
    assert.equal(paymentWindowOf('2026-01', CURRENT), 'DUE');
    assert.equal(paymentWindowOf('2026-06', CURRENT), 'DUE', 'current month');
    assert.equal(paymentWindowOf('2026-07', CURRENT), 'DUE', 'next month');
    assert.equal(paymentWindowOf('2026-08', CURRENT), 'OPEN', 'two months ahead');
    assert.equal(paymentWindowOf('2027-06', CURRENT), 'OPEN', 'month 12');
    assert.equal(paymentWindowOf('2027-07', CURRENT), 'CLOSED', 'month 13');
    assert.equal(paymentWindowOf('2026-01', '2026-12'), 'DUE');
    assert.equal(paymentWindowOf('2027-01', '2026-12'), 'DUE', 'next month across a year boundary');
    assert.equal(paymentWindowOf('2027-12', '2026-12'), 'OPEN');
    assert.equal(paymentWindowOf('2028-01', '2026-12'), 'CLOSED');
    assert.equal(statusForMissingMonth('2027-07', CURRENT), 'CLOSED');
  });

  it('paid through the current month: next month is debt, months 2-12 open, month 13 closed', () => {
    const a = alloc(pay(6));
    assert.equal(statusOf(a, '2026-06')?.status, 'PAID');
    assert.equal(statusOf(a, '2026-07')?.status, 'DEBT', 'next month unpaid = debt');
    assert.equal(statusOf(a, '2026-08')?.status, 'OPEN');
    assert.equal(statusOf(a, '2027-06')?.status, 'OPEN', 'month 12');
    assert.equal(statusOf(a, '2027-07')?.status, 'CLOSED', 'month 13');
    assert.equal(statusOf(a, '2027-12')?.status, 'CLOSED', 'evaluated through the end of next year');
    assert.equal(a.totalDebtAgorot, RATE, 'only next month is debt');
    assert.equal(a.openForPaymentAgorot, 11 * RATE);
    assert.equal(a.totalBalanceAgorot, -RATE);
    assert.equal(a.coveredUntilMonth, '2026-06');
  });

  it('paid through next month: no debt, although 11 open months are unpaid', () => {
    const a = alloc(pay(7));
    assert.equal(statusOf(a, '2026-07')?.status, 'PAID', 'next month paid is "שולם", not "שולם מראש"');
    assert.equal(statusOf(a, '2026-08')?.status, 'OPEN');
    assert.equal(a.totalDebtAgorot, 0);
    assert.equal(a.pendingStandingOrderDebtAgorot, 0);
    assert.equal(a.totalBalanceAgorot, 0);
    assert.equal(a.openForPaymentAgorot, 11 * RATE);
  });

  it('nothing paid: arrears are every month up to and including next month', () => {
    const a = alloc([]);
    assert.equal(a.totalDebtAgorot, 7 * RATE, 'Jan..Jul 2026');
    assert.equal(statusOf(a, '2026-01')?.status, 'DEBT');
    assert.equal(statusOf(a, '2026-08')?.status, 'OPEN');
  });

  it('allocation is unchanged: a payment beyond the debt covers open months in order (partial open month stays OPEN)', () => {
    const a = alloc(pay(7 + 3, 7000));
    for (const m of ['2026-08', '2026-09', '2026-10']) assert.equal(statusOf(a, m)?.status, 'PREPAID', m);
    const partial = statusOf(a, '2026-11')!;
    assert.equal(partial.status, 'OPEN', 'a partly paid open month is open, not debt');
    assert.equal(partial.allocatedAmountAgorot, 7000);
    assert.equal(a.totalDebtAgorot, 0);
    assert.equal(a.openForPaymentAgorot, 8 * RATE - 7000);
    assert.equal(a.totalBalanceAgorot, 3 * RATE + 7000);
  });

  it('credit beyond month 12 (money already arrived) covers closed months and is reported', () => {
    const a = alloc(pay(7 + 11 + 2));
    assert.equal(statusOf(a, '2027-06')?.status, 'PREPAID', 'month 12 covered');
    assert.equal(statusOf(a, '2027-07')?.status, 'PREPAID', 'money that arrived still covers month 13');
    assert.equal(statusOf(a, '2027-09')?.status, 'CLOSED');
    assert.equal(a.openForPaymentAgorot, 0);
    assert.equal(a.beyondOpenWindowCreditAgorot, 2 * RATE);
  });

  it('standing order: next month waits for it ("ממתין להוראת קבע"), not arrears', () => {
    const a = alloc(pay(6), true);
    assert.equal(statusOf(a, '2026-07')?.status, 'EXPECTED');
    assert.equal(a.totalDebtAgorot, 0);
    assert.equal(a.pendingStandingOrderDebtAgorot, RATE);
    const noOrder = alloc(pay(5)); // without a standing order the current month is plain arrears
    assert.equal(statusOf(noOrder, '2026-06')?.status, 'DEBT');
  });

  it('summaries, debtors report, reminders, combined status and card limit all follow the window', () => {
    const behind = summary(pay(6));
    assert.equal(behind.totalDebtAgorot, RATE);
    assert.equal(behind.apartmentsBreakdown[0].debtAgorot, RATE);
    assert.equal(behind.openForPaymentAgorot, 11 * RATE);
    assert.equal(countMonthsInArrears(behind, CURRENT), 1, 'debtors report counts next month');
    assert.equal(countOwnerMonthsInArrears(behind), 1, 'reminders count next month only');
    assert.equal(payableNowAgorot(behind), 12 * RATE, 'debt + 11 open months');
    assert.equal(maxCardNetAgorot(payableNowAgorot(behind)), 12 * RATE, 'card maximum never reaches month 13');

    const upToDate = summary(pay(7));
    assert.equal(upToDate.totalDebtAgorot, 0);
    assert.equal(countMonthsInArrears(upToDate, CURRENT), 0);
    assert.equal(countOwnerMonthsInArrears(upToDate), 0, 'never remind about open months');
    assert.equal(beyondLimitCreditAgorot(upToDate), 0);

    const rows = (status: string) => [{ apartmentId: 'x', apartmentNumber: 1, month: '2026-09', status, isOutsideOwnership: false } as any];
    assert.equal(combineOwnerMonthStatuses(rows('OPEN'), '2026-09', CURRENT), 'OPEN');
    assert.equal(combineOwnerMonthStatuses(rows('CLOSED'), '2027-09', CURRENT), 'CLOSED');
  });

  it('no-debt certificate: requires next month paid; open months do not block it', () => {
    const base = { apartment: apt, owner: owner(), ownerApartments: [apt], rates, occupancyRecords: [], ownershipRecords: ownership, asOfDateIso: '2026-06-15' };
    const behind = evaluateNoDebtEligibility({ ...base, ownerLedger: pay(6) });
    assert.equal(behind.eligible, false, 'next month unpaid = debt');
    const upToDate = evaluateNoDebtEligibility({ ...base, ownerLedger: pay(7) });
    assert.equal(upToDate.eligible, true, 'open months 2-12 ahead are not debt');
  });
});

describe('fix/feedback-1 #5: "שולם" vs "שולם מראש" follows the payment window', () => {
  it('past, current and next month paid are PAID; two months ahead onward are PREPAID', () => {
    assert.equal(coveredStatusFor('2026-01', '2026-06'), 'PAID');
    assert.equal(coveredStatusFor('2026-06', '2026-06'), 'PAID');
    assert.equal(coveredStatusFor('2026-07', '2026-06'), 'PAID', 'next month');
    assert.equal(coveredStatusFor('2026-08', '2026-06'), 'PREPAID', 'two months ahead (open)');
    assert.equal(coveredStatusFor('2027-07', '2026-06'), 'PREPAID', 'closed window, money already arrived');
  });
});
