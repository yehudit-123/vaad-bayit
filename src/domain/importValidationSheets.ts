/**
 * Sheets 5 and 6 of the Excel import (special charges, split occupancy), split from
 * validateImportData (src/domain/importValidation.ts) for size: same checks, same order.
 */
import type { ValidationIssue, ValidationReport, RawImportSheets } from './importValidationTypes';
import { isValidDateStr, isValidMonthStr, normalizeDate, normalizeMonth, parseOccupancyStatus, parseShekelsToAgorot } from './importParsers';
import { beforeHistoryStartMessage, isBeforeHistoryStart } from './historyStart';

export interface ImportValidationContext {
  sheets: RawImportSheets;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  validatedData: ValidationReport['validatedData'];
  resolveApt: (raw: unknown) => any;
  aptText: (n: number) => string;
  validApartmentNumbers: Set<number>;
  knownSplitApartments: Set<number>;
}

/** The same check as in importValidation.ts: the first value earlier than the history start. */
export function historyStartIssue(sheet: string, rowNumber: number, values: Array<[string, string, string | null | undefined]>): ValidationIssue | null {
  const hit = values.find(([, , v]) => v && isBeforeHistoryStart(v));
  return hit ? { sheet, rowNumber, field: hit[0], message: beforeHistoryStartMessage(hit[1], hit[2]!), value: hit[2], isBlocking: true } : null;
}

export function validateSpecialChargesAndSplitOccupancy(ctx: ImportValidationContext): void {
  const { sheets, errors, warnings, validatedData, resolveApt, aptText, validApartmentNumbers, knownSplitApartments } = ctx;
  // 5. Validate Special Charges Sheet
  if (sheets.specialCharges && sheets.specialCharges.length > 0) {
    const specialChargeSignatures = new Set<string>();

    sheets.specialCharges.forEach((row, idx) => {
      const rowNum = idx + 2;
      const name = String(row.name || '').trim();
      const monthStr = normalizeMonth(row.effectiveMonth);
      const amountAgorot = parseShekelsToAgorot(row.amountShekels);

      if (!name) {
        errors.push({
          sheet: 'חיובים מיוחדים',
          rowNumber: rowNum,
          field: 'name',
          message: 'שם חיוב מיוחד הוא שדה חובה',
          isBlocking: true
        });
        return;
      }

      if (!monthStr || !isValidMonthStr(monthStr)) {
        errors.push({
          sheet: 'חיובים מיוחדים',
          rowNumber: rowNum,
          field: 'effectiveMonth',
          message: `חודש תחולה לא תקין: "${row.effectiveMonth}" (נדרש YYYY-MM)`,
          isBlocking: true
        });
        return;
      }
      const early = historyStartIssue('חיובים מיוחדים', rowNum, [['effectiveMonth', 'חודש תחולה', monthStr]]);
      if (early) { errors.push(early); return; }

      if (amountAgorot === null || amountAgorot <= 0) {
        errors.push({
          sheet: 'חיובים מיוחדים',
          rowNumber: rowNum,
          field: 'amountShekels',
          message: `סכום חיוב מיוחד לא תקין: "${row.amountShekels}"`,
          isBlocking: true
        });
        return;
      }

      const sig = `${name}_${monthStr}`;
      if (specialChargeSignatures.has(sig)) {
        warnings.push({
          sheet: 'חיובים מיוחדים',
          rowNumber: rowNum,
          field: 'name',
          message: `חיוב מיוחד כפול "${name}" בחודש ${monthStr}`,
          isBlocking: false
        });
        return;
      }
      specialChargeSignatures.add(sig);

      let targetApts: number[] | undefined = undefined;
      const rawTarget = String(row.targetApartments || '').trim();
      if (rawTarget) {
        targetApts = rawTarget
          .split(/[,;|\s]+/)
          .map((s) => parseInt(s.trim(), 10))
          .filter((n) => !isNaN(n) && validApartmentNumbers.has(n));
      }

      validatedData.specialCharges.push({
        name,
        effectiveMonth: monthStr,
        amountAgorotPerApartment: amountAgorot,
        reason: String(row.reason || 'חיוב מיוחד').trim(),
        targetApartments: targetApts
      });
    });
  }

  // 6. Validate Split Occupancy Sheet
  if (sheets.splitOccupancy && sheets.splitOccupancy.length > 0) {
    sheets.splitOccupancy.forEach((row, idx) => {
      const rowNum = idx + 2;
      const resolvedApt = resolveApt(row.apartmentNumber);
      const aptNum = resolvedApt ? resolvedApt.apartmentNumber : NaN;
      const normStart = normalizeDate(row.startDate);
      const normEnd = normalizeDate(row.endDate);

      if (isNaN(aptNum) || !validApartmentNumbers.has(aptNum)) {
        errors.push({
          sheet: 'דירות מפוצלות ותפוסת יחידות',
          rowNumber: rowNum,
          field: 'apartmentNumber',
          message: `יחידה לא תקינה: "${row.apartmentNumber ?? ''}". יש לכתוב כניסה, מספר ואות יחידה, למשל ב׳-a3.`,
          isBlocking: true
        });
        return;
      }

      if (!knownSplitApartments.has(aptNum)) {
        warnings.push({
          sheet: 'דירות מפוצלות ותפוסת יחידות',
          rowNumber: rowNum,
          field: 'apartmentNumber',
          message: `דירה ${aptText(aptNum)} מוגדרת ברשומת תפוסה מפוצלת אך אינה מפוצלת במבנה (המפוצלות: ב׳-3, ב׳-5, ג׳-2, ג׳-8). הדירה תסומן כמפוצלת.`,
          isBlocking: false
        });
      }

      if (!normStart || !isValidDateStr(normStart)) {
        errors.push({
          sheet: 'דירות מפוצלות ותפוסת יחידות',
          rowNumber: rowNum,
          field: 'startDate',
          message: `תאריך תחילת תפוסה לא תקין: "${row.startDate}" (נדרש YYYY-MM-DD)`,
          isBlocking: true
        });
        return;
      }
      const early = historyStartIssue('דירות מפוצלות ותפוסת יחידות', rowNum, [['startDate', 'תאריך תחילת תפוסה', normStart], ['endDate', 'תאריך סיום תפוסה', normEnd]]);
      if (early) { errors.push(early); return; }

      if (normEnd && normEnd < normStart) {
        errors.push({
          sheet: 'דירות מפוצלות ותפוסת יחידות',
          rowNumber: rowNum,
          field: 'endDate',
          message: `תאריך סיום תפוסה (${normEnd}) קודם לתאריך ההתחלה (${normStart})`,
          isBlocking: true
        });
        return;
      }

      // The unit comes from the label's letter ("ב׳-a3"); older files: the unit id column.
      const unitId = resolvedApt?.unitLetter
        ? (resolvedApt.unitLetter === 'b' ? 'unit-2' : 'unit-1')
        : String(row.unitId || 'unit-1').trim();
      const unitName = resolvedApt?.unitLetter ? resolvedApt.label : `${aptText(aptNum)}${unitId === 'unit-2' ? 'b' : 'a'}`;
      const status = parseOccupancyStatus(row.status);

      validatedData.splitOccupancy.push({
        apartmentNumber: aptNum,
        unitId,
        unitName,
        status,
        startDate: normStart,
        endDate: normEnd,
        notes: String(row.notes || '').trim()
      });
    });
  }
}
