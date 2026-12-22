import type { PhoneType } from '../types';
import { parseIsraeliPhone, suggestPhoneType, validatePhoneForType } from './israeliPhone';

/**
 * Excel import: owner phones and phone type (SPEC A9, pure).
 * Column "סוג טלפון": "סמארטפון" (WhatsApp) or "טלפון כשר או קווי" (voice message).
 * Older files have "טלפון כשר (כן / לא)" and "ערוץ מועדף" instead; they are still understood.
 */

const SHEET = 'חשבונות דיירים ומורשים';

/** Owner sheet column: decides WhatsApp (smartphone) or voice message (kosher phone / landline). */
export const PHONE_TYPE_HEADER = 'סוג טלפון (סמארטפון / טלפון כשר או קווי)';

/** Excel drop-down list for the phone-type column (ExcelJS data validation). */
export const PHONE_TYPE_LIST_VALIDATION = {
  type: 'list' as const,
  allowBlank: true,
  formulae: ['"סמארטפון,טלפון כשר או קווי"'],
  showErrorMessage: true,
  errorTitle: 'סוג טלפון',
  error: 'יש לבחור "סמארטפון" או "טלפון כשר או קווי"'
};

export interface OwnerPhoneIssue {
  sheet: string;
  rowNumber: number;
  field: string;
  message: string;
  value?: any;
  isBlocking: boolean;
}

/** Parses the phone-type cell; null when empty, 'invalid' when not understood. */
export function parsePhoneTypeCell(val: unknown): PhoneType | null | 'invalid' {
  const s = String(val ?? '').trim().toLowerCase();
  if (!s) return null;
  if (s.includes('כשר') || s.includes('קווי') || s.includes('קולי') || s.includes('kosher') || s.includes('landline') || s.includes('voice')) {
    return 'kosher_or_landline';
  }
  if (s.includes('סמארט') || s.includes('סמרט') || s.includes('וואטסאפ') || s.includes('smart') || s.includes('whatsapp')) {
    return 'smartphone';
  }
  return 'invalid';
}

function isYes(val: unknown): boolean {
  const s = String(val ?? '').trim().toLowerCase();
  return s === 'כן' || s === 'true' || s === '1' || s === 'yes' || s === 'v';
}

export function validateOwnerPhonesRow(params: {
  row: { phones?: unknown; phoneType?: unknown; kosherPhone?: unknown; preferredChannel?: unknown };
  rowNumber: number;
  accountName: string;
  hasEmail: boolean;
}): { phones: string[]; phoneType: PhoneType; errors: OwnerPhoneIssue[]; warnings: OwnerPhoneIssue[] } {
  const { row, rowNumber, accountName, hasEmail } = params;
  const errors: OwnerPhoneIssue[] = [];
  const warnings: OwnerPhoneIssue[] = [];

  const rawPhones = String(row.phones ?? '')
    .split(/[,;/]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  // Phone type: the new column, else the old columns, else suggested from the number.
  let phoneType: PhoneType;
  const parsedType = parsePhoneTypeCell(row.phoneType);
  if (parsedType === 'invalid') {
    errors.push({
      sheet: SHEET,
      rowNumber,
      field: 'phoneType',
      message: 'סוג טלפון לא מוכר. יש לכתוב "סמארטפון" או "טלפון כשר או קווי"',
      value: row.phoneType,
      isBlocking: true
    });
    phoneType = suggestPhoneType(rawPhones[0]);
  } else if (parsedType) {
    phoneType = parsedType;
  } else if (isYes(row.kosherPhone) || /voice|קול/i.test(String(row.preferredChannel ?? ''))) {
    phoneType = 'kosher_or_landline';
  } else {
    phoneType = suggestPhoneType(rawPhones[0]);
    if (rawPhones.length > 0) {
      warnings.push({
        sheet: SHEET,
        rowNumber,
        field: 'phoneType',
        message: `לא צוין סוג טלפון לחשבון "${accountName}". נקבע "${phoneType === 'smartphone' ? 'סמארטפון' : 'טלפון כשר או קווי'}" לפי המספר`,
        isBlocking: false
      });
    }
  }

  const phones: string[] = [];
  rawPhones.forEach((raw, i) => {
    const error = validatePhoneForType(raw, phoneType, i === 0);
    if (error) {
      errors.push({ sheet: SHEET, rowNumber, field: 'phones', message: error, value: raw, isBlocking: true });
      return;
    }
    const display = parseIsraeliPhone(raw)!.display;
    if (!phones.includes(display)) phones.push(display);
  });

  if (rawPhones.length === 0) {
    warnings.push({
      sheet: SHEET,
      rowNumber,
      field: 'phones',
      message: hasEmail
        ? `לחשבון "${accountName}" אין מספר טלפון: הודעות יישלחו במייל בלבד`
        : `לחשבון "${accountName}" אין מייל ואין טלפון: הוא לא יקבל הודעות`,
      isBlocking: false
    });
  }

  return { phones, phoneType, errors, warnings };
}
