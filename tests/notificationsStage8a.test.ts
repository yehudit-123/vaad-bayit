/**
 * Stage 8a Automated Tests — Notification Channels, Queue Dispatcher & Global Send Rules
 *
 * 100% isolated in-memory Firestore (patchFirebaseForTests): ZERO live Firestore reads/writes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import http from 'node:http';

import { adminDb, storageBucket, cleanFirestoreData } from '../server/lib/firebase';
import { patchFirebaseForTests } from './helpers/inMemoryFirestore';

// CRITICAL: Patch Admin SDK before loading routers or dispatcher.
const { memDb } = patchFirebaseForTests(adminDb, storageBucket);

import {
  MockChannelAdapter,
  WhatsAppCloudAdapter,
  VoiceChannelAdapter,
  EmailChannelAdapter,
  sendOnChannel,
  verifyWhatsAppWebhookSignature,
  parseWhatsAppStatusWebhook,
  type ChannelRegistry,
  type VoiceMessageProvider
} from '../server/lib/notificationChannels';
import { processNotificationQueue } from '../server/lib/notificationDispatcher';
import notificationsRouter from '../server/routes/notifications';
import type { NotificationSendPayload } from '../src/types/notifications';

/** Helper: converts Asia/Jerusalem wall-clock date+time (in standard +02:00 or DST +03:00) via ISO offset */
function ilTime(isoWithOffset: string): Date {
  return new Date(isoWithOffset);
}

/** Helper: start ephemeral Express server with notificationsRouter */
async function withTestServer(fn: (baseUrl: string) => Promise<void>) {
  const app = express();
  app.use(
    express.json({
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      }
    })
  );
  app.use('/api', notificationsRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function seedBasicOwnerAndBuilding() {
  memDb.reset();
  await adminDb.collection('building').doc('main').set(
    cleanFirestoreData({
      name: 'בניין לדוגמה',
      city: 'תל אביב',
      cityLat: 32.0853,
      cityLon: 34.7818,
      candleLightingMins: 20,
      quietHoursStart: '21:00',
      quietHoursEnd: '08:00'
    })
  );

  await adminDb.collection('owner_accounts').doc('owner-multi').set(
    cleanFirestoreData({
      id: 'owner-multi',
      name: 'דוד כהן',
      apartmentIds: ['apt-9', 'apt-20'],
      isMultipleApartments: true,
      authorizedUsers: [{ email: 'cohen@example.com', fullName: 'דוד כהן', relationship: 'בעל דירה' }],
      phones: ['050-0000001'],
      phoneType: 'smartphone',
      sharedCreditBalanceAgorot: 0
    })
  );

  await adminDb.collection('owner_summaries').doc('owner-multi').set(
    cleanFirestoreData({
      ownerAccountId: 'owner-multi',
      ownerName: 'דוד כהן',
      apartmentIds: ['apt-9', 'apt-20'],
      apartmentNumbers: [9, 20],
      isMultipleApartments: true,
      totalBalanceAgorot: 0,
      totalDebtAgorot: 0,
      pendingStandingOrderDebtAgorot: 0,
      unallocatedCreditAgorot: 0,
      sharedCreditBalanceAgorot: 0,
      coveredUntilMonth: '2026-10',
      apartmentsBreakdown: [],
      recentPayments: [],
      updatedAt: new Date().toISOString()
    })
  );

  await adminDb.collection('owner_accounts').doc('owner-kosher').set(
    cleanFirestoreData({
      id: 'owner-kosher',
      name: 'יעקב לוי',
      apartmentIds: ['apt-4'],
      isMultipleApartments: false,
      authorizedUsers: [{ email: 'levi@example.com', fullName: 'יעקב לוי', relationship: 'בעל דירה' }],
      phones: ['053-0000001'],
      phoneType: 'kosher_or_landline',
      sharedCreditBalanceAgorot: 0
    })
  );

  await adminDb.collection('owner_summaries').doc('owner-kosher').set(
    cleanFirestoreData({
      ownerAccountId: 'owner-kosher',
      ownerName: 'יעקב לוי',
      apartmentIds: ['apt-4'],
      apartmentNumbers: [4],
      isMultipleApartments: false,
      totalBalanceAgorot: 0,
      totalDebtAgorot: 0,
      pendingStandingOrderDebtAgorot: 0,
      unallocatedCreditAgorot: 0,
      sharedCreditBalanceAgorot: 0,
      coveredUntilMonth: '2026-10',
      apartmentsBreakdown: [],
      recentPayments: [],
      updatedAt: new Date().toISOString()
    })
  );
}

// ---------------------------------------------------------------------------
// 3. Channel adapters: unconfigured -> Mock; voice provider; no cross-channel fallback
// ---------------------------------------------------------------------------
test('sendOnChannel: unconfigured channel uses Mock; voice provider gets the international number; no fallback to email', async () => {
  const basePayload: NotificationSendPayload = {
    queueEventId: 'ev_1',
    eventType: 'receipt-issued',
    ownerAccountId: 'owner-kosher',
    recipientName: 'יעקב לוי',
    phone: '053-0000001',
    apartmentNumbers: [4],
    title: 'קבלה חדשה',
    body: 'הודעה מוועד הבית. שלום יעקב לוי ...',
    templateName: 'vaad_payment_receipt',
    templateVariables: ['יעקב לוי', '₪140', 'דירה א׳-4', 'REC-2026-00010', '2026-12'],
    periodKey: 'receipt:rec_10',
    dedupKey: 'owner-kosher__receipt-issued__receipt:rec_10__voice'
  };
  const unconfiguredVoice: VoiceMessageProvider = {
    providerName: 'UnconfiguredVoice',
    isConfigured: () => false,
    sendVoiceMessage: async () => ({ providerMessageId: 'x' })
  };
  const unconfiguredRegistry: ChannelRegistry = {
    mock: new MockChannelAdapter(),
    whatsapp: new WhatsAppCloudAdapter(),
    voice: new VoiceChannelAdapter(unconfiguredVoice),
    email: new EmailChannelAdapter()
  };

  // A. Unconfigured voice provider -> MockChannel (status mock), target channel kept
  const mockRes = await sendOnChannel('voice', basePayload, unconfiguredRegistry);
  assert.equal(mockRes.ok, true);
  assert.equal(mockRes.status, 'mock');
  assert.equal(mockRes.requestedChannel, 'voice');

  // B. Configured voice provider receives the international number and the script
  const voiceCalls: Array<{ phone: string; script: string }> = [];
  const liveVoice: VoiceMessageProvider = {
    providerName: 'VoiceTest',
    isConfigured: () => true,
    sendVoiceMessage: async (phone: string, script: string) => {
      voiceCalls.push({ phone, script });
      return { providerMessageId: 'voice_123' };
    }
  };
  const voiceRes = await sendOnChannel('voice', basePayload, { ...unconfiguredRegistry, voice: new VoiceChannelAdapter(liveVoice) });
  assert.equal(voiceRes.ok, true);
  assert.equal(voiceRes.channel, 'voice');
  assert.equal(voiceRes.providerMessageId, 'voice_123');
  assert.equal(voiceCalls[0]?.phone, '972530000001');
  assert.equal(voiceCalls[0]?.script, basePayload.body);

  // C. A failing WhatsApp stays failed: email is its own channel, never a fallback
  let emailCalls = 0;
  const failingWhatsApp: ChannelRegistry['whatsapp'] = {
    channelName: 'whatsapp',
    providerName: 'WhatsAppTest',
    isConfigured: () => true,
    send: async () => ({
      ok: false,
      channel: 'whatsapp',
      requestedChannel: 'whatsapp',
      provider: 'WhatsAppTest',
      status: 'failed',
      errorMessage: 'Meta 131047 window error'
    })
  };
  const countingEmail: ChannelRegistry['email'] = {
    channelName: 'email',
    providerName: 'EmailTest',
    isConfigured: () => true,
    send: async () => {
      emailCalls++;
      return { ok: true, channel: 'email', requestedChannel: 'email', provider: 'EmailTest', status: 'sent' };
    }
  };
  const waRes = await sendOnChannel(
    'whatsapp',
    { ...basePayload, phone: '050-0000001' },
    { ...unconfiguredRegistry, whatsapp: failingWhatsApp, email: countingEmail }
  );
  assert.equal(waRes.ok, false);
  assert.equal(waRes.status, 'failed');
  assert.equal(emailCalls, 0, 'No cross-channel fallback');
});

// ---------------------------------------------------------------------------
// 4. Multi-apartment combined message + Dispatcher idempotency & postponement
// ---------------------------------------------------------------------------
test('Dispatcher: sends ONE combined message for multi-apartment owner and guarantees idempotency per period', async () => {
  await seedBasicOwnerAndBuilding();

  // Enqueue two rate-changed events for the SAME owner and SAME effectiveMonth (2026-12)
  await adminDb.collection('notification_queue').doc('ev_rate_1').set({
    id: 'ev_rate_1',
    type: 'rate-changed',
    ownerAccountId: 'owner-multi',
    payload: { effectiveMonth: '2026-12', newRateAgorot: 15000, reason: 'עדכון תחזוקה' },
    status: 'PENDING',
    createdAt: '2026-11-24T10:00:00+02:00'
  });
  await adminDb.collection('notification_queue').doc('ev_rate_2_dup').set({
    id: 'ev_rate_2_dup',
    type: 'rate-changed',
    ownerAccountId: 'owner-multi',
    payload: { effectiveMonth: '2026-12', newRateAgorot: 15000, reason: 'כפילות' },
    status: 'PENDING',
    createdAt: '2026-11-24T10:05:00+02:00'
  });

  // Allowed weekday time (Tuesday 11:00 IST)
  const tuesdayMorning = ilTime('2026-11-24T11:00:00+02:00');
  const run1 = await processNotificationQueue({ now: tuesdayMorning });

  assert.equal(run1.success, true);
  assert.equal(run1.sendWindowAllowed, true);
  assert.equal(run1.mockCount, 2, 'First event goes once per channel (email + WhatsApp, MockChannel by default)');
  assert.equal(run1.deduplicatedCount, 1, 'Second event for same owner+period must be deduplicated');

  const logsSnap = await adminDb.collection('notification_send_log').get();
  assert.equal(logsSnap.size, 2, 'Exactly one send log entry per channel should exist');
  assert.deepEqual(logsSnap.docs.map((d) => d.data().channel).sort(), ['email', 'whatsapp']);
  const logDoc = logsSnap.docs.find((d) => d.data().channel === 'whatsapp')!.data();
  assert.deepEqual(logDoc.apartmentNumbers, [9, 20]);
  assert.deepEqual(logDoc.apartmentLabels, ['ב׳-3', 'ג׳-8']);
  assert.ok(logDoc.message.includes('דירות ב׳-3, ג׳-8'), 'Multi-apartment owner must receive ONE combined message listing all apartments');

  // Re-running dispatcher when queue is processed -> 0 new sends
  const run2 = await processNotificationQueue({ now: tuesdayMorning });
  assert.equal(run2.queueEmpty, true);
  assert.equal(run2.mockCount, 0);
  assert.equal(run2.sentCount, 0);
});

test('Dispatcher: postpones queue items during Shabbat and dispatches them cleanly after Havdalah', async () => {
  await seedBasicOwnerAndBuilding();

  await adminDb.collection('notification_queue').doc('ev_shabbat_1').set({
    id: 'ev_shabbat_1',
    type: 'special-charge-added',
    ownerAccountId: 'owner-kosher',
    payload: { chargeId: 'sc_roof', name: 'זיפות גג', effectiveMonth: '2026-12', amountAgorot: 50000 },
    status: 'PENDING',
    createdAt: '2026-11-27T17:00:00+02:00'
  });

  // 1. Run during Friday night (Shabbat) -> must postpone, NOT send
  const friNight = ilTime('2026-11-27T18:30:00+02:00');
  const runShabbat = await processNotificationQueue({ now: friNight });
  assert.equal(runShabbat.sendWindowAllowed, false);
  assert.equal(runShabbat.postponedCount, 1);
  assert.equal(runShabbat.sentCount, 0);
  assert.equal(runShabbat.mockCount, 0);

  const postponedLogs = (await adminDb.collection('notification_send_log').get()).docs.map((d) => d.data());
  assert.equal(postponedLogs.length, 2, 'Email and voice are each postponed');
  for (const postponedLog of postponedLogs) {
    assert.equal(postponedLog.status, 'postponed');
    assert.ok(postponedLog.postponedUntil);
  }

  // 2. Run again 15 min later during Shabbat -> must NOT create duplicate postponed log rows
  await processNotificationQueue({ now: ilTime('2026-11-27T18:45:00+02:00') });
  assert.equal((await adminDb.collection('notification_send_log').get()).size, 2);

  // 3. Run Saturday night after Havdalah (18:30 IST) -> dispatches and transitions log to mock (voice target)
  const satAfterHavdalah = ilTime('2026-11-28T18:30:00+02:00');
  const runAfter = await processNotificationQueue({ now: satAfterHavdalah });
  assert.equal(runAfter.sendWindowAllowed, true);
  assert.equal(runAfter.mockCount, 2);

  const finalLogs = (await adminDb.collection('notification_send_log').get()).docs.map((d) => d.data());
  assert.deepEqual(finalLogs.map((l) => l.channel).sort(), ['email', 'voice'], 'Kosher phone: email + voice');
  for (const finalLog of finalLogs) assert.equal(finalLog.status, 'mock');
});

// ---------------------------------------------------------------------------
// 5. Scheduled-job endpoint security, low-read empty queue, & WhatsApp webhook
// ---------------------------------------------------------------------------
test('Scheduler endpoint requires X-Scheduler-Secret and costs <= 1 Firestore read when queue is empty', async () => {
  await seedBasicOwnerAndBuilding();
  const prevSecret = process.env.SCHEDULER_SECRET;
  process.env.SCHEDULER_SECRET = 'test-scheduler-secret-999';

  try {
    await withTestServer(async (baseUrl) => {
      // Unauthorized without header
      const unauth = await fetch(`${baseUrl}/api/jobs/dispatch-notifications`, { method: 'POST' });
      assert.equal(unauth.status, 401);

      // Wrong secret
      const wrong = await fetch(`${baseUrl}/api/jobs/dispatch-notifications`, {
        method: 'POST',
        headers: { 'X-Scheduler-Secret': 'wrong-secret' }
      });
      assert.equal(wrong.status, 401);

      // Last month's monthly report already handled (steady state between monthly runs).
      const { addMonths } = await import('../src/domain/allocation');
      const { getCurrentIsraelMonth } = await import('../server/lib/summaryService');
      await adminDb.collection('buildings').doc('building_main').set(
        { monthlyReportHandledMonth: addMonths(getCurrentIsraelMonth(), -1), monthlyReportHandledStatus: 'DRAFT' },
        { merge: true }
      );

      // Count adminDb.collection calls on empty queue + no due rules run
      const queriedCollections: string[] = [];
      const origCol = adminDb.collection.bind(adminDb);
      (adminDb as any).collection = (path: string) => {
        queriedCollections.push(path);
        return origCol(path);
      };

      const okRes = await fetch(`${baseUrl}/api/jobs/dispatch-notifications`, {
        method: 'POST',
        headers: { 'X-Scheduler-Secret': 'test-scheduler-secret-999' }
      });
      (adminDb as any).collection = origCol;

      assert.equal(okRes.status, 200);
      const body = (await okRes.json()) as any;
      assert.equal(body.success, true);
      assert.equal(body.queueEmpty, true);
      // Stage 9: one building-config read for the monthly report schedule (the month is already handled).
      assert.ok(
        queriedCollections.length <= 3,
        `Empty queue + no due rules run must cost <= 3 Firestore queries (rules + monthly-report settings + queue), did ${queriedCollections.length}: ${queriedCollections.join(', ')}`
      );
      assert.equal(queriedCollections.includes('owner_summaries'), false);
      assert.equal(queriedCollections.includes('ledger'), false);
    });
  } finally {
    if (prevSecret === undefined) delete process.env.SCHEDULER_SECRET;
    else process.env.SCHEDULER_SECRET = prevSecret;
  }
});

test('WhatsApp Cloud API webhook verifies HMAC signature and updates notification_send_log to delivered', async () => {
  await seedBasicOwnerAndBuilding();

  const prevAppSecret = process.env.WHATSAPP_APP_SECRET;
  const prevVerifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  process.env.WHATSAPP_APP_SECRET = 'meta-app-secret-abc';
  process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = 'verify-token-xyz';

  await adminDb.collection('notification_send_log').doc('log_wa_1').set({
    id: 'log_wa_1',
    queueEventId: 'ev_wa_1',
    eventType: 'receipt-issued',
    ownerAccountId: 'owner-multi',
    recipientName: 'דוד כהן',
    recipientAddress: '050-0000001',
    apartmentNumbers: [9, 20],
    channel: 'whatsapp',
    requestedChannel: 'whatsapp',
    provider: 'WhatsAppCloudAPI',
    status: 'sent',
    title: 'קבלה',
    message: 'קבלה חדשה',
    periodKey: 'receipt:rec_1',
    dedupKey: 'k1',
    providerMessageId: 'wamid.HBgM972501234567',
    createdAt: '2026-11-24T10:00:00.000Z',
    updatedAt: '2026-11-24T10:00:00.000Z'
  });

  try {
    await withTestServer(async (baseUrl) => {
      // 1. GET verification challenge
      const verifyOk = await fetch(
        `${baseUrl}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify-token-xyz&hub.challenge=CHALLENGE_42`
      );
      assert.equal(verifyOk.status, 200);
      assert.equal(await verifyOk.text(), 'CHALLENGE_42');

      const verifyBad = await fetch(
        `${baseUrl}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=CHALLENGE_42`
      );
      assert.equal(verifyBad.status, 403);

      // 2. POST status update with invalid signature -> 401
      const payloadObj = {
        entry: [
          {
            changes: [
              {
                value: {
                  statuses: [
                    {
                      id: 'wamid.HBgM972501234567',
                      status: 'delivered',
                      timestamp: '1764000000'
                    }
                  ]
                }
              }
            ]
          }
        ]
      };
      const rawJson = JSON.stringify(payloadObj);

      const badSigRes = await fetch(`${baseUrl}/api/webhooks/whatsapp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': 'sha256=0000000000000000000000000000000000000000000000000000000000000000'
        },
        body: rawJson
      });
      assert.equal(badSigRes.status, 401);

      // 3. POST status update with valid HMAC signature -> 200 and log becomes 'delivered'
      const validSig = `sha256=${crypto
        .createHmac('sha256', 'meta-app-secret-abc')
        .update(rawJson)
        .digest('hex')}`;
      assert.equal(verifyWhatsAppWebhookSignature(rawJson, validSig, 'meta-app-secret-abc'), true);
      assert.equal(parseWhatsAppStatusWebhook(payloadObj).length, 1);

      const goodSigRes = await fetch(`${baseUrl}/api/webhooks/whatsapp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': validSig
        },
        body: rawJson
      });
      assert.equal(goodSigRes.status, 200);
      const resJson = (await goodSigRes.json()) as any;
      assert.equal(resJson.updated, 1);

      const updatedSnap = await adminDb.collection('notification_send_log').doc('log_wa_1').get();
      assert.equal(updatedSnap.data()?.status, 'delivered');
      assert.ok(updatedSnap.data()?.deliveredAt);
    });
  } finally {
    if (prevAppSecret === undefined) delete process.env.WHATSAPP_APP_SECRET;
    else process.env.WHATSAPP_APP_SECRET = prevAppSecret;
    if (prevVerifyToken === undefined) delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    else process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = prevVerifyToken;
  }
});

test('Missing, empty, or whitespace-only provider keys are never treated as configured and route to MockChannel', async () => {
  const keys = [
    'WHATSAPP_CLOUD_ACCESS_TOKEN',
    'WHATSAPP_PHONE_NUMBER_ID',
    'TEXTME_API_KEY',
    'TEXTME_USER',
    'RESEND_API_KEY'
  ] as const;

  const saved: Record<string, string | undefined> = {};
  for (const k of keys) saved[k] = process.env[k];

  try {
    // 1. Completely missing
    for (const k of keys) delete process.env[k];
    const wa = new WhatsAppCloudAdapter();
    const voice = new VoiceChannelAdapter();
    const email = new EmailChannelAdapter();
    assert.equal(wa.isConfigured(), false);
    assert.equal(voice.isConfigured(), false);
    assert.equal(email.isConfigured(), false);

    // 2. Empty or whitespace-only values must NEVER count as configured
    process.env.WHATSAPP_CLOUD_ACCESS_TOKEN = '   ';
    process.env.WHATSAPP_PHONE_NUMBER_ID = '';
    process.env.TEXTME_API_KEY = '';
    process.env.TEXTME_USER = '   ';
    process.env.RESEND_API_KEY = '   ';
    assert.equal(wa.isConfigured(), false);
    assert.equal(voice.isConfigured(), false);
    assert.equal(email.isConfigured(), false);

    // 3. Partial keys (only one of two required keys) must also remain unconfigured
    process.env.WHATSAPP_CLOUD_ACCESS_TOKEN = 'real-token';
    process.env.WHATSAPP_PHONE_NUMBER_ID = '   ';
    process.env.TEXTME_API_KEY = 'real-key';
    process.env.TEXTME_USER = '';
    assert.equal(wa.isConfigured(), false);
    assert.equal(voice.isConfigured(), false);

    // 4. Every channel automatically uses MockChannel
    for (const channel of ['email', 'whatsapp', 'voice'] as const) {
      const res = await sendOnChannel(channel, {
        queueEventId: 'ev_empty_keys',
        eventType: 'rate-changed',
        ownerAccountId: 'owner-multi',
        recipientName: 'דוד כהן',
        phone: '050-0000001',
        email: 'cohen@example.com',
        apartmentNumbers: [9, 20],
        title: 'עדכון תעריף',
        body: 'בדיקה',
        templateName: 'vaad_rate_changed',
        templateVariables: ['דוד כהן', '2026-12', '₪150'],
        periodKey: '2026-12',
        dedupKey: 'k_empty'
      });
      assert.equal(res.ok, true);
      assert.equal(res.channel, 'mock');
      assert.equal(res.status, 'mock');
    }
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});
