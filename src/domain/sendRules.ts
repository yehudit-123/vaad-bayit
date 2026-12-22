import { HebrewCalendar, Location, flags } from '@hebcal/core';
import { cardBreakdownText } from './cardFees';
import type {
  BuildingConfig,
  OwnerAccount,
  OwnerAccountSummary
} from '../types';
import { apartmentLabel, sortApartments, labelForInternalNumber } from './apartmentLabel';
import type {
  BlockedTimeWindow,
  BuildingCityPreset,
  BuildingSendRulesConfig,
  NotificationEventType,
  SendWindowEvaluation
} from '../types/notifications';
import { buildingDisplayName, buildingIdentityFrom } from './buildingIdentity';

/** Used only when the building settings have no city (the real city is entered in the live settings). */
export const DEFAULT_CITY_PRESET: BuildingCityPreset = {
  id: 'tel-aviv',
  hebrewName: 'תל אביב',
  englishName: 'Tel Aviv',
  lat: 32.0853,
  lon: 34.7818,
  candleLightingMins: 20
};

export const ISRAELI_CITY_PRESETS: BuildingCityPreset[] = [
  DEFAULT_CITY_PRESET,
  { id: 'petah-tikva', hebrewName: 'פתח תקווה', englishName: 'Petah Tikva', lat: 32.084, lon: 34.8878, candleLightingMins: 20 },
  { id: 'jerusalem', hebrewName: 'ירושלים', englishName: 'Jerusalem', lat: 31.7683, lon: 35.2137, candleLightingMins: 40 },
  { id: 'bnei-brak', hebrewName: 'בני ברק', englishName: 'Bnei Brak', lat: 32.0807, lon: 34.8338, candleLightingMins: 20 },
  { id: 'ramat-gan', hebrewName: 'רמת גן', englishName: 'Ramat Gan', lat: 32.0684, lon: 34.8248, candleLightingMins: 20 },
  { id: 'givatayim', hebrewName: 'גבעתיים', englishName: 'Givatayim', lat: 32.0723, lon: 34.8125, candleLightingMins: 20 },
  { id: 'holon', hebrewName: 'חולון', englishName: 'Holon', lat: 32.0158, lon: 34.7874, candleLightingMins: 20 },
  { id: 'rishon-lezion', hebrewName: 'ראשון לציון', englishName: 'Rishon LeZion', lat: 31.973, lon: 34.7925, candleLightingMins: 20 },
  { id: 'haifa', hebrewName: 'חיפה', englishName: 'Haifa', lat: 32.794, lon: 34.9896, candleLightingMins: 30 },
  { id: 'beer-sheva', hebrewName: 'באר שבע', englishName: 'Beer Sheva', lat: 31.2518, lon: 34.7913, candleLightingMins: 20 },
  { id: 'netanya', hebrewName: 'נתניה', englishName: 'Netanya', lat: 32.3215, lon: 34.8532, candleLightingMins: 20 },
  { id: 'ashdod', hebrewName: 'אשדוד', englishName: 'Ashdod', lat: 31.8044, lon: 34.6553, candleLightingMins: 20 },
  { id: 'modiin', hebrewName: 'מודיעין', englishName: 'Modiin', lat: 31.8903, lon: 35.0104, candleLightingMins: 20 }
];

export const DEFAULT_QUIET_HOURS_START = '21:00';
export const DEFAULT_QUIET_HOURS_END = '08:00';
export const DEFAULT_TIMEZONE = 'Asia/Jerusalem';
export const DEFAULT_HAVDALAH_MINS = 42;

export function findCityPreset(cityName?: string): BuildingCityPreset {
  if (!cityName) return DEFAULT_CITY_PRESET;
  const normalized = cityName.trim().toLowerCase();
  const matched = ISRAELI_CITY_PRESETS.find(
    (c) =>
      c.hebrewName.toLowerCase() === normalized ||
      c.englishName.toLowerCase() === normalized ||
      c.id === normalized ||
      (normalized.includes('תל אביב') && c.id === 'tel-aviv') ||
      (normalized.includes('פתח תקו') && c.id === 'petah-tikva')
  );
  return matched || DEFAULT_CITY_PRESET;
}

export function resolveBuildingSendRulesConfig(
  raw?: Partial<BuildingConfig & BuildingSendRulesConfig> | null
): BuildingSendRulesConfig {
  const preset = findCityPreset(raw?.city);
  const lat = typeof raw?.cityLat === 'number' && Number.isFinite(raw.cityLat) ? raw.cityLat : preset.lat;
  const lon = typeof raw?.cityLon === 'number' && Number.isFinite(raw.cityLon) ? raw.cityLon : preset.lon;
  const candleLightingMins =
    typeof raw?.candleLightingMins === 'number' && raw.candleLightingMins >= 10 && raw.candleLightingMins <= 60
      ? raw.candleLightingMins
      : preset.candleLightingMins;

  return {
    buildingName: buildingDisplayName(buildingIdentityFrom(raw)),
    city: raw?.city?.trim() || preset.hebrewName,
    cityLat: lat,
    cityLon: lon,
    timezone: DEFAULT_TIMEZONE,
    candleLightingMins,
    havdalahMins:
      typeof raw?.havdalahMins === 'number' && raw.havdalahMins >= 30 && raw.havdalahMins <= 90
        ? raw.havdalahMins
        : DEFAULT_HAVDALAH_MINS,
    quietHoursStart: isValidHHmm(raw?.quietHoursStart) ? raw!.quietHoursStart! : DEFAULT_QUIET_HOURS_START,
    quietHoursEnd: isValidHHmm(raw?.quietHoursEnd) ? raw!.quietHoursEnd! : DEFAULT_QUIET_HOURS_END
  };
}

export function isValidHHmm(value?: string): boolean {
  if (!value) return false;
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(value.trim());
}

function parseHHmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Extracts local date/time components in Asia/Jerusalem (or configured timezone).
 */
export function getLocalTimeParts(
  date: Date,
  timezone: string = DEFAULT_TIMEZONE
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
  const parts = formatter.formatToParts(date);
  const getNum = (type: string) => Number(parts.find((p) => p.type === type)?.value || '0');
  const rawHour = getNum('hour');
  return {
    year: getNum('year'),
    month: getNum('month'),
    day: getNum('day'),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: getNum('minute'),
    second: getNum('second')
  };
}

/**
 * Converts a wall-clock date/time in Asia/Jerusalem into an exact UTC Date instant
 * (handles Israel DST / standard time accurately).
 */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string = DEFAULT_TIMEZONE
): Date {
  // Initial UTC guess
  let guessMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  // Two refinement passes converge exact timezone offset even across DST boundaries
  for (let i = 0; i < 3; i++) {
    const local = getLocalTimeParts(new Date(guessMs), timezone);
    const desiredAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
    const localAsUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second, 0);
    const diffMs = desiredAsUtc - localAsUtc;
    if (diffMs === 0) break;
    guessMs += diffMs;
  }
  return new Date(guessMs);
}

/**
 * Computes all contiguous Shabbat and Yom Tov blocked windows around a reference date
 * using @hebcal/core for the building's exact Israeli coordinates.
 *
 * Continuous multi-day blocks (e.g., 2-day Rosh Hashana, or Shabbat immediately followed
 * by Yom Tov, or Yom Tov followed by Shabbat) remain ONE uninterrupted window from the
 * first candle lighting until the final Havdalah.
 */
export function getBlockedShabbatHolidayWindows(
  aroundDate: Date,
  config: BuildingSendRulesConfig
): BlockedTimeWindow[] {
  const startRange = new Date(aroundDate.getTime() - 5 * 24 * 60 * 60 * 1000);
  const endRange = new Date(aroundDate.getTime() + 10 * 24 * 60 * 60 * 1000);

  const location = new Location(
    config.cityLat,
    config.cityLon,
    true,
    config.timezone || DEFAULT_TIMEZONE,
    config.city,
    'IL'
  );

  const events = HebrewCalendar.calendar({
    start: startRange,
    end: endRange,
    location,
    il: true,
    candlelighting: true,
    candleLightingMins: config.candleLightingMins,
    havdalahMins: config.havdalahMins
  });

  // Collect timed candle lighting / havdalah events plus holiday names for clear Hebrew labels
  interface TimedMarker {
    kind: 'START' | 'END';
    time: Date;
    desc: string;
    isChag: boolean;
  }

  const holidayNamesByDay = new Map<string, string>();
  const markers: TimedMarker[] = [];

  for (const ev of events) {
    const evFlags = ev.getFlags();
    const desc = ev.getDesc();
    const anyEv = ev as any;

    if ((evFlags & flags.CHAG) !== 0 && typeof ev.render === 'function') {
      const greg = ev.getDate().greg();
      const dayKey = `${greg.getFullYear()}-${String(greg.getMonth() + 1).padStart(2, '0')}-${String(greg.getDate()).padStart(2, '0')}`;
      holidayNamesByDay.set(dayKey, ev.render('he'));
    }

    if (anyEv.eventTime instanceof Date) {
      if (desc.startsWith('Havdalah')) {
        markers.push({
          kind: 'END',
          time: anyEv.eventTime,
          desc,
          isChag: (evFlags & flags.CHAG) !== 0
        });
      } else if (
        desc.startsWith('Candle lighting') ||
        (evFlags & flags.LIGHT_CANDLES) !== 0 ||
        (evFlags & flags.LIGHT_CANDLES_TZEIS) !== 0
      ) {
        markers.push({
          kind: 'START',
          time: anyEv.eventTime,
          desc,
          isChag: (evFlags & flags.CHAG) !== 0
        });
      }
    }
  }

  markers.sort((a, b) => a.time.getTime() - b.time.getTime());

  const windows: BlockedTimeWindow[] = [];
  let openStart: Date | null = null;
  let hasChagInside = false;

  for (const m of markers) {
    if (m.kind === 'START') {
      if (!openStart) {
        openStart = m.time;
        hasChagInside = m.isChag;
      } else if (m.isChag) {
        // Stay inside the open contiguous block (e.g., 2nd night of Rosh Hashana or Shabbat->Chag)
        hasChagInside = true;
      }
    } else if (m.kind === 'END') {
      if (openStart && m.time.getTime() > openStart.getTime()) {
        // Inspect whether any Chag falls within this window
        let labelHebrew = hasChagInside ? 'שבת / יום טוב' : 'שבת';
        const spanDays = (m.time.getTime() - openStart.getTime()) / (24 * 60 * 60 * 1000);
        for (const [dayKey, heName] of holidayNamesByDay.entries()) {
          const dayMid = new Date(`${dayKey}T12:00:00Z`).getTime();
          if (dayMid >= openStart.getTime() && dayMid <= m.time.getTime()) {
            labelHebrew = spanDays > 1.5 ? `${heName} / שבת` : heName;
            break;
          }
        }
        windows.push({
          start: openStart,
          end: m.time,
          label: labelHebrew,
          labelHebrew
        });
        openStart = null;
        hasChagInside = false;
      }
    }
  }

  return windows;
}

/**
 * Checks whether a timestamp falls inside admin-defined quiet hours (default 21:00–08:00 Asia/Jerusalem).
 * Start is inclusive (21:00 is blocked); end is exclusive (08:00 is allowed).
 */
export function isInQuietHours(
  date: Date,
  quietHoursStart: string = DEFAULT_QUIET_HOURS_START,
  quietHoursEnd: string = DEFAULT_QUIET_HOURS_END,
  timezone: string = DEFAULT_TIMEZONE
): boolean {
  const startMin = parseHHmmToMinutes(quietHoursStart);
  const endMin = parseHHmmToMinutes(quietHoursEnd);
  if (startMin === endMin) return false;

  const local = getLocalTimeParts(date, timezone);
  const currentMin = local.hour * 60 + local.minute;

  if (startMin > endMin) {
    // Overnight quiet hours (e.g. 21:00 -> 08:00)
    return currentMin >= startMin || currentMin < endMin;
  }
  // Same-day quiet hours (e.g. 14:00 -> 16:00)
  return currentMin >= startMin && currentMin < endMin;
}

/**
 * Computes the next moment when quiet hours end for a date currently inside quiet hours.
 */
function getQuietHoursExitTime(
  date: Date,
  quietHoursStart: string,
  quietHoursEnd: string,
  timezone: string
): Date {
  const startMin = parseHHmmToMinutes(quietHoursStart);
  const endMin = parseHHmmToMinutes(quietHoursEnd);
  const [endHour, endMinute] = quietHoursEnd.split(':').map(Number);
  const local = getLocalTimeParts(date, timezone);
  const currentMin = local.hour * 60 + local.minute;

  // If overnight quiet hours and we're after start (e.g. 22:30), exit is tomorrow at quietHoursEnd
  const addDays = startMin > endMin && currentMin >= startMin ? 1 : 0;
  const targetDay = new Date(Date.UTC(local.year, local.month - 1, local.day + addDays, 12, 0, 0));

  return zonedTimeToUtc(
    targetDay.getUTCFullYear(),
    targetDay.getUTCMonth() + 1,
    targetDay.getUTCDate(),
    endHour,
    endMinute,
    timezone
  );
}

/**
 * Evaluates global send rules (Shabbat/Yom Tov + Quiet Hours) for a given timestamp.
 * If blocked, iteratively advances candidate time past both Shabbat/Yom Tov AND quiet hours
 * until reaching the exact next allowed send timestamp.
 */
export function evaluateSendWindow(
  nowDate: Date,
  rawConfig?: Partial<BuildingConfig & BuildingSendRulesConfig> | null
): SendWindowEvaluation {
  const config = resolveBuildingSendRulesConfig(rawConfig);
  const windows = getBlockedShabbatHolidayWindows(nowDate, config);

  const findBlockingWindow = (d: Date): BlockedTimeWindow | undefined => {
    const t = d.getTime();
    return windows.find((w) => t >= w.start.getTime() && t < w.end.getTime());
  };

  const initialShabbat = findBlockingWindow(nowDate);
  const initialQuiet = !initialShabbat && isInQuietHours(nowDate, config.quietHoursStart, config.quietHoursEnd, config.timezone);

  if (!initialShabbat && !initialQuiet) {
    return {
      allowed: true,
      nextAllowedAt: nowDate
    };
  }

  let candidate = new Date(nowDate.getTime());
  for (let i = 0; i < 12; i++) {
    const blockingWindow = findBlockingWindow(candidate);
    if (blockingWindow) {
      // Advance 1 minute past Havdalah so timestamp is strictly after Shabbat/Yom Tov exit
      candidate = new Date(blockingWindow.end.getTime() + 60 * 1000);
      continue;
    }
    if (isInQuietHours(candidate, config.quietHoursStart, config.quietHoursEnd, config.timezone)) {
      candidate = getQuietHoursExitTime(
        candidate,
        config.quietHoursStart,
        config.quietHoursEnd,
        config.timezone
      );
      continue;
    }
    break;
  }

  if (initialShabbat) {
    return {
      allowed: false,
      reason: 'SHABBAT_OR_HOLIDAY',
      reasonHebrew: `חסימת ${initialShabbat.labelHebrew} (${config.city}) — נדחה למוצאי ${initialShabbat.labelHebrew}`,
      nextAllowedAt: candidate,
      activeWindow: {
        startIso: initialShabbat.start.toISOString(),
        endIso: initialShabbat.end.toISOString(),
        labelHebrew: initialShabbat.labelHebrew
      }
    };
  }

  return {
    allowed: false,
    reason: 'QUIET_HOURS',
    reasonHebrew: `שעות שקט (${config.quietHoursStart}–${config.quietHoursEnd}) — נדחה ל-${config.quietHoursEnd}`,
    nextAllowedAt: candidate
  };
}

/**
 * Deterministic deduplication key so the same message is never sent twice
 * to the same owner account for the same period.
 */
export function buildPeriodDedupKey(
  ownerAccountId: string,
  eventType: string,
  periodKey: string
): string {
  const safe = (v: string) =>
    String(v || 'none')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .slice(0, 64);
  return `${safe(ownerAccountId)}__${safe(eventType)}__${safe(periodKey)}`;
}

export function formatAgorotILS(agorot: number): string {
  const value = Math.abs(Math.round(agorot || 0)) / 100;
  return `₪${value.toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * "דירה א׳-1" / "דירות א׳-1, ג׳-8" for message text. Takes display labels; plain numbers
 * (older records) are internal apartment numbers and are turned into labels.
 */
export function formatApartmentsLabel(apartments: Array<string | number>): string {
  const labels = apartments
    .filter((a) => (typeof a === 'number' ? Number.isFinite(a) : Boolean(a)))
    .slice()
    .sort((a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : 0))
    .map((a) => (typeof a === 'number' ? labelForInternalNumber(a) : a));
  const unique = Array.from(new Set(labels));
  if (unique.length === 0) return 'הבניין';
  if (unique.length === 1) return `דירה ${unique[0]}`;
  return `דירות ${unique.join(', ')}`;
}

/**
 * Builds ONE combined Hebrew message + WhatsApp 1:1 template payload for an owner account
 * (even when the owner holds multiple apartments), reading strictly from owner & ownerSummary.
 */
export function composeOwnerNotification(params: {
  eventType: NotificationEventType | string;
  payload: Record<string, any>;
  owner: Pick<OwnerAccount, 'id' | 'name' | 'apartmentIds'>;
  ownerSummary?: Pick<OwnerAccountSummary, 'coveredUntilMonth' | 'totalDebtAgorot' | 'apartmentsBreakdown'> | null;
  buildingName?: string;
}): {
  title: string;
  body: string;
  templateName: string;
  templateVariables: string[];
  periodKey: string;
  apartmentNumbers: number[];
  apartmentLabels: string[];
} {
  const { eventType, payload = {}, owner, ownerSummary, buildingName = buildingDisplayName(null) } = params;
  const apartmentNumbers = (ownerSummary?.apartmentsBreakdown || []).map((a) => a.apartmentNumber);
  if (apartmentNumbers.length === 0 && Array.isArray(owner.apartmentIds)) {
    for (const id of owner.apartmentIds) {
      const m = String(id).match(/(\d+)/);
      if (m) apartmentNumbers.push(Number(m[1]));
    }
  }
  const breakdown = ownerSummary?.apartmentsBreakdown || [];
  const apartmentLabels = breakdown.length
    ? sortApartments(breakdown).map((a) => apartmentLabel(a))
    : apartmentNumbers.slice().sort((a, b) => a - b).map((n) => labelForInternalNumber(n));
  const aptsLabel = formatApartmentsLabel(apartmentLabels);
  const coveredUntil = ownerSummary?.coveredUntilMonth || payload.newCoveredUntilMonth || 'לא זמין';

  switch (eventType) {
    case 'receipt-issued': {
      const receiptNumber = String(payload.receiptNumber || '');
      // Card payments: the payer sees the full amount paid (gross) and its breakdown.
      const card = payload.cardBreakdown && Number.isInteger(payload.cardBreakdown.grossAgorot) ? payload.cardBreakdown : null;
      const amountText = formatAgorotILS(Number(card ? card.grossAgorot : payload.amountAgorot || 0));
      const cardText = card ? ` (${cardBreakdownText(card, formatAgorotILS)})` : '';
      const paymentDate = String(payload.paymentDate || '');
      const periodKey = `receipt_${payload.receiptId || receiptNumber || paymentDate}`;
      return {
        title: `קבלה ${receiptNumber} — ועד הבית ${buildingName}`,
        body: `שלום ${owner.name}, תודה על תשלומך בסך ${amountText}${cardText} עבור ${aptsLabel} (${buildingName}). הופקה קבלה מס׳ ${receiptNumber} מתאריך ${paymentDate}. כיסוי עד: ${coveredUntil}.`,
        templateName: 'vaad_payment_receipt',
        templateVariables: [owner.name, amountText, aptsLabel, receiptNumber, coveredUntil],
        periodKey,
        apartmentNumbers,
        apartmentLabels
      };
    }

    case 'rate-changed': {
      const effectiveMonth = String(payload.effectiveMonth || '');
      const newRateText = formatAgorotILS(Number(payload.newRateAgorot || 0));
      const reason = payload.reason ? ` (${payload.reason})` : '';
      return {
        title: `עדכון תעריף ועד הבית החל מ-${effectiveMonth}`,
        body: `שלום ${owner.name}, לידיעתך: תעריף ועד הבית ב-${buildingName} עודכן ל-${newRateText} לחודש החל מחודש ${effectiveMonth}${reason}. החשבון שלך (${aptsLabel}) עודכן בהתאם.`,
        templateName: 'vaad_rate_changed',
        templateVariables: [owner.name, newRateText, effectiveMonth, aptsLabel],
        periodKey: `rate_${effectiveMonth}_${payload.newRateAgorot || 0}`,
        apartmentNumbers,
        apartmentLabels
      };
    }

    case 'special-charge-added': {
      const chargeName = String(payload.name || 'חיוב מיוחד');
      const effectiveMonth = String(payload.effectiveMonth || '');
      const perApt = Number(payload.amountAgorot || 0);
      const aptCount = Math.max(1, apartmentNumbers.length || 1);
      const totalAmountText = formatAgorotILS(perApt * aptCount);
      return {
        title: `חיוב מיוחד: ${chargeName} (${effectiveMonth})`,
        body: `שלום ${owner.name}, נוסף חיוב מיוחד "${chargeName}" לחודש ${effectiveMonth} ב-${buildingName} בסך ${totalAmountText} עבור ${aptsLabel}. כיסוי עדכני: ${coveredUntil}.`,
        templateName: 'vaad_special_charge',
        templateVariables: [owner.name, chargeName, totalAmountText, effectiveMonth, aptsLabel],
        periodKey: `special_${payload.chargeId || effectiveMonth}`,
        apartmentNumbers,
        apartmentLabels
      };
    }

    case 'coverage-shortened': {
      const prevCovered = String(payload.previousCoveredUntilMonth || '—');
      const nextCovered = String(payload.newCoveredUntilMonth || coveredUntil);
      const reason = String(payload.reason || 'עדכון חיוב בחשבון');
      const periodKey = `shortened_${payload.effectiveMonth || nextCovered}_${payload.chargeId || payload.paymentEntryId || payload.refundId || 'adj'}`;
      return {
        title: `עדכון תקופת כיסוי — ${aptsLabel}`,
        body: `שלום ${owner.name}, בעקבות ${reason}, תקופת הכיסוי מראש עבור ${aptsLabel} (${buildingName}) עודכנה מ-${prevCovered} ל-${nextCovered}.`,
        templateName: 'vaad_coverage_shortened',
        templateVariables: [owner.name, aptsLabel, prevCovered, nextCovered, reason],
        periodKey,
        apartmentNumbers,
        apartmentLabels
      };
    }

    case 'service-call-updated': {
      const statusHeb = String(payload.statusHebrew || payload.newStatus || '');
      const loc = [payload.entrance ? `כניסה ${payload.entrance}` : '', payload.location || ''].filter(Boolean).join(', ');
      const desc = String(payload.description || '').slice(0, 120);
      return {
        title: `עדכון בקריאת שירות: ${statusHeb}`,
        body: `שלום ${owner.name}, סטטוס קריאת השירות ב-${buildingName} (${loc}) עודכן ל"${statusHeb}". פירוט: ${desc}.`,
        templateName: 'vaad_service_call_update',
        templateVariables: [owner.name, loc || buildingName, statusHeb, desc],
        periodKey: `sc_${payload.serviceCallId || 'call'}_${payload.newStatus || statusHeb}`,
        apartmentNumbers,
        apartmentLabels
      };
    }

    case 'rule-scheduled':
    case 'manual-message':
    case 'monthly-report':
    case 'admin-test': {
      const month = String(payload.effectiveMonth || new Date().toISOString().slice(0, 7));
      const renderedTitle = String(payload.title || `הודעה מוועד הבית ${buildingName}`);
      const renderedBody = String(payload.body || payload.message || `עדכון חדש מוועד הבית ${buildingName}.`);
      const periodKey = String(payload.periodKey || `${eventType}_${month}`);
      return {
        title: renderedTitle,
        body: renderedBody,
        templateName: String(
          payload.templateName ||
            (eventType === 'rule-scheduled' ? 'vaad_scheduled_rule' : eventType === 'monthly-report' ? 'vaad_monthly_report' : 'vaad_manual_notice')
        ),
        templateVariables: Array.isArray(payload.templateVariables)
          ? payload.templateVariables.map(String)
          : [owner.name, aptsLabel, renderedBody],
        periodKey,
        apartmentNumbers,
        apartmentLabels
      };
    }

    default: {
      const month = String(payload.effectiveMonth || new Date().toISOString().slice(0, 7));
      const customBody = String(payload.message || payload.reason || `עדכון חדש מחשבון ועד הבית (${aptsLabel}) ב-${buildingName}.`);
      return {
        title: String(payload.title || `הודעה מוועד הבית ${buildingName}`),
        body: `שלום ${owner.name}, ${customBody}`,
        templateName: 'vaad_general_notice',
        templateVariables: [owner.name, aptsLabel, customBody],
        periodKey: `ev_${month}_${eventType}`,
        apartmentNumbers,
        apartmentLabels
      };
    }
  }
}
