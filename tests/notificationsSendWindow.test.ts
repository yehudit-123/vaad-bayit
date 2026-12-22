/**
 * Stage 8a tests that need no database: Shabbat / Yom Tov / quiet-hours send window, message
 * composition and the WhatsApp template payload (split from notificationsStage8a.test.ts for size).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CITY_PRESET,
  evaluateSendWindow,
  resolveBuildingSendRulesConfig,
  composeOwnerNotification,
  buildPeriodDedupKey
} from '../src/domain/sendRules';
import { WhatsAppCloudAdapter } from '../server/lib/notificationChannels';
import type { BuildingSendRulesConfig, NotificationSendPayload } from '../src/types/notifications';

const CITY_CONFIG: BuildingSendRulesConfig = resolveBuildingSendRulesConfig({
  name: 'בניין לדוגמה',
  city: DEFAULT_CITY_PRESET.hebrewName,
  cityLat: 32.0853,
  cityLon: 34.7818,
  candleLightingMins: 20,
  quietHoursStart: '21:00',
  quietHoursEnd: '08:00'
});

/** Helper: converts Asia/Jerusalem wall-clock date+time (in standard +02:00 or DST +03:00) via ISO offset */
function ilTime(isoWithOffset: string): Date {
  return new Date(isoWithOffset);
}

// ---------------------------------------------------------------------------


// 1. Shabbat & Yom Tov blocking (Tel Aviv, @hebcal/core)
// ---------------------------------------------------------------------------
test('Shabbat Friday afternoon: allowed before candle lighting, blocked & postponed past Havdalah after', () => {
  // Friday Nov 27, 2026 in Tel Aviv (IST +02:00): candle lighting ~16:17, Havdalah Sat Nov 28 ~17:16
  const friMorning = ilTime('2026-11-27T14:00:00+02:00');
  const beforeEval = evaluateSendWindow(friMorning, CITY_CONFIG);
  assert.equal(beforeEval.allowed, true, 'Friday 14:00 before candle lighting must be allowed');

  const friAfterCandles = ilTime('2026-11-27T16:45:00+02:00');
  const afterEval = evaluateSendWindow(friAfterCandles, CITY_CONFIG);
  assert.equal(afterEval.allowed, false, 'Friday 16:45 after candle lighting must be blocked');
  assert.equal(afterEval.reason, 'SHABBAT_OR_HOLIDAY');
  assert.ok(
    afterEval.nextAllowedAt.getTime() > ilTime('2026-11-28T17:00:00+02:00').getTime(),
    `Next allowed time must be Saturday night after Havdalah, got ${afterEval.nextAllowedAt.toISOString()}`
  );
  // Saturday night after Havdalah (~17:16) is before 21:00 quiet hours -> allowed right after Havdalah
  const checkAfterHavdalah = evaluateSendWindow(afterEval.nextAllowedAt, CITY_CONFIG);
  assert.equal(checkAfterHavdalah.allowed, true, 'Computed nextAllowedAt must itself be allowed');
});

// 2. Quiet hours (21:00 - 08:00 Asia/Jerusalem)
// ---------------------------------------------------------------------------
test('Quiet hours (21:00-08:00) blocks overnight and postpones to 08:00 next morning', () => {
  // Tuesday Nov 24, 2026 (normal weekday, IST +02:00)
  const beforeQuiet = ilTime('2026-11-24T20:55:00+02:00');
  assert.equal(evaluateSendWindow(beforeQuiet, CITY_CONFIG).allowed, true);

  const inQuietEvening = ilTime('2026-11-24T21:05:00+02:00');
  const evEvening = evaluateSendWindow(inQuietEvening, CITY_CONFIG);
  assert.equal(evEvening.allowed, false);
  assert.equal(evEvening.reason, 'QUIET_HOURS');
  assert.equal(evEvening.nextAllowedAt.toISOString(), ilTime('2026-11-25T08:00:00+02:00').toISOString());

  const inQuietEarlyMorning = ilTime('2026-11-25T03:30:00+02:00');
  const evEarly = evaluateSendWindow(inQuietEarlyMorning, CITY_CONFIG);
  assert.equal(evEarly.allowed, false);
  assert.equal(evEarly.reason, 'QUIET_HOURS');
  assert.equal(evEarly.nextAllowedAt.toISOString(), ilTime('2026-11-25T08:00:00+02:00').toISOString());

  const atEight = ilTime('2026-11-25T08:00:00+02:00');
  assert.equal(evaluateSendWindow(atEight, CITY_CONFIG).allowed, true);
});

test('Saturday daytime blocked, Saturday night after Havdalah allowed', () => {
  const satAfternoon = ilTime('2026-11-28T13:00:00+02:00');
  const satEval = evaluateSendWindow(satAfternoon, CITY_CONFIG);
  assert.equal(satEval.allowed, false);
  assert.equal(satEval.reason, 'SHABBAT_OR_HOLIDAY');

  const satNightAllowed = ilTime('2026-11-28T18:30:00+02:00');
  const nightEval = evaluateSendWindow(satNightAllowed, CITY_CONFIG);
  assert.equal(nightEval.allowed, true, 'Saturday 18:30 (after Havdalah, before 21:00 quiet hours) must be allowed');
});

test('Two-day Yom Tov (Rosh Hashana 5787: Sep 11-13, 2026) blocks continuously until Sunday night Havdalah', () => {
  // Fri Sep 11, 2026 (Erev Rosh Hashana, IDT +03:00): candles ~18:32
  // Sat Sep 12 (Day 1 -> Day 2 candle lighting ~19:33, NO Havdalah!)
  // Sun Sep 13 (Day 2): Havdalah ~19:31
  const friEvening = ilTime('2026-09-11T19:00:00+03:00');
  const satDay = ilTime('2026-09-12T12:00:00+03:00');
  const satNightBetweenDays = ilTime('2026-09-12T20:15:00+03:00');
  const sunMorning = ilTime('2026-09-13T10:30:00+03:00');

  for (const dt of [friEvening, satDay, satNightBetweenDays, sunMorning]) {
    const ev = evaluateSendWindow(dt, CITY_CONFIG);
    assert.equal(ev.allowed, false, `Expected blocked during 2-day Rosh Hashana at ${dt.toISOString()}`);
    assert.equal(ev.reason, 'SHABBAT_OR_HOLIDAY');
    assert.ok(
      ev.nextAllowedAt.getTime() >= ilTime('2026-09-13T19:20:00+03:00').getTime(),
      `Expected postponed until Sunday night Sep 13 after Havdalah, got ${ev.nextAllowedAt.toISOString()}`
    );
    assert.equal(evaluateSendWindow(ev.nextAllowedAt, CITY_CONFIG).allowed, true);
  }

  // Sunday night after Havdalah (20:00 IDT) before 21:00 quiet hours -> ALLOWED
  const sunAfterHavdalah = ilTime('2026-09-13T20:00:00+03:00');
  assert.equal(evaluateSendWindow(sunAfterHavdalah, CITY_CONFIG).allowed, true);
});

// ---------------------------------------------------------------------------

test('Summer Saturday Havdalah after 21:00 quiet hours postpones past quiet hours to Sunday 08:00', () => {
  // June 20, 2026 (summer solstice, IDT +03:00): Havdalah in Tel Aviv ~20:32; with quietHoursStart 20:00,
  // exiting Shabbat lands inside quiet hours -> must advance to Sunday 08:00!
  const earlyQuietCfg: BuildingSendRulesConfig = {
    ...CITY_CONFIG,
    quietHoursStart: '20:00',
    quietHoursEnd: '08:00'
  };
  const satNoon = ilTime('2026-06-20T12:00:00+03:00');
  const ev = evaluateSendWindow(satNoon, earlyQuietCfg);
  assert.equal(ev.allowed, false);
  assert.equal(ev.nextAllowedAt.toISOString(), ilTime('2026-06-21T08:00:00+03:00').toISOString());
  assert.equal(evaluateSendWindow(ev.nextAllowedAt, earlyQuietCfg).allowed, true);
});

test('WhatsApp Cloud API builds strict 1:1 template payload with optional PDF receipt document header', () => {
  const adapter = new WhatsAppCloudAdapter();
  const body = adapter.buildTemplateRequestBody(
    {
      queueEventId: 'ev_rec',
      eventType: 'receipt-issued',
      ownerAccountId: 'owner-multi',
      recipientName: 'דוד כהן',
      phone: '050-0000001',
      apartmentNumbers: [9, 20],
      title: 'קבלה REC-2026-00012',
      body: 'הופקה קבלה עבור דירות 9, 20',
      templateName: 'vaad_receipt_issued',
      templateVariables: ['דוד כהן', 'REC-2026-00012', '₪560', 'דירות 9, 20'],
      pdfAttachment: {
        fileName: 'REC-2026-00012.pdf',
        documentUrl: 'https://example.com/api/receipts/rec_12/pdf'
      },
      periodKey: 'receipt:rec_12',
      dedupKey: 'k'
    },
    '972500000001'
  );

  assert.equal(body.type, 'template');
  assert.equal(body.to, '972500000001');
  assert.equal(body.template.name, 'vaad_receipt_issued');
  assert.equal(body.template.components[0].type, 'header');
  assert.equal(body.template.components[0].parameters[0].type, 'document');
  assert.equal(body.template.components[0].parameters[0].document.filename, 'REC-2026-00012.pdf');
  assert.equal(body.template.components[1].type, 'body');
  assert.equal(body.template.components[1].parameters.length, 4);
});

test('composeOwnerNotification and buildPeriodDedupKey produce deterministic Hebrew templates and keys', () => {
  const keyA = buildPeriodDedupKey('owner-1', 'rate-changed', '2026-12');
  const keyB = buildPeriodDedupKey('owner-1', 'rate-changed', '2026-12');
  const keyC = buildPeriodDedupKey('owner-1', 'rate-changed', '2027-01');
  assert.equal(keyA, keyB);
  assert.notEqual(keyA, keyC);

  const composed = composeOwnerNotification({
    eventType: 'coverage-shortened',
    owner: {
      id: 'owner-multi',
      name: 'דוד כהן',
      apartmentIds: ['apt-9', 'apt-20']
    },
    ownerSummary: {
      coveredUntilMonth: '2027-04',
      totalDebtAgorot: 0,
      apartmentsBreakdown: []
    },
    buildingName: 'בניין לדוגמה',
    payload: {
      previousCoveredUntilMonth: '2027-06',
      newCoveredUntilMonth: '2027-04',
      reason: 'חיוב מיוחד'
    }
  });
  assert.ok(composed.body.includes('דירות ב׳-3, ג׳-8'));
  assert.deepEqual(composed.apartmentLabels, ['ב׳-3', 'ג׳-8']);
  assert.ok(composed.templateName.startsWith('vaad_'));
});
