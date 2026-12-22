import type { PhoneType } from '../types';

/**
 * Israeli phone numbers (pure, no Firebase).
 *
 * - Mobile: 05X-XXXXXXX (10 digits; prefixes 050-056, 058, 059). Kosher phones are mobile numbers too.
 * - Landline: 0A-XXXXXXX (9 digits; area codes 02, 03, 04, 08, 09) or 07X-XXXXXXX (10 digits).
 * - "+972" / "972" prefixes are accepted and turned into the local form.
 *
 * A smartphone (WhatsApp) needs a mobile number; a kosher phone or landline (voice message)
 * accepts a mobile or a landline number.
 */

export type IsraeliPhoneKind = 'mobile' | 'landline';

export interface ParsedIsraeliPhone {
  kind: IsraeliPhoneKind;
  /** Local digits, e.g. "0500000001". */
  local: string;
  /** International digits without "+", e.g. "972500000001". */
  international: string;
  /** Display form, e.g. "050-0000001" / "03-0000004". */
  display: string;
}

const MOBILE_RE = /^05[0-689]\d{7}$/;
const LANDLINE_SHORT_RE = /^0[23489]\d{7}$/;
const LANDLINE_07_RE = /^07[2-9]\d{7}$/;

function toLocalDigits(raw: string): string {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('00972')) digits = digits.slice(5);
  else if (digits.startsWith('972')) digits = digits.slice(3);
  if (digits && !digits.startsWith('0')) digits = `0${digits}`;
  return digits;
}

/** Parses an Israeli mobile or landline number; null when it is not a valid one. */
export function parseIsraeliPhone(raw: string | undefined | null): ParsedIsraeliPhone | null {
  if (!raw || !String(raw).trim()) return null;
  // Only digits, spaces, dashes, parentheses, dots and a leading "+" are allowed.
  if (!/^\+?[\d\s\-().]+$/.test(String(raw).trim())) return null;
  const local = toLocalDigits(raw);
  let kind: IsraeliPhoneKind | null = null;
  let display = '';
  if (MOBILE_RE.test(local)) {
    kind = 'mobile';
    display = `${local.slice(0, 3)}-${local.slice(3)}`;
  } else if (LANDLINE_07_RE.test(local)) {
    kind = 'landline';
    display = `${local.slice(0, 3)}-${local.slice(3)}`;
  } else if (LANDLINE_SHORT_RE.test(local)) {
    kind = 'landline';
    display = `${local.slice(0, 2)}-${local.slice(2)}`;
  }
  if (!kind) return null;
  return { kind, local, international: `972${local.slice(1)}`, display };
}

export const PHONE_TYPE_LABELS: Record<PhoneType, string> = {
  smartphone: 'סמארטפון – וואטסאפ',
  kosher_or_landline: 'טלפון כשר או קווי – הודעה קולית'
};

export const PHONE_TYPE_SHORT_LABELS: Record<PhoneType, string> = {
  smartphone: 'סמארטפון',
  kosher_or_landline: 'טלפון כשר או קווי'
};

export const PHONE_TYPES: PhoneType[] = ['smartphone', 'kosher_or_landline'];

export function isPhoneType(value: unknown): value is PhoneType {
  return value === 'smartphone' || value === 'kosher_or_landline';
}

/**
 * The owner's phone type. Older records have no phoneType: a kosher phone or a "voice"
 * preference means kosher/landline, anything else a smartphone.
 */
export function resolveOwnerPhoneType(owner: {
  phoneType?: unknown;
  kosherPhone?: unknown;
  preferredChannel?: unknown;
}): PhoneType {
  if (isPhoneType(owner.phoneType)) return owner.phoneType;
  if (owner.kosherPhone === true || owner.preferredChannel === 'voice') return 'kosher_or_landline';
  return 'smartphone';
}

/** Suggested phone type for a number: a landline can only get voice messages. */
export function suggestPhoneType(raw: string | undefined): PhoneType {
  return parseIsraeliPhone(raw)?.kind === 'landline' ? 'kosher_or_landline' : 'smartphone';
}

/**
 * Validates one number for the owner's phone type. Returns a Hebrew error, or null when valid.
 * `isPrimary`: only the first number (the one messages go to) must match a smartphone.
 */
export function validatePhoneForType(raw: string, phoneType: PhoneType, isPrimary = true): string | null {
  const parsed = parseIsraeliPhone(raw);
  if (!parsed) {
    return `המספר "${String(raw).trim()}" אינו מספר טלפון ישראלי תקין (נייד 05X-XXXXXXX או קווי כמו 03-XXXXXXX)`;
  }
  if (isPrimary && phoneType === 'smartphone' && parsed.kind !== 'mobile') {
    return `המספר ${parsed.display} הוא מספר קווי. לסמארטפון (וואטסאפ) יש להזין מספר נייד, או לבחור "טלפון כשר או קווי"`;
  }
  return null;
}

/**
 * Validates and normalizes a list of phones (the first is the one messages go to).
 * Returns display-form phones, or the first Hebrew error.
 */
export function normalizePhonesForType(
  phones: string[],
  phoneType: PhoneType
): { ok: true; phones: string[] } | { ok: false; error: string } {
  const out: string[] = [];
  const cleaned = phones.map((p) => String(p || '').trim()).filter(Boolean);
  for (let i = 0; i < cleaned.length; i++) {
    const error = validatePhoneForType(cleaned[i], phoneType, i === 0);
    if (error) return { ok: false, error };
    const display = parseIsraeliPhone(cleaned[i])!.display;
    if (!out.includes(display)) out.push(display);
  }
  return { ok: true, phones: out };
}
