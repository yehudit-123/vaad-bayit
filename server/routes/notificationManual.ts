import crypto from 'node:crypto';
import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { requireAdminUser, AuthenticatedRequest } from '../lib/authMiddleware';
import {
  loadBuildingSendRulesConfig,
  processNotificationQueue
} from '../lib/notificationDispatcher';
import { apartmentLabelsText } from '../../src/domain/apartmentLabel';
import {
  buildDebtorPublishMessage,
  buildTemplateVarsForOwner,
  buildWhatsAppShareUrl,
  countUnpaidApartments,
  evaluateDebtorPublishCandidates,
  renderRuleTemplate,
  selectManualAudience
} from '../../src/domain/notificationRules';
import type { EntranceId, OwnerAccountSummary } from '../../src/types';
import type {
  NotificationSendLogEntry
} from '../../src/types/notifications';
import { requireRecentReauth } from '../lib/adminSession';

const router = express.Router();

const VALID_ENTRANCES: ReadonlySet<string> = new Set<EntranceId>(['א', 'ב', 'ג']);

async function writeManualAuditLog(params: {
  adminEmail: string;
  adminUid: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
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
      afterValue: params.afterValue,
      timestamp: new Date().toISOString()
    })
  );
}

/**
 * POST /api/admin/notifications/manual-send
 * Sends a one-off message to all owners, an entrance, or selected accounts,
 * routed through the exact same Stage 8a dispatcher & global send rules.
 */
router.post(
  '/admin/notifications/manual-send',
  requireAdminUser,
  async (req: AuthenticatedRequest, res) => {
    try {
      const scope = String(req.body?.scope || '') as 'all' | 'entrance' | 'selected';
      const entrance = typeof req.body?.entrance === 'string' ? req.body.entrance.trim() : undefined;
      const selectedOwnerIds = Array.isArray(req.body?.selectedOwnerIds)
        ? req.body.selectedOwnerIds.map(String)
        : [];
      const title = String(req.body?.title || '').trim();
      const message = String(req.body?.message || '').trim();
      const isPersonalWarning = Boolean(req.body?.isPersonalWarning);
      const excludeExpectedOnlyDebt = Boolean(req.body?.excludeExpectedOnlyDebt);

      if (!['all', 'entrance', 'selected'].includes(scope)) {
        return res.status(400).json({ error: 'invalid_scope', message: 'קהל יעד לא תקין' });
      }
      if (scope === 'entrance' && (!entrance || !VALID_ENTRANCES.has(entrance))) {
        return res.status(400).json({ error: 'invalid_entrance', message: 'יש לבחור כניסה תקינה (א/ב/ג)' });
      }
      if (scope === 'selected' && selectedOwnerIds.length === 0) {
        return res.status(400).json({ error: 'no_recipients', message: 'יש לבחור לפחות בעל דירה אחד' });
      }
      if (!title || title.length > 160) {
        return res.status(400).json({ error: 'invalid_title', message: 'יש להזין כותרת להודעה (עד 160 תווים)' });
      }
      if (!message || message.length > 2000) {
        return res.status(400).json({ error: 'invalid_message', message: 'יש להזין תוכן להודעה (עד 2000 תווים)' });
      }

      const [summariesSnap, buildingConfig] = await Promise.all([
        adminDb.collection('owner_summaries').limit(200).get(),
        loadBuildingSendRulesConfig()
      ]);

      const allSummaries = summariesSnap.docs.map((d) => d.data() as OwnerAccountSummary);
      const targets = selectManualAudience(
        {
          scope,
          entrance: entrance as EntranceId | undefined,
          selectedOwnerIds,
          excludeExpectedOnlyDebt
        },
        allSummaries
      );

      if (targets.length === 0) {
        return res.status(400).json({
          error: 'empty_audience',
          message: 'לא נמצאו בעלי דירות תואמים לקהל היעד שנבחר'
        });
      }

      const nowIso = new Date().toISOString();
      const batchId = `manual_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const batch = adminDb.batch();

      for (const summary of targets) {
        const vars = buildTemplateVarsForOwner(summary, allSummaries, buildingConfig.buildingName);
        const renderedTitle = renderRuleTemplate(title, vars);
        const renderedBody = renderRuleTemplate(message, vars);
        const safeOwnerId = summary.ownerAccountId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
        const queueId = `${batchId}_${safeOwnerId}`;

        batch.set(
          adminDb.collection('notification_queue').doc(queueId),
          cleanFirestoreData({
            type: 'manual-message',
            ownerAccountId: summary.ownerAccountId,
            payload: {
              title: renderedTitle,
              body: renderedBody,
              periodKey: batchId,
              isPersonalWarning,
              templateName: 'vaad_manual_notice',
              templateVariables: [vars.name, renderedBody]
            },
            status: 'PENDING',
            createdAt: nowIso,
            updatedAt: nowIso
          })
        );
      }

      await batch.commit();

      const dispatchSummary = await processNotificationQueue();

      await writeManualAuditLog({
        adminEmail: req.buildingUser?.email || 'admin',
        adminUid: req.buildingUser?.uid || 'admin',
        action: 'MANUAL_NOTIFICATION_SEND',
        entityType: 'notification_batch',
        entityId: batchId,
        details: `שליחה יזומה ל-${targets.length} חשבונות (קהל: ${scope}${entrance ? ` כניסה ${entrance}` : ''}, כותרת: "${title}"${isPersonalWarning ? ', התראה אישית מתועדת' : ''})`,
        afterValue: {
          scope,
          entrance,
          recipientCount: targets.length,
          channels: 'email + phone (by phone type)',
          isPersonalWarning,
          dispatchSummary
        }
      });

      return res.json({
        success: true,
        batchId,
        recipientCount: targets.length,
        dispatchSummary
      });
    } catch (err: any) {
      console.error('[NotificationManual] Manual send failed:', err);
      return res.status(500).json({
        error: 'manual_send_failed',
        message: 'שגיאה בשליחת ההודעה היזומה: ' + (err?.message || 'שגיאה לא ידועה')
      });
    }
  }
);

/**
 * GET /api/admin/notifications/debtor-publish/candidates?minMonths=2
 * Lists accounts with arrears >= Y months alongside their recorded prior personal warnings.
 */
router.get(
  '/admin/notifications/debtor-publish/candidates',
  requireAdminUser,
  async (req: AuthenticatedRequest, res) => {
    try {
      const rawMin = Number(req.query.minMonths ?? 2);
      const minArrearsMonths = Math.min(24, Math.max(1, Number.isFinite(rawMin) ? Math.floor(rawMin) : 2));

      const [summariesSnap, logsSnap, buildingConfig] = await Promise.all([
        adminDb.collection('owner_summaries').limit(200).get(),
        adminDb
          .collection('notification_send_log')
          .orderBy('updatedAt', 'desc')
          .limit(200)
          .get(),
        loadBuildingSendRulesConfig()
      ]);

      const summaries = summariesSnap.docs.map((d) => d.data() as OwnerAccountSummary);
      const sendLogs = logsSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<NotificationSendLogEntry, 'id'>)
      })) as NotificationSendLogEntry[];

      const candidates = evaluateDebtorPublishCandidates(summaries, sendLogs, minArrearsMonths);

      return res.json({
        success: true,
        minArrearsMonths,
        unpaidApartmentsCount: countUnpaidApartments(summaries),
        buildingName: buildingConfig.buildingName,
        candidates
      });
    } catch (err: any) {
      console.error('[NotificationManual] Debtor candidates failed:', err);
      return res.status(500).json({
        error: 'debtor_candidates_failed',
        message: 'שגיאה בטעינת מועמדים לפרסום חייבים: ' + (err?.message || 'שגיאה לא ידועה')
      });
    }
  }
);

/**
 * POST /api/admin/notifications/debtor-publish/approve
 * Individually approves a single debtor-name publishing case AFTER:
 * 1) Verifying admin re-authentication (TOTP when enrolled outside dev bypass)
 * 2) Re-verifying arrears >= minArrearsMonths AND a recorded prior personal warning
 * 3) Writing an immutable audit log record (APPROVE_DEBTOR_NAME_PUBLISH)
 * Returns the prepared notice text + manual wa.me share link. NEVER automatic.
 */
router.post(
  '/admin/notifications/debtor-publish/approve',
  requireAdminUser,
  async (req: AuthenticatedRequest, res) => {
    try {
      const ownerAccountId = String(req.body?.ownerAccountId || '').trim();
      const rawMin = Number(req.body?.minArrearsMonths ?? 2);
      const minArrearsMonths = Math.min(24, Math.max(1, Number.isFinite(rawMin) ? Math.floor(rawMin) : 2));
      const customMessage = typeof req.body?.customMessage === 'string' ? req.body.customMessage.trim() : '';
      const explicitConfirm = Boolean(req.body?.confirmed);

      if (!ownerAccountId) {
        return res.status(400).json({ error: 'missing_owner', message: 'יש לציין חשבון בעלים לאישור' });
      }
      if (!explicitConfirm) {
        return res.status(400).json({
          error: 'confirmation_required',
          message: 'נדרש אישור מפורש של מנהל הוועד לכל מקרה בנפרד'
        });
      }

      // Sensitive action: requires a recent TOTP re-authentication, checked on the server.
      if (!(await requireRecentReauth(req, res))) return;

      const [summarySnap, logsSnap, buildingConfig] = await Promise.all([
        adminDb.collection('owner_summaries').doc(ownerAccountId).get(),
        adminDb
          .collection('notification_send_log')
          .orderBy('updatedAt', 'desc')
          .limit(200)
          .get(),
        loadBuildingSendRulesConfig()
      ]);

      if (!summarySnap.exists) {
        return res.status(404).json({ error: 'owner_not_found', message: 'חשבון בעל הדירה לא נמצא' });
      }

      const summary = summarySnap.data() as OwnerAccountSummary;
      const sendLogs = logsSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<NotificationSendLogEntry, 'id'>)
      })) as NotificationSendLogEntry[];

      const evaluated = evaluateDebtorPublishCandidates([summary], sendLogs, minArrearsMonths);
      const candidate = evaluated[0];

      if (!candidate) {
        return res.status(400).json({
          error: 'not_in_required_arrears',
          message: `החשבון אינו עומד בתנאי הסף של לפחות ${minArrearsMonths} חודשי פיגור אמיתיים`
        });
      }

      if (!candidate.eligible) {
        return res.status(400).json({
          error: 'missing_prior_personal_warning',
          message:
            candidate.ineligibleReason ||
            'לא ניתן לאשר פרסום שם חייב ללא התראה אישית מתועדת קודמת'
        });
      }

      const buildingName = buildingConfig.buildingName;
      const finalMessage = customMessage || buildDebtorPublishMessage(candidate, buildingName);
      const whatsappShareUrl = buildWhatsAppShareUrl(finalMessage);

      await writeManualAuditLog({
        adminEmail: req.buildingUser?.email || 'admin',
        adminUid: req.buildingUser?.uid || 'admin',
        action: 'APPROVE_DEBTOR_NAME_PUBLISH',
        entityType: 'owner_account',
        entityId: ownerAccountId,
        details: `אושר פרסום ידני של שם חייב: ${candidate.ownerName} (דירות ${apartmentLabelsText(candidate)}, ${candidate.monthsInArrears} חודשי פיגור, ${candidate.priorWarningsCount} התראות אישיות קודמות)`,
        afterValue: {
          ownerAccountId,
          ownerName: candidate.ownerName,
          apartmentNumbers: candidate.apartmentNumbers,
          apartmentLabels: candidate.apartmentLabels,
          totalDebtAgorot: candidate.totalDebtAgorot,
          monthsInArrears: candidate.monthsInArrears,
          priorWarningsCount: candidate.priorWarningsCount,
          lastPersonalWarningAt: candidate.lastPersonalWarningAt,
          minArrearsMonths,
          preparedMessage: finalMessage
        }
      });

      return res.json({
        success: true,
        candidate,
        message: finalMessage,
        whatsappShareUrl
      });
    } catch (err: any) {
      console.error('[NotificationManual] Debtor approve failed:', err);
      return res.status(500).json({
        error: 'debtor_approve_failed',
        message: 'שגיאה באישור פרסום שם החייב: ' + (err?.message || 'שגיאה לא ידועה')
      });
    }
  }
);

export default router;
