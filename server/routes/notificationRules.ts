import crypto from 'node:crypto';
import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { requireAdminUser, AuthenticatedRequest } from '../lib/authMiddleware';
import {
  ensureStarterRulesExist,
  restoreMissingStarterRules,
  sendAdminTestNotification
} from '../lib/notificationRulesRunner';
import { loadBuildingSendRulesConfig } from '../lib/notificationDispatcher';
import notificationManualRouter from './notificationManual';
import type { OwnerAccountSummary } from '../../src/types';
import type {
  NotificationRule,
  NotificationRuleAudience,
  NotificationRuleChannel,
  NotificationRuleTimingType,
  NotificationRuleType
} from '../../src/types/notifications';

const router = express.Router();

// Mount manual-send & debtor-publishing routes under the same /api router tree
router.use('/', notificationManualRouter);

const VALID_AUDIENCES: ReadonlySet<string> = new Set<NotificationRuleAudience>([
  'all',
  'in_arrears',
  'arrears_months_gte',
  'specific_account'
]);
const VALID_TIMINGS: ReadonlySet<string> = new Set<NotificationRuleTimingType>([
  'day_of_month',
  'days_before_month_end',
  'event'
]);
const VALID_RULE_TYPES: ReadonlySet<string> = new Set<NotificationRuleType>([
  'personal',
  'general',
  'anonymous_general'
]);
async function writeRuleAuditLog(params: {
  adminEmail: string;
  adminUid: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  beforeValue?: any;
  afterValue?: any;
}) {
  await adminDb.collection('audit_logs').add(
    cleanFirestoreData({
      adminEmail: params.adminEmail,
      adminUid: params.adminUid,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      details: params.details,
      beforeValue: params.beforeValue,
      afterValue: params.afterValue,
      timestamp: new Date().toISOString()
    })
  );
}

function validateAndSanitizeRuleInput(body: any): {
  valid: boolean;
  error?: string;
  data?: Omit<NotificationRule, 'id' | 'createdAt' | 'updatedAt' | 'updatedByAdmin'>;
} {
  const name = String(body?.name || '').trim();
  const description = String(body?.description || '').trim();
  const templateTitle = String(body?.templateTitle || '').trim();
  const templateBody = String(body?.templateBody || '').trim();
  const audience = String(body?.audience || '') as NotificationRuleAudience;
  const timingType = String(body?.timingType || '') as NotificationRuleTimingType;
  const ruleType = String(body?.ruleType || '') as NotificationRuleType;
  // Every notification goes by email + the owner's phone channel (SPEC A9); the old per-rule
  // channel is no longer chosen and is always stored as 'owner_preference'.
  const channel: NotificationRuleChannel = 'owner_preference';

  if (!name || name.length < 2 || name.length > 120) {
    return { valid: false, error: 'שם הכלל חייב להכיל בין 2 ל-120 תווים' };
  }
  if (!templateTitle || templateTitle.length > 160) {
    return { valid: false, error: 'יש להזין כותרת תבנית תקינה (עד 160 תווים)' };
  }
  if (!templateBody || templateBody.length > 2000) {
    return { valid: false, error: 'יש להזין תוכן הודעה תקין (עד 2000 תווים)' };
  }
  if (!VALID_AUDIENCES.has(audience)) {
    return { valid: false, error: 'סוג קהל יעד אינו תקין' };
  }
  if (!VALID_TIMINGS.has(timingType)) {
    return { valid: false, error: 'סוג תזמון אינו תקין' };
  }
  if (!VALID_RULE_TYPES.has(ruleType)) {
    return { valid: false, error: 'סוג הודעה אינו תקין' };
  }

  let minArrearsMonths: number | undefined;
  if (audience === 'arrears_months_gte') {
    const parsed = Math.floor(Number(body?.minArrearsMonths));
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 24) {
      return { valid: false, error: 'מספר חודשי פיגור מינימלי חייב להיות בין 1 ל-24' };
    }
    minArrearsMonths = parsed;
  }

  let specificOwnerAccountId: string | undefined;
  if (audience === 'specific_account') {
    specificOwnerAccountId = String(body?.specificOwnerAccountId || '').trim();
    if (!specificOwnerAccountId) {
      return { valid: false, error: 'יש לבחור חשבון בעלים ספציפי' };
    }
  }

  let dayOfMonth: number | undefined;
  let daysBeforeMonthEnd: number | undefined;
  let eventType: string | undefined;

  if (timingType === 'day_of_month') {
    const parsed = Math.floor(Number(body?.dayOfMonth));
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 28) {
      return { valid: false, error: 'יום בחודש חייב להיות בין 1 ל-28' };
    }
    dayOfMonth = parsed;
  } else if (timingType === 'days_before_month_end') {
    const parsed = Math.floor(Number(body?.daysBeforeMonthEnd));
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 20) {
      return { valid: false, error: 'מספר ימים לפני סוף החודש חייב להיות בין 0 ל-20' };
    }
    daysBeforeMonthEnd = parsed;
  } else if (timingType === 'event') {
    eventType = String(body?.eventType || '').trim();
    if (!eventType) {
      return { valid: false, error: 'יש לבחור אירוע מפעיל לכלל מבוסס אירוע' };
    }
  }

  return {
    valid: true,
    data: {
      name,
      ...(description ? { description } : {}),
      enabled: Boolean(body?.enabled ?? true),
      ...(body?.isStarter ? { isStarter: true } : {}),
      ...(body?.starterKey ? { starterKey: String(body.starterKey) } : {}),
      audience,
      ...(minArrearsMonths !== undefined ? { minArrearsMonths } : {}),
      ...(specificOwnerAccountId ? { specificOwnerAccountId } : {}),
      timingType,
      ...(dayOfMonth !== undefined ? { dayOfMonth } : {}),
      ...(daysBeforeMonthEnd !== undefined ? { daysBeforeMonthEnd } : {}),
      ...(eventType ? { eventType } : {}),
      ruleType,
      templateTitle,
      templateBody,
      channel,
      isPersonalWarning: Boolean(body?.isPersonalWarning)
    }
  };
}

/**
 * GET /api/admin/notification-rules
 */
router.get(
  '/admin/notification-rules',
  requireAdminUser,
  async (req: AuthenticatedRequest, res) => {
    try {
      await ensureStarterRulesExist(req.buildingUser?.email || 'admin');
      const [rulesSnap, buildingConfig] = await Promise.all([
        adminDb.collection('notification_rules').limit(100).get(),
        loadBuildingSendRulesConfig()
      ]);

      const rules = rulesSnap.docs
        .map((d) => ({ ...(d.data() as NotificationRule), id: d.id }))
        .sort((a, b) => {
          if (Boolean(a.isStarter) !== Boolean(b.isStarter)) {
            return a.isStarter ? -1 : 1;
          }
          return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
        });

      return res.json({
        success: true,
        rules,
        buildingName: buildingConfig.buildingName
      });
    } catch (err: any) {
      console.error('[NotificationRules] GET failed:', err);
      return res.status(500).json({
        error: 'rules_fetch_failed',
        message: 'שגיאה בטעינת כללי ההתראות: ' + (err?.message || 'שגיאה לא ידועה')
      });
    }
  }
);

/**
 * POST /api/admin/notification-rules
 */
router.post(
  '/admin/notification-rules',
  requireAdminUser,
  async (req: AuthenticatedRequest, res) => {
    const validated = validateAndSanitizeRuleInput(req.body);
    if (!validated.valid || !validated.data) {
      return res.status(400).json({ error: 'invalid_rule', message: validated.error });
    }

    try {
      const nowIso = new Date().toISOString();
      const id = `rule_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const rule: NotificationRule = {
        id,
        ...validated.data,
        isStarter: false,
        createdAt: nowIso,
        updatedAt: nowIso,
        updatedByAdmin: req.buildingUser?.email || 'admin'
      };

      await adminDb.collection('notification_rules').doc(id).set(cleanFirestoreData(rule));
      await writeRuleAuditLog({
        adminEmail: req.buildingUser?.email || 'admin',
        adminUid: req.buildingUser?.uid || 'admin',
        action: 'CREATE_NOTIFICATION_RULE',
        entityType: 'notification_rule',
        entityId: id,
        details: `נוצר כלל התראה אוטומטי: "${rule.name}"`,
        afterValue: rule
      });

      return res.status(201).json({ success: true, rule });
    } catch (err: any) {
      console.error('[NotificationRules] CREATE failed:', err);
      return res.status(500).json({
        error: 'rule_create_failed',
        message: 'שגיאה ביצירת כלל ההתראה: ' + (err?.message || 'שגיאה לא ידועה')
      });
    }
  }
);

/**
 * PUT /api/admin/notification-rules/:id
 */
router.put(
  '/admin/notification-rules/:id',
  requireAdminUser,
  async (req: AuthenticatedRequest, res) => {
    const ruleId = String(req.params.id || '').trim();
    if (!ruleId || ruleId.length > 100) {
      return res.status(400).json({ error: 'invalid_id', message: 'מזהה כלל לא תקין' });
    }

    try {
      const ref = adminDb.collection('notification_rules').doc(ruleId);
      const existingSnap = await ref.get();
      if (!existingSnap.exists) {
        return res.status(404).json({ error: 'rule_not_found', message: 'כלל ההתראה לא נמצא' });
      }
      const existing = existingSnap.data() as NotificationRule;

      const mergedInput =
        Object.keys(req.body || {}).length === 1 && typeof req.body?.enabled === 'boolean'
          ? { ...existing, enabled: req.body.enabled }
          : { ...existing, ...req.body };

      const validated = validateAndSanitizeRuleInput(mergedInput);
      if (!validated.valid || !validated.data) {
        return res.status(400).json({ error: 'invalid_rule', message: validated.error });
      }

      const nowIso = new Date().toISOString();
      const updatedRule: NotificationRule = {
        ...validated.data,
        id: ruleId,
        isStarter: existing.isStarter,
        starterKey: existing.starterKey,
        lastRunPeriodKey: existing.lastRunPeriodKey,
        lastRunAt: existing.lastRunAt,
        createdAt: existing.createdAt || nowIso,
        updatedAt: nowIso,
        updatedByAdmin: req.buildingUser?.email || 'admin'
      };

      await ref.set(cleanFirestoreData(updatedRule));
      await writeRuleAuditLog({
        adminEmail: req.buildingUser?.email || 'admin',
        adminUid: req.buildingUser?.uid || 'admin',
        action: 'UPDATE_NOTIFICATION_RULE',
        entityType: 'notification_rule',
        entityId: ruleId,
        details: `עודכן כלל התראה "${updatedRule.name}" (${updatedRule.enabled ? 'פעיל' : 'מושבת'})`,
        beforeValue: existing,
        afterValue: updatedRule
      });

      return res.json({ success: true, rule: updatedRule });
    } catch (err: any) {
      console.error('[NotificationRules] UPDATE failed:', err);
      return res.status(500).json({
        error: 'rule_update_failed',
        message: 'שגיאה בעדכון כלל ההתראה: ' + (err?.message || 'שגיאה לא ידועה')
      });
    }
  }
);

/**
 * DELETE /api/admin/notification-rules/:id
 */
router.delete(
  '/admin/notification-rules/:id',
  requireAdminUser,
  async (req: AuthenticatedRequest, res) => {
    const ruleId = String(req.params.id || '').trim();
    if (!ruleId || ruleId.length > 100) {
      return res.status(400).json({ error: 'invalid_id', message: 'מזהה כלל לא תקין' });
    }

    try {
      const ref = adminDb.collection('notification_rules').doc(ruleId);
      const snap = await ref.get();
      if (!snap.exists) {
        return res.status(404).json({ error: 'rule_not_found', message: 'כלל ההתראה לא נמצא' });
      }
      const existing = snap.data() as NotificationRule;
      await ref.delete();

      await writeRuleAuditLog({
        adminEmail: req.buildingUser?.email || 'admin',
        adminUid: req.buildingUser?.uid || 'admin',
        action: 'DELETE_NOTIFICATION_RULE',
        entityType: 'notification_rule',
        entityId: ruleId,
        details: `נמחק כלל התראה: "${existing.name}"`,
        beforeValue: existing
      });

      return res.json({ success: true, deletedId: ruleId });
    } catch (err: any) {
      console.error('[NotificationRules] DELETE failed:', err);
      return res.status(500).json({
        error: 'rule_delete_failed',
        message: 'שגיאה במחיקת כלל ההתראה: ' + (err?.message || 'שגיאה לא ידועה')
      });
    }
  }
);

/**
 * POST /api/admin/notification-rules/reset-starters
 */
router.post(
  '/admin/notification-rules/reset-starters',
  requireAdminUser,
  async (req: AuthenticatedRequest, res) => {
    try {
      const added = await restoreMissingStarterRules(req.buildingUser?.email || 'admin');
      return res.json({ success: true, added });
    } catch (err: any) {
      return res.status(500).json({
        error: 'reset_starters_failed',
        message: 'שגיאה בשחזור תבניות ברירת המחדל: ' + (err?.message || 'שגיאה לא ידועה')
      });
    }
  }
);

/**
 * POST /api/admin/notification-rules/:id/test-send
 */
router.post(
  '/admin/notification-rules/:id/test-send',
  requireAdminUser,
  async (req: AuthenticatedRequest, res) => {
    try {
      const ruleId = String(req.params.id || '').trim();
      const sampleOwnerAccountId =
        typeof req.body?.sampleOwnerAccountId === 'string'
          ? req.body.sampleOwnerAccountId.trim()
          : '';

      const [ruleSnap, summariesSnap, buildingConfig, adminDoc] = await Promise.all([
        adminDb.collection('notification_rules').doc(ruleId).get(),
        adminDb.collection('owner_summaries').limit(200).get(),
        loadBuildingSendRulesConfig(),
        req.buildingUser?.uid
          ? adminDb.collection('admins').doc(req.buildingUser.uid).get()
          : Promise.resolve(null as any)
      ]);

      if (!ruleSnap.exists) {
        return res.status(404).json({ error: 'rule_not_found', message: 'כלל ההתראה לא נמצא' });
      }
      const rule = { ...(ruleSnap.data() as NotificationRule), id: ruleSnap.id };
      const allSummaries = summariesSnap.docs.map((d) => d.data() as OwnerAccountSummary);
      const sampleSummary =
        (sampleOwnerAccountId
          ? allSummaries.find((s) => s.ownerAccountId === sampleOwnerAccountId)
          : allSummaries.find((s) => !s.archived && (s.totalDebtAgorot || 0) > 0) || allSummaries[0]) ||
        null;

      const adminData = adminDoc?.exists ? (adminDoc.data() as any) : {};
      const result = await sendAdminTestNotification({
        rule,
        adminEmail: req.buildingUser?.email || 'admin@example.com',
        adminPhone: adminData?.phone || undefined,
        adminName: adminData?.fullName || req.buildingUser?.email || 'מנהל הוועד',
        sampleSummary,
        allSummaries,
        buildingName: buildingConfig.buildingName
      });

      return res.json({
        success: true,
        renderedTitle: result.renderedTitle,
        renderedBody: result.renderedBody,
        channels: result.channelResults
      });
    } catch (err: any) {
      console.error('[NotificationRules] Test send failed:', err);
      return res.status(500).json({
        error: 'test_send_failed',
        message: 'שגיאה בשליחת הודעת ניסיון למנהל: ' + (err?.message || 'שגיאה לא ידועה')
      });
    }
  }
);

export default router;
