/**
 * Notification channels (SPEC A9): email always + one phone channel by phone type.
 *
 * Channel selection by phone type, the missing-email case, per-channel status and retries,
 * Shabbat/quiet hours for voice, the voice script, Israeli phone validation, the Excel import,
 * and the owner/admin phone-type endpoints.
 * 100% isolated in-memory Firestore (patchFirebaseForTests): no live reads or writes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';

import { adminDb, storageBucket, cleanFirestoreData } from '../server/lib/firebase';
import { patchFirebaseForTests } from './helpers/inMemoryFirestore';

const { memDb } = patchFirebaseForTests(adminDb, storageBucket);

import {
  MockChannelAdapter,
  type ChannelRegistry,
  type NotificationChannelAdapter
} from '../server/lib/notificationChannels';
import { processNotificationQueue } from '../server/lib/notificationDispatcher';
import ownerRouter from '../server/routes/owner';
import ownerContactRouter from '../server/routes/ownerContact';
import {
  MAX_CHANNEL_ATTEMPTS,
  findContactGaps,
  nextRetryTime,
  planOwnerChannels
} from '../src/domain/notificationChannelPlan';
import { buildChannelTexts, buildVoiceScript, toSpokenHebrew } from '../src/domain/notificationChannelTexts';
import {
  normalizePhonesForType,
  parseIsraeliPhone,
  resolveOwnerPhoneType,
  validatePhoneForType
} from '../src/domain/israeliPhone';
import { parsePhoneTypeCell, validateOwnerPhonesRow } from '../src/domain/importOwnerPhones';
import { validateImportData } from '../src/domain/importValidation';
import { evaluateDebtorPublishCandidates } from '../src/domain/notificationRules';
import type { NotificationSendPayload, NotificationSendResult, NotificationSendLogEntry } from '../src/types/notifications';
import type { OwnerAccountSummary } from '../src/types';

// Tuesday Nov 24, 2026 (weekday, IST +02:00): inside the allowed window.
const TUESDAY_10 = new Date('2026-11-24T10:00:00+02:00');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A channel adapter that records calls and answers from a script of results (last one repeats). */
function scriptedAdapter(
  channel: 'email' | 'whatsapp' | 'voice',
  outcomes: Array<'ok' | 'fail'>
): NotificationChannelAdapter & { calls: NotificationSendPayload[] } {
  const calls: NotificationSendPayload[] = [];
  return {
    channelName: channel,
    providerName: `${channel}-test`,
    calls,
    isConfigured: () => true,
    send: async (payload: NotificationSendPayload): Promise<NotificationSendResult> => {
      calls.push(payload);
      const outcome = outcomes[Math.min(calls.length - 1, outcomes.length - 1)];
      return outcome === 'ok'
        ? { ok: true, channel, requestedChannel: channel, provider: `${channel}-test`, status: 'sent', providerMessageId: `${channel}_${calls.length}` }
        : { ok: false, channel, requestedChannel: channel, provider: `${channel}-test`, status: 'failed', errorMessage: `${channel} provider down` };
    }
  };
}

function registryWith(parts: Partial<Pick<ChannelRegistry, 'email' | 'whatsapp' | 'voice'>>): ChannelRegistry {
  const off = (channel: 'email' | 'whatsapp' | 'voice'): NotificationChannelAdapter => ({
    channelName: channel,
    providerName: 'off',
    isConfigured: () => false,
    send: async () => {
      throw new Error('must not be called');
    }
  });
  return {
    mock: new MockChannelAdapter(),
    email: parts.email || off('email'),
    whatsapp: parts.whatsapp || off('whatsapp'),
    voice: parts.voice || off('voice')
  };
}

async function seedBuilding() {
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
}

async function seedOwner(id: string, fields: Record<string, any>) {
  await adminDb.collection('owner_accounts').doc(id).set(
    cleanFirestoreData({
      id,
      name: fields.name || 'בעל דירה',
      apartmentIds: ['apt-4'],
      isMultipleApartments: false,
      authorizedUsers: [],
      phones: [],
      sharedCreditBalanceAgorot: 0,
      ...fields
    })
  );
  await adminDb.collection('owner_summaries').doc(id).set(
    cleanFirestoreData({
      ownerAccountId: id,
      ownerName: fields.name || 'בעל דירה',
      apartmentIds: ['apt-4'],
      apartmentNumbers: [4],
      isMultipleApartments: false,
      totalBalanceAgorot: 0,
      totalDebtAgorot: 0,
      coveredUntilMonth: '2026-12',
      apartmentsBreakdown: [],
      recentPayments: [],
      updatedAt: new Date().toISOString()
    })
  );
}

async function enqueueRateChange(id: string, ownerAccountId: string) {
  await adminDb.collection('notification_queue').doc(id).set({
    id,
    type: 'rate-changed',
    ownerAccountId,
    payload: { effectiveMonth: '2027-01', newRateAgorot: 15000 },
    status: 'PENDING',
    createdAt: '2026-11-24T09:00:00+02:00'
  });
}

async function logsByChannel(): Promise<Record<string, NotificationSendLogEntry>> {
  const snap = await adminDb.collection('notification_send_log').get();
  const out: Record<string, NotificationSendLogEntry> = {};
  for (const d of snap.docs) {
    const data = d.data() as NotificationSendLogEntry;
    out[data.channel] = data;
  }
  return out;
}

async function queueStatus(id: string): Promise<any> {
  return (await adminDb.collection('notification_queue').doc(id).get()).data();
}

// ---------------------------------------------------------------------------
// 1. Channel selection by phone type
// ---------------------------------------------------------------------------
test('Channel plan: email always, plus WhatsApp for a smartphone and voice for a kosher phone or landline', () => {
  const smart = planOwnerChannels({
    authorizedUsers: [{ email: 'Dana@Example.com' }],
    phones: ['050-0000001'],
    phoneType: 'smartphone'
  });
  assert.deepEqual(smart, [
    { channel: 'email', address: 'dana@example.com' },
    { channel: 'whatsapp', address: '050-0000001' }
  ]);

  const kosher = planOwnerChannels({
    authorizedUsers: [{ email: 'levi@example.com' }],
    phones: ['0520000002'],
    phoneType: 'kosher_or_landline'
  });
  assert.deepEqual(kosher.map((c) => c.channel), ['email', 'voice']);
  assert.equal(kosher[1].address, '052-0000002');

  const landline = planOwnerChannels({ authorizedUsers: [], phones: ['03-0000001'], phoneType: 'kosher_or_landline' });
  assert.deepEqual(landline[1], { channel: 'voice', address: '03-0000001' });

  // Never SMS, whatever the older fields say
  for (const plan of [smart, kosher, landline]) assert.ok(plan.every((c) => (c.channel as string) !== 'sms'));

  // Older records without phoneType: kosherPhone / a "voice" preference mean voice
  assert.equal(resolveOwnerPhoneType({ kosherPhone: true, preferredChannel: 'whatsapp' }), 'kosher_or_landline');
  assert.equal(resolveOwnerPhoneType({ preferredChannel: 'voice' }), 'kosher_or_landline');
  assert.equal(resolveOwnerPhoneType({ preferredChannel: 'email' }), 'smartphone');
  assert.equal(resolveOwnerPhoneType({ phoneType: 'smartphone', kosherPhone: true }), 'smartphone');

  // A landline can never get WhatsApp: planned as skipped (invalid phone), not sent
  const wrong = planOwnerChannels({ authorizedUsers: [{ email: 'a@example.com' }], phones: ['03-0000001'], phoneType: 'smartphone' });
  assert.equal(wrong[1].channel, 'whatsapp');
  assert.equal(wrong[1].skipReason, 'invalid_phone');
});

// ---------------------------------------------------------------------------
// 2. Missing email: phone channel still sent, email logged as "חסרה כתובת מייל"
// ---------------------------------------------------------------------------
test('Owner without email: the phone channel is sent and the email part is logged as skipped, not as an error', async () => {
  await seedBuilding();
  await seedOwner('owner-no-email', { name: 'משפחת אוחיון', phones: ['03-0000002'], phoneType: 'kosher_or_landline' });
  await enqueueRateChange('ev_no_email', 'owner-no-email');

  const voice = scriptedAdapter('voice', ['ok']);
  const run = await processNotificationQueue({ now: TUESDAY_10, registry: registryWith({ voice }) });

  assert.equal(run.sentCount, 1);
  assert.equal(run.failedCount, 0, 'A missing email is not an error');
  assert.equal(run.skippedCount, 1);
  assert.equal(voice.calls.length, 1);
  assert.equal(voice.calls[0].phone, '03-0000002');

  const logs = await logsByChannel();
  assert.equal(logs.email.status, 'skipped');
  assert.equal(logs.email.skipReason, 'missing_email');
  assert.equal(logs.email.errorMessage, 'חסרה כתובת מייל');
  assert.equal(logs.voice.status, 'sent');
  assert.equal((await queueStatus('ev_no_email')).status, 'PROCESSED');

  // The admin's list shows the owner
  const gaps = findContactGaps([
    { id: 'owner-no-email', name: 'משפחת אוחיון', authorizedUsers: [], phones: ['03-0000002'], phoneType: 'kosher_or_landline' },
    { id: 'owner-no-phone', name: 'משפחת דהן', authorizedUsers: [{ email: 'd@example.com' }], phones: [] },
    { id: 'owner-ok', name: 'משפחת כהן', authorizedUsers: [{ email: 'c@example.com' }], phones: ['050-0000001'] },
    { id: 'owner-archived', name: 'ארכיון', archived: true, authorizedUsers: [], phones: [] }
  ]);
  assert.deepEqual(
    gaps.map((g) => [g.ownerAccountId, g.missingEmail, g.missingPhone]),
    [
      ['owner-no-email', true, false],
      ['owner-no-phone', false, true]
    ]
  );
});

// ---------------------------------------------------------------------------
// 3. Per-channel status and retries
// ---------------------------------------------------------------------------
test('Each channel has its own status and retries: a failing WhatsApp is retried without resending the email', async () => {
  await seedBuilding();
  await seedOwner('owner-smart', {
    name: 'דנה לוי',
    authorizedUsers: [{ email: 'dana@example.com', fullName: 'דנה לוי', relationship: 'בעלים' }],
    phones: ['050-0000001'],
    phoneType: 'smartphone'
  });
  await enqueueRateChange('ev_retry', 'owner-smart');

  const email = scriptedAdapter('email', ['ok']);
  const whatsapp = scriptedAdapter('whatsapp', ['fail', 'fail', 'ok']);
  const registry = registryWith({ email, whatsapp });

  // Attempt 1: email sent, WhatsApp fails -> retrying in 15 minutes
  const run1 = await processNotificationQueue({ now: TUESDAY_10, registry });
  assert.equal(run1.sentCount, 1);
  assert.equal(run1.retryCount, 1);
  assert.equal(run1.failedCount, 0);
  let logs = await logsByChannel();
  assert.equal(logs.email.status, 'sent');
  assert.equal(logs.email.attempts, 1);
  assert.equal(logs.whatsapp.status, 'retrying');
  assert.equal(logs.whatsapp.attempts, 1);
  assert.equal(logs.whatsapp.errorMessage, 'whatsapp provider down');
  assert.equal(logs.whatsapp.nextRetryAt, new Date(TUESDAY_10.getTime() + 15 * 60_000).toISOString());
  let q = await queueStatus('ev_retry');
  assert.equal(q.status, 'POSTPONED');
  assert.equal(q.nextAttemptAt, logs.whatsapp.nextRetryAt);

  // Before the retry time: nothing is sent
  const early = await processNotificationQueue({ now: new Date(TUESDAY_10.getTime() + 5 * 60_000), registry });
  assert.equal(early.sentCount + (early.retryCount ?? 0) + early.failedCount, 0);
  assert.equal(whatsapp.calls.length, 1);

  // Attempt 2 after 16 minutes: fails again -> next retry in 60 minutes
  const t2 = new Date(TUESDAY_10.getTime() + 16 * 60_000);
  await processNotificationQueue({ now: t2, registry });
  logs = await logsByChannel();
  assert.equal(logs.whatsapp.status, 'retrying');
  assert.equal(logs.whatsapp.attempts, 2);
  assert.equal(logs.whatsapp.nextRetryAt, new Date(t2.getTime() + 60 * 60_000).toISOString());

  // Attempt 3: succeeds; the email was sent exactly once
  const t3 = new Date(t2.getTime() + 61 * 60_000);
  const run3 = await processNotificationQueue({ now: t3, registry });
  assert.equal(run3.sentCount, 1);
  logs = await logsByChannel();
  assert.equal(logs.whatsapp.status, 'sent');
  assert.equal(logs.whatsapp.attempts, 3);
  assert.equal(logs.whatsapp.nextRetryAt, null);
  assert.equal(email.calls.length, 1, 'Email is never resent when another channel retries');
  assert.equal(whatsapp.calls.length, 3);
  q = await queueStatus('ev_retry');
  assert.equal(q.status, 'PROCESSED');

  // WhatsApp gets the template; email gets subject + signed text
  assert.equal(whatsapp.calls[0].templateName, 'vaad_rate_changed');
  assert.equal(email.calls[0].email, 'dana@example.com');
  assert.ok(email.calls[0].body.endsWith('ועד הבית בניין לדוגמה'));
});

test('A channel that keeps failing stops after the last attempt and marks the event FAILED', async () => {
  await seedBuilding();
  await seedOwner('owner-fail', {
    name: 'יוסי',
    authorizedUsers: [{ email: 'yossi@example.com', fullName: 'יוסי', relationship: 'בעלים' }],
    phones: ['052-0000002'],
    phoneType: 'kosher_or_landline'
  });
  await enqueueRateChange('ev_fail', 'owner-fail');
  const email = scriptedAdapter('email', ['ok']);
  const voice = scriptedAdapter('voice', ['fail']);
  const registry = registryWith({ email, voice });

  let now = TUESDAY_10;
  for (let attempt = 1; attempt <= MAX_CHANNEL_ATTEMPTS; attempt++) {
    await processNotificationQueue({ now, registry });
    now = new Date(now.getTime() + 61 * 60_000);
  }
  const logs = await logsByChannel();
  assert.equal(logs.voice.status, 'failed');
  assert.equal(logs.voice.attempts, MAX_CHANNEL_ATTEMPTS);
  assert.equal(logs.email.status, 'sent');
  assert.equal(voice.calls.length, MAX_CHANNEL_ATTEMPTS);
  assert.equal((await queueStatus('ev_fail')).status, 'FAILED');

  // No more attempts afterwards
  await processNotificationQueue({ now, registry });
  assert.equal(voice.calls.length, MAX_CHANNEL_ATTEMPTS);
  assert.equal(nextRetryTime(MAX_CHANNEL_ATTEMPTS, now), null);
});

// ---------------------------------------------------------------------------
// 4. Quiet hours and Shabbat apply to the voice channel
// ---------------------------------------------------------------------------
test('Quiet hours: no voice call at night; email and voice are both postponed to 08:00 and then sent', async () => {
  await seedBuilding();
  await seedOwner('owner-voice', {
    name: 'משה לוי',
    authorizedUsers: [{ email: 'moshe@example.com', fullName: 'משה לוי', relationship: 'בעלים' }],
    phones: ['052-0000001'],
    phoneType: 'kosher_or_landline'
  });
  await enqueueRateChange('ev_night', 'owner-voice');
  const email = scriptedAdapter('email', ['ok']);
  const voice = scriptedAdapter('voice', ['ok']);
  const registry = registryWith({ email, voice });

  const night = new Date('2026-11-24T22:30:00+02:00');
  const runNight = await processNotificationQueue({ now: night, registry });
  assert.equal(runNight.sendWindowAllowed, false);
  assert.equal(voice.calls.length, 0, 'No voice call during quiet hours');
  assert.equal(email.calls.length, 0);
  let logs = await logsByChannel();
  assert.equal(logs.voice.status, 'postponed');
  assert.equal(logs.email.status, 'postponed');
  assert.equal(logs.voice.postponedUntil, new Date('2026-11-25T08:00:00+02:00').toISOString());

  // A second run during quiet hours changes nothing
  await processNotificationQueue({ now: new Date('2026-11-25T03:00:00+02:00'), registry });
  assert.equal(voice.calls.length, 0);

  // 08:05: both channels go out
  await processNotificationQueue({ now: new Date('2026-11-25T08:05:00+02:00'), registry });
  assert.equal(voice.calls.length, 1);
  logs = await logsByChannel();
  assert.equal(logs.voice.status, 'sent');
  assert.equal(logs.email.status, 'sent');

  // The voice script: amounts and months read naturally, the message repeated once
  const script = voice.calls[0].body;
  assert.ok(script.includes('150 שקלים'), script);
  assert.ok(script.includes('ינואר 2027'), script);
  assert.equal(script.split('אחזור על ההודעה').length, 2);
  assert.ok(!script.includes('₪'));
});

// ---------------------------------------------------------------------------
// 5. Channel texts (shared by the dispatcher and the admin's preview)
// ---------------------------------------------------------------------------
test('Channel texts: exact email, WhatsApp and voice texts; voice reads amounts, dates and apartments naturally', () => {
  const texts = buildChannelTexts(
    {
      title: 'קבלה REC-2026-00012',
      body: 'שלום דוד, תודה על תשלומך בסך ₪1,234.50 עבור דירות ב׳-3, ג׳-a8. הופקה קבלה מתאריך 2026-12-14. כיסוי עד: 2027-03.',
      templateName: 'vaad_payment_receipt',
      templateVariables: ['דוד', '₪1,234.50']
    },
    'בניין לדוגמה'
  );
  assert.equal(texts.email.subject, 'קבלה REC-2026-00012');
  assert.ok(texts.email.text.startsWith('שלום דוד'));
  assert.ok(texts.email.text.endsWith('בברכה,\nועד הבית בניין לדוגמה'));
  assert.equal(texts.whatsapp.templateName, 'vaad_payment_receipt');
  assert.ok(texts.whatsapp.text.includes('₪1,234.50'));

  const script = texts.voice.script;
  assert.ok(script.startsWith('הודעה מוועד הבית בניין לדוגמה.'));
  assert.ok(script.includes('1234 שקלים ו-50 אגורות'));
  assert.ok(script.includes('14 בדצמבר 2026'));
  assert.ok(script.includes('מרץ 2027'));
  assert.ok(script.includes('3 בכניסה ב׳'));
  assert.ok(script.includes('8 יחידה א בכניסה ג׳'));
  assert.ok(script.endsWith('תודה ולהתראות.'));
  const spoken = toSpokenHebrew('שלום דוד, תודה על תשלומך בסך ₪1,234.50 עבור דירות ב׳-3, ג׳-a8. הופקה קבלה מתאריך 2026-12-14. כיסוי עד: 2027-03.');
  assert.equal(script.split(spoken).length - 1, 2, 'The message is said twice (repeated once)');

  assert.equal(toSpokenHebrew('סכום ₪1.00 ו-₪80.00'), 'סכום שקל אחד ו-80 שקלים.');
  assert.equal(toSpokenHebrew('תאריך 05/01/2027'), 'תאריך 5 בינואר 2027.');
  // A Hebrew prefix before a month ("מ-2027-01") still reads as a month; document numbers do not change.
  assert.equal(toSpokenHebrew('החל מ-2027-01'), 'החל מ-ינואר 2027.');
  assert.equal(toSpokenHebrew('קבלה REC-2026-00012'), 'קבלה REC-2026-00012.');
  assert.ok(buildVoiceScript('בדיקה', 'בניין לדוגמה').includes('אחזור על ההודעה. בדיקה.'));
});

// ---------------------------------------------------------------------------
// 6. Israeli phone validation and the Excel import
// ---------------------------------------------------------------------------
test('Israeli mobile and landline numbers: parsing, display form and the phone-type rule', () => {
  assert.equal(parseIsraeliPhone('050-0000001')?.kind, 'mobile');
  assert.equal(parseIsraeliPhone('+972 52-000-0001')?.display, '052-0000001');
  assert.equal(parseIsraeliPhone('972500000001')?.international, '972500000001');
  assert.equal(parseIsraeliPhone('03-0000001')?.kind, 'landline');
  assert.equal(parseIsraeliPhone('02 0000001')?.display, '02-0000001');
  assert.equal(parseIsraeliPhone('077-0000001')?.kind, 'landline');
  for (const bad of ['', '12345', '050-12345', '057-0000001', '05O-1234567', '06-1234567', 'abc']) {
    assert.equal(parseIsraeliPhone(bad), null, bad);
  }

  assert.equal(validatePhoneForType('050-0000001', 'smartphone'), null);
  assert.ok(validatePhoneForType('03-0000001', 'smartphone')?.includes('קווי'));
  assert.equal(validatePhoneForType('03-0000001', 'kosher_or_landline'), null);
  assert.equal(validatePhoneForType('052-0000002', 'kosher_or_landline'), null);
  // Only the first number must be a mobile for a smartphone
  const ok = normalizePhonesForType(['0500000001', '03-0000001'], 'smartphone');
  assert.deepEqual(ok, { ok: true, phones: ['050-0000001', '03-0000001'] });
  assert.equal(normalizePhonesForType(['03-0000001', '050-0000001'], 'smartphone').ok, false);
});

test('Excel import: phone type column, Israeli phone validation and the older kosher-phone column', () => {
  assert.equal(parsePhoneTypeCell('סמארטפון'), 'smartphone');
  assert.equal(parsePhoneTypeCell('סמארטפון – וואטסאפ'), 'smartphone');
  assert.equal(parsePhoneTypeCell('טלפון כשר או קווי'), 'kosher_or_landline');
  assert.equal(parsePhoneTypeCell('קווי'), 'kosher_or_landline');
  assert.equal(parsePhoneTypeCell(''), null);
  assert.equal(parsePhoneTypeCell('פקס'), 'invalid');

  const old = validateOwnerPhonesRow({ row: { phones: '052-0000001', kosherPhone: 'כן' }, rowNumber: 2, accountName: 'לוי', hasEmail: true });
  assert.equal(old.phoneType, 'kosher_or_landline');
  assert.equal(old.errors.length, 0);

  const report = validateImportData({
    ownerAccounts: [
      { accountName: 'משפחת ישראלי', apartmentNumbers: 'א׳-1', authEmail1: 'israel@example.com', phones: '0500000001', phoneType: 'סמארטפון' },
      { accountName: 'משפחת אוחיון', apartmentNumbers: 'א׳-2', phones: '03-0000002', phoneType: 'טלפון כשר או קווי' },
      { accountName: 'משפחת קווי', apartmentNumbers: 'א׳-3', authEmail1: 'k@example.com', phones: '03-0000001', phoneType: 'סמארטפון' },
      { accountName: 'משפחת שגוי', apartmentNumbers: 'א׳-4', authEmail1: 's@example.com', phones: '12345', phoneType: 'סמארטפון' },
      { accountName: 'משפחת ללא', apartmentNumbers: 'א׳-5', authEmail1: 'l@example.com', phones: '054-0000002' }
    ]
  });
  const owners = report.validatedData.ownerAccounts;
  const byName = (n: string) => owners.find((o) => o.name === n)!;
  assert.equal(byName('משפחת ישראלי').phoneType, 'smartphone');
  assert.deepEqual(byName('משפחת ישראלי').phones, ['050-0000001']);
  assert.equal(byName('משפחת אוחיון').phoneType, 'kosher_or_landline');
  assert.equal(byName('משפחת אוחיון').authorizedUsers.length, 0, 'An owner without email is allowed');
  assert.equal(byName('משפחת ללא').phoneType, 'smartphone', 'Missing phone type is suggested from the number');

  const phoneErrors = report.errors.filter((e) => e.field === 'phones');
  assert.equal(phoneErrors.length, 2, JSON.stringify(report.errors));
  assert.ok(phoneErrors.some((e) => e.message.includes('קווי')), 'Landline with smartphone is blocked');
  assert.ok(phoneErrors.some((e) => e.message.includes('אינו מספר טלפון ישראלי תקין')));
  assert.ok(phoneErrors.every((e) => e.isBlocking));
  assert.ok(report.warnings.some((w) => w.field === 'phoneType' && w.message.includes('משפחת ללא')));
});

// ---------------------------------------------------------------------------
// 7. A personal warning counts once per message (email + phone entries)
// ---------------------------------------------------------------------------
test('Debtor publishing: a personal warning sent on two channels counts as one warning', () => {
  const summary = {
    ownerAccountId: 'own-1',
    ownerName: 'חייב',
    apartmentNumbers: [4],
    totalDebtAgorot: 42000,
    pendingStandingOrderDebtAgorot: 0,
    monthStatusesByYear: {
      '2026': {
        'apt-4': [
          { month: '2026-10', status: 'DEBT' },
          { month: '2026-11', status: 'DEBT' }
        ]
      }
    },
    apartmentsBreakdown: []
  } as unknown as OwnerAccountSummary;
  const base = { queueEventId: 'ev_w', ownerAccountId: 'own-1', isPersonalWarning: true, status: 'sent', updatedAt: '2026-11-01T10:00:00Z' };
  const logs = [
    { ...base, id: 'log_ev_w_own-1_email', channel: 'email' },
    { ...base, id: 'log_ev_w_own-1_whatsapp', channel: 'whatsapp' },
    { ...base, id: 'log_ev_x_own-1_email', queueEventId: 'ev_x', channel: 'email', status: 'skipped' }
  ] as unknown as NotificationSendLogEntry[];
  const [candidate] = evaluateDebtorPublishCandidates([summary], logs, 1);
  assert.ok(candidate, 'The owner is a candidate');
  assert.equal(candidate.priorWarningsCount, 1);
  assert.equal(candidate.eligible, true);
});

// ---------------------------------------------------------------------------
// 8. Endpoints: owner profile and admin owner card
// ---------------------------------------------------------------------------
async function withServer(router: express.Router, user: any, fn: (baseUrl: string) => Promise<void>) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.buildingUser = user;
    next();
  });
  app.use('/api', router);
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

const post = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('Owner profile: the owner sets the phone type; a landline for a smartphone is refused', async () => {
  await seedBuilding();
  await seedOwner('owner-p', { name: 'רות', phones: ['050-0000001'], phoneType: 'smartphone' });
  const owner = { uid: 'u-p', email: 'ruth@example.com', isAdmin: false, ownerAccountId: 'owner-p' };

  await withServer(ownerRouter, owner, async (base) => {
    const bad = await post(`${base}/api/owner/profile`, { ownerAccountId: 'owner-p', phones: ['03-0000001'], phoneType: 'smartphone' });
    assert.equal(bad.status, 400);
    assert.ok(String((await bad.json()).error).includes('קווי'));

    const badType = await post(`${base}/api/owner/profile`, { ownerAccountId: 'owner-p', phoneType: 'sms' });
    assert.equal(badType.status, 400);

    const ok = await post(`${base}/api/owner/profile`, { ownerAccountId: 'owner-p', phones: ['03-0000001'], phoneType: 'kosher_or_landline' });
    assert.equal(ok.status, 200);
    const saved = (await adminDb.collection('owner_accounts').doc('owner-p').get()).data()!;
    assert.equal(saved.phoneType, 'kosher_or_landline');
    assert.deepEqual(saved.phones, ['03-0000001']);

    // Another owner's account is refused
    const cross = await post(`${base}/api/owner/profile`, { ownerAccountId: 'owner-other', phoneType: 'smartphone' });
    assert.equal(cross.status, 403);
  });
});

test('Admin owner card: sets the phone type with an audit entry; lists owners missing email or phone', async () => {
  await seedBuilding();
  await seedOwner('owner-a', { name: 'אבי', authorizedUsers: [{ email: 'avi@example.com' }], phones: ['052-0000003'], phoneType: 'smartphone' });
  await seedOwner('owner-b', { name: 'בתיה', authorizedUsers: [], phones: ['03-0000001'], phoneType: 'kosher_or_landline' });
  const admin = { uid: 'admin-uid', email: 'admin@example.com', isAdmin: true };
  const owner = { uid: 'u-a', email: 'avi@example.com', isAdmin: false, ownerAccountId: 'owner-a' };

  await withServer(ownerContactRouter, admin, async (base) => {
    const res = await post(`${base}/api/admin/owner-accounts/owner-a/phone-type`, { phoneType: 'kosher_or_landline' });
    assert.equal(res.status, 200);
    assert.equal((await adminDb.collection('owner_accounts').doc('owner-a').get()).data()!.phoneType, 'kosher_or_landline');
    const audits = (await adminDb.collection('audit_logs').get()).docs.map((d) => d.data());
    assert.ok(audits.some((a) => a.action === 'UPDATE_OWNER_PHONE_TYPE' && a.entityId === 'owner-a'));

    // Landline + smartphone refused
    const bad = await post(`${base}/api/admin/owner-accounts/owner-b/phone-type`, { phoneType: 'smartphone' });
    assert.equal(bad.status, 400);

    // The owner card reads the contacts from the server (the card may hold a summary-only owner)
    const contact = await (await fetch(`${base}/api/admin/owner-accounts/owner-b/contact`)).json();
    assert.deepEqual(
      { phones: contact.phones, phoneType: contact.phoneType, email: contact.email },
      { phones: ['03-0000001'], phoneType: 'kosher_or_landline', email: '' }
    );
    assert.equal((await fetch(`${base}/api/admin/owner-accounts/nobody/contact`)).status, 404);

    const gaps = await (await fetch(`${base}/api/admin/notifications/contact-gaps`)).json();
    assert.deepEqual(
      gaps.gaps.map((g: any) => [g.ownerAccountId, g.missingEmail, g.missingPhone]),
      [['owner-b', true, false]]
    );
  });

  await withServer(ownerContactRouter, owner, async (base) => {
    const res = await post(`${base}/api/admin/owner-accounts/owner-a/phone-type`, { phoneType: 'smartphone' });
    assert.equal(res.status, 403, 'Owners cannot use the admin endpoint');
  });
});
