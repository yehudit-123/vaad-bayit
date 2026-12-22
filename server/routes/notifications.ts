import crypto from 'node:crypto';
import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { requireAdminUser, AuthenticatedRequest } from '../lib/authMiddleware';
import {
  getChannelConfigStatus,
  parseWhatsAppStatusWebhook,
  verifyWhatsAppWebhookSignature
} from '../lib/notificationChannels';
import { textMentionsApartment, apartmentLabelsText } from '../../src/domain/apartmentLabel';
import {
  loadBuildingSendRulesConfig,
  processNotificationQueue
} from '../lib/notificationDispatcher';
import { evaluateScheduledNotificationRules } from '../lib/notificationRulesRunner';
import { evaluateSendWindow } from '../../src/domain/sendRules';
import type {
  NotificationChannelType,
  NotificationSendLogEntry,
  SendLogPageResponse,
  SendLogStatus
} from '../../src/types/notifications';
import { runMonthlyReportSchedule } from '../lib/reports/monthlyReport';

const router = express.Router();

const VALID_STATUSES: ReadonlySet<string> = new Set<SendLogStatus>([
  'queued',
  'postponed',
  'sent',
  'delivered',
  'failed',
  'mock'
]);

const VALID_CHANNELS: ReadonlySet<string> = new Set<NotificationChannelType>([
  'whatsapp',
  'sms',
  'voice',
  'email',
  'mock'
]);

function timingSafeSecretEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Scheduled Cloud Scheduler job endpoint (runs every 15 minutes).
 * Protected by X-Scheduler-Secret header compared with timing-safe equality.
 * Runs BOTH the Stage 8b scheduled rules evaluator AND Stage 8a queue dispatcher.
 * Keeps Firestore reads minimal when no rules are due and queue is empty.
 */
router.post('/jobs/dispatch-notifications', async (req, res) => {
  const configuredSecret = (process.env.SCHEDULER_SECRET || '').trim();
  if (!configuredSecret) {
    return res.status(503).json({
      error: 'scheduler_not_configured',
      message: 'משתנה הסביבה SCHEDULER_SECRET אינו מוגדר בשרת'
    });
  }

  const headerSecret = String(
    req.header('x-scheduler-secret') || req.header('X-Scheduler-Secret') || ''
  ).trim();

  if (!timingSafeSecretEqual(headerSecret, configuredSecret)) {
    return res.status(401).json({
      error: 'unauthorized_scheduler',
      message: 'כותרת אימות X-Scheduler-Secret חסרה או שגויה'
    });
  }

  try {
    const rulesSummary = await evaluateScheduledNotificationRules();
    // Stage 9: anonymous monthly report on the admin-defined day (draft, or published if auto-send).
    const monthlyReport = await runMonthlyReportSchedule().catch((e) => {
      console.warn('[Reports] Monthly report schedule note:', e?.message);
      return null;
    });
    const summary = await processNotificationQueue();
    return res.json({
      ...summary,
      monthlyReport,
      rulesEvaluated: rulesSummary.rulesEvaluated,
      rulesDueCount: rulesSummary.rulesDueCount,
      rulesEnqueuedCount: rulesSummary.rulesEnqueuedCount
    });
  } catch (err: any) {
    console.error('[Notifications] Scheduled dispatch error:', err);
    return res.status(500).json({
      error: 'dispatch_failed',
      message: 'שגיאה בעיבוד תור ההודעות: ' + (err?.message || 'שגיאה לא ידועה')
    });
  }
});

/**
 * Admin manual trigger to run the scheduled rules runner + notification dispatcher immediately.
 * Still enforces ALL global send rules (Shabbat/Yom Tov, quiet hours, dedup).
 */
router.post(
  '/admin/notifications/dispatch-now',
  requireAdminUser,
  async (_req: AuthenticatedRequest, res) => {
    try {
      const rulesSummary = await evaluateScheduledNotificationRules();
      const summary = await processNotificationQueue();
      return res.json({
        ...summary,
        rulesEvaluated: rulesSummary.rulesEvaluated,
        rulesDueCount: rulesSummary.rulesDueCount,
        rulesEnqueuedCount: rulesSummary.rulesEnqueuedCount
      });
    } catch (err: any) {
      console.error('[Notifications] Manual dispatch error:', err);
      return res.status(500).json({
        error: 'dispatch_failed',
        message: 'שגיאה בהפעלת מנגנון השליחה: ' + (err?.message || 'שגיאה לא ידועה')
      });
    }
  }
);

/**
 * Admin Send Log screen data endpoint with cursor pagination & filters.
 * Keeps Firestore reads strictly bounded (1 page of notification_send_log + 1 building doc + bounded queue check).
 */
router.get(
  '/admin/notifications/send-log',
  requireAdminUser,
  async (req: AuthenticatedRequest, res) => {
    try {
      const rawLimit = Number(req.query.limit || 25);
      const pageSize = Math.min(50, Math.max(1, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 25));
      const cursor = typeof req.query.cursor === 'string' && req.query.cursor.trim() ? req.query.cursor.trim() : null;
      const statusFilter = typeof req.query.status === 'string' && VALID_STATUSES.has(req.query.status)
        ? (req.query.status as SendLogStatus)
        : null;
      const channelFilter = typeof req.query.channel === 'string' && VALID_CHANNELS.has(req.query.channel)
        ? (req.query.channel as NotificationChannelType)
        : null;
      const searchFilter = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

      const hasInMemoryFilters = Boolean(statusFilter || channelFilter || searchFilter);
      const fetchSize = hasInMemoryFilters ? Math.min(100, pageSize * 3 + 1) : pageSize + 1;

      let logQuery = adminDb
        .collection('notification_send_log')
        .orderBy('updatedAt', 'desc');

      if (cursor) {
        const cursorSnap = await adminDb.collection('notification_send_log').doc(cursor).get();
        if (cursorSnap.exists) {
          logQuery = logQuery.startAfter(cursorSnap);
        }
      }

      const [logSnap, pendingSnap, rulesConfig] = await Promise.all([
        logQuery.limit(fetchSize).get(),
        adminDb
          .collection('notification_queue')
          .where('status', 'in', ['PENDING', 'POSTPONED'])
          .limit(50)
          .get(),
        loadBuildingSendRulesConfig()
      ]);

      let docs = logSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<NotificationSendLogEntry, 'id'>)
      })) as NotificationSendLogEntry[];

      if (statusFilter) {
        docs = docs.filter((item) => item.status === statusFilter);
      }
      if (channelFilter) {
        docs = docs.filter((item) => item.channel === channelFilter);
      }
      if (searchFilter) {
        docs = docs.filter((item) => {
          // "א1", "א-1", "א׳-1", "a1" find the apartment's messages
          const aptText = apartmentLabelsText(item);
          if (textMentionsApartment(aptText, searchFilter)) return true;
          const hay = [
            item.recipientName,
            item.recipientAddress,
            item.title,
            item.message,
            item.eventType,
            item.templateName,
            item.provider,
            aptText ? `דירה ${aptText}` : ''
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return hay.includes(searchFilter);
        });
      }

      const hasMore = docs.length > pageSize || (hasInMemoryFilters && logSnap.docs.length === fetchSize);
      const pageItems = docs.slice(0, pageSize);
      const lastRawDoc =
        !hasInMemoryFilters && pageItems.length > 0
          ? pageItems[pageItems.length - 1].id
          : hasInMemoryFilters && logSnap.docs.length > 0
            ? logSnap.docs[logSnap.docs.length - 1].id
            : null;

      const sendWindowEval = evaluateSendWindow(new Date(), rulesConfig);

      const response: SendLogPageResponse = {
        success: true,
        items: pageItems,
        nextCursor: hasMore ? lastRawDoc : null,
        hasMore,
        pendingQueueCount: pendingSnap.size,
        channelsStatus: getChannelConfigStatus(),
        sendWindow: {
          allowed: sendWindowEval.allowed,
          reason: sendWindowEval.reason,
          reasonHebrew: sendWindowEval.reasonHebrew,
          nextAllowedAt: sendWindowEval.nextAllowedAt.toISOString(),
          city: rulesConfig.city,
          quietHoursStart: rulesConfig.quietHoursStart,
          quietHoursEnd: rulesConfig.quietHoursEnd
        }
      };

      return res.json(response);
    } catch (err: any) {
      console.error('[Notifications] Send log fetch error:', err);
      return res.status(500).json({
        error: 'send_log_failed',
        message: 'שגיאה בטעינת יומן השליחה: ' + (err?.message || 'שגיאה לא ידועה')
      });
    }
  }
);

/**
 * Meta WhatsApp Cloud API webhook verification (GET challenge).
 */
router.get('/webhooks/whatsapp', (req, res) => {
  const mode = String(req.query['hub.mode'] || '');
  const token = String(req.query['hub.verify_token'] || '');
  const challenge = String(req.query['hub.challenge'] || '');
  const rawToken = process.env['WHATSAPP_WEBHOOK_VERIFY_TOKEN'];
  const expectedToken = typeof rawToken === 'string' ? rawToken.trim() : '';

  if (mode === 'subscribe' && expectedToken && timingSafeSecretEqual(token, expectedToken)) {
    return res.status(200).type('text/plain').send(challenge);
  }
  return res.status(403).json({ error: 'webhook_verification_failed' });
});

/**
 * Meta WhatsApp Cloud API delivery-status webhook (POST).
 * Validates HMAC-SHA256 signature via X-Hub-Signature-256 against the raw request body.
 */
router.post('/webhooks/whatsapp', async (req: any, res) => {
  const signature = req.header('x-hub-signature-256') || req.header('X-Hub-Signature-256');
  const rawBody: Buffer | string = req.rawBody || JSON.stringify(req.body || {});

  if (!verifyWhatsAppWebhookSignature(rawBody, signature)) {
    return res.status(401).json({ error: 'invalid_webhook_signature' });
  }

  try {
    const updates = parseWhatsAppStatusWebhook(req.body);
    let updatedCount = 0;

    for (const upd of updates) {
      const snap = await adminDb
        .collection('notification_send_log')
        .where('providerMessageId', '==', upd.providerMessageId)
        .limit(5)
        .get();

      for (const docSnap of snap.docs) {
        const patch: Record<string, any> = {
          status: upd.status,
          updatedAt: upd.timestampIso
        };
        if (upd.status === 'delivered') {
          patch.deliveredAt = upd.timestampIso;
        }
        if (upd.errorMessage) {
          patch.errorMessage = upd.errorMessage;
        }
        await docSnap.ref.set(cleanFirestoreData(patch), { merge: true });
        updatedCount += 1;
      }
    }

    return res.status(200).json({ success: true, processed: updates.length, updated: updatedCount });
  } catch (err: any) {
    console.error('[Notifications] WhatsApp webhook error:', err);
    return res.status(500).json({ error: 'webhook_processing_failed' });
  }
});

export default router;
