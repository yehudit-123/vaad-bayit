import ExcelJS from 'exceljs';
import { RawImportSheets } from './importValidation';
import { HISTORY_START_DATE, HISTORY_START_LABEL, HISTORY_START_MONTH, HISTORY_START_YEAR } from './historyStart';
import type { Apartment } from '../types';
import { apartmentLabel, entranceLabel, resolveEntrance, resolveEntranceNumber, sortApartments, unitsLabel } from './apartmentLabel';
import { originalLayoutApartments } from './importApartments';
import { argb, brand, sand } from '../theme/palette';
import { PHONE_TYPE_HEADER, PHONE_TYPE_LIST_VALIDATION } from './importOwnerPhones';

/** Apartment columns hold labels: "א׳-1"; units of split apartments: "ב׳-a3" (SPEC A6). */
export const APT_HEADER = 'דירה (למשל א׳-1)*';
export const OWNER_APTS_HEADER = 'דירות (למשל ב׳-3, ג׳-8)*';
export const UNIT_HEADER = 'יחידה (למשל ב׳-a3)*';

type TemplateApartment = Pick<Apartment, 'apartmentNumber' | 'entrance' | 'floor' | 'isSplit' | 'units'> & { entranceNumber?: number };

/** The live apartments when given, else the original layout (floors as in the building). */
function templateApartmentList(apartments?: Apartment[] | null): TemplateApartment[] {
  if (apartments && apartments.length) return sortApartments(apartments);
  return originalLayoutApartments().map((a) => ({
    apartmentNumber: a.apartmentNumber,
    entrance: resolveEntrance(a),
    entranceNumber: a.entranceNumber ?? undefined,
    floor: Math.ceil(Number(a.entranceNumber) / (resolveEntrance(a) === 'ג' ? 3 : 2)),
    isSplit: Boolean(a.isSplit),
    units: undefined
  }));
}

/**
 * Creates the official ExcelJS template workbook pre-filled with the real building structure (21 apartments, 25 units).
 */
export async function createBuildingExcelTemplate(apartments?: Apartment[] | null): Promise<ExcelJS.Workbook> {
  const templateApartments = templateApartmentList(apartments);
  const sample = (n: number, unit?: 'a' | 'b') => {
    const apt = templateApartments.find((a) => a.apartmentNumber === n);
    return apt ? apartmentLabel(apt, unit) : apartmentLabel({ apartmentNumber: n }, unit);
  };
  const splitList = templateApartments.filter((a) => a.isSplit).map((a) => apartmentLabel(a)).join(', ');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ועד הבית הדיגיטלי';
  wb.created = new Date();

  // Helper for styling headers
  const applyHeaderStyle = (row: ExcelJS.Row, bgArgb = argb(brand['700'])) => {
    row.height = 30;
    row.eachCell((cell) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: bgArgb }
      };
      cell.font = {
        name: 'Segoe UI',
        size: 11,
        bold: true,
        color: { argb: 'FFFFFFFF' }
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: 'center',
        wrapText: true
      };
      cell.border = {
        top: { style: 'thin', color: { argb: argb(sand['300']) } },
        bottom: { style: 'medium', color: { argb: argb(sand['400']) } },
        left: { style: 'thin', color: { argb: argb(sand['300']) } },
        right: { style: 'thin', color: { argb: argb(sand['300']) } }
      };
    });
  };

  // Helper for regular data cells
  const applyDataRowStyle = (row: ExcelJS.Row) => {
    row.height = 22;
    row.eachCell((cell) => {
      cell.font = { name: 'Segoe UI', size: 10 };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = {
        top: { style: 'thin', color: { argb: argb(sand['200']) } },
        bottom: { style: 'thin', color: { argb: argb(sand['200']) } },
        left: { style: 'thin', color: { argb: argb(sand['200']) } },
        right: { style: 'thin', color: { argb: argb(sand['200']) } }
      };
    });
  };

  // -------------------------------------------------------------
  // Sheet 1: הוראות שימוש (Instructions)
  // -------------------------------------------------------------
  const wsInstructions = wb.addWorksheet('הוראות שימוש');
  wsInstructions.views = [{ rightToLeft: true }];

  wsInstructions.columns = [
    { header: 'נושא', key: 'topic', width: 25 },
    { header: 'הנחיות ומבנה נדרש', key: 'instructions', width: 85 }
  ];
  applyHeaderStyle(wsInstructions.getRow(1), argb(brand['900']));

  const instructionsData = [
    {
      topic: 'מבנה הבניין וההיסטוריה',
      instructions: 'מערכת ניהול הבניין מכילה בדיוק 21 דירות ו-25 יחידות דיור (כניסות א׳, ב׳, ג׳). היסטוריית המערכת מתחילה ב' + HISTORY_START_LABEL + ' (' + HISTORY_START_MONTH + '). לא ניתן לייבא נתונים מתאריך מוקדם יותר.'
    },
    {
      topic: 'פורמט תאריכים',
      instructions: 'תאריכים מלאים יש להזין בפורמט: YYYY-MM-DD (למשל: ' + HISTORY_START_DATE + '). חודשים יש להזין בפורמט: YYYY-MM (למשל: 2026-03).'
    },
    {
      topic: 'סכומי כסף',
      instructions: 'כל הסכומים בגיליונות מוזנים בשקלים חדשים (₪), למשל 140.00. המערכת ממירה אותם אוטומטית לאגורות שלמות.'
    },
    {
      topic: 'חשבונות דיירים ומורשים',
      instructions: 'בעל חשבון יכול להחזיק במספר דירות (למשל "ב׳-3, ג׳-8"). יש להזין כתובת דוא״ל תקינה למורשים כדי שיוכלו להתחבר לפורטל הדיירים.'
    },
    {
      topic: 'טלפון וסוג טלפון',
      instructions: 'כל הודעה נשלחת במייל, ובנוסף לטלפון הראשון ברשימה: "סמארטפון" מקבל וואטסאפ (חובה מספר נייד 05X-XXXXXXX); "טלפון כשר או קווי" מקבל הודעה קולית (נייד או קווי, למשל 03-0000001). מספר שאינו מספר ישראלי תקין, או מספר קווי עם "סמארטפון", יעצרו את הייבוא. בעלים בלי מייל יקבלו הודעות בטלפון בלבד.'
    },
    {
      topic: 'תקופות בעלות',
      instructions: 'חובה להגדיר לכל דירה את בעליה מתחילת ההיסטוריה (' + HISTORY_START_DATE + '). אין ליצור חפיפה בין תקופות בעלות של אותה דירה.'
    },
    {
      topic: 'מספור דירות',
      instructions: 'הדירות ממוספרות לפי כניסה: כותבים כניסה ומספר, למשל א׳-1 (אפשר גם א1 או א 1). יחידה של דירה מפוצלת: ב׳-a3 או ב׳-b3. רשימת הדירות המלאה בגיליון "דירות ומבנה".'
    },
    {
      topic: 'דירות מפוצלות ותפוסה',
      instructions: 'בבניין ישנן 4 דירות מפוצלות: ' + splitList + '. שתי יחידות מאוכלסות = מכפיל x2; יחידה ריקה = מכפיל x1; חודש מעבר = x1.5 או x2.'
    },
    {
      topic: 'ייבוא בטוח והרצה חוזרת',
      instructions: 'ניתן להעלות את הקובץ שוב ושוב בבטחה. המערכת מזהה כפילויות ומבטיחה אידמפוטנטיות ללא רישום תשלומים כפולים.'
    }
  ];

  instructionsData.forEach((item) => {
    const row = wsInstructions.addRow(item);
    row.height = 34;
    row.getCell(1).font = { bold: true, name: 'Segoe UI', size: 10 };
    row.getCell(1).alignment = { vertical: 'middle', horizontal: 'right' };
    row.getCell(2).alignment = { vertical: 'middle', horizontal: 'right', wrapText: true };
  });

  // -------------------------------------------------------------
  // Sheet 2: דירות ומבנה (Building Structure - Reference)
  // -------------------------------------------------------------
  const wsBuilding = wb.addWorksheet('דירות ומבנה');
  wsBuilding.views = [{ rightToLeft: true }];

  wsBuilding.columns = [
    { header: 'דירה', key: 'label', width: 14 },
    { header: 'כניסה', key: 'entrance', width: 12 },
    { header: 'מספר בכניסה', key: 'entranceNumber', width: 14 },
    { header: 'קומה', key: 'floor', width: 12 },
    { header: 'דירה מפוצלת?', key: 'isSplit', width: 16 },
    { header: 'יחידות', key: 'units', width: 24 },
    { header: 'הערות מבנה', key: 'notes', width: 35 }
  ];
  applyHeaderStyle(wsBuilding.getRow(1));

  // The building's apartments, by entrance then number (labels from src/domain/apartmentLabel.ts)
  const apartmentsData = templateApartments.map((apt) => ({
    label: apartmentLabel(apt),
    entrance: entranceLabel(resolveEntrance(apt)),
    entranceNumber: resolveEntranceNumber(apt),
    floor: apt.floor,
    isSplit: apt.isSplit ? 'כן' : 'לא',
    units: apt.isSplit ? unitsLabel(apt) : apartmentLabel(apt),
    notes: apt.isSplit ? `מפוצלת לשתי יחידות (קומה ${apt.floor})` : 'דירה רגילה'
  }));

  apartmentsData.forEach((apt) => {
    const row = wsBuilding.addRow(apt);
    applyDataRowStyle(row);
  });

  // -------------------------------------------------------------
  // Sheet 3: חשבונות דיירים ומורשים (Owner Accounts)
  // -------------------------------------------------------------
  const wsOwners = wb.addWorksheet('חשבונות דיירים ומורשים');
  wsOwners.views = [{ rightToLeft: true }];

  wsOwners.columns = [
    { header: 'שם חשבון / בעלים*', key: 'accountName', width: 22 },
    { header: OWNER_APTS_HEADER, key: 'apartmentNumbers', width: 30 },
    { header: 'דוא״ל מורשה 1', key: 'authEmail1', width: 26 },
    { header: 'שם מלא מורשה 1', key: 'authFullName1', width: 20 },
    { header: 'קרבה 1', key: 'authRelationship1', width: 14 },
    { header: 'דוא״ל מורשה 2', key: 'authEmail2', width: 26 },
    { header: 'שם מלא מורשה 2', key: 'authFullName2', width: 20 },
    { header: 'קרבה 2', key: 'authRelationship2', width: 14 },
    { header: 'טלפונים (מופרדים בפסיק)', key: 'phones', width: 24 },
    { header: PHONE_TYPE_HEADER, key: 'phoneType', width: 30 },
    { header: 'הוראת קבע פעילה? (כן / לא)', key: 'standingOrderActive', width: 22 },
    { header: 'סכום הו״ק (₪)', key: 'standingOrderAmountShekels', width: 16 },
    { header: 'יום בחודש להו״ק', key: 'standingOrderDay', width: 16 }
  ];
  applyHeaderStyle(wsOwners.getRow(1));
  // Phone type: a drop-down list in every data row.
  const phoneTypeCol = wsOwners.getColumn('phoneType').letter;
  for (let r = 2; r <= 200; r++) wsOwners.getCell(`${phoneTypeCol}${r}`).dataValidation = { ...PHONE_TYPE_LIST_VALIDATION };

  // Sample seed rows
  const sampleOwners = [
    {
      accountName: 'משפחת ישראלי',
      apartmentNumbers: sample(1),
      authEmail1: 'israel@example.com',
      authFullName1: 'ישראל ישראלי',
      authRelationship1: 'בעלים',
      authEmail2: 'sara@example.com',
      authFullName2: 'שרה ישראלי',
      authRelationship2: 'בת זוג',
      phones: '050-0000001, 052-0000002',
      phoneType: 'סמארטפון',
      standingOrderActive: 'כן',
      standingOrderAmountShekels: 140,
      standingOrderDay: 1
    },
    {
      accountName: 'משפחת כהן',
      apartmentNumbers: `${sample(9)}, ${sample(20)}`,
      authEmail1: 'cohen@example.com',
      authFullName1: 'אברהם כהן',
      authRelationship1: 'בעלים',
      authEmail2: '',
      authFullName2: '',
      authRelationship2: '',
      phones: '03-0000001',
      phoneType: 'טלפון כשר או קווי',
      standingOrderActive: 'לא',
      standingOrderAmountShekels: '',
      standingOrderDay: ''
    }
  ];

  sampleOwners.forEach((o) => {
    const row = wsOwners.addRow(o);
    applyDataRowStyle(row);
  });

  // -------------------------------------------------------------
  // Sheet 4: תקופות בעלות (Ownership Periods)
  // -------------------------------------------------------------
  const wsOwnership = wb.addWorksheet('תקופות בעלות');
  wsOwnership.views = [{ rightToLeft: true }];

  wsOwnership.columns = [
    { header: APT_HEADER, key: 'apartmentNumber', width: 22 },
    { header: 'שם חשבון בעלים*', key: 'ownerName', width: 25 },
    { header: 'תאריך תחילת בעלות (YYYY-MM-DD)*', key: 'startDate', width: 30 },
    { header: 'תאריך סיום בעלות (YYYY-MM-DD או ריק)', key: 'endDate', width: 32 },
    { header: 'הערות מעבר', key: 'notes', width: 35 }
  ];
  applyHeaderStyle(wsOwnership.getRow(1));

  const sampleOwnership = [
    {
      apartmentNumber: sample(1),
      ownerName: 'משפחת ישראלי',
      startDate: HISTORY_START_DATE,
      endDate: '',
      notes: 'בעלים מקוריים'
    },
    {
      apartmentNumber: sample(9),
      ownerName: 'משפחת כהן',
      startDate: HISTORY_START_DATE,
      endDate: '',
      notes: `בעלים של דירה ${sample(9)} ודירה ${sample(20)}`
    },
    {
      apartmentNumber: sample(20),
      ownerName: 'משפחת כהן',
      startDate: HISTORY_START_DATE,
      endDate: '',
      notes: `בעלים של דירה ${sample(9)} ודירה ${sample(20)}`
    }
  ];

  sampleOwnership.forEach((p) => {
    const row = wsOwnership.addRow(p);
    applyDataRowStyle(row);
  });

  // -------------------------------------------------------------
  // Sheet 5: היסטוריית תעריפים (Rates History)
  // -------------------------------------------------------------
  const wsRates = wb.addWorksheet('היסטוריית תעריפים');
  wsRates.views = [{ rightToLeft: true }];

  wsRates.columns = [
    { header: 'חודש תחולה (YYYY-MM)*', key: 'effectiveMonth', width: 24 },
    { header: 'תעריף חודשי בש״ח*', key: 'amountShekels', width: 22 },
    { header: 'סיבת עדכון / תיאור', key: 'reason', width: 35 }
  ];
  applyHeaderStyle(wsRates.getRow(1));

  const sampleRates = [
    { effectiveMonth: HISTORY_START_MONTH, amountShekels: 140, reason: 'תעריף בסיס היסטורי' },
    { effectiveMonth: '2026-01', amountShekels: 140, reason: 'תעריף שנתי נוכחי' }
  ];

  sampleRates.forEach((r) => {
    const row = wsRates.addRow(r);
    applyDataRowStyle(row);
  });

  // -------------------------------------------------------------
  // Sheet 6: היסטוריית תשלומים (Payments History)
  // -------------------------------------------------------------
  const wsPayments = wb.addWorksheet('היסטוריית תשלומים');
  wsPayments.views = [{ rightToLeft: true }];

  wsPayments.columns = [
    { header: APT_HEADER, key: 'apartmentNumber', width: 22 },
    { header: 'שם חשבון בעלים (אופציונלי)', key: 'ownerName', width: 24 },
    { header: 'חודש תחולה (YYYY-MM)*', key: 'effectiveMonth', width: 22 },
    { header: 'סכום תשלום בש״ח*', key: 'amountShekels', width: 20 },
    { header: 'תאריך תשלום (YYYY-MM-DD)', key: 'paymentDate', width: 24 },
    { header: 'אמצעי תשלום (העברה בנקאית / הוראת קבע / כרטיס אשראי)', key: 'paymentMethod', width: 32 },
    { header: 'אסמכתא / מס׳ אסמכתא', key: 'reference', width: 22 },
    { header: 'הערות', key: 'notes', width: 30 }
  ];
  applyHeaderStyle(wsPayments.getRow(1));

  const samplePayments = [
    {
      apartmentNumber: sample(1),
      ownerName: 'משפחת ישראלי',
      effectiveMonth: '2026-01',
      amountShekels: 140,
      paymentDate: '2026-01-02',
      paymentMethod: 'הוראת קבע',
      reference: 'SO-101',
      notes: 'תשלום ינואר'
    },
    {
      apartmentNumber: sample(1),
      ownerName: 'משפחת ישראלי',
      effectiveMonth: '2026-02',
      amountShekels: 140,
      paymentDate: '2026-02-02',
      paymentMethod: 'הוראת קבע',
      reference: 'SO-102',
      notes: 'תשלום פברואר'
    }
  ];

  samplePayments.forEach((p) => {
    const row = wsPayments.addRow(p);
    applyDataRowStyle(row);
  });

  // -------------------------------------------------------------
  // Sheet 7: חיובים מיוחדים (Special Charges)
  // -------------------------------------------------------------
  const wsSpecial = wb.addWorksheet('חיובים מיוחדים');
  wsSpecial.views = [{ rightToLeft: true }];

  wsSpecial.columns = [
    { header: 'שם החיוב המיוחד*', key: 'name', width: 26 },
    { header: 'חודש תחולה (YYYY-MM)*', key: 'effectiveMonth', width: 22 },
    { header: 'סכום לדירה בש״ח*', key: 'amountShekels', width: 20 },
    { header: 'סיבה / החלטת אסיפה', key: 'reason', width: 30 },
    { header: 'דירות ספציפיות (ריק = כל הבניין)', key: 'targetApartments', width: 30 }
  ];
  applyHeaderStyle(wsSpecial.getRow(1));

  const sampleSpecial = [
    {
      name: 'איטום וזיפות גג',
      effectiveMonth: `${HISTORY_START_YEAR}-05`,
      amountShekels: 250,
      reason: 'החלטת אסיפת דיירים שנתית',
      targetApartments: ''
    }
  ];

  sampleSpecial.forEach((s) => {
    const row = wsSpecial.addRow(s);
    applyDataRowStyle(row);
  });

  // -------------------------------------------------------------
  // Sheet 8: דירות מפוצלות ותפוסת יחידות (Split Occupancy)
  // -------------------------------------------------------------
  const wsSplit = wb.addWorksheet('דירות מפוצלות ותפוסת יחידות');
  wsSplit.views = [{ rightToLeft: true }];

  wsSplit.columns = [
    { header: UNIT_HEADER, key: 'apartmentNumber', width: 26 },
    { header: 'סטטוס תפוסה (מאוכלסת / ריקה)*', key: 'status', width: 24 },
    { header: 'תאריך תחילת תפוסה (YYYY-MM-DD)*', key: 'startDate', width: 28 },
    { header: 'תאריך סיום תפוסה (YYYY-MM-DD או ריק)', key: 'endDate', width: 30 },
    { header: 'הערות תפוסה', key: 'notes', width: 30 }
  ];
  applyHeaderStyle(wsSplit.getRow(1));

  const sampleSplit = [
    {
      apartmentNumber: sample(9, 'a'),
      status: 'מאוכלסת',
      startDate: HISTORY_START_DATE,
      endDate: '',
      notes: 'יחידה מאוכלסת ברציפות'
    },
    {
      apartmentNumber: sample(9, 'b'),
      status: 'מאוכלסת',
      startDate: HISTORY_START_DATE,
      endDate: '',
      notes: 'יחידה מאוכלסת ברציפות'
    },
    {
      apartmentNumber: sample(20, 'a'),
      status: 'מאוכלסת',
      startDate: HISTORY_START_DATE,
      endDate: '',
      notes: 'יחידה מאוכלסת'
    },
    {
      apartmentNumber: sample(20, 'b'),
      status: 'ריקה',
      startDate: HISTORY_START_DATE,
      endDate: '',
      notes: 'יחידה ריקה (מכפיל x1)'
    }
  ];

  sampleSplit.forEach((sp) => {
    const row = wsSplit.addRow(sp);
    applyDataRowStyle(row);
  });

  return wb;
}

/**
 * Triggers download of the generated template in the user's browser.
 */
export async function downloadBuildingExcelTemplate(apartments?: Apartment[] | null): Promise<void> {
  const wb = await createBuildingExcelTemplate(apartments);
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `תבנית_קליטת_נתונים_ועד_הבית_21_דירות_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Parses an uploaded Excel buffer into RawImportSheets for validation.
 */
export async function parseUploadedExcelFile(arrayBuffer: ArrayBuffer): Promise<RawImportSheets> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(arrayBuffer);

  const result: RawImportSheets = {
    ownerAccounts: [],
    ownershipPeriods: [],
    ratesHistory: [],
    paymentsHistory: [],
    specialCharges: [],
    splitOccupancy: []
  };

  // Helper to extract sheet rows as objects
  const readSheetRows = (sheetName: string): any[] => {
    const ws = wb.getWorksheet(sheetName);
    if (!ws) return [];

    const rows: any[] = [];
    const headerRow = ws.getRow(1);
    const headers: string[] = [];

    headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      headers[colNumber] = String(cell.value || '').trim();
    });

    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber === 1) return; // skip header
      const rowObj: Record<string, any> = {};
      let hasData = false;

      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        const header = headers[colNumber];
        if (header) {
          let val = cell.value;
          // If rich text, take plain text
          if (val && typeof val === 'object' && 'richText' in val) {
            val = (val as any).richText.map((t: any) => t.text).join('');
          }
          rowObj[header] = val;
          hasData = true;
        }
      });

      if (hasData) {
        rows.push(rowObj);
      }
    });

    return rows;
  };

  // 1. Owner Accounts
  const ownerRows = readSheetRows('חשבונות דיירים ומורשים');
  result.ownerAccounts = ownerRows.map((r) => ({
    accountName: r['שם חשבון / בעלים*'] || r['שם חשבון / בעלים'] || r['שם חשבון'],
    apartmentNumbers: r[OWNER_APTS_HEADER] || r['דירות'] || r['מספרי דירות (מופרדים בפסיק)*'] || r['מספרי דירות'] || r['דירה'],
    authEmail1: r['דוא״ל מורשה 1'] || r['דוא"ל מורשה 1'] || r['אימייל מורשה 1'],
    authFullName1: r['שם מלא מורשה 1'],
    authRelationship1: r['קרבה 1'],
    authEmail2: r['דוא״ל מורשה 2'] || r['דוא"ל מורשה 2'],
    authFullName2: r['שם מלא מורשה 2'],
    authRelationship2: r['קרבה 2'],
    phones: r['טלפונים (מופרדים בפסיק)'] || r['טלפון'],
    phoneType: r[PHONE_TYPE_HEADER] || r['סוג טלפון'],
    // Older templates:
    preferredChannel: r['ערוץ מועדף (whatsapp / email / voice)'] || r['ערוץ מועדף'],
    kosherPhone: r['טלפון כשר (כן / לא)'] || r['טלפון כשר'],
    standingOrderActive: r['הוראת קבע פעילה? (כן / לא)'] || r['הוראת קבע פעילה'],
    standingOrderAmountShekels: r['סכום הו״ק (₪)'] || r['סכום הו"ק (₪)'] || r['סכום הו״ק'],
    standingOrderDay: r['יום בחודש להו״ק'] || r['יום בחודש להו"ק']
  }));

  // 2. Ownership Periods
  const ownRows = readSheetRows('תקופות בעלות');
  result.ownershipPeriods = ownRows.map((r) => ({
    apartmentNumber: r[APT_HEADER] || r['דירה'] || r['מספר דירה (1-21)*'] || r['מספר דירה'],
    ownerName: r['שם חשבון בעלים*'] || r['שם חשבון בעלים'] || r['בעלים'],
    startDate: r['תאריך תחילת בעלות (YYYY-MM-DD)*'] || r['תאריך תחילת בעלות'],
    endDate: r['תאריך סיום בעלות (YYYY-MM-DD או ריק)'] || r['תאריך סיום בעלות'],
    notes: r['הערות מעבר'] || r['הערות']
  }));

  // 3. Rates History
  const ratesRows = readSheetRows('היסטוריית תעריפים');
  result.ratesHistory = ratesRows.map((r) => ({
    effectiveMonth: r['חודש תחולה (YYYY-MM)*'] || r['חודש תחולה'] || r['חודש'],
    amountShekels: r['תעריף חודשי בש״ח*'] || r['תעריף חודשי בש"ח'] || r['תעריף'],
    reason: r['סיבת עדכון / תיאור'] || r['סיבה']
  }));

  // 4. Payments History
  const payRows = readSheetRows('היסטוריית תשלומים');
  result.paymentsHistory = payRows.map((r) => ({
    apartmentNumber: r[APT_HEADER] || r['דירה'] || r['מספר דירה (1-21)*'] || r['מספר דירה'],
    ownerName: r['שם חשבון בעלים (אופציונלי)'] || r['שם בעלים'],
    effectiveMonth: r['חודש תחולה (YYYY-MM)*'] || r['חודש תחולה'] || r['חודש'],
    amountShekels: r['סכום תשלום בש״ח*'] || r['סכום תשלום בש"ח'] || r['סכום'],
    paymentDate: r['תאריך תשלום (YYYY-MM-DD)'] || r['תאריך תשלום'] || r['תאריך'],
    paymentMethod: r['אמצעי תשלום (העברה בנקאית / הוראת קבע / כרטיס אשראי)'] || r['אמצעי תשלום'],
    reference: r['אסמכתא / מס׳ אסמכתא'] || r['אסמכתא'],
    notes: r['הערות']
  }));

  // 5. Special Charges
  const specialRows = readSheetRows('חיובים מיוחדים');
  result.specialCharges = specialRows.map((r) => ({
    name: r['שם החיוב המיוחד*'] || r['שם החיוב המיוחד'] || r['שם חיוב'],
    effectiveMonth: r['חודש תחולה (YYYY-MM)*'] || r['חודש תחולה'] || r['חודש'],
    amountShekels: r['סכום לדירה בש״ח*'] || r['סכום לדירה בש"ח'] || r['סכום'],
    reason: r['סיבה / החלטת אסיפה'] || r['סיבה'],
    targetApartments: r['דירות ספציפיות (ריק = כל הבניין)'] || r['דירות ספציפיות']
  }));

  // 6. Split Occupancy
  const splitRows = readSheetRows('דירות מפוצלות ותפוסת יחידות');
  result.splitOccupancy = splitRows.map((r) => ({
    apartmentNumber: r[UNIT_HEADER] || r['יחידה'] || r['דירה'],
    unitId: r['מזהה יחידה (unit-1 / unit-2)*'] || r['מזהה יחידה'],
    status: r['סטטוס תפוסה (מאוכלסת / ריקה)*'] || r['סטטוס תפוסה'] || r['סטטוס'],
    startDate: r['תאריך תחילת תפוסה (YYYY-MM-DD)*'] || r['תאריך תחילת תפוסה'],
    endDate: r['תאריך סיום תפוסה (YYYY-MM-DD או ריק)'] || r['תאריך סיום תפוסה'],
    notes: r['הערות תפוסה'] || r['הערות']
  }));

  return result;
}
