import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateImportData,
  isValidEmail,
  isValidMonthStr,
  isValidDateStr,
  normalizeDate,
  normalizeMonth,
  parseShekelsToAgorot,
  doPeriodsOverlap,
  RawImportSheets
} from '../src/domain/importValidation';
import { HISTORY_START_DATE, HISTORY_START_MONTH, importDatesBeforeHistoryStart } from '../src/domain/historyStart';
import { createBuildingExcelTemplate } from '../src/domain/excelTemplate';

describe('Stage 3: Excel Data Entry & Import Validation Tests', () => {

  // 1. Required fields validation
  it('1. flags missing required fields as blocking errors', () => {
    const rawData: RawImportSheets = {
      ownerAccounts: [
        { accountName: '', apartmentNumbers: 'א׳-1' } // missing name
      ],
      ownershipPeriods: [
        { apartmentNumber: 'א׳-1', ownerName: '', startDate: '2026-01-01' } // missing owner name
      ],
      specialCharges: [
        { name: '', effectiveMonth: '2026-03', amountShekels: '100' } // missing charge name
      ]
    };

    const report = validateImportData(rawData);
    assert.equal(report.hasBlockingErrors, true);
    assert.ok(report.errors.some((e) => e.sheet === 'חשבונות דיירים ומורשים' && e.field === 'accountName'));
    assert.ok(report.errors.some((e) => e.sheet === 'תקופות בעלות' && e.field === 'ownerName'));
    assert.ok(report.errors.some((e) => e.sheet === 'חיובים מיוחדים' && e.field === 'name'));
  });

  // 2. Date format validation
  it('2. validates date formats (YYYY-MM-DD and YYYY-MM) and rejects invalid dates', () => {
    assert.equal(isValidDateStr('2026-01-15'), true);
    assert.equal(isValidDateStr('2026-02-29'), false); // 2026 is not a leap year
    assert.equal(isValidDateStr('2026-02-31'), false);
    assert.equal(isValidDateStr('invalid-date'), false);

    assert.equal(isValidMonthStr('2026-01'), true);
    assert.equal(isValidMonthStr('2026-13'), false); // month 13 invalid
    assert.equal(isValidMonthStr('2026/01'), false);

    const rawData: RawImportSheets = {
      ratesHistory: [
        { effectiveMonth: '2026-13', amountShekels: '140' } // invalid month
      ],
      ownershipPeriods: [
        { apartmentNumber: 'א׳-1', ownerName: 'ישראלי', startDate: '2026-02-31' } // invalid date
      ]
    };

    const report = validateImportData(rawData);
    assert.equal(report.hasBlockingErrors, true);
    assert.ok(report.errors.some((e) => e.sheet === 'היסטוריית תעריפים' && e.field === 'effectiveMonth'));
    assert.ok(report.errors.some((e) => e.sheet === 'תקופות בעלות' && e.field === 'startDate'));
  });

  // 3. Amount validation (shekels to agorot)
  it('3. validates monetary amounts, converts to agorot and rejects negative or zero amounts', () => {
    assert.equal(parseShekelsToAgorot('140.00'), 14000);
    assert.equal(parseShekelsToAgorot('140.50'), 14050);
    assert.equal(parseShekelsToAgorot(250), 25000);
    assert.equal(parseShekelsToAgorot('abc'), null);

    const rawData: RawImportSheets = {
      ratesHistory: [
        { effectiveMonth: '2026-01', amountShekels: '-50' } // negative
      ],
      paymentsHistory: [
        { apartmentNumber: 'א׳-1', effectiveMonth: '2026-01', amountShekels: '0' } // zero
      ]
    };

    const report = validateImportData(rawData);
    assert.equal(report.hasBlockingErrors, true);
    assert.ok(report.errors.some((e) => e.sheet === 'היסטוריית תעריפים' && e.field === 'amountShekels'));
    assert.ok(report.errors.some((e) => e.sheet === 'היסטוריית תשלומים' && e.field === 'amountShekels'));
  });

  // 4. Apartment existence: labels per entrance (SPEC A3)
  it('4. accepts apartment labels (entrance + number) and rejects unknown ones and bare numbers', () => {
    const rawData: RawImportSheets = {
      ownerAccounts: [
        { accountName: 'בעלים תקף', apartmentNumbers: 'ג׳-9' },
        { accountName: 'בעלים שגוי', apartmentNumbers: 'ג׳-10, 7' }
      ],
      paymentsHistory: [
        { apartmentNumber: '0', effectiveMonth: '2026-01', amountShekels: '140' }
      ]
    };

    const report = validateImportData(rawData);
    assert.equal(report.hasBlockingErrors, true);
    assert.ok(report.errors.some((e) => e.sheet === 'חשבונות דיירים ומורשים' && e.message.includes('הדירה "ג׳-10" לא נמצאה') && report.errors.some((x) => x.message.includes('הדירה "7" לא נמצאה'))));
    assert.ok(report.errors.some((e) => e.sheet === 'היסטוריית תשלומים' && e.message.includes('דירה לא תקינה')));
  });

  // 5. Overlapping ownership periods detection
  it('5. flags overlapping ownership periods on the same apartment as blocking errors', () => {
    assert.equal(doPeriodsOverlap('2020-01-01', '2023-12-31', '2023-06-01', '2025-12-31'), true);
    assert.equal(doPeriodsOverlap('2020-01-01', '2023-12-31', '2024-01-01', null), false);

    const rawData: RawImportSheets = {
      ownershipPeriods: [
        { apartmentNumber: 'א׳-5', ownerName: 'בעלים א', startDate: '2026-01-01', endDate: '2026-09-30' },
        { apartmentNumber: 'א׳-5', ownerName: 'בעלים ב', startDate: '2026-06-01', endDate: null } // overlaps with בעלים א from June to September 2026
      ]
    };

    const report = validateImportData(rawData);
    assert.equal(report.hasBlockingErrors, true);
    assert.ok(report.errors.some((e) => e.sheet === 'תקופות בעלות' && e.message.includes('חפיפת תקופות בעלות')));
  });

  // 6. Non-overlapping consecutive ownership periods pass
  it('6. allows consecutive non-overlapping ownership periods without errors', () => {
    const rawData: RawImportSheets = {
      ownershipPeriods: [
        { apartmentNumber: 'א׳-5', ownerName: 'בעלים א', startDate: '2026-01-01', endDate: '2026-05-31' },
        { apartmentNumber: 'א׳-5', ownerName: 'בעלים ב', startDate: '2026-06-01', endDate: null }
      ]
    };

    const report = validateImportData(rawData);
    assert.equal(report.hasBlockingErrors, false);
    assert.equal(report.validCounts.ownershipPeriods, 2);
  });

  // 7. Duplicate payments detection & warning
  it('7. detects duplicate payment rows and imports only one instance while warning the admin', () => {
    const rawData: RawImportSheets = {
      paymentsHistory: [
        {
          apartmentNumber: 'א׳-3',
          effectiveMonth: '2026-01',
          amountShekels: '140',
          paymentDate: '2026-01-05',
          reference: 'TX-100',
          paymentMethod: 'העברה בנקאית'
        },
        {
          apartmentNumber: 'א׳-3',
          effectiveMonth: '2026-01',
          amountShekels: '140',
          paymentDate: '2026-01-05',
          reference: 'TX-100', // exact duplicate
          paymentMethod: 'העברה בנקאית'
        }
      ]
    };

    const report = validateImportData(rawData);
    assert.equal(report.hasBlockingErrors, false);
    assert.equal(report.warnings.length, 1);
    assert.ok(report.warnings[0].message.includes('זוהה תשלום כפול'));
    assert.equal(report.validCounts.paymentsHistory, 1); // deduplicated
  });

  // 8. Rates history conflicting duplicates detection
  it('8. detects conflicting rates for the same month as blocking error, identical rates as warning', () => {
    const rawDataConflict: RawImportSheets = {
      ratesHistory: [
        { effectiveMonth: '2026-01', amountShekels: '140' },
        { effectiveMonth: '2026-01', amountShekels: '160' } // conflicting rate for same month
      ]
    };

    const reportConflict = validateImportData(rawDataConflict);
    assert.equal(reportConflict.hasBlockingErrors, true);
    assert.ok(reportConflict.errors.some((e) => e.sheet === 'היסטוריית תעריפים' && e.message.includes('סתירה בעדכון תעריף')));

    const rawDataIdentical: RawImportSheets = {
      ratesHistory: [
        { effectiveMonth: '2026-01', amountShekels: '140' },
        { effectiveMonth: '2026-01', amountShekels: '140' } // identical rate
      ]
    };
    const reportIdentical = validateImportData(rawDataIdentical);
    assert.equal(reportIdentical.hasBlockingErrors, false);
    assert.equal(reportIdentical.warnings.length, 1);
  });

  // 9. Split occupancy validation
  it('9. validates split occupancy status and ensures start date precedes end date', () => {
    const rawData: RawImportSheets = {
      splitOccupancy: [
        {
          apartmentNumber: 'ב׳-a3',
          unitId: 'unit-1',
          status: 'מאוכלסת',
          startDate: '2026-05-15',
          endDate: '2026-02-01' // invalid: end before start
        }
      ]
    };

    const report = validateImportData(rawData);
    assert.equal(report.hasBlockingErrors, true);
    assert.ok(report.errors.some((e) => e.sheet === 'דירות מפוצלות ותפוסת יחידות' && e.field === 'endDate'));
  });

  // 10. Valid email format check
  it('10. verifies authorized users email format and warns if account has no emails', () => {
    assert.equal(isValidEmail('user@example.com'), true);
    assert.equal(isValidEmail('invalid-email'), false);

    const rawData: RawImportSheets = {
      ownerAccounts: [
        {
          accountName: 'דוד לוי',
          apartmentNumbers: 'א׳-2',
          authEmail1: 'invalid-email-address'
        }
      ]
    };

    const report = validateImportData(rawData);
    assert.equal(report.hasBlockingErrors, true);
    assert.ok(report.errors.some((e) => e.sheet === 'חשבונות דיירים ומורשים' && e.field === 'authEmail1'));
  });

  // 11. Pre-filled Excel template generation verification
  it('11. creates valid ExcelJS template with 8 sheets, RTL views, and 21 apartments', async () => {
    const wb = await createBuildingExcelTemplate();
    assert.ok(wb);
    assert.equal(wb.worksheets.length, 8);

    const sheetNames = wb.worksheets.map((w) => w.name);
    assert.deepEqual(sheetNames, [
      'הוראות שימוש',
      'דירות ומבנה',
      'חשבונות דיירים ומורשים',
      'תקופות בעלות',
      'היסטוריית תעריפים',
      'היסטוריית תשלומים',
      'חיובים מיוחדים',
      'דירות מפוצלות ותפוסת יחידות'
    ]);

    // Check RTL view on all worksheets
    for (const ws of wb.worksheets) {
      assert.ok(ws.views && ws.views[0]?.rightToLeft === true, `Sheet ${ws.name} must have rightToLeft view enabled`);
    }

    // Check pre-filled apartments in 'דירות ומבנה'
    const buildingWs = wb.getWorksheet('דירות ומבנה')!;
    // 1 header row + 21 apartment rows = 22 rows
    assert.equal(buildingWs.rowCount, 22);

    // Verify apartment 9 and 20 are marked as split
    const apt9Row = buildingWs.getRow(10); // row 10 is internal apartment 9 = ב׳-3
    assert.equal(apt9Row.getCell(1).value, 'ב׳-3');
    assert.equal(apt9Row.getCell(5).value, 'כן');
    assert.equal(apt9Row.getCell(6).value, 'ב׳-a3, ב׳-b3');

    const apt20Row = buildingWs.getRow(21); // row 21 is internal apartment 20 = ג׳-8
    assert.equal(apt20Row.getCell(1).value, 'ג׳-8');
    assert.equal(apt20Row.getCell(5).value, 'כן');
  });

  // 12. Full valid dataset passes validation completely
  it('12. full valid multi-sheet dataset passes validation with 0 errors', () => {
    const fullValidData: RawImportSheets = {
      ownerAccounts: [
        {
          accountName: 'ישראל ישראלי',
          apartmentNumbers: 'א׳-1',
          authEmail1: 'israel@example.com',
          authFullName1: 'ישראל ישראלי',
          preferredChannel: 'whatsapp',
          kosherPhone: 'לא',
          standingOrderActive: 'כן',
          standingOrderAmountShekels: '140',
          standingOrderDay: '1'
        },
        {
          accountName: 'משפחת כהן',
          apartmentNumbers: 'ב׳-3, ג׳-8',
          authEmail1: 'cohen@example.com',
          preferredChannel: 'email'
        }
      ],
      ownershipPeriods: [
        { apartmentNumber: 'א׳-1', ownerName: 'ישראל ישראלי', startDate: '2026-01-01', endDate: '' },
        { apartmentNumber: 'ב׳-3', ownerName: 'משפחת כהן', startDate: '2026-01-01', endDate: '' },
        { apartmentNumber: 'ג׳-8', ownerName: 'משפחת כהן', startDate: '2026-01-01', endDate: '' }
      ],
      ratesHistory: [
        { effectiveMonth: '2026-01', amountShekels: '140', reason: 'תעריף היסטורי' },
        { effectiveMonth: '2026-07', amountShekels: '150', reason: 'תעריף נוכחי' }
      ],
      paymentsHistory: [
        {
          apartmentNumber: 'א׳-1',
          effectiveMonth: '2026-01',
          amountShekels: '140',
          paymentDate: '2026-01-02',
          paymentMethod: 'העברה בנקאית',
          reference: 'REF-001'
        }
      ],
      specialCharges: [
        {
          name: 'שיפוץ מעלית',
          effectiveMonth: '2026-06',
          amountShekels: '200',
          reason: 'תיקון מנוע'
        }
      ],
      splitOccupancy: [
        {
          apartmentNumber: 'ב׳-a3',
          unitId: 'unit-1',
          status: 'מאוכלסת',
          startDate: '2026-01-01'
        },
        {
          apartmentNumber: 'ב׳-b3',
          unitId: 'unit-2',
          status: 'מאוכלסת',
          startDate: '2026-01-01'
        }
      ]
    };

    const report = validateImportData(fullValidData);
    assert.equal(report.hasBlockingErrors, false);
    assert.equal(report.errors.length, 0);
    assert.equal(report.validCounts.ownerAccounts, 2);
    assert.equal(report.validCounts.ownershipPeriods, 3);
    assert.equal(report.validCounts.ratesHistory, 2);
    assert.equal(report.validCounts.paymentsHistory, 1);
    assert.equal(report.validCounts.specialCharges, 1);
    assert.equal(report.validCounts.splitOccupancy, 2);
  });

  it('13. rejects every date and month before the history start (SPEC A3) with a Hebrew error', () => {
    assert.equal(HISTORY_START_MONTH, '2026-01');
    const report = validateImportData({
      ownershipPeriods: [
        { apartmentNumber: 'א׳-1', ownerName: 'מוקדם', startDate: '2021-12-31' },
        { apartmentNumber: 'א׳-2', ownerName: 'סיום מוקדם', startDate: HISTORY_START_DATE, endDate: '2021-06-30' }
      ],
      ratesHistory: [{ effectiveMonth: '2020-01', amountShekels: '140' }],
      paymentsHistory: [
        { apartmentNumber: 'א׳-3', effectiveMonth: '2021-12', amountShekels: '140' },
        { apartmentNumber: 'א׳-4', effectiveMonth: HISTORY_START_MONTH, amountShekels: '140', paymentDate: '2021-12-30' }
      ],
      specialCharges: [{ name: 'שיפוץ', effectiveMonth: '2021-05', amountShekels: '100' }],
      splitOccupancy: [{ apartmentNumber: 'ב׳-a3', unitId: 'unit-1', status: 'מאוכלס', startDate: '2020-01-01' }]
    } as RawImportSheets);
    const early = report.errors.filter((e) => /קודם לתחילת היסטוריית המערכת \(ינואר 2026\)/.test(e.message));
    assert.deepEqual(
      early.map((e) => `${e.sheet}|${e.field}`).sort(),
      [
        'דירות מפוצלות ותפוסת יחידות|startDate',
        'היסטוריית תעריפים|effectiveMonth',
        'היסטוריית תשלומים|effectiveMonth',
        'היסטוריית תשלומים|paymentDate',
        'חיובים מיוחדים|effectiveMonth',
        'תקופות בעלות|endDate',
        'תקופות בעלות|startDate'
      ].sort()
    );
    assert.ok(early.every((e) => e.isBlocking && /ניתן לייבא נתונים מ-2026-01 ואילך/.test(e.message)));
    assert.equal(report.validCounts.ratesHistory, 0);
    assert.equal(report.validCounts.paymentsHistory, 0);
  });

  it('14. accepts data from the history start month onward', () => {
    const report = validateImportData({
      ratesHistory: [{ effectiveMonth: HISTORY_START_MONTH, amountShekels: '140' }],
      ownershipPeriods: [{ apartmentNumber: 'א׳-1', ownerName: 'מההתחלה', startDate: HISTORY_START_DATE }]
    } as RawImportSheets);
    assert.equal(report.errors.filter((e) => /היסטוריית המערכת/.test(e.message)).length, 0);
    assert.equal(report.validCounts.ratesHistory, 1);
  });

  it('15. the server-side check lists every value before the history start', () => {
    const msgs = importDatesBeforeHistoryStart({
      ratesHistory: [{ effectiveMonth: '2021-12' }, { effectiveMonth: HISTORY_START_MONTH }],
      paymentsHistory: [{ apartmentNumber: 4, effectiveMonth: HISTORY_START_MONTH, paymentDate: '2021-12-31' }],
      ownershipPeriods: [{ apartmentNumber: 1, startDate: HISTORY_START_DATE, endDate: null }]
    });
    assert.equal(msgs.length, 2);
    assert.match(msgs[0], /תעריף: חודש תחולה "2021-12" קודם לתחילת היסטוריית המערכת/);
  });
});
