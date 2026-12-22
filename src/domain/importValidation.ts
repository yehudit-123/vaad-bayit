/**
 * Domain module for Excel data import validation (Spec A6).
 * Pure TypeScript with ZERO Firebase dependency.
 */
import { HISTORY_START_MONTH, beforeHistoryStartMessage, isBeforeHistoryStart } from './historyStart';
import type { Apartment } from '../types';
import { type ApartmentLabelSource, apartmentLabel } from './apartmentLabel';
import {
  IMPORT_APARTMENT_HINT,
  labelForInternalNumberIn,
  resolveImportApartmentCell,
  resolveImportApartmentList,
  splitApartmentNumbers
} from './importApartments';

import type { PhoneType } from '../types';
import { validateOwnerPhonesRow } from './importOwnerPhones';
import { historyStartIssue, validateSpecialChargesAndSplitOccupancy } from './importValidationSheets';
import type { ValidationIssue, RawOwnerAccountRow, RawOwnershipPeriodRow, RawRateHistoryRow, RawPaymentHistoryRow, RawSpecialChargeRow, RawSplitOccupancyRow, RawImportSheets, ValidatedOwnerAccount, ValidatedOwnershipPeriod, ValidatedRateHistory, ValidatedPaymentHistory, ValidatedSpecialCharge, ValidatedSplitOccupancy, ValidationReport } from './importValidationTypes';
import { isValidEmail, isValidMonthStr, isValidDateStr, normalizeDate, normalizeMonth, parseShekelsToAgorot, parseBooleanHebrew, parsePaymentMethod, parseOccupancyStatus, doPeriodsOverlap } from './importParsers';

// Split for size; every name stays importable from this module.
export type { ValidationIssue, RawOwnerAccountRow, RawOwnershipPeriodRow, RawRateHistoryRow, RawPaymentHistoryRow, RawSpecialChargeRow, RawSplitOccupancyRow, RawImportSheets, ValidatedOwnerAccount, ValidatedOwnershipPeriod, ValidatedRateHistory, ValidatedPaymentHistory, ValidatedSpecialCharge, ValidatedSplitOccupancy, ValidationReport } from './importValidationTypes';
export { isValidEmail, isValidMonthStr, isValidDateStr, normalizeDate, normalizeMonth, parseShekelsToAgorot, parseBooleanHebrew, parsePaymentMethod, parseOccupancyStatus, doPeriodsOverlap } from './importParsers';

/**
 * Main validator for all sheets.
 */
export function validateImportData(
  sheets: RawImportSheets,
  /** The building's apartments (entrance + number); omitted: the original layout. */
  apartments?: Array<Partial<Apartment> & ApartmentLabelSource> | null
): ValidationReport {
  const resolveApt = (raw: unknown) => resolveImportApartmentCell(raw, apartments);
  const aptText = (n: number) => labelForInternalNumberIn(n, apartments);
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  const validatedData: ValidationReport['validatedData'] = {
    ownerAccounts: [],
    ownershipPeriods: [],
    ratesHistory: [],
    paymentsHistory: [],
    specialCharges: [],
    splitOccupancy: []
  };

  const validApartmentNumbers = new Set(
    apartments && apartments.length ? apartments.map((a) => Number(a.apartmentNumber)) : Array.from({ length: 21 }, (_, i) => i + 1)
  );
  const knownSplitApartments = splitApartmentNumbers(apartments);

  // 1. Validate Owner Accounts Sheet
  if (sheets.ownerAccounts && sheets.ownerAccounts.length > 0) {
    const accountNames = new Set<string>();

    sheets.ownerAccounts.forEach((row, idx) => {
      const rowNum = idx + 2; // header is row 1
      const name = String(row.accountName || '').trim();

      if (!name) {
        errors.push({
          sheet: 'חשבונות דיירים ומורשים',
          rowNumber: rowNum,
          field: 'accountName',
          message: 'שם חשבון / בעלים הוא שדה חובה',
          isBlocking: true
        });
        return;
      }

      if (accountNames.has(name)) {
        errors.push({
          sheet: 'חשבונות דיירים ומורשים',
          rowNumber: rowNum,
          field: 'accountName',
          message: `שם חשבון בעלים כפול: "${name}"`,
          value: name,
          isBlocking: true
        });
        return;
      }
      accountNames.add(name);

      // Parse apartment numbers
      const rawApt = String(row.apartmentNumbers || '').trim();
      const listed = resolveImportApartmentList(rawApt, apartments);
      const aptNumbers: number[] = listed.apartments.map((a) => a.apartmentNumber);
      for (const bad of listed.invalid) {
        errors.push({
          sheet: 'חשבונות דיירים ומורשים',
          rowNumber: rowNum,
          field: 'apartmentNumbers',
          message: `הדירה "${bad}" לא נמצאה בבניין. ${IMPORT_APARTMENT_HINT}.`,
          value: bad,
          isBlocking: true
        });
      }

      // Authorized Users
      const authUsers: Array<{ email: string; fullName: string; relationship: string }> = [];
      if (row.authEmail1) {
        const email1 = String(row.authEmail1).trim().toLowerCase();
        if (!isValidEmail(email1)) {
          errors.push({
            sheet: 'חשבונות דיירים ומורשים',
            rowNumber: rowNum,
            field: 'authEmail1',
            message: `כתובת דוא״ל לא תקינה למורשה 1: "${email1}"`,
            value: email1,
            isBlocking: true
          });
        } else {
          authUsers.push({
            email: email1,
            fullName: String(row.authFullName1 || name).trim(),
            relationship: String(row.authRelationship1 || 'בעלים').trim()
          });
        }
      }

      if (row.authEmail2) {
        const email2 = String(row.authEmail2).trim().toLowerCase();
        if (!isValidEmail(email2)) {
          errors.push({
            sheet: 'חשבונות דיירים ומורשים',
            rowNumber: rowNum,
            field: 'authEmail2',
            message: `כתובת דוא״ל לא תקינה למורשה 2: "${email2}"`,
            value: email2,
            isBlocking: true
          });
        } else {
          authUsers.push({
            email: email2,
            fullName: String(row.authFullName2 || '').trim(),
            relationship: String(row.authRelationship2 || 'בן/בת זוג').trim()
          });
        }
      }

      if (authUsers.length === 0) {
        warnings.push({
          sheet: 'חשבונות דיירים ומורשים',
          rowNumber: rowNum,
          field: 'authEmail1',
          message: `חשבון "${name}" ללא דוא״ל מורשה (הדייר לא יוכל להתחבר לפורטל עד להזנת דוא״ל)`,
          isBlocking: false
        });
      }

      // Phones & phone type (Israeli mobile / landline validation)
      const phoneCheck = validateOwnerPhonesRow({
        row,
        rowNumber: rowNum,
        accountName: name,
        hasEmail: authUsers.length > 0
      });
      errors.push(...phoneCheck.errors);
      warnings.push(...phoneCheck.warnings);
      const { phones, phoneType } = phoneCheck;

      // Standing order
      const standingOrderActive = parseBooleanHebrew(row.standingOrderActive);
      let standingOrder: ValidatedOwnerAccount['standingOrder'] = undefined;
      if (standingOrderActive) {
        const soAmountAgorot = parseShekelsToAgorot(row.standingOrderAmountShekels);
        const day = parseInt(String(row.standingOrderDay || '1'), 10);
        if (soAmountAgorot === null || soAmountAgorot <= 0) {
          warnings.push({
            sheet: 'חשבונות דיירים ומורשים',
            rowNumber: rowNum,
            field: 'standingOrderAmountShekels',
            message: 'הוגדרה הוראת קבע פעילה אך ללא סכום תקין',
            isBlocking: false
          });
        } else {
          standingOrder = {
            active: true,
            amountAgorot: soAmountAgorot,
            dayOfMonth: isNaN(day) || day < 1 || day > 31 ? 1 : day
          };
        }
      }

      validatedData.ownerAccounts.push({
        name,
        apartmentNumbers: aptNumbers,
        authorizedUsers: authUsers,
        phones,
        phoneType,
        standingOrder
      });
    });
  }

  // 2. Validate Ownership Periods Sheet & Check Overlaps
  if (sheets.ownershipPeriods && sheets.ownershipPeriods.length > 0) {
    const aptPeriodsMap = new Map<number, ValidatedOwnershipPeriod[]>();

    sheets.ownershipPeriods.forEach((row, idx) => {
      const rowNum = idx + 2;
      const resolvedApt = resolveApt(row.apartmentNumber);
      const aptNum = resolvedApt ? resolvedApt.apartmentNumber : NaN;
      const ownerName = String(row.ownerName || '').trim();
      const normStart = normalizeDate(row.startDate);
      const normEnd = normalizeDate(row.endDate);

      if (isNaN(aptNum) || !validApartmentNumbers.has(aptNum)) {
        errors.push({
          sheet: 'תקופות בעלות',
          rowNumber: rowNum,
          field: 'apartmentNumber',
          message: `דירה לא תקינה: "${row.apartmentNumber ?? ''}". ${IMPORT_APARTMENT_HINT}.`,
          value: row.apartmentNumber,
          isBlocking: true
        });
        return;
      }

      if (!ownerName) {
        errors.push({
          sheet: 'תקופות בעלות',
          rowNumber: rowNum,
          field: 'ownerName',
          message: 'שם בעלים הוא שדה חובה בתקופת בעלות',
          isBlocking: true
        });
        return;
      }

      if (!normStart || !isValidDateStr(normStart)) {
        errors.push({
          sheet: 'תקופות בעלות',
          rowNumber: rowNum,
          field: 'startDate',
          message: `תאריך תחילת בעלות לא תקין: "${row.startDate}" (נדרש YYYY-MM-DD)`,
          value: row.startDate,
          isBlocking: true
        });
        return;
      }

      if (row.endDate && (!normEnd || !isValidDateStr(normEnd))) {
        errors.push({
          sheet: 'תקופות בעלות',
          rowNumber: rowNum,
          field: 'endDate',
          message: `תאריך סיום בעלות לא תקין: "${row.endDate}" (נדרש YYYY-MM-DD או ריק)`,
          value: row.endDate,
          isBlocking: true
        });
        return;
      }
      const early = historyStartIssue('תקופות בעלות', rowNum, [['startDate', 'תאריך תחילת בעלות', normStart], ['endDate', 'תאריך סיום בעלות', normEnd]]);
      if (early) { errors.push(early); return; }

      if (normEnd && normEnd < normStart) {
        errors.push({
          sheet: 'תקופות בעלות',
          rowNumber: rowNum,
          field: 'endDate',
          message: `תאריך סיום בעלות (${normEnd}) קודם לתאריך ההתחלה (${normStart})`,
          isBlocking: true
        });
        return;
      }

      const item: ValidatedOwnershipPeriod = {
        apartmentNumber: aptNum,
        ownerName,
        startDate: normStart,
        endDate: normEnd,
        notes: String(row.notes || '').trim()
      };

      // Check overlapping ownership periods for this apartment
      const existing = aptPeriodsMap.get(aptNum) || [];
      for (const p of existing) {
        if (doPeriodsOverlap(item.startDate, item.endDate, p.startDate, p.endDate)) {
          errors.push({
            sheet: 'תקופות בעלות',
            rowNumber: rowNum,
            field: 'startDate',
            message: `חפיפת תקופות בעלות בדירה ${aptText(aptNum)}: "${ownerName}" (${item.startDate} עד ${item.endDate || 'היום'}) חופף עם "${p.ownerName}" (${p.startDate} עד ${p.endDate || 'היום'})`,
            isBlocking: true
          });
        }
      }

      existing.push(item);
      aptPeriodsMap.set(aptNum, existing);
      validatedData.ownershipPeriods.push(item);
    });
  }

  // 3. Validate Rates History Sheet
  if (sheets.ratesHistory && sheets.ratesHistory.length > 0) {
    const seenMonths = new Map<string, number>();

    sheets.ratesHistory.forEach((row, idx) => {
      const rowNum = idx + 2;
      const monthStr = normalizeMonth(row.effectiveMonth);
      const amountAgorot = parseShekelsToAgorot(row.amountShekels);

      if (!monthStr || !isValidMonthStr(monthStr)) {
        errors.push({
          sheet: 'היסטוריית תעריפים',
          rowNumber: rowNum,
          field: 'effectiveMonth',
          message: `חודש תחולה לא תקין: "${row.effectiveMonth}" (נדרש YYYY-MM החל מ-${HISTORY_START_MONTH})`,
          value: row.effectiveMonth,
          isBlocking: true
        });
        return;
      }
      const early = historyStartIssue('היסטוריית תעריפים', rowNum, [['effectiveMonth', 'חודש תחולה', monthStr]]);
      if (early) { errors.push(early); return; }

      if (amountAgorot === null || amountAgorot <= 0) {
        errors.push({
          sheet: 'היסטוריית תעריפים',
          rowNumber: rowNum,
          field: 'amountShekels',
          message: `סכום תעריף לא תקין: "${row.amountShekels}" (נדרש סכום חיובי בש״ח)`,
          value: row.amountShekels,
          isBlocking: true
        });
        return;
      }

      if (seenMonths.has(monthStr)) {
        const prevAmount = seenMonths.get(monthStr)!;
        if (prevAmount !== amountAgorot) {
          errors.push({
            sheet: 'היסטוריית תעריפים',
            rowNumber: rowNum,
            field: 'effectiveMonth',
            message: `סתירה בעדכון תעריף עבור חודש ${monthStr}: קיימת שורה נוספת עם סכום שונה (₪${(prevAmount / 100).toFixed(2)} לעומת ₪${(amountAgorot / 100).toFixed(2)})`,
            isBlocking: true
          });
        } else {
          warnings.push({
            sheet: 'היסטוריית תעריפים',
            rowNumber: rowNum,
            field: 'effectiveMonth',
            message: `שורה כפולה זהה לתעריף בחודש ${monthStr}`,
            isBlocking: false
          });
        }
        return;
      }

      seenMonths.set(monthStr, amountAgorot);
      validatedData.ratesHistory.push({
        effectiveMonth: monthStr,
        amountAgorot,
        reason: String(row.reason || 'עדכון תעריף').trim()
      });
    });
  }

  // 4. Validate Payments History Sheet & Check Duplicates
  if (sheets.paymentsHistory && sheets.paymentsHistory.length > 0) {
    const paymentSignatures = new Set<string>();

    sheets.paymentsHistory.forEach((row, idx) => {
      const rowNum = idx + 2;
      const resolvedApt = resolveApt(row.apartmentNumber);
      const aptNum = resolvedApt ? resolvedApt.apartmentNumber : NaN;
      const monthStr = normalizeMonth(row.effectiveMonth);
      const amountAgorot = parseShekelsToAgorot(row.amountShekels);
      const normDate = normalizeDate(row.paymentDate) || `${monthStr}-01`;

      if (isNaN(aptNum) || !validApartmentNumbers.has(aptNum)) {
        errors.push({
          sheet: 'היסטוריית תשלומים',
          rowNumber: rowNum,
          field: 'apartmentNumber',
          message: `דירה לא תקינה: "${row.apartmentNumber ?? ''}". ${IMPORT_APARTMENT_HINT}.`,
          value: row.apartmentNumber,
          isBlocking: true
        });
        return;
      }

      if (!monthStr || !isValidMonthStr(monthStr)) {
        errors.push({
          sheet: 'היסטוריית תשלומים',
          rowNumber: rowNum,
          field: 'effectiveMonth',
          message: `חודש תחולה לא תקין: "${row.effectiveMonth}" (נדרש YYYY-MM)`,
          value: row.effectiveMonth,
          isBlocking: true
        });
        return;
      }
      const early = historyStartIssue('היסטוריית תשלומים', rowNum, [['effectiveMonth', 'חודש תחולה', monthStr], ['paymentDate', 'תאריך תשלום', normDate]]);
      if (early) { errors.push(early); return; }

      if (amountAgorot === null || amountAgorot <= 0) {
        errors.push({
          sheet: 'היסטוריית תשלומים',
          rowNumber: rowNum,
          field: 'amountShekels',
          message: `סכום תשלום לא תקין: "${row.amountShekels}" (נדרש סכום חיובי)`,
          value: row.amountShekels,
          isBlocking: true
        });
        return;
      }

      const ref = String(row.reference || '').trim();
      const method = parsePaymentMethod(row.paymentMethod);

      // Duplicate signature
      const sig = `${aptNum}_${monthStr}_${amountAgorot}_${ref || normDate}`;
      if (paymentSignatures.has(sig)) {
        warnings.push({
          sheet: 'היסטוריית תשלומים',
          rowNumber: rowNum,
          field: 'reference',
          message: `זוהה תשלום כפול אפשרי לדירה ${aptText(aptNum)} בחודש ${monthStr} בסך ₪${(amountAgorot / 100).toFixed(2)} (אסמכתא: "${ref || 'ללא'}"). ייובא פעם אחת בלבד.`,
          isBlocking: false
        });
        return;
      }
      paymentSignatures.add(sig);

      if (!ref && method === 'BANK_TRANSFER') {
        warnings.push({
          sheet: 'היסטוריית תשלומים',
          rowNumber: rowNum,
          field: 'reference',
          message: `תשלום בהעברה בנקאית לדירה ${aptText(aptNum)} ללא אסמכתא`,
          isBlocking: false
        });
      }

      validatedData.paymentsHistory.push({
        apartmentNumber: aptNum,
        ownerName: String(row.ownerName || '').trim() || undefined,
        effectiveMonth: monthStr,
        amountAgorot,
        paymentDate: normDate,
        paymentMethod: method,
        reference: ref,
        notes: String(row.notes || '').trim()
      });
    });
  }

  validateSpecialChargesAndSplitOccupancy({ sheets, errors, warnings, validatedData, resolveApt, aptText, validApartmentNumbers, knownSplitApartments });

  const validCounts = {
    ownerAccounts: validatedData.ownerAccounts.length,
    ownershipPeriods: validatedData.ownershipPeriods.length,
    ratesHistory: validatedData.ratesHistory.length,
    paymentsHistory: validatedData.paymentsHistory.length,
    specialCharges: validatedData.specialCharges.length,
    splitOccupancy: validatedData.splitOccupancy.length,
    total:
      validatedData.ownerAccounts.length +
      validatedData.ownershipPeriods.length +
      validatedData.ratesHistory.length +
      validatedData.paymentsHistory.length +
      validatedData.specialCharges.length +
      validatedData.splitOccupancy.length
  };

  return {
    hasBlockingErrors: errors.length > 0,
    errors,
    warnings,
    validCounts,
    validatedData
  };
}
