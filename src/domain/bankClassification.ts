import { ParsedBankRow } from './bankParser';
import { LedgerEntry, OwnerAccount, Apartment } from '../types';
import { apartmentLabel, findApartmentByRef, findApartmentRefsInText } from './apartmentLabel';

export type BankRowClassificationType = 'EXPENSE' | 'INCOME_MATCHED' | 'DUPLICATE' | 'UNMATCHED';

export interface ApartmentSplitAllocation {
  apartmentNumber: number;
  /** "א׳-1" of the chosen apartment (display only). */
  apartmentLabel?: string;
  apartmentId?: string;
  ownerAccountId?: string;
  amountAgorot: number;
  amountShekels: number;
  notes?: string;
}

export interface BankMappingRule {
  id: string;
  pattern: string; // Text pattern to match in bank description (e.g. "ביט", "לאומי", "ישראכרט")
  matchType: 'CONTAINS' | 'EXACT';
  targetType: 'APARTMENT' | 'EXPENSE_CATEGORY' | 'INCOME_CATEGORY';
  targetId: string; // Apartment ID, Category name, etc.
  targetLabel: string;
  splitAllocations?: ApartmentSplitAllocation[];
  createdAt: string;
  lastMatchedAt?: string;
}

export interface ClassifiedBankRow {
  row: ParsedBankRow;
  classification: BankRowClassificationType;
  statusBadgeText: string;
  // Duplicate info
  isDuplicate: boolean;
  duplicateReason?: string;
  duplicateLedgerEntryId?: string;
  // Expected standing order match
  isExpectedStandingOrderMatch: boolean;
  matchedStandingOrderEntryId?: string;
  // Assignment
  selectedCategory?: string; // For EXPENSE or non-apartment INCOME
  selectedApartmentNumber?: number;
  selectedApartmentId?: string;
  selectedOwnerAccountId?: string;
  selectedOwnerName?: string;
  splits?: ApartmentSplitAllocation[];
  suggestedByRule?: string; // Rule ID that matched
  // Admin approval
  approved: boolean;
  rejectionReason?: string;
  notes?: string;
}

/** Gardening and cleaning are one category: one supplier does both for a fixed monthly fee. */
export const GARDEN_CLEANING_CATEGORY = 'גינון וניקיון';

export const DEFAULT_EXPENSE_CATEGORIES = [
  'עמלות בנק',
  GARDEN_CLEANING_CATEGORY,
  'חשמל',
  'תיקונים ואחזקה',
  'מעלית',
  'ביטוח',
  'החזר לדייר',
  'הוצאות משרד ואינטרנט',
  'אחר'
];

export const DEFAULT_NON_APT_INCOME_CATEGORIES = [
  'החזר מספק',
  'ריבית / הפרשי הצמדה',
  'פיצוי ביטוחי',
  'אחר'
];

/**
 * Suggests an expense category based on Hebrew description keywords
 */
export function suggestExpenseCategory(description: string): string {
  const desc = (description || '').toLowerCase();
  if (desc.includes('עמלת') || desc.includes('עמלה') || desc.includes('ערוץ ישיר') || desc.includes('דמי ניהול')) {
    return 'עמלות בנק';
  }
  if (
    ['ניקיון', 'מנקה', 'פוליש', 'גינון', 'גנן', 'משתלה', 'השקיה'].some((k) => desc.includes(k))
  ) {
    return GARDEN_CLEANING_CATEGORY;
  }
  if (desc.includes('חשמל') || desc.includes('חח"י') || desc.includes('חברת חשמל')) {
    return 'חשמל';
  }
  if (desc.includes('תיקון') || desc.includes('אינסטלטור') || desc.includes('שרברב') || desc.includes('משאבה')) {
    return 'תיקונים ואחזקה';
  }
  if (desc.includes('מעלית') || desc.includes('אלקטרה') || desc.includes('שינדלר') || desc.includes('ישראליפט')) {
    return 'מעלית';
  }
  if (desc.includes('ביטוח') || desc.includes('מגדל') || desc.includes('הראל') || desc.includes('כלל')) {
    return 'ביטוח';
  }
  if (desc.includes('החזר') || desc.includes('זיכוי דייר')) {
    return 'החזר לדייר';
  }
  return 'תיקונים ואחזקה';
}

/**
 * Checks if two dates (YYYY-MM-DD) are within a specified number of days
 */
export function isWithinDateWindow(date1: string, date2: string, windowDays: number = 7): boolean {
  try {
    const t1 = new Date(date1).getTime();
    const t2 = new Date(date2).getTime();
    const diffMs = Math.abs(t1 - t2);
    const diffDays = diffMs / (1000 * 60 * 60 * 24);
    return diffDays <= windowDays;
  } catch {
    return false;
  }
}

/**
 * Validates that an array of split allocations equals the total row amount exactly
 */
export function validateSplitAllocations(splits: ApartmentSplitAllocation[], totalRowAgorot: number): { valid: boolean; error?: string } {
  if (!splits || splits.length === 0) {
    return { valid: false, error: 'יש להזין לפחות דירה אחת לפיצול' };
  }
  const sum = splits.reduce((acc, s) => acc + (s.amountAgorot || 0), 0);
  if (sum !== totalRowAgorot) {
    const diffShekels = ((totalRowAgorot - sum) / 100).toFixed(2);
    return {
      valid: false,
      error: `סכום הפיצול (₪${(sum / 100).toFixed(2)}) אינו תואם לסכום השורה (₪${(totalRowAgorot / 100).toFixed(2)}). הפרש: ₪${diffShekels}`
    };
  }
  for (const s of splits) {
    if (!s.apartmentNumber || s.apartmentNumber < 1 || s.apartmentNumber > 21) {
      return { valid: false, error: 'יש לבחור דירה לכל חלק בפיצול.' };
    }
    if (s.amountAgorot <= 0) {
      return { valid: false, error: `סכום הפיצול לדירה ${s.apartmentLabel || apartmentLabel(s)} חייב להיות חיובי` };
    }
  }
  return { valid: true };
}

/**
 * Classifies an array of parsed bank rows against current ledger, rules, and building data
 */
export function classifyBankRows(
  rows: ParsedBankRow[],
  existingLedgerEntries: LedgerEntry[],
  existingBankFingerprints: Set<string>,
  rules: BankMappingRule[] = [],
  apartments: Apartment[] = [],
  owners: OwnerAccount[] = []
): ClassifiedBankRow[] {
  const aptByNum = new Map<number, Apartment>();
  apartments.forEach((a) => aptByNum.set(a.apartmentNumber, a));

  const ownerById = new Map<string, OwnerAccount>();
  owners.forEach((o) => ownerById.set(o.id, o));

  return rows.map((row) => {
    // 1. Check duplicate by fingerprint (previously imported file or row)
    if (existingBankFingerprints.has(row.fingerprint)) {
      return {
        row,
        classification: 'DUPLICATE',
        statusBadgeText: 'כבר יובא מקובץ בנק קודם',
        isDuplicate: true,
        duplicateReason: 'תנועה זו זוהתה כקיימת במסד הנתונים על בסיס חתימת תנועה ייחודית (תאריך, סכום, אסמכתה ותיאור).',
        isExpectedStandingOrderMatch: false,
        approved: false
      };
    }

    // 2. Classify EXPENSE (negative amount)
    if (row.amountAgorot < 0) {
      // Check if matched by a mapping rule
      let matchedCategory: string | undefined;
      let matchedRuleId: string | undefined;

      for (const rule of rules) {
        if (rule.targetType === 'EXPENSE_CATEGORY') {
          const isMatch = rule.matchType === 'EXACT'
            ? row.description.trim() === rule.pattern.trim()
            : row.description.includes(rule.pattern);
          if (isMatch) {
            matchedCategory = rule.targetId;
            matchedRuleId = rule.id;
            break;
          }
        }
      }

      const suggestedCategory = matchedCategory || suggestExpenseCategory(row.description);

      return {
        row,
        classification: 'EXPENSE',
        statusBadgeText: 'הוצאת ועד',
        isDuplicate: false,
        isExpectedStandingOrderMatch: false,
        selectedCategory: suggestedCategory,
        suggestedByRule: matchedRuleId,
        approved: true // Expenses suggested and ready for quick approval
      };
    }

    // 3. Positive amount (Income): Check duplicate against existing manual/card payment or expected standing order
    // Find candidate entries with the exact same amount in agorot
    const candidateEntries = existingLedgerEntries.filter((e) => {
      if (e.amountAgorot !== row.amountAgorot) return false;
      const entryDate = e.date || (e as any).effectiveMonth || '';
      return isWithinDateWindow(entryDate, row.date, 10);
    });

    // Check for an EXPECTED standing order
    const expectedStandingOrder = candidateEntries.find((e) => e.paymentStatus === 'EXPECTED' || e.status === 'EXPECTED');
    if (expectedStandingOrder) {
      const apt = expectedStandingOrder.apartmentId ? aptByNum.get(parseInt(expectedStandingOrder.apartmentId.replace('apt-', ''), 10)) : undefined;
      const owner = expectedStandingOrder.ownerAccountId ? ownerById.get(expectedStandingOrder.ownerAccountId) : undefined;

      return {
        row,
        classification: 'INCOME_MATCHED',
        statusBadgeText: 'הוראת קבע ממתינה – המרה למאושר',
        isDuplicate: false,
        isExpectedStandingOrderMatch: true,
        matchedStandingOrderEntryId: expectedStandingOrder.id,
        selectedApartmentNumber: apt?.apartmentNumber,
        selectedApartmentId: expectedStandingOrder.apartmentId,
        selectedOwnerAccountId: expectedStandingOrder.ownerAccountId,
        selectedOwnerName: owner?.name,
        approved: true
      };
    }

    // Check for a confirmed payment already recorded (manual or card)
    const confirmedDuplicate = candidateEntries.find(
      (e) => (e.paymentStatus === 'CONFIRMED' || e.status === 'CONFIRMED') && e.type === 'PAYMENT'
    );
    if (confirmedDuplicate) {
      const confRef = confirmedDuplicate.paymentReference || confirmedDuplicate.reference;
      const confDate = confirmedDuplicate.date || (confirmedDuplicate as any).effectiveMonth || '';
      const refMatches = row.reference && confRef && row.reference === confRef;
      if (refMatches || isWithinDateWindow(confDate, row.date, 3)) {
        return {
          row,
          classification: 'DUPLICATE',
          statusBadgeText: 'כבר נרשם ידנית / באשראי',
          isDuplicate: true,
          duplicateReason: `תשלום בסך ₪${row.amountShekels.toFixed(2)} כבר קיים בכרטסת בתאריך ${confDate} (אסמכתא: ${confRef || 'ללא'}).`,
          duplicateLedgerEntryId: confirmedDuplicate.id,
          isExpectedStandingOrderMatch: false,
          approved: false
        };
      }
    }

    // 4. Match Income by Learning Rules
    for (const rule of rules) {
      const isMatch = rule.matchType === 'EXACT'
        ? row.description.trim() === rule.pattern.trim()
        : row.description.includes(rule.pattern);

      if (isMatch) {
        if (rule.targetType === 'APARTMENT') {
          const aptNum = parseInt(rule.targetId.replace('apt-', ''), 10);
          const apt = aptByNum.get(aptNum);
          const ownerId = apt?.currentOwnerAccountId || apt?.ownerAccountId;
          const owner = ownerId ? ownerById.get(ownerId) : undefined;

          return {
            row,
            classification: 'INCOME_MATCHED',
            statusBadgeText: `הותאם לדירה ${aptNum} לפי כלל`,
            isDuplicate: false,
            isExpectedStandingOrderMatch: false,
            selectedApartmentNumber: aptNum,
            selectedApartmentId: apt?.id || `apt-${aptNum}`,
            selectedOwnerAccountId: ownerId,
            selectedOwnerName: owner?.name,
            splits: rule.splitAllocations,
            suggestedByRule: rule.id,
            approved: true
          };
        }
      }
    }

    // 5. Unmatched income: search for apartment number or owner name mentioned in text
    let detectedApt: Apartment | undefined;
    let detectedOwner: OwnerAccount | undefined;

    // Check if the description names an apartment: "א׳-1", "א1", "כניסה ב דירה 3" (src/domain/apartmentLabel.ts)
    for (const ref of findApartmentRefsInText(row.description)) {
      const found = findApartmentByRef(apartments, ref);
      if (found) {
        detectedApt = found;
        const ownerId = found.currentOwnerAccountId || found.ownerAccountId;
        if (ownerId) detectedOwner = ownerById.get(ownerId);
        break;
      }
    }

    // Check if description mentions any owner's last name or full name
    if (!detectedApt) {
      for (const owner of owners) {
        const words = owner.name.split(' ').filter((w) => w.length > 2);
        for (const w of words) {
          if (row.description.includes(w)) {
            detectedOwner = owner;
            if (owner.apartmentIds && owner.apartmentIds.length > 0) {
              const firstNum = parseInt(owner.apartmentIds[0].replace('apt-', ''), 10);
              detectedApt = aptByNum.get(firstNum);
            }
            break;
          }
        }
        if (detectedApt) break;
      }
    }

    if (detectedApt) {
      const ownerId = detectedApt.currentOwnerAccountId || detectedApt.ownerAccountId;
      return {
        row,
        classification: 'INCOME_MATCHED',
        statusBadgeText: `זוהה משוער: דירה ${apartmentLabel(detectedApt)}`,
        isDuplicate: false,
        isExpectedStandingOrderMatch: false,
        selectedApartmentNumber: detectedApt.apartmentNumber,
        selectedApartmentId: detectedApt.id,
        selectedOwnerAccountId: ownerId,
        selectedOwnerName: detectedOwner?.name,
        approved: false // Needs explicit confirmation from admin
      };
    }

    // 6. Completely unmatched positive income
    return {
      row,
      classification: 'UNMATCHED',
      statusBadgeText: 'תקבול לא משויך',
      isDuplicate: false,
      isExpectedStandingOrderMatch: false,
      approved: false
    };
  });
}
