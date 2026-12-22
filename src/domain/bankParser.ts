import crypto from 'crypto';
import ExcelJS from 'exceljs';

export interface BankColumnMapping {
  dateCol: string | number; // Header name or 0-indexed column
  valueDateCol?: string | number;
  descriptionCol: string | number;
  referenceCol?: string | number;
  // Either signed amount column (זכות/חובה) OR separate debit & credit columns
  amountCol?: string | number; // Signed: positive = income, negative = expense
  debitCol?: string | number;  // חובה (expense)
  creditCol?: string | number; // זכות (income)
  balanceCol?: string | number; // Running balance
}

export interface BankPreset {
  id: string;
  bankName: string;
  name: string;
  description: string;
  fileTypes: ('pdf' | 'excel' | 'csv')[];
  columnMapping: BankColumnMapping;
  dateFormat: string; // 'DD/MM/YY' | 'DD/MM/YYYY' | 'YYYY-MM-DD'
  headerRowDetectionKeywords: string[];
}

export interface ParsedBankRow {
  index: number;
  date: string; // YYYY-MM-DD
  rawDate: string;
  valueDate?: string;
  description: string;
  reference: string;
  amountAgorot: number; // Signed: positive = income (זכות), negative = expense (חובה)
  amountShekels: number;
  runningBalanceAgorot?: number;
  runningBalanceShekels?: number;
  fingerprint: string; // Deterministic sha256 to prevent duplicate imports
}

export interface BankStatementMetadata {
  bankName: string;
  accountNumber?: string;
  accountName?: string;
  dateRangeStart?: string; // YYYY-MM-DD
  dateRangeEnd?: string;   // YYYY-MM-DD
  printDate?: string;
  closingBalanceAgorot?: number;
  closingBalanceShekels?: number;
  totalRows: number;
}

export interface BankParseResult {
  presetId: string;
  metadata: BankStatementMetadata;
  rows: ParsedBankRow[];
  warnings: string[];
}

// Preset Definitions
export const BANK_PRESETS: BankPreset[] = [
  {
    id: 'mizrahi_tefahot',
    bankName: 'מזרחי-טפחות',
    name: 'בנק מזרחי-טפחות (ברירת מחדל – PDF ו-Excel)',
    description: 'התאמה מלאה לפלט "יתרה ותנועות בחשבון" של מזרחי-טפחות',
    fileTypes: ['pdf', 'excel', 'csv'],
    columnMapping: {
      dateCol: 'תאריך',
      valueDateCol: 'תאריך ערך',
      descriptionCol: 'סוג תנועה',
      amountCol: 'זכות/חובה',
      balanceCol: 'יתרה בש"ח',
      referenceCol: 'אסמכתה'
    },
    dateFormat: 'DD/MM/YY',
    headerRowDetectionKeywords: ['תאריך', 'סוג תנועה', 'זכות/חובה', 'אסמכתה']
  },
  {
    id: 'leumi',
    bankName: 'בנק לאומי',
    name: 'בנק לאומי (Excel / CSV)',
    description: 'מבנה דפי חשבון בנק לאומי',
    fileTypes: ['excel', 'csv'],
    columnMapping: {
      dateCol: 'תאריך',
      valueDateCol: 'תאריך ערך',
      descriptionCol: 'תיאור פעולה',
      debitCol: 'חובה',
      creditCol: 'זכות',
      balanceCol: 'יתרה',
      referenceCol: 'אסמכתא'
    },
    dateFormat: 'DD/MM/YYYY',
    headerRowDetectionKeywords: ['תאריך', 'תיאור פעולה', 'זכות', 'חובה']
  },
  {
    id: 'generic',
    bankName: 'כללי',
    name: 'תבנית בנק כללית (גמישה)',
    description: 'התאמה ידנית לפי עמודות הקובץ',
    fileTypes: ['excel', 'csv'],
    columnMapping: {
      dateCol: 0,
      descriptionCol: 1,
      amountCol: 2,
      referenceCol: 3,
      balanceCol: 4
    },
    dateFormat: 'DD/MM/YYYY',
    headerRowDetectionKeywords: ['תאריך', 'date']
  }
];

/**
 * Normalizes date string (DD/MM/YY or DD/MM/YYYY) to ISO YYYY-MM-DD
 */
export function normalizeBankDate(raw: string): string {
  if (!raw) return '';
  const clean = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;

  const parts = clean.split(/[/.-]/);
  if (parts.length === 3) {
    let day = parseInt(parts[0], 10);
    let month = parseInt(parts[1], 10);
    let year = parseInt(parts[2], 10);

    if (year < 100) {
      year = 2000 + year; // 26 -> 2026
    }

    const pad = (n: number) => String(n).padStart(2, '0');
    return `${year}-${pad(month)}-${pad(day)}`;
  }
  return clean;
}

/**
 * Parses signed money string into integer agorot (positive for credit, negative for debit)
 */
export function parseBankAmountToAgorot(raw: string | number | null | undefined): number {
  if (raw === null || raw === undefined) return 0;
  if (typeof raw === 'number') {
    return Math.round(raw * 100);
  }
  const str = String(raw).trim().replace(/₪|,|\s/g, '');
  if (!str) return 0;
  const num = parseFloat(str);
  if (isNaN(num)) return 0;
  return Math.round(num * 100);
}

/**
 * Computes deterministic fingerprint for duplicate prevention
 */
export function computeRowFingerprint(date: string, amountAgorot: number, reference: string, description: string): string {
  const cleanDate = normalizeBankDate(date);
  const cleanRef = (reference || '').trim();
  const cleanDesc = (description || '').trim().replace(/\s+/g, ' ');
  const payload = `${cleanDate}|${amountAgorot}|${cleanRef}|${cleanDesc}`;
  return crypto.createHash('sha256').update(payload).digest('hex').substring(0, 24);
}

/**
 * Parses text extracted from Mizrahi-Tefahot PDF printouts
 */
export function parseMizrahiPdfText(fullText: string): BankParseResult {
  const lines = fullText.split('\n').map((l) => l.trim()).filter(Boolean);
  const rows: ParsedBankRow[] = [];
  const warnings: string[] = [];

  const metadata: BankStatementMetadata = {
    bankName: 'מזרחי-טפחות',
    totalRows: 0
  };

  // Header extraction
  for (const line of lines) {
    if (line.includes('חשבון מספר')) {
      const match = line.match(/([\d-]+)\s+חשבון/);
      if (match) metadata.accountNumber = match[1];
    }
    if (!metadata.accountName && /^(\d+\s+)?ועד\s/.test(line)) {
      // The account holder line as printed ("ועד הבית <name>"). Text extraction puts a trailing
      // house number first ("13 ועד הבית ..."), so it is moved back to the end.
      const m = line.match(/^(\d+)\s+(.*)$/);
      metadata.accountName = (m ? `${m[2]} ${m[1]}` : line).replace(/\s+/g, ' ').trim();
    }
    if (line.includes('תנועות בחשבון מתאריך') || line.includes('ימים אחרונים')) {
      const dateMatches = line.match(/(\d{2}\/\d{2}\/\d{4})/g);
      if (dateMatches && dateMatches.length >= 2) {
        // The printout's RTL line comes out end-date first after text extraction: order by date.
        const [a, b] = [normalizeBankDate(dateMatches[0]), normalizeBankDate(dateMatches[1])].sort();
        metadata.dateRangeStart = a;
        metadata.dateRangeEnd = b;
      }
    }
  }

  // Parse transaction lines
  let inTransactions = false;
  let rowIndex = 0;

  for (const line of lines) {
    if (line.includes('תאריך') && line.includes('סוג תנועה')) {
      inTransactions = true;
      continue;
    }
    if (line.includes('תנועות אחרונות')) {
      continue;
    }
    if (line.startsWith('--') || line.includes('הדפסה בוצעה')) {
      continue;
    }

    if (inTransactions) {
      // Split on tabs or multi-spaces
      const tokens = line.split('\t').map((t) => t.trim()).filter(Boolean);
      
      // Must start with date DD/MM/YY
      if (tokens.length >= 3 && /^\d{2}\/\d{2}\/\d{2,4}$/.test(tokens[0])) {
        const rawDate = tokens[0];
        const date = normalizeBankDate(rawDate);
        const description = tokens[1];

        // Tokens may be:
        // [date, desc, amount, balance, ref] (5 tokens)
        // [date, desc, amount, ref] (4 tokens - balance empty)
        let amountStr = '';
        let balanceStr = '';
        let refStr = '';

        if (tokens.length >= 5) {
          amountStr = tokens[2];
          balanceStr = tokens[3];
          refStr = tokens[4];
        } else if (tokens.length === 4) {
          amountStr = tokens[2];
          // Check if tokens[3] is ref or balance
          const candidate = tokens[3].replace(/,/g, '');
          if (tokens[3].includes('.') && !isNaN(parseFloat(candidate))) {
            balanceStr = tokens[3];
          } else {
            refStr = tokens[3];
          }
        } else if (tokens.length === 3) {
          amountStr = tokens[2];
        }

        const amountAgorot = parseBankAmountToAgorot(amountStr);
        const runningBalanceAgorot = balanceStr ? parseBankAmountToAgorot(balanceStr) : undefined;

        const fingerprint = computeRowFingerprint(date, amountAgorot, refStr, description);

        rows.push({
          index: rowIndex++,
          date,
          rawDate,
          description,
          reference: refStr,
          amountAgorot,
          amountShekels: amountAgorot / 100,
          runningBalanceAgorot,
          runningBalanceShekels: runningBalanceAgorot !== undefined ? runningBalanceAgorot / 100 : undefined,
          fingerprint
        });
      }
    }
  }

  metadata.totalRows = rows.length;

  // Closing balance is the running balance of the first non-empty row (most recent)
  const firstWithBalance = rows.find((r) => r.runningBalanceAgorot !== undefined);
  if (firstWithBalance) {
    metadata.closingBalanceAgorot = firstWithBalance.runningBalanceAgorot;
    metadata.closingBalanceShekels = firstWithBalance.runningBalanceShekels;
  }

  return {
    presetId: 'mizrahi_tefahot',
    metadata,
    rows,
    warnings
  };
}

/**
 * Parses an Excel or CSV file buffer based on a BankPreset
 */
export async function parseBankExcelBuffer(
  buffer: Buffer,
  preset: BankPreset = BANK_PRESETS[0]
): Promise<BankParseResult> {
  const workbook = new ExcelJS.Workbook();
  // Check if buffer is CSV or XLSX
  const isCsv = buffer.toString('utf-8', 0, 100).includes(',') || buffer.toString('utf-8', 0, 100).includes(';');
  
  if (isCsv) {
    const stream = require('stream');
    const readStream = new stream.PassThrough();
    readStream.end(buffer);
    await workbook.csv.read(readStream);
  } else {
    await workbook.xlsx.load(buffer as any);
  }

  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    throw new Error('קובץ האקסל ריק או שאינו מכיל גליונות');
  }

  const rows: ParsedBankRow[] = [];
  const warnings: string[] = [];
  const metadata: BankStatementMetadata = {
    bankName: preset.bankName,
    totalRows: 0
  };

  // Find header row
  let headerRowIndex = -1;
  const colIndexMap: Record<string, number> = {};

  worksheet.eachRow((row, rowNumber) => {
    if (headerRowIndex !== -1) return;
    const values = (row.values as any[]) || [];
    const rowText = values.map((v) => String(v || '').trim()).join(' ');

    const hasKeywords = preset.headerRowDetectionKeywords.some((kw) => rowText.includes(kw));
    if (hasKeywords) {
      headerRowIndex = rowNumber;
      values.forEach((val, colIdx) => {
        const text = String(val || '').trim();
        if (text) colIndexMap[text] = colIdx;
      });
    }
  });

  if (headerRowIndex === -1) {
    headerRowIndex = 1; // Default to first row
  }

  let rowCounter = 0;
  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber <= headerRowIndex) return;

    const values = (row.values as any[]) || [];
    if (values.length <= 1) return;

    // Helper to get value by name or index
    const getVal = (colKey?: string | number): any => {
      if (colKey === undefined) return undefined;
      if (typeof colKey === 'number') return values[colKey];
      const mappedIdx = colIndexMap[colKey];
      if (mappedIdx !== undefined) return values[mappedIdx];
      return undefined;
    };

    const rawDate = String(getVal(preset.columnMapping.dateCol) || '').trim();
    if (!rawDate) return;

    const date = normalizeBankDate(rawDate);
    const description = String(getVal(preset.columnMapping.descriptionCol) || '').trim();
    const reference = String(getVal(preset.columnMapping.referenceCol) || '').trim();

    let amountAgorot = 0;
    if (preset.columnMapping.amountCol) {
      amountAgorot = parseBankAmountToAgorot(getVal(preset.columnMapping.amountCol));
    } else {
      const creditAgorot = parseBankAmountToAgorot(getVal(preset.columnMapping.creditCol));
      const debitAgorot = parseBankAmountToAgorot(getVal(preset.columnMapping.debitCol));
      if (creditAgorot > 0) amountAgorot = creditAgorot;
      else if (debitAgorot > 0) amountAgorot = -Math.abs(debitAgorot);
    }

    const rawBalance = getVal(preset.columnMapping.balanceCol);
    const runningBalanceAgorot = rawBalance !== undefined && rawBalance !== null ? parseBankAmountToAgorot(rawBalance) : undefined;

    if (amountAgorot === 0 && !description) return;

    const fingerprint = computeRowFingerprint(date, amountAgorot, reference, description);

    rows.push({
      index: rowCounter++,
      date,
      rawDate,
      description,
      reference,
      amountAgorot,
      amountShekels: amountAgorot / 100,
      runningBalanceAgorot,
      runningBalanceShekels: runningBalanceAgorot !== undefined ? runningBalanceAgorot / 100 : undefined,
      fingerprint
    });
  });

  metadata.totalRows = rows.length;
  if (rows.length > 0 && rows[0].runningBalanceAgorot !== undefined) {
    metadata.closingBalanceAgorot = rows[0].runningBalanceAgorot;
    metadata.closingBalanceShekels = rows[0].runningBalanceShekels;
  }

  return {
    presetId: preset.id,
    metadata,
    rows,
    warnings
  };
}
