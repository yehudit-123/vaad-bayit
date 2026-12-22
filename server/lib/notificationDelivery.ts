import { adminDb, cleanFirestoreData } from './firebase';
import type { OwnerAccount } from '../../src/types';
import type {
  NotificationPdfAttachment,
  NotificationSendLogEntry,
  NotificationSendPayload
} from '../../src/types/notifications';
import {
  type DeliveryChannel,
  type PlannedChannel,
  SKIP_REASON_LABELS,
  isFinalChannelStatus,
  nextRetryTime,
  planOwnerChannels
} from '../../src/domain/notificationChannelPlan';
import { buildChannelTexts, channelMessageText } from '../../src/domain/notificationChannelTexts';
import { type ChannelRegistry, sendOnChannel } from './notificationChannels';

/**
 * Per-channel delivery for one owner and one queue event (SPEC A9).
 * Every channel (email + WhatsApp or voice) has its own log entry, status, attempts and
 * retry time, and its own idempotency claim (`notification_dedup/{dedupKey}__{channel}`).
 */

/** A channel stuck in 'sending' longer than this (a crashed run) may be claimed again. */
const SENDING_STALE_MS = 10 * 60_000;

export interface ComposedOwnerMessage {
  title: string;
  body: string;
  templateName: string;
  templateVariables: string[];
  periodKey: string;
  apartmentNumbers: number[];
  apartmentLabels: string[];
}

export interface QueueEventRef {
  id: string;
  type: string;
  createdAt?: string;
  payload?: Record<string, any>;
}

export interface OwnerDeliveryOutcome {
  sent: number;
  mock: number;
  failed: number;
  skipped: number;
  retrying: number;
  /** True when every channel was already claimed by another event for the same period. */
  deduplicated: boolean;
  /** Earliest time a channel of this owner must be tried again. */
  nextRetryAt?: string;
}

export function channelLogId(eventId: string, ownerId: string, channel: DeliveryChannel): string {
  return `log_${eventId}_${ownerId}_${channel}`;
}

function baseLogEntry(params: {
  ev: QueueEventRef;
  ownerId: string;
  owner: OwnerAccount;
  planned: PlannedChannel;
  composed: ComposedOwnerMessage;
  message: string;
  dedupKey: string;
  nowIso: string;
}): Omit<NotificationSendLogEntry, 'provider' | 'status'> {
  const { ev, ownerId, owner, planned, composed, message, dedupKey, nowIso } = params;
  return {
    id: channelLogId(ev.id, ownerId, planned.channel),
    queueEventId: ev.id,
    eventType: ev.type,
    ownerAccountId: ownerId,
    recipientName: owner.name,
    recipientAddress: planned.address || SKIP_REASON_LABELS[planned.skipReason || 'missing_phone'],
    apartmentNumbers: composed.apartmentNumbers,
    apartmentLabels: composed.apartmentLabels,
    channel: planned.channel,
    requestedChannel: planned.channel,
    title: composed.title,
    message,
    templateName: composed.templateName,
    templateVariables: composed.templateVariables,
    periodKey: composed.periodKey,
    dedupKey,
    ...(ev.payload?.ruleId ? { ruleId: String(ev.payload.ruleId) } : {}),
    ...(ev.payload?.isPersonalWarning ? { isPersonalWarning: true } : {}),
    createdAt: ev.createdAt || nowIso,
    updatedAt: nowIso
  };
}

/**
 * Writes 'postponed' log entries for the owner's channels that are not final yet
 * (Shabbat / Yom Tov / quiet hours apply to every channel). The writes go into `batch`.
 */
export async function writePostponedChannelLogs(params: {
  ev: QueueEventRef;
  ownerId: string;
  owner: OwnerAccount;
  composed: ComposedOwnerMessage;
  dedupKey: string;
  buildingName: string;
  nowIso: string;
  postponedUntil: string;
  reasonHebrew?: string;
  batch: FirebaseFirestore.WriteBatch;
}): Promise<void> {
  const { ev, ownerId, owner, composed, dedupKey, buildingName, nowIso, postponedUntil, reasonHebrew, batch } = params;
  const plan = planOwnerChannels(owner);
  const texts = buildChannelTexts(composed, buildingName);
  const refs = plan.map((p) => adminDb.collection('notification_send_log').doc(channelLogId(ev.id, ownerId, p.channel)));
  const snaps = await adminDb.getAll(...refs);

  plan.forEach((planned, i) => {
    const existing = snaps[i].exists ? (snaps[i].data() as NotificationSendLogEntry) : null;
    if (existing && isFinalChannelStatus(existing.status)) return;
    const base = baseLogEntry({
      ev,
      ownerId,
      owner,
      planned,
      composed,
      message: channelMessageText(texts, planned.channel),
      dedupKey: `${dedupKey}__${planned.channel}`,
      nowIso
    });
    const entry: NotificationSendLogEntry = {
      ...base,
      provider: 'Scheduler',
      status: 'postponed',
      postponedUntil,
      ...(reasonHebrew ? { postponeReason: reasonHebrew } : {})
    };
    batch.set(refs[i], cleanFirestoreData(entry), { merge: true });
  });
}

type ClaimResult =
  | { kind: 'final' }
  | { kind: 'duplicate' }
  | { kind: 'not_due'; nextRetryAt: string }
  | { kind: 'busy' }
  | { kind: 'claimed'; attempts: number };

async function claimChannel(params: {
  logRef: FirebaseFirestore.DocumentReference;
  dedupRef: FirebaseFirestore.DocumentReference;
  queueRef: FirebaseFirestore.DocumentReference;
  ev: QueueEventRef;
  ownerId: string;
  channel: DeliveryChannel;
  dedupKey: string;
  periodKey: string;
  now: Date;
}): Promise<ClaimResult> {
  const { logRef, dedupRef, queueRef, ev, ownerId, channel, dedupKey, periodKey, now } = params;
  const nowIso = now.toISOString();
  return adminDb.runTransaction(async (tx) => {
    const [lSnap, dSnap, qSnap] = await Promise.all([tx.get(logRef), tx.get(dedupRef), tx.get(queueRef)]);
    const qStatus = qSnap.exists ? (qSnap.data() as any)?.status : undefined;
    if (qStatus === 'PROCESSED' || qStatus === 'FAILED') return { kind: 'final' } as const;

    const log = lSnap.exists ? (lSnap.data() as NotificationSendLogEntry & { sendingSince?: string }) : null;
    if (log && isFinalChannelStatus(log.status)) return { kind: 'final' } as const;
    if (log?.status === 'retrying' && log.nextRetryAt && new Date(log.nextRetryAt).getTime() > now.getTime()) {
      return { kind: 'not_due', nextRetryAt: log.nextRetryAt } as const;
    }
    if (
      (log as any)?.status === 'sending' &&
      log?.sendingSince &&
      now.getTime() - new Date(log.sendingSince).getTime() < SENDING_STALE_MS
    ) {
      return { kind: 'busy' } as const;
    }

    if (dSnap.exists && (dSnap.data() as any)?.queueEventId !== ev.id) {
      return { kind: 'duplicate' } as const;
    }
    if (!dSnap.exists) {
      tx.set(
        dedupRef,
        cleanFirestoreData({
          dedupKey: dedupRef.id,
          ownerAccountId: ownerId,
          eventType: ev.type,
          periodKey,
          channel,
          queueEventId: ev.id,
          claimedAt: nowIso
        })
      );
    }
    const attempts = Number(log?.attempts || 0) + 1;
    tx.set(logRef, { status: 'sending', sendingSince: nowIso, attempts, updatedAt: nowIso }, { merge: true });
    return { kind: 'claimed', attempts } as const;
  });
}

/**
 * Delivers one queue event to one owner on every planned channel.
 */
export async function deliverToOwnerChannels(params: {
  ev: QueueEventRef;
  ownerId: string;
  owner: OwnerAccount;
  composed: ComposedOwnerMessage;
  dedupKey: string;
  buildingName: string;
  pdfAttachment?: NotificationPdfAttachment;
  registry: ChannelRegistry;
  now: Date;
}): Promise<OwnerDeliveryOutcome> {
  const { ev, ownerId, owner, composed, dedupKey, buildingName, pdfAttachment, registry, now } = params;
  const nowIso = now.toISOString();
  const plan = planOwnerChannels(owner);
  const texts = buildChannelTexts(composed, buildingName);
  const queueRef = adminDb.collection('notification_queue').doc(ev.id);

  const outcome: OwnerDeliveryOutcome = { sent: 0, mock: 0, failed: 0, skipped: 0, retrying: 0, deduplicated: false };
  let duplicates = 0;
  const noteRetry = (iso: string) => {
    if (!outcome.nextRetryAt || iso < outcome.nextRetryAt) outcome.nextRetryAt = iso;
  };

  for (const planned of plan) {
    const logRef = adminDb.collection('notification_send_log').doc(channelLogId(ev.id, ownerId, planned.channel));
    const channelDedupKey = `${dedupKey}__${planned.channel}`;
    const dedupRef = adminDb.collection('notification_dedup').doc(channelDedupKey);
    const claim = await claimChannel({
      logRef,
      dedupRef,
      queueRef,
      ev,
      ownerId,
      channel: planned.channel,
      dedupKey: channelDedupKey,
      periodKey: composed.periodKey,
      now
    });

    if (claim.kind === 'duplicate') {
      duplicates++;
      continue;
    }
    if (claim.kind === 'not_due') {
      outcome.retrying++;
      noteRetry(claim.nextRetryAt);
      continue;
    }
    if (claim.kind !== 'claimed') continue;

    const message = channelMessageText(texts, planned.channel);
    const base = baseLogEntry({ ev, ownerId, owner, planned, composed, message, dedupKey: channelDedupKey, nowIso });

    // Missing email / phone: logged, not sent, not an error.
    if (planned.skipReason) {
      const entry: NotificationSendLogEntry = {
        ...base,
        provider: 'none',
        status: 'skipped',
        skipReason: planned.skipReason,
        errorMessage: SKIP_REASON_LABELS[planned.skipReason],
        attempts: 0
      };
      await logRef.set(cleanFirestoreData({ ...entry, sendingSince: null }), { merge: true });
      outcome.skipped++;
      continue;
    }

    const payload: NotificationSendPayload = {
      queueEventId: ev.id,
      eventType: ev.type,
      ownerAccountId: ownerId,
      recipientName: owner.name,
      ...(planned.channel === 'email' ? { email: planned.address } : { phone: planned.address }),
      apartmentNumbers: composed.apartmentNumbers,
      apartmentLabels: composed.apartmentLabels,
      title: planned.channel === 'email' ? texts.email.subject : composed.title,
      body: message,
      templateName: composed.templateName,
      templateVariables: composed.templateVariables,
      // PDFs: email attaches base64Content; WhatsApp only a documentUrl; voice never.
      ...(pdfAttachment && planned.channel !== 'voice' ? { pdfAttachment } : {}),
      periodKey: composed.periodKey,
      dedupKey: channelDedupKey,
      ...(ev.payload?.ruleId ? { ruleId: String(ev.payload.ruleId) } : {}),
      ...(ev.payload?.isPersonalWarning ? { isPersonalWarning: true } : {})
    };

    const result = await sendOnChannel(planned.channel, payload, registry);
    const retryAt = result.ok ? null : nextRetryTime(claim.attempts, now);
    const status = result.ok ? result.status : retryAt ? 'retrying' : 'failed';

    const entry: NotificationSendLogEntry = {
      ...base,
      provider: result.provider,
      status,
      attempts: claim.attempts,
      ...(result.providerMessageId ? { providerMessageId: result.providerMessageId } : {}),
      ...(result.errorMessage ? { errorMessage: result.errorMessage } : {}),
      ...(retryAt ? { nextRetryAt: retryAt.toISOString() } : {}),
      hasPdfAttachment: Boolean(payload.pdfAttachment),
      ...(result.ok ? { sentAt: nowIso } : {})
    };
    await logRef.set(
      cleanFirestoreData({
        ...entry,
        sendingSince: null,
        ...(retryAt ? {} : { nextRetryAt: null }),
        ...(result.ok ? { errorMessage: null, postponedUntil: null, postponeReason: null } : {})
      }),
      { merge: true }
    );

    if (result.status === 'mock') outcome.mock++;
    else if (result.ok) outcome.sent++;
    else if (retryAt) {
      outcome.retrying++;
      noteRetry(retryAt.toISOString());
    } else outcome.failed++;
  }

  outcome.deduplicated = duplicates === plan.length;
  return outcome;
}
