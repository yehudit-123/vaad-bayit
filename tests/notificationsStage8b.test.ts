import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { adminDb, storageBucket, cleanFirestoreData } from '../server/lib/firebase';
import { patchFirebaseForTests } from './helpers/inMemoryFirestore';

// Isolate 100% from live Firestore BEFORE importing runners/dispatchers (0 live reads)
const { memDb } = patchFirebaseForTests(adminDb, storageBucket);

import {
  STARTER_NOTIFICATION_RULES,
  buildDebtorPublishMessage,
  buildTemplateVarsForOwner,
  buildWhatsAppShareUrl,
  countOwnerMonthsInArrears,
  countUnpaidApartments,
  evaluateDebtorPublishCandidates,
  isOnlyCoveredByExpectedStandingOrder,
  isRuleScheduledDueToday,
  renderRuleTemplate,
  selectManualAudience,
  selectRuleAudience
} from '../src/domain/notificationRules';
import { zonedTimeToUtc } from '../src/domain/sendRules';
import {
  ensureStarterRulesExist,
  evaluateScheduledNotificationRules,
  sendAdminTestNotification
} from '../server/lib/notificationRulesRunner';
import { processNotificationQueue } from '../server/lib/notificationDispatcher';
import { createDefaultChannelRegistry } from '../server/lib/notificationChannels';
import type { OwnerAccount, OwnerAccountSummary, ApartmentMonthStatus } from '../src/types';
import type { NotificationRule, NotificationSendLogEntry } from '../src/types/notifications';

function makeMonth(
  aptId: string,
  aptNum: number,
  month: string,
  status: ApartmentMonthStatus['status'],
  requiredAgorot = 14000
): ApartmentMonthStatus {
  const allocated = status === 'PAID' || status === 'PREPAID' ? requiredAgorot : status === 'PARTIAL' ? 7000 : 0;
  return {
    apartmentId: aptId,
    apartmentNumber: aptNum,
    month,
    status,
    requiredAmountAgorot: requiredAgorot,
    allocatedAmountAgorot: allocated,
    remainingDebtAgorot: status === 'DEBT' ? requiredAgorot : status === 'PARTIAL' ? 7000 : 0,
    multiplier: 1,
    baseRateAgorot: 14000,
    specialChargesAgorot: 0,
    adjustmentsAgorot: 0,
    isOutsideOwnership: false,
    hasExpectedPayment: status === 'EXPECTED'
  };
}

function makeSummary(overrides: Partial<OwnerAccountSummary> & { ownerAccountId: string; ownerName: string }): OwnerAccountSummary {
  return {
    apartmentIds: ['apt-1'],
    apartmentNumbers: [1],
    isMultipleApartments: false,
    totalBalanceAgorot: 0,
    totalDebtAgorot: 0,
    pendingStandingOrderDebtAgorot: 0,
    unallocatedCreditAgorot: 0,
    sharedCreditBalanceAgorot: 0,
    coveredUntilMonth: '2026-04',
    confirmedPaymentsNetAgorot: 56000,
    expectedPendingCount: 0,
    expectedPendingAgorot: 0,
    currentMonthCollectedAgorot: 14000,
    earliestOwnershipStartMonth: '2025-01',
    monthStatusesByYear: {},
    apartmentsBreakdown: [
      {
        apartmentId: 'apt-1',
        apartmentNumber: 1,
        entrance: 'א',
        floor: 1,
        isSplit: false,
        currentMultiplier: 1,
        debtAgorot: 0,
        pendingStandingOrderDebtAgorot: 0,
        coveredUntilMonth: '2026-04',
        currentMonthStatus: 'PAID',
        nextMonthStatus: 'PREPAID',
        currentMonthRequiredAgorot: 14000,
        currentMonthAllocatedAgorot: 14000
      }
    ],
    recentPayments: [],
    updatedAt: '2026-04-15T10:00:00.000Z',
    ...overrides
  };
}

const SAMPLE_SUMMARIES: OwnerAccountSummary[] = [
  // 1. Fully paid owner (entrance א)
  makeSummary({
    ownerAccountId: 'own-paid',
    ownerName: 'דוד כהן',
    apartmentIds: ['apt-1'],
    apartmentNumbers: [1],
    totalDebtAgorot: 0,
    coveredUntilMonth: '2026-06',
    monthStatusesByYear: {
      '2026': {
        'apt-1': [
          makeMonth('apt-1', 1, '2026-01', 'PAID'),
          makeMonth('apt-1', 1, '2026-02', 'PAID'),
          makeMonth('apt-1', 1, '2026-03', 'PAID'),
          makeMonth('apt-1', 1, '2026-04', 'PAID')
        ]
      }
    }
  }),
  // 2. Owner whose ONLY open month is covered by an EXPECTED standing order (entrance א)
  makeSummary({
    ownerAccountId: 'own-expected-only',
    ownerName: 'שרה לוי',
    apartmentIds: ['apt-2'],
    apartmentNumbers: [2],
    totalDebtAgorot: 0,
    pendingStandingOrderDebtAgorot: 14000,
    expectedPendingCount: 1,
    expectedPendingAgorot: 14000,
    coveredUntilMonth: '2026-03',
    apartmentsBreakdown: [
      {
        apartmentId: 'apt-2',
        apartmentNumber: 2,
        entrance: 'א',
        floor: 1,
        isSplit: false,
        currentMultiplier: 1,
        debtAgorot: 0,
        pendingStandingOrderDebtAgorot: 14000,
        coveredUntilMonth: '2026-03',
        currentMonthStatus: 'EXPECTED',
        nextMonthStatus: 'DEBT',
        currentMonthRequiredAgorot: 14000,
        currentMonthAllocatedAgorot: 0
      }
    ],
    monthStatusesByYear: {
      '2026': {
        'apt-2': [
          makeMonth('apt-2', 2, '2026-01', 'PAID'),
          makeMonth('apt-2', 2, '2026-02', 'PAID'),
          makeMonth('apt-2', 2, '2026-03', 'PAID'),
          makeMonth('apt-2', 2, '2026-04', 'EXPECTED')
        ]
      }
    }
  }),
  // 3. Owner with 1 month real arrears (PARTIAL) (entrance ב)
  makeSummary({
    ownerAccountId: 'own-arrears-1m',
    ownerName: 'אבי מזרחי',
    apartmentIds: ['apt-8'],
    apartmentNumbers: [8],
    totalDebtAgorot: 7000,
    coveredUntilMonth: '2026-03',
    apartmentsBreakdown: [
      {
        apartmentId: 'apt-8',
        apartmentNumber: 8,
        entrance: 'ב',
        floor: 2,
        isSplit: false,
        currentMultiplier: 1,
        debtAgorot: 7000,
        pendingStandingOrderDebtAgorot: 0,
        coveredUntilMonth: '2026-03',
        currentMonthStatus: 'PARTIAL',
        nextMonthStatus: 'DEBT',
        currentMonthRequiredAgorot: 14000,
        currentMonthAllocatedAgorot: 7000
      }
    ],
    monthStatusesByYear: {
      '2026': {
        'apt-8': [
          makeMonth('apt-8', 8, '2026-01', 'PAID'),
          makeMonth('apt-8', 8, '2026-02', 'PAID'),
          makeMonth('apt-8', 8, '2026-03', 'PAID'),
          makeMonth('apt-8', 8, '2026-04', 'PARTIAL')
        ]
      }
    }
  }),
  // 4. Owner with 3 months real arrears across 2 apartments (entrance ג)
  makeSummary({
    ownerAccountId: 'own-arrears-3m',
    ownerName: 'יוסי אברהם',
    apartmentIds: ['apt-15', 'apt-16'],
    apartmentNumbers: [15, 16],
    isMultipleApartments: true,
    totalDebtAgorot: 84000,
    coveredUntilMonth: '2026-01',
    apartmentsBreakdown: [
      {
        apartmentId: 'apt-15',
        apartmentNumber: 15,
        entrance: 'ג',
        floor: 1,
        isSplit: false,
        currentMultiplier: 1,
        debtAgorot: 42000,
        pendingStandingOrderDebtAgorot: 0,
        coveredUntilMonth: '2026-01',
        currentMonthStatus: 'DEBT',
        nextMonthStatus: 'DEBT',
        currentMonthRequiredAgorot: 14000,
        currentMonthAllocatedAgorot: 0
      },
      {
        apartmentId: 'apt-16',
        apartmentNumber: 16,
        entrance: 'ג',
        floor: 2,
        isSplit: false,
        currentMultiplier: 1,
        debtAgorot: 42000,
        pendingStandingOrderDebtAgorot: 0,
        coveredUntilMonth: '2026-01',
        currentMonthStatus: 'DEBT',
        nextMonthStatus: 'DEBT',
        currentMonthRequiredAgorot: 14000,
        currentMonthAllocatedAgorot: 0
      }
    ],
    monthStatusesByYear: {
      '2026': {
        'apt-15': [
          makeMonth('apt-15', 15, '2026-01', 'PAID'),
          makeMonth('apt-15', 15, '2026-02', 'DEBT'),
          makeMonth('apt-15', 15, '2026-03', 'DEBT'),
          makeMonth('apt-15', 15, '2026-04', 'DEBT')
        ],
        'apt-16': [
          makeMonth('apt-16', 16, '2026-01', 'PAID'),
          makeMonth('apt-16', 16, '2026-02', 'DEBT'),
          makeMonth('apt-16', 16, '2026-03', 'DEBT'),
          makeMonth('apt-16', 16, '2026-04', 'DEBT')
        ]
      }
    }
  }),
  // 5. Archived owner (never included in active audience)
  makeSummary({
    ownerAccountId: 'own-archived',
    ownerName: 'דייר עבר',
    archived: true,
    totalDebtAgorot: 28000
  })
];

describe('Stage 8b — Notification Rules Engine, EXPECTED Exclusion & Publishing Governance', () => {
  beforeEach(() => {
    memDb.reset();
  });

  it('1. Audience selection reads owner_summaries only and strictly excludes EXPECTED standing-order accounts from debt reminders', () => {
    const expectedOnly = SAMPLE_SUMMARIES.find((s) => s.ownerAccountId === 'own-expected-only')!;
    assert.equal(isOnlyCoveredByExpectedStandingOrder(expectedOnly), true);
    assert.equal(countOwnerMonthsInArrears(expectedOnly), 0);

    // 'all' includes active non-archived owners (4)
    const allAudience = selectRuleAudience({ audience: 'all' }, SAMPLE_SUMMARIES);
    assert.deepEqual(
      allAudience.map((s) => s.ownerAccountId).sort(),
      ['own-arrears-1m', 'own-arrears-3m', 'own-expected-only', 'own-paid']
    );

    // 'in_arrears' strictly excludes paid, archived, AND EXPECTED-only account
    const inArrears = selectRuleAudience({ audience: 'in_arrears' }, SAMPLE_SUMMARIES);
    assert.deepEqual(
      inArrears.map((s) => s.ownerAccountId).sort(),
      ['own-arrears-1m', 'own-arrears-3m']
    );

    // 'arrears_months_gte' with Y=2 selects only 3-month debtor (not 1-month or EXPECTED-only)
    const arrears2Plus = selectRuleAudience(
      { audience: 'arrears_months_gte', minArrearsMonths: 2 },
      SAMPLE_SUMMARIES
    );
    assert.deepEqual(arrears2Plus.map((s) => s.ownerAccountId), ['own-arrears-3m']);

    // 'specific_account' targets the exact account
    const specific = selectRuleAudience(
      { audience: 'specific_account', specificOwnerAccountId: 'own-paid' },
      SAMPLE_SUMMARIES
    );
    assert.deepEqual(specific.map((s) => s.ownerAccountId), ['own-paid']);

    // Manual entrance filter + excludeExpectedOnlyDebt
    const entA = selectManualAudience(
      { scope: 'entrance', entrance: 'א', excludeExpectedOnlyDebt: true },
      SAMPLE_SUMMARIES
    );
    assert.deepEqual(entA.map((s) => s.ownerAccountId), ['own-paid']);

    // Unpaid apartment count excludes EXPECTED-only apartment (1 + 2 = 3 apartments)
    assert.equal(countUnpaidApartments(SAMPLE_SUMMARIES), 3);
  });

  it('2. Template variables {name}, {debt_amount}, {months_in_arrears}, {unpaid_count}, {covered_until} render accurately', () => {
    const debtor = SAMPLE_SUMMARIES.find((s) => s.ownerAccountId === 'own-arrears-3m')!;
    const vars = buildTemplateVarsForOwner(debtor, SAMPLE_SUMMARIES, 'בניין לדוגמה');
    const rendered = renderRuleTemplate(
      'שלום {name}, יתרת חוב {debt_amount} ({months_in_arrears} חודשים). סה״כ {unpaid_count} דירות לא שילמו. מכוסה עד {covered_until}.',
      vars
    );

    assert.ok(rendered.includes('יוסי אברהם'));
    assert.ok(rendered.includes('₪840.00'));
    assert.ok(rendered.includes('3 חודשים'));
    assert.ok(rendered.includes('3 דירות לא שילמו'));
    assert.ok(rendered.includes('ינואר 2026'));
  });

  it('3. Starter templates include all A9 required rules and schedule matching works for day_of_month & days_before_month_end', () => {
    assert.equal(STARTER_NOTIFICATION_RULES.length, 7);
    const keys = new Set(STARTER_NOTIFICATION_RULES.map((r) => r.starterKey));
    assert.ok(keys.has('gentle-month-end'));
    assert.ok(keys.has('arrears-stage-1'));
    assert.ok(keys.has('arrears-stage-2'));
    assert.ok(keys.has('anonymous-unpaid-count'));
    assert.ok(keys.has('rate-or-special-charge'));
    assert.ok(keys.has('payment-receipt'));
    assert.ok(keys.has('service-call-update'));

    // April has 30 days -> 3 days before month end = April 27
    const apr27 = zonedTimeToUtc(2026, 4, 27, 10, 0);
    const apr26 = zonedTimeToUtc(2026, 4, 26, 10, 0);
    const gentleRule = STARTER_NOTIFICATION_RULES.find((r) => r.starterKey === 'gentle-month-end')!;
    assert.equal(isRuleScheduledDueToday(gentleRule, apr27).due, true);
    assert.equal(isRuleScheduledDueToday(gentleRule, apr26).due, false);

    // Day 15 of month triggers stage-2 arrears rule
    const apr15 = zonedTimeToUtc(2026, 4, 15, 11, 0);
    const stage2Rule = STARTER_NOTIFICATION_RULES.find((r) => r.starterKey === 'arrears-stage-2')!;
    assert.equal(isRuleScheduledDueToday(stage2Rule, apr15).due, true);
    assert.equal(isRuleScheduledDueToday(stage2Rule, apr26).due, false);
  });

  it('4. Scheduled rules runner is idempotent, skips owner_summaries when no rule is due, and delivers via Stage 8a dispatcher', async () => {
    await ensureStarterRulesExist('admin@example.com');

    // Seed owner_summaries & owner_accounts in isolated memory DB
    for (const s of SAMPLE_SUMMARIES) {
      await adminDb.collection('owner_summaries').doc(s.ownerAccountId).set(cleanFirestoreData(s));
      const ownerDoc: OwnerAccount = {
        id: s.ownerAccountId,
        name: s.ownerName,
        apartmentIds: s.apartmentIds,
        isMultipleApartments: s.isMultipleApartments,
        authorizedUsers: [{ email: `${s.ownerAccountId}@example.com`, fullName: s.ownerName, relationship: 'בעלים' }],
        phones: ['0500000001'],
        phoneType: s.ownerAccountId === 'own-arrears-3m' ? 'kosher_or_landline' : 'smartphone', // kosher -> voice
        sharedCreditBalanceAgorot: 0,
        archived: s.archived
      };
      await adminDb.collection('owner_accounts').doc(s.ownerAccountId).set(cleanFirestoreData(ownerDoc));
    }

    // On April 12 (no scheduled rule due: starters are day 5, 15, and 3 days before end)
    const apr12 = zonedTimeToUtc(2026, 4, 12, 10, 0);
    const quietRun = await evaluateScheduledNotificationRules({ now: apr12 });
    assert.equal(quietRun.rulesDueCount, 0);
    assert.equal(quietRun.rulesEnqueuedCount, 0);

    // On April 15 at 11:00 (Wednesday — allowed send window) -> stage-2 (2+ months) is due
    const apr15 = zonedTimeToUtc(2026, 4, 15, 11, 0);
    const dueRun = await evaluateScheduledNotificationRules({ now: apr15 });
    assert.equal(dueRun.rulesDueCount, 1);
    assert.equal(dueRun.rulesEnqueuedCount, 1); // ONLY own-arrears-3m (excludes EXPECTED-only & 1-month!)

    // Re-running on same day is strictly idempotent (already marked lastRunPeriodKey)
    const secondRun = await evaluateScheduledNotificationRules({ now: apr15 });
    assert.equal(secondRun.rulesDueCount, 0);
    assert.equal(secondRun.rulesEnqueuedCount, 0);

    // Dispatch queued event via Stage 8a dispatcher
    const dispatchRes = await processNotificationQueue({
      now: apr15,
      registry: createDefaultChannelRegistry()
    });
    assert.equal(dispatchRes.mockCount, 2); // email + voice

    const logsSnap = await adminDb.collection('notification_send_log').get();
    assert.equal(logsSnap.size, 2);
    const logs = logsSnap.docs.map((d) => d.data() as NotificationSendLogEntry);
    assert.deepEqual(logs.map((l) => l.channel).sort(), ['email', 'voice']); // phone type respected
    for (const log of logs) {
      assert.equal(log.ownerAccountId, 'own-arrears-3m');
      assert.equal(log.isPersonalWarning, true);
    }
    const emailLog = logs.find((l) => l.channel === 'email')!;
    const voiceLog = logs.find((l) => l.channel === 'voice')!;
    assert.ok(emailLog.message.includes('₪840.00'));
    assert.ok(voiceLog.message.includes('840 שקלים'), 'Voice script reads the amount naturally');
    assert.ok(!voiceLog.message.includes('₪'));
  });

  it('5. Admin test send delivers ONLY to the logged-in admin and never messages any owner', async () => {
    const stage1Rule = STARTER_NOTIFICATION_RULES.find((r) => r.starterKey === 'arrears-stage-1')!;
    const result = await sendAdminTestNotification({
      rule: stage1Rule as NotificationRule,
      adminEmail: 'admin@example.com',
      adminName: 'מנהלת הוועד',
      sampleSummary: SAMPLE_SUMMARIES[3],
      allSummaries: SAMPLE_SUMMARIES,
      buildingName: 'בניין לדוגמה',
      registry: createDefaultChannelRegistry()
    });

    assert.ok(result.renderedTitle.includes('[ניסיון למנהל בלבד]'));
    assert.ok(result.renderedBody.includes('יוסי אברהם'));
    // Email to the admin; no admin phone -> the WhatsApp part is skipped, nothing goes to an owner.
    assert.deepEqual(
      result.channelResults.map((c) => [c.channel, c.status]),
      [
        ['email', 'mock'],
        ['whatsapp', 'skipped']
      ]
    );
    const emailLog = (await adminDb.collection('notification_send_log').doc(result.channelResults[0].logId).get()).data()!;
    assert.equal(emailLog.ownerAccountId, 'admin_test');
    assert.equal(emailLog.isAdminTest, true);
    assert.equal(emailLog.recipientAddress, 'admin@example.com');
  });

  it('6. Building WhatsApp group wa.me share link encodes message safely', () => {
    const msg = 'שלום לכולם! 3 דירות טרם שילמו החודש.';
    const url = buildWhatsAppShareUrl(msg);
    assert.ok(url.startsWith('https://wa.me/?text='));
    assert.equal(decodeURIComponent(url.replace('https://wa.me/?text=', '')), msg);
  });

  it('7. Debtor-name publishing requires BOTH >= Y months real arrears AND a recorded prior personal warning', () => {
    // Without prior personal warning -> candidate appears as ineligible
    const beforeWarning = evaluateDebtorPublishCandidates(SAMPLE_SUMMARIES, [], 2);
    assert.equal(beforeWarning.length, 1);
    assert.equal(beforeWarning[0].ownerAccountId, 'own-arrears-3m');
    assert.equal(beforeWarning[0].eligible, false);
    assert.equal(beforeWarning[0].priorWarningsCount, 0);

    // An admin-test or failed log does NOT count as a prior personal warning
    const invalidLogs: NotificationSendLogEntry[] = [
      {
        id: 'log-admin-test',
        queueEventId: 'q1',
        eventType: 'admin-test',
        ownerAccountId: 'own-arrears-3m',
        recipientName: 'יוסי אברהם',
        recipientAddress: 'admin@example.com',
        apartmentNumbers: [15, 16],
        channel: 'mock',
        requestedChannel: 'email',
        provider: 'MockChannel',
        status: 'mock',
        title: 'ניסיון',
        message: 'ניסיון',
        periodKey: 'p1',
        dedupKey: 'd1',
        isPersonalWarning: true,
        isAdminTest: true,
        createdAt: '2026-04-10T10:00:00.000Z',
        updatedAt: '2026-04-10T10:00:00.000Z'
      }
    ];
    const stillIneligible = evaluateDebtorPublishCandidates(SAMPLE_SUMMARIES, invalidLogs, 2);
    assert.equal(stillIneligible[0].eligible, false);

    // Recorded prior personal warning -> now eligible for individual admin approval
    const validWarningLog: NotificationSendLogEntry = {
      id: 'log-warning-1',
      queueEventId: 'q2',
      eventType: 'rule-scheduled',
      ownerAccountId: 'own-arrears-3m',
      recipientName: 'יוסי אברהם',
      recipientAddress: '0500000001',
      apartmentNumbers: [15, 16],
      channel: 'mock',
      requestedChannel: 'voice',
      provider: 'MockChannel',
      status: 'mock',
      title: 'התראה אישית',
      message: 'התראה על פיגור 3 חודשים',
      periodKey: 'p2',
      dedupKey: 'd2',
      ruleId: 'starter-arrears-stage-2',
      isPersonalWarning: true,
      createdAt: '2026-04-15T10:00:00.000Z',
      updatedAt: '2026-04-15T10:00:00.000Z',
      sentAt: '2026-04-15T10:00:00.000Z'
    };

    const afterWarning = evaluateDebtorPublishCandidates(SAMPLE_SUMMARIES, [validWarningLog], 2);
    assert.equal(afterWarning.length, 1);
    assert.equal(afterWarning[0].eligible, true);
    assert.equal(afterWarning[0].priorWarningsCount, 1);

    const notice = buildDebtorPublishMessage(afterWarning[0], 'בניין לדוגמה');
    assert.ok(notice.includes('יוסי אברהם'));
    assert.ok(notice.includes('₪840.00'));
    assert.ok(notice.includes('3 חודשי פיגור'));
  });
});
