import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  accountMonthlyChargeAgorot,
  beyondLimitCreditAgorot,
  MAX_PREPAID_MONTHS,
  payableNowAgorot,
  prepaidCreditAgorot,
  prepaymentWarningText
} from '../src/domain/prepaymentLimit';

/** SPEC A5 prepayment limit: payable up to 12 months ahead (payment window), warning beyond it. */
describe('Prepayment limit (12 months, payment window)', () => {
  const ms = (month: string, required: number, special = 0, adjustments = 0) =>
    ({ month, requiredAmountAgorot: required, specialChargesAgorot: special, adjustmentsAgorot: adjustments } as any);
  const summary = (overrides: Record<string, unknown> = {}) => ({
    totalBalanceAgorot: 0,
    totalDebtAgorot: 0,
    pendingStandingOrderDebtAgorot: 0,
    openForPaymentAgorot: 0,
    beyondOpenWindowCreditAgorot: 0,
    apartmentsBreakdown: [
      { apartmentId: 'a1', isCurrentOwner: true, currentMonthRequiredAgorot: 99999 },
      { apartmentId: 'a2', isCurrentOwner: true, currentMonthRequiredAgorot: 28000 },
      { apartmentId: 'old', isCurrentOwner: false, currentMonthRequiredAgorot: 14000 }
    ],
    monthStatusesByYear: { '2026': { a1: [ms('2026-12', 19000, 5000)], a2: [ms('2026-12', 28000)] } },
    ...overrides
  }) as any;

  it('monthly charge: base charge of current apartments, without special charges', () => {
    assert.equal(MAX_PREPAID_MONTHS, 12);
    assert.equal(accountMonthlyChargeAgorot(summary(), '2026-12'), 14000 + 28000);
    assert.equal(accountMonthlyChargeAgorot(null, '2026-12'), 0);
  });

  it('prepaid credit counts credit beyond the due window, not debt', () => {
    assert.equal(prepaidCreditAgorot(summary({ totalBalanceAgorot: 84000 })), 84000);
    assert.equal(prepaidCreditAgorot(summary({ totalBalanceAgorot: -42000, totalDebtAgorot: 42000 })), 0);
    assert.equal(prepaidCreditAgorot(summary({ totalBalanceAgorot: 0, pendingStandingOrderDebtAgorot: 14000 })), 14000);
  });

  it('payable now = debt (arrears + pending standing order) + open months; closed months are not payable', () => {
    assert.equal(payableNowAgorot(summary({ totalDebtAgorot: 28000, pendingStandingOrderDebtAgorot: 14000, openForPaymentAgorot: 154000 })), 196000);
    assert.equal(payableNowAgorot(summary()), 0, 'already 12 months ahead: nothing payable');
    assert.equal(payableNowAgorot(null), 0);
  });

  it('warning only when credit lies beyond 12 months ahead', () => {
    assert.equal(beyondLimitCreditAgorot(summary()), 0);
    assert.equal(prepaymentWarningText('משפחת כהן', 0, 14000), null, 'exactly up to month 12 is allowed');
    const text = prepaymentWarningText('משפחת כהן', 28000, 14000)!;
    assert.match(text, /"משפחת כהן".*₪280\.00 \(כ-2 חודשים\) מעבר ל-12 החודשים/);
    assert.match(text, /התשלום נרשם כי הכסף כבר התקבל/);
  });
});
