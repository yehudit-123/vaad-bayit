import type { DeliveryChannel } from './notificationChannelPlan';

/**
 * The exact text of each channel for one composed notification (SPEC A9, pure).
 * Used by the dispatcher when sending and by the admin's preview, so both always match.
 */

export interface ComposedForChannels {
  title: string;
  body: string;
  templateName: string;
  templateVariables: string[];
}

export interface ChannelTexts {
  email: { subject: string; text: string };
  whatsapp: { templateName: string; templateVariables: string[]; text: string };
  voice: { script: string };
}

const HEBREW_MONTHS = [
  'ינואר',
  'פברואר',
  'מרץ',
  'אפריל',
  'מאי',
  'יוני',
  'יולי',
  'אוגוסט',
  'ספטמבר',
  'אוקטובר',
  'נובמבר',
  'דצמבר'
];

function monthName(mm: string): string | null {
  const n = Number(mm);
  return n >= 1 && n <= 12 ? HEBREW_MONTHS[n - 1] : null;
}

function spokenAmount(shekelsRaw: string, agorotRaw?: string): string {
  const shekels = Number(String(shekelsRaw).replace(/,/g, ''));
  const agorot = agorotRaw ? Number(agorotRaw) : 0;
  const parts: string[] = [];
  if (shekels === 1) parts.push('שקל אחד');
  else if (shekels > 0 || agorot === 0) parts.push(`${shekels} שקלים`);
  if (agorot === 1) parts.push('אגורה אחת');
  else if (agorot > 0) parts.push(`${agorot} אגורות`);
  return parts.join(' ו-');
}

/**
 * Rewrites message text so a Hebrew text-to-speech engine reads it naturally:
 * amounts ("₪1,234.50" -> "1234 שקלים ו-50 אגורות"), dates ("2026-12-14" -> "14 בדצמבר 2026",
 * "2026-12" -> "דצמבר 2026"), apartment labels ("א׳-1" -> "1 בכניסה א׳") and punctuation.
 */
export function toSpokenHebrew(text: string): string {
  let s = String(text || '');

  // Amounts: "₪1,234.50", "₪ 80.00", "1,234.50 ₪"
  s = s.replace(/₪\s?(\d[\d,]*)(?:\.(\d{2}))?/g, (_m, sh, ag) => spokenAmount(sh, ag));
  s = s.replace(/(\d[\d,]*)(?:\.(\d{2}))?\s?₪/g, (_m, sh, ag) => spokenAmount(sh, ag));
  s = s.replace(/(\d[\d,]*)(?:\.(\d{2}))?\s?ש["״]ח/g, (_m, sh, ag) => spokenAmount(sh, ag));

  // Full dates: YYYY-MM-DD, DD/MM/YYYY, DD.MM.YYYY
  s = s.replace(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g, (m, y, mm, dd) => {
    const name = monthName(mm);
    return name ? `${Number(dd)} ב${name} ${y}` : m;
  });
  s = s.replace(/(?<!\d)(\d{1,2})[./](\d{1,2})[./](\d{4})(?!\d)/g, (m, dd, mm, y) => {
    const name = monthName(mm);
    return name ? `${Number(dd)} ב${name} ${y}` : m;
  });
  // Months: YYYY-MM
  // Not inside a longer number ("REC-2026-00012"), but after a Hebrew prefix ("מ-2027-01") it is a month.
  s = s.replace(/(?<!\d)(?<!\d-)(\d{4})-(\d{2})(?![\d-])/g, (m, y, mm) => {
    const name = monthName(mm);
    return name ? `${name} ${y}` : m;
  });

  // Apartment labels: "א׳-1" -> "1 בכניסה א׳"; split units "א׳-a1" -> "1 יחידה א בכניסה א׳"
  s = s.replace(/([אבג])[׳']-([ab])?(\d+)/g, (_m, ent, unit, num) => {
    const unitText = unit ? ` יחידה ${unit === 'a' ? 'א' : 'ב'}` : '';
    return `${num}${unitText} בכניסה ${ent}׳`;
  });

  // Punctuation that TTS reads badly
  s = s
    .replace(/[“”"״]/g, '')
    .replace(/\s*[()]\s*/g, ', ')
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\s*,\s*,/g, ',')
    .replace(/,\s*\./g, '.')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,])/g, '$1')
    .trim();
  if (s && !/[.!?]$/.test(s)) s += '.';
  return s;
}

/** Voice-message script: short opening, the message, then the message repeated once. */
export function buildVoiceScript(body: string, buildingName: string): string {
  const spoken = toSpokenHebrew(body);
  return `הודעה מוועד הבית ${buildingName}. ${spoken} אחזור על ההודעה. ${spoken} תודה ולהתראות.`;
}

export function buildEmailText(body: string, buildingName: string): string {
  return `${String(body || '').trim()}\n\nבברכה,\nועד הבית ${buildingName}`;
}

export function buildChannelTexts(composed: ComposedForChannels, buildingName: string): ChannelTexts {
  return {
    email: { subject: composed.title, text: buildEmailText(composed.body, buildingName) },
    whatsapp: {
      templateName: composed.templateName,
      templateVariables: composed.templateVariables,
      text: composed.body
    },
    voice: { script: buildVoiceScript(composed.body, buildingName) }
  };
}

/** The text sent on one channel (stored as `message` in the channel's log entry). */
export function channelMessageText(texts: ChannelTexts, channel: DeliveryChannel): string {
  if (channel === 'email') return texts.email.text;
  if (channel === 'whatsapp') return texts.whatsapp.text;
  return texts.voice.script;
}
