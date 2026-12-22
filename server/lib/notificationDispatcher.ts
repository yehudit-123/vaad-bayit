import { adminDb, cleanFirestoreData } from './firebase';
import {
  buildPeriodDedupKey,
  composeOwnerNotification,
  evaluateSendWindow,
  resolveBuildingSendRulesConfig
} from '../../src/domain/sendRules';
import type {
  BuildingConfig,
  OwnerAccount,
  OwnerAccountSummary,
  ReceiptRecord
} from '../../src/types';
import type {
  BuildingSendRulesConfig,
  DispatchRunSummary,
  NotificationPdfAttachment
} from '../../src/types/notifications';
import { type ChannelRegistry, createDefaultChannelRegistry } from './notificationChannels';
import { deliverToOwnerChannels, writePostponedChannelLogs } from './notificationDelivery';
import { buildingDisplayName } from '../../src/domain/buildingIdentity';

const BATCH_LIMIT = 25;

interface RawQueueEventDoc {
  id: string;
  type: string;
  ownerAccountId?: string;
  apartmentId?: string;
  recipients?: Array<{ email?: string; ownerAccountId?: string; role?: string }>;
  payload?: Record<string, any>;
  status?: string;
  nextAttemptAt?: string;
  createdAt?: string;
}

export interface DispatcherOptions {
  now?: Date;
  registry?: ChannelRegistry;
  buildingConfigOverride?: Partial<BuildingConfig & BuildingSendRulesConfig>;
  maxBatch?: number;
}

/**
 * Loads building send-rules config (1 Firestore read).
 */
export async function loadBuildingSendRulesConfig(): Promise<BuildingSendRulesConfig> {
  const buildingSnap = await adminDb.collection('building').doc('main').get();
  const data = buildingSnap.exists ? (buildingSnap.data() as Partial<BuildingConfig & BuildingSendRulesConfig>) : null;
  return resolveBuildingSendRulesConfig(data);
}

/**
 * Resolves unique ownerAccountIds targeted by a queue event.
 * Multi-apartment owners appear at most ONCE so they receive ONE combined message.
 */
function resolveTargetOwnerIds(event: RawQueueEventDoc): string[] {
  const ids = new Set<string>();
  if (Array.isArray(event.recipients) && event.recipients.length > 0) {
    for (const r of event.recipients) {
      if (r.ownerAccountId && r.ownerAccountId !== 'unknown') {
        ids.add(r.ownerAccountId);
      }
    }
  }
  if (ids.size === 0 && event.ownerAccountId && event.ownerAccountId !== 'unknown') {
    ids.add(event.ownerAccountId);
  }
  return Array.from(ids);
}

/**
 * Server-side notification queue dispatcher (Stage 8a).
 *
 * Low-read guarantee:
 * - Queries `notification_queue` FIRST with `where('status', 'in', ['PENDING', 'POSTPONED']).limit(25)`.
 * - When the queue is empty, exits immediately after ONLY 1 Firestore read (never scans ledger!).
 * - Reads ONLY `building/main` + the distinct `owner_accounts` and `owner_summaries` referenced by pending items.
 * - Enforces Shabbat/Yom Tov blocking and quiet hours (every channel), combined multi-apartment messages,
 *   and strict transactional idempotency.
 * - Every owner gets email + one phone channel (WhatsApp or voice by phone type); each channel is
 *   sent, logged and retried on its own (server/lib/notificationDelivery.ts).
 */
export async function processNotificationQueue(
  options: DispatcherOptions = {}
): Promise<DispatchRunSummary> {
  const now = options.now || new Date();
  const nowIso = now.toISOString();
  const registry = options.registry || createDefaultChannelRegistry();
  const batchLimit = Math.min(Math.max(1, options.maxBatch || BATCH_LIMIT), 50);

  // 1. Single bounded query on notification_queue (1 read when empty!)
  const queueSnap = await adminDb
    .collection('notification_queue')
    .where('status', 'in', ['PENDING', 'POSTPONED'])
    .limit(batchLimit)
    .get();

  if (queueSnap.empty) {
    return {
      success: true,
      checkedAt: nowIso,
      queueEmpty: true,
      scannedEvents: 0,
      sentCount: 0,
      mockCount: 0,
      postponedCount: 0,
      deduplicatedCount: 0,
      failedCount: 0,
      sendWindowAllowed: true
    };
  }

  const events: RawQueueEventDoc[] = queueSnap.docs.map((d) => ({
    ...(d.data() as RawQueueEventDoc),
    id: d.id
  }));

  // Filter out postponed events whose nextAttemptAt is still in the future
  const dueEvents = events.filter((ev) => {
    if (ev.status === 'POSTPONED' && ev.nextAttemptAt) {
      return new Date(ev.nextAttemptAt).getTime() <= now.getTime();
    }
    return true;
  });

  // 2. Load building settings (1 read) & evaluate global send window
  const buildingConfig = options.buildingConfigOverride
    ? resolveBuildingSendRulesConfig(options.buildingConfigOverride)
    : await loadBuildingSendRulesConfig();

  const windowEval = evaluateSendWindow(now, buildingConfig);

  let sentCount = 0;
  let mockCount = 0;
  let postponedCount = 0;
  let deduplicatedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let retryCount = 0;

  if (dueEvents.length === 0) {
    return {
      success: true,
      checkedAt: nowIso,
      queueEmpty: false,
      scannedEvents: events.length,
      sentCount: 0,
      mockCount: 0,
      postponedCount: 0,
      deduplicatedCount: 0,
      failedCount: 0,
      sendWindowAllowed: windowEval.allowed,
      nextAllowedAt: windowEval.nextAllowedAt.toISOString(),
      reasonHebrew: windowEval.reasonHebrew
    };
  }

  // 3. Batch-fetch ONLY the distinct owner_accounts & owner_summaries needed (never full collections or ledger!)
  const distinctOwnerIds = Array.from(
    new Set(dueEvents.flatMap((ev) => resolveTargetOwnerIds(ev)))
  );

  const ownersMap = new Map<string, OwnerAccount>();
  const summariesMap = new Map<string, OwnerAccountSummary>();

  if (distinctOwnerIds.length > 0) {
    const ownerRefs = distinctOwnerIds.map((id) => adminDb.collection('owner_accounts').doc(id));
    const summaryRefs = distinctOwnerIds.map((id) => adminDb.collection('owner_summaries').doc(id));
    const [ownerSnaps, summarySnaps] = await Promise.all([
      adminDb.getAll(...ownerRefs),
      adminDb.getAll(...summaryRefs)
    ]);

    for (const s of ownerSnaps) {
      if (s.exists) {
        ownersMap.set(s.id, { id: s.id, ...(s.data() as any) } as OwnerAccount);
      }
    }
    for (const s of summarySnaps) {
      if (s.exists) {
        summariesMap.set(s.id, s.data() as OwnerAccountSummary);
      }
    }
  }

  // 4. If currently inside Shabbat / Yom Tov / Quiet Hours -> postpone all due events cleanly
  if (!windowEval.allowed) {
    const nextAllowedIso = windowEval.nextAllowedAt.toISOString();
    const batch = adminDb.batch();

    for (const ev of dueEvents) {
      const targetOwners = resolveTargetOwnerIds(ev);
      const qRef = adminDb.collection('notification_queue').doc(ev.id);
      batch.set(
        qRef,
        cleanFirestoreData({
          status: 'POSTPONED',
          nextAttemptAt: nextAllowedIso,
          postponeReason: windowEval.reasonHebrew,
          updatedAt: nowIso
        }),
        { merge: true }
      );

      for (const ownerId of targetOwners) {
        const owner = ownersMap.get(ownerId);
        if (!owner) continue;
        const summary = summariesMap.get(ownerId);
        const composed = composeOwnerNotification({
          eventType: ev.type,
          payload: ev.payload || {},
          owner,
          ownerSummary: summary,
          buildingName: buildingConfig.buildingName
        });
        const dedupKey = buildPeriodDedupKey(ownerId, ev.type, composed.periodKey);
        await writePostponedChannelLogs({
          ev,
          ownerId,
          owner,
          composed,
          dedupKey,
          buildingName: buildingConfig.buildingName || buildingDisplayName(null),
          nowIso,
          postponedUntil: nextAllowedIso,
          reasonHebrew: windowEval.reasonHebrew,
          batch
        });
      }

      postponedCount++;
    }

    await batch.commit();

    return {
      success: true,
      checkedAt: nowIso,
      queueEmpty: false,
      scannedEvents: events.length,
      sentCount: 0,
      mockCount: 0,
      postponedCount,
      deduplicatedCount: 0,
      failedCount: 0,
      sendWindowAllowed: false,
      nextAllowedAt: nextAllowedIso,
      reasonHebrew: windowEval.reasonHebrew
    };
  }

  // 5. Allowed window: process each due event with strict transactional idempotency
  const monthlyReportPdfCache = new Map<string, string | null>();
  for (const ev of dueEvents) {
    const targetOwners = resolveTargetOwnerIds(ev);
    if (targetOwners.length === 0) {
      await adminDb.collection('notification_queue').doc(ev.id).set(
        cleanFirestoreData({
          status: 'PROCESSED',
          processedAt: nowIso,
          updatedAt: nowIso,
          note: 'לא נמצא חשבון בעלים יעד'
        }),
        { merge: true }
      );
      continue;
    }

    // Load receipt attachment metadata once if this is a receipt-issued event (1 doc read)
    let pdfAttachment: NotificationPdfAttachment | undefined;
    if (ev.type === 'receipt-issued' && ev.payload?.receiptId) {
      const receiptSnap = await adminDb.collection('receipts').doc(String(ev.payload.receiptId)).get();
      if (receiptSnap.exists) {
        const rec = receiptSnap.data() as ReceiptRecord;
        const baseUrl = (process.env.PUBLIC_APP_URL || process.env.APP_URL || '').replace(/\/$/, '');
        pdfAttachment = {
          fileName: rec.fileName || `${rec.receiptNumber || 'receipt'}.pdf`,
          ...(baseUrl && rec.verificationToken
            ? { documentUrl: `${baseUrl}/api/receipts/${encodeURIComponent(rec.id)}/pdf` }
            : {}),
          caption: `קבלה ${rec.receiptNumber}`
        };
      }
    }

    // Anonymous monthly report: the PDF goes to email only (base64Content; WhatsApp attaches
    // only documentUrl, SMS/voice never attach). Rendered once per month per run.
    if (ev.type === 'monthly-report' && ev.payload?.month) {
      const month = String(ev.payload.month);
      if (!monthlyReportPdfCache.has(month)) {
        monthlyReportPdfCache.set(month, await loadMonthlyReportPdfBase64(month));
      }
      const base64Content = monthlyReportPdfCache.get(month);
      if (base64Content) {
        pdfAttachment = { fileName: `vaad-monthly-report-${month}.pdf`, base64Content, caption: `דוח חודשי ${month}` };
      }
    }

    let eventHadFailure = false;
    let eventNextRetryAt: string | undefined;

    for (const ownerId of targetOwners) {
      const owner = ownersMap.get(ownerId);
      if (!owner) continue;
      const summary = summariesMap.get(ownerId);

      const composed = composeOwnerNotification({
        eventType: ev.type,
        payload: ev.payload || {},
        owner,
        ownerSummary: summary,
        buildingName: buildingConfig.buildingName
      });
      const dedupKey = buildPeriodDedupKey(ownerId, ev.type, composed.periodKey);

      const outcome = await deliverToOwnerChannels({
        ev,
        ownerId,
        owner,
        composed,
        dedupKey,
        buildingName: buildingConfig.buildingName || buildingDisplayName(null),
        pdfAttachment,
        registry,
        now
      });

      sentCount += outcome.sent;
      mockCount += outcome.mock;
      failedCount += outcome.failed;
      skippedCount += outcome.skipped;
      retryCount += outcome.retrying;
      if (outcome.deduplicated) deduplicatedCount++;
      if (outcome.failed > 0) eventHadFailure = true;
      if (outcome.nextRetryAt && (!eventNextRetryAt || outcome.nextRetryAt < eventNextRetryAt)) {
        eventNextRetryAt = outcome.nextRetryAt;
      }
    }

    // A channel waiting for a retry keeps the event in the queue until its retry time.
    await adminDb
      .collection('notification_queue')
      .doc(ev.id)
      .set(
        cleanFirestoreData(
          eventNextRetryAt
            ? { status: 'POSTPONED', nextAttemptAt: eventNextRetryAt, postponeReason: 'ניסיון חוזר בערוץ שנכשל', updatedAt: nowIso }
            : { status: eventHadFailure ? 'FAILED' : 'PROCESSED', processedAt: nowIso, updatedAt: nowIso }
        ),
        { merge: true }
      );
  }

  return {
    success: true,
    checkedAt: nowIso,
    queueEmpty: false,
    scannedEvents: events.length,
    sentCount,
    mockCount,
    postponedCount,
    deduplicatedCount,
    failedCount,
    skippedCount,
    retryCount,
    sendWindowAllowed: true
  };
}

/** PDF of a published anonymous monthly report, base64 (null when missing or not published). */
async function loadMonthlyReportPdfBase64(month: string): Promise<string | null> {
  try {
    const { MONTHLY_REPORTS, renderMonthlyReportPdf } = await import('./reports/monthlyReport');
    const snap = await adminDb.collection(MONTHLY_REPORTS).doc(month).get();
    if (!snap.exists || snap.data()?.status !== 'PUBLISHED') return null;
    return (await renderMonthlyReportPdf(snap.data()!.report)).toString('base64');
  } catch (err: any) {
    console.warn('[Dispatcher] monthly report PDF note:', err?.message);
    return null;
  }
}
