import { adminDb, cleanFirestoreData } from './firebase';
import {
  STARTER_NOTIFICATION_RULES,
  buildTemplateVarsForOwner,
  isRuleScheduledDueToday,
  renderRuleTemplate,
  selectRuleAudience
} from '../../src/domain/notificationRules';
import { buildPeriodDedupKey } from '../../src/domain/sendRules';
import type { OwnerAccountSummary } from '../../src/types';
import type {
  NotificationRule,
  NotificationSendLogEntry,
  NotificationSendPayload,
  NotificationSendResult
} from '../../src/types/notifications';
import { type ChannelRegistry, createDefaultChannelRegistry, sendOnChannel } from './notificationChannels';
import { SKIP_REASON_LABELS, planOwnerChannels } from '../../src/domain/notificationChannelPlan';
import { buildChannelTexts, channelMessageText } from '../../src/domain/notificationChannelTexts';
import { loadBuildingSendRulesConfig } from './notificationDispatcher';
import { buildingDisplayName } from '../../src/domain/buildingIdentity';

/**
 * Ensures the A9 starter templates exist in `notification_rules`.
 * Uses a bounded `.limit(1)` read so repeat calls cost at most 1 Firestore read.
 */
export async function ensureStarterRulesExist(adminEmail = 'system'): Promise<boolean> {
  const existing = await adminDb.collection('notification_rules').limit(1).get();
  if (!existing.empty) return false;

  const nowIso = new Date().toISOString();
  const batch = adminDb.batch();
  for (const starter of STARTER_NOTIFICATION_RULES) {
    const doc: NotificationRule = {
      ...starter,
      createdAt: nowIso,
      updatedAt: nowIso,
      updatedByAdmin: adminEmail
    };
    batch.set(adminDb.collection('notification_rules').doc(starter.id), cleanFirestoreData(doc));
  }
  await batch.commit();
  return true;
}

/**
 * Restores any missing starter templates without overwriting rules the admin customized.
 */
export async function restoreMissingStarterRules(adminEmail: string): Promise<number> {
  const snap = await adminDb.collection('notification_rules').limit(100).get();
  const existingIds = new Set(snap.docs.map((d) => d.id));
  const nowIso = new Date().toISOString();
  const batch = adminDb.batch();
  let added = 0;

  for (const starter of STARTER_NOTIFICATION_RULES) {
    if (existingIds.has(starter.id)) continue;
    const doc: NotificationRule = {
      ...starter,
      createdAt: nowIso,
      updatedAt: nowIso,
      updatedByAdmin: adminEmail
    };
    batch.set(adminDb.collection('notification_rules').doc(starter.id), cleanFirestoreData(doc));
    added += 1;
  }

  if (added > 0) {
    await batch.commit();
  }
  return added;
}

export interface RulesEvaluationSummary {
  rulesEvaluated: number;
  rulesDueCount: number;
  rulesEnqueuedCount: number;
}

/**
 * Scheduled rules runner integrated into the Stage 8a scheduled job.
 *
 * Low-read guarantee:
 * - Reads ONLY enabled `notification_rules` (1 query).
 * - If NO scheduled rule (`day_of_month` / `days_before_month_end`) is due on the current Israel
 *   date (or already ran for this periodKey), returns immediately with ZERO reads on `owner_summaries`!
 * - When >= 1 scheduled rule is due, reads `owner_summaries` ONLY (never `ledger`!), enforces the
 *   EXPECTED standing-order exclusion via `selectRuleAudience`, and enqueues idempotent items
 *   into `notification_queue` for the Stage 8a dispatcher to deliver under global send rules.
 */
export async function evaluateScheduledNotificationRules(options?: {
  now?: Date;
}): Promise<RulesEvaluationSummary> {
  const now = options?.now || new Date();
  const nowIso = now.toISOString();

  const rulesSnap = await adminDb
    .collection('notification_rules')
    .where('enabled', '==', true)
    .limit(50)
    .get();

  if (rulesSnap.empty) {
    return { rulesEvaluated: 0, rulesDueCount: 0, rulesEnqueuedCount: 0 };
  }

  const enabledRules = rulesSnap.docs.map((d) => ({
    ...(d.data() as NotificationRule),
    id: d.id
  }));

  const dueRules: Array<{ rule: NotificationRule; periodKey: string }> = [];
  for (const rule of enabledRules) {
    if (rule.timingType !== 'day_of_month' && rule.timingType !== 'days_before_month_end') {
      continue;
    }
    const { due, periodKey } = isRuleScheduledDueToday(rule, now);
    if (!due) continue;
    if (rule.lastRunPeriodKey === periodKey) continue;
    dueRules.push({ rule, periodKey });
  }

  if (dueRules.length === 0) {
    return {
      rulesEvaluated: enabledRules.length,
      rulesDueCount: 0,
      rulesEnqueuedCount: 0
    };
  }

  // Only read owner_summaries + building/main when at least one scheduled rule is due
  const [summariesSnap, buildingConfig] = await Promise.all([
    adminDb.collection('owner_summaries').limit(200).get(),
    loadBuildingSendRulesConfig()
  ]);

  const summaries: OwnerAccountSummary[] = summariesSnap.docs.map(
    (d) => d.data() as OwnerAccountSummary
  );

  let enqueuedCount = 0;

  for (const { rule, periodKey } of dueRules) {
    const matchedOwners = selectRuleAudience(rule, summaries);

    const batch = adminDb.batch();
    let batchWrites = 0;

    for (const summary of matchedOwners) {
      const vars = buildTemplateVarsForOwner(
        summary,
        summaries,
        buildingConfig.buildingName
      );
      const renderedTitle = renderRuleTemplate(rule.templateTitle, vars);
      const renderedBody = renderRuleTemplate(rule.templateBody, vars);
      const safeRuleId = rule.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
      const safeOwnerId = summary.ownerAccountId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
      const queueDocId = `rule_${safeRuleId}_${periodKey}_${safeOwnerId}`;

      batch.set(
        adminDb.collection('notification_queue').doc(queueDocId),
        cleanFirestoreData({
          type: 'rule-scheduled',
          ownerAccountId: summary.ownerAccountId,
          payload: {
            ruleId: rule.id,
            ruleName: rule.name,
            ruleType: rule.ruleType,
            title: renderedTitle,
            body: renderedBody,
            periodKey,
            isPersonalWarning: Boolean(rule.isPersonalWarning),
            templateName:
              rule.ruleType === 'anonymous_general'
                ? 'vaad_anonymous_reminder'
                : 'vaad_scheduled_rule',
            templateVariables: [vars.name, renderedBody]
          },
          status: 'PENDING',
          createdAt: nowIso,
          updatedAt: nowIso
        }),
        { merge: true }
      );
      batchWrites += 1;
      enqueuedCount += 1;

      if (batchWrites >= 400) {
        await batch.commit();
        batchWrites = 0;
      }
    }

    batch.set(
      adminDb.collection('notification_rules').doc(rule.id),
      cleanFirestoreData({
        lastRunPeriodKey: periodKey,
        lastRunAt: nowIso,
        updatedAt: nowIso
      }),
      { merge: true }
    );

    await batch.commit();
  }

  return {
    rulesEvaluated: enabledRules.length,
    rulesDueCount: dueRules.length,
    rulesEnqueuedCount: enqueuedCount
  };
}

/**
 * Sends a rule preview test message strictly to the logged-in admin ONLY (never to any owner).
 */
export async function sendAdminTestNotification(params: {
  rule: Pick<
    NotificationRule,
    'id' | 'name' | 'templateTitle' | 'templateBody' | 'channel' | 'ruleType'
  >;
  adminEmail: string;
  adminPhone?: string;
  adminName?: string;
  sampleSummary: OwnerAccountSummary | null;
  allSummaries: OwnerAccountSummary[];
  buildingName?: string;
  registry?: ChannelRegistry;
}): Promise<{
  renderedTitle: string;
  renderedBody: string;
  /** One result per channel (email + WhatsApp to the admin's phone, when there is one). */
  channelResults: Array<{ channel: string; status: string; provider: string; logId: string }>;
}> {
  const {
    rule,
    adminEmail,
    adminPhone,
    adminName = 'מנהל הוועד',
    sampleSummary,
    allSummaries,
    buildingName = buildingDisplayName(null),
    registry = createDefaultChannelRegistry()
  } = params;

  const fallbackSummary: OwnerAccountSummary = sampleSummary || {
    ownerAccountId: 'sample-preview',
    ownerName: 'דייר לדוגמה',
    apartmentIds: ['apt-1'],
    apartmentNumbers: [1],
    isMultipleApartments: false,
    totalBalanceAgorot: -28000,
    totalDebtAgorot: 28000,
    pendingStandingOrderDebtAgorot: 0,
    unallocatedCreditAgorot: 0,
    sharedCreditBalanceAgorot: 0,
    coveredUntilMonth: '2026-01',
    confirmedPaymentsNetAgorot: 0,
    expectedPendingCount: 0,
    expectedPendingAgorot: 0,
    currentMonthCollectedAgorot: 0,
    earliestOwnershipStartMonth: '2025-01',
    monthStatusesByYear: {},
    apartmentsBreakdown: [],
    recentPayments: [],
    updatedAt: new Date().toISOString()
  };

  const vars = buildTemplateVarsForOwner(fallbackSummary, allSummaries, buildingName);
  const renderedTitle = `[ניסיון למנהל בלבד] ${renderRuleTemplate(rule.templateTitle, vars)}`;
  const renderedBody = renderRuleTemplate(rule.templateBody, vars);

  const nowIso = new Date().toISOString();
  const testId = `admin_test_${Date.now()}`;
  const templateName = 'vaad_admin_test';
  const templateVariables = [adminName, renderedBody];
  const texts = buildChannelTexts({ title: renderedTitle, body: renderedBody, templateName, templateVariables }, buildingName);
  // The admin test goes like an owner's message: email + WhatsApp (the admin's phone is a smartphone).
  const plan = planOwnerChannels({
    authorizedUsers: [{ email: adminEmail }],
    phones: adminPhone ? [adminPhone] : [],
    phoneType: 'smartphone'
  });

  const channelResults: Array<{ channel: string; status: string; provider: string; logId: string }> = [];
  for (const planned of plan) {
    const dedupKey = buildPeriodDedupKey('admin_test', 'admin-test', `${testId}_${planned.channel}`);
    const message = channelMessageText(texts, planned.channel);
    let result: NotificationSendResult | null = null;
    if (!planned.skipReason) {
      const payload: NotificationSendPayload = {
        queueEventId: testId,
        eventType: 'admin-test',
        ownerAccountId: 'admin_test',
        recipientName: `${adminName} (ניסיון)`,
        ...(planned.channel === 'email' ? { email: planned.address } : { phone: planned.address }),
        apartmentNumbers: [],
        title: renderedTitle,
        body: message,
        templateName,
        templateVariables,
        periodKey: testId,
        dedupKey,
        ruleId: rule.id,
        isAdminTest: true
      };
      result = await sendOnChannel(planned.channel, payload, registry);
    }
    const logEntry: NotificationSendLogEntry = {
      id: `log_${testId}_${planned.channel}`,
      queueEventId: testId,
      eventType: 'admin-test',
      ownerAccountId: 'admin_test',
      recipientName: `${adminName} (שליחת ניסיון למנהל בלבד)`,
      recipientAddress: planned.address || SKIP_REASON_LABELS[planned.skipReason || 'missing_phone'],
      apartmentNumbers: [],
      channel: planned.channel,
      requestedChannel: planned.channel,
      provider: result ? result.provider : 'none',
      status: result ? result.status : 'skipped',
      title: renderedTitle,
      message,
      templateName,
      templateVariables,
      periodKey: testId,
      dedupKey,
      ruleId: rule.id,
      isAdminTest: true,
      attempts: result ? 1 : 0,
      ...(planned.skipReason ? { skipReason: planned.skipReason, errorMessage: SKIP_REASON_LABELS[planned.skipReason] } : {}),
      ...(result?.providerMessageId ? { providerMessageId: result.providerMessageId } : {}),
      ...(result?.errorMessage ? { errorMessage: result.errorMessage } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
      ...(result?.ok ? { sentAt: nowIso } : {})
    };
    await adminDb.collection('notification_send_log').doc(logEntry.id).set(cleanFirestoreData(logEntry));
    channelResults.push({ channel: planned.channel, status: logEntry.status, provider: logEntry.provider, logId: logEntry.id });
  }

  return { renderedTitle, renderedBody, channelResults };
}
