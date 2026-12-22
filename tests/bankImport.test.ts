import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import {
  parseMizrahiPdfText,
  parseBankExcelBuffer,
  normalizeBankDate,
  parseBankAmountToAgorot,
  computeRowFingerprint,
  BANK_PRESETS
} from '../src/domain/bankParser';
import {
  classifyBankRows,
  suggestExpenseCategory,
  validateSplitAllocations,
  BankMappingRule
} from '../src/domain/bankClassification';
import { LedgerEntry, Apartment, OwnerAccount } from '../src/types';
import { PDFParse } from 'pdf-parse';

test('1. Bank Date Normalization & Agorot Parsing', () => {
  assert.strictEqual(normalizeBankDate('01/11/26'), '2026-11-01');
  assert.strictEqual(normalizeBankDate('09/03/2026'), '2026-03-09');
  assert.strictEqual(normalizeBankDate('2026-05-15'), '2026-05-15');

  assert.strictEqual(parseBankAmountToAgorot('-5.90'), -590);
  assert.strictEqual(parseBankAmountToAgorot('1,680.00'), 168000);
  assert.strictEqual(parseBankAmountToAgorot('-2,000.00'), -200000);
  assert.strictEqual(parseBankAmountToAgorot('340.00'), 34000);
  assert.strictEqual(parseBankAmountToAgorot(140), 14000);
});

test('2. Parse anonymized Mizrahi-Tefahot PDF fixture', async () => {
  const pdfPath = './tests/fixtures/sample_mizrahi_statement.pdf';
  assert.ok(fs.existsSync(pdfPath), 'Anonymized fixture PDF should exist');

  const buffer = fs.readFileSync(pdfPath);
  const parser = new PDFParse(new Uint8Array(buffer));
  await (parser as any).load();
  const pdfTextObj = await parser.getText();
  const parsed = parseMizrahiPdfText(pdfTextObj.text);

  // Invented statement: tests/fixtures/generateMizrahiStatement.ts (no real account data).
  assert.strictEqual(parsed.metadata.bankName, 'מזרחי-טפחות');
  assert.strictEqual(parsed.metadata.accountNumber, '456-789123');
  assert.strictEqual(parsed.metadata.accountName, 'ועד הבית בניין לדוגמה');
  assert.strictEqual(parsed.metadata.dateRangeStart, '2026-02-14');
  assert.strictEqual(parsed.metadata.dateRangeEnd, '2026-03-15');
  assert.strictEqual(parsed.metadata.totalRows, 5);
  assert.strictEqual(parsed.metadata.closingBalanceAgorot, 641235); // 6,412.35 ₪

  // Row 0: 12/03/26 עמלת פעולה בערוץ ישיר -5.90
  const r0 = parsed.rows[0];
  assert.strictEqual(r0.date, '2026-03-12');
  assert.strictEqual(r0.amountAgorot, -590);
  assert.strictEqual(r0.reference, '7');
  assert.strictEqual(r0.runningBalanceAgorot, 641235);

  // Row 1: 09/03/26 ב.הפועלים-ביט )י( 1,250.00 (no running balance printed)
  const r1 = parsed.rows[1];
  assert.strictEqual(r1.date, '2026-03-09');
  assert.strictEqual(r1.amountAgorot, 125000);
  assert.strictEqual(r1.reference, '88231');
  assert.strictEqual(r1.runningBalanceAgorot, undefined);

  // Row 3: 23/02/26 זיכוי - בנק לאומי )י( 340.00
  const r3 = parsed.rows[3];
  assert.strictEqual(r3.date, '2026-02-23');
  assert.strictEqual(r3.amountAgorot, 34000);
  assert.strictEqual(r3.reference, '88207');
  assert.strictEqual(r3.runningBalanceAgorot, 666825);

  // Row 4: 17/02/26 העברה באינטרנט )י( -1,200.00
  const r4 = parsed.rows[4];
  assert.strictEqual(r4.date, '2026-02-17');
  assert.strictEqual(r4.amountAgorot, -120000);
  assert.strictEqual(r4.reference, '5512');
  assert.strictEqual(r4.runningBalanceAgorot, 632825);
});

test('3. Expense Category Auto-Suggestion', () => {
  assert.strictEqual(suggestExpenseCategory('עמלת פעולה בערוץ ישיר'), 'עמלות בנק');
  assert.strictEqual(suggestExpenseCategory('מנקה חדר מדרגות יוסף'), 'גינון וניקיון');
  assert.strictEqual(suggestExpenseCategory('גינון חצר הבניין'), 'גינון וניקיון');
  assert.strictEqual(suggestExpenseCategory('תשלום חברת חשמל'), 'חשמל');
  assert.strictEqual(suggestExpenseCategory('תיקון אינסטלציה גג'), 'תיקונים ואחזקה');
  assert.strictEqual(suggestExpenseCategory('שירות חודשי מעלית אלקטרה'), 'מעלית');
});

test('4. Bank Row Classification & Duplicate Detection', () => {
  const rows = [
    {
      index: 0,
      date: '2026-11-01',
      rawDate: '01/11/26',
      description: 'עמלת פעולה בערוץ ישיר',
      reference: '4',
      amountAgorot: -590,
      amountShekels: -5.90,
      fingerprint: 'fp-1'
    },
    {
      index: 1,
      date: '2026-03-09',
      rawDate: '09/03/26',
      description: 'העברה בנקאית כהן דירה 3',
      reference: '12345',
      amountAgorot: 14000,
      amountShekels: 140.00,
      fingerprint: 'fp-2'
    },
    {
      index: 2,
      date: '2026-10-15',
      rawDate: '15/10/26',
      description: 'הוראת קבע לוי',
      reference: '990',
      amountAgorot: 14000,
      amountShekels: 140.00,
      fingerprint: 'fp-3'
    },
    {
      index: 3,
      date: '2026-10-10',
      rawDate: '10/10/26',
      description: 'תשלום שכבר נרשם ידנית',
      reference: 'MANUAL_1',
      amountAgorot: 28000,
      amountShekels: 280.00,
      fingerprint: 'fp-4'
    }
  ];

  const existingLedger: LedgerEntry[] = [
    {
      id: 'entry-expected-1',
      type: 'PAYMENT',
      amountAgorot: 14000,
      date: '2026-10-15',
      effectiveMonth: '2026-10',
      status: 'EXPECTED',
      apartmentId: 'apt-5',
      ownerAccountId: 'owner-5',
      paymentMethod: 'STANDING_ORDER',
      createdAt: '2026-10-15T00:00:00Z'
    },
    {
      id: 'entry-confirmed-1',
      type: 'PAYMENT',
      amountAgorot: 28000,
      date: '2026-10-10',
      effectiveMonth: '2026-10',
      status: 'CONFIRMED',
      reference: 'MANUAL_1',
      apartmentId: 'apt-7',
      ownerAccountId: 'owner-7',
      paymentMethod: 'BANK_TRANSFER',
      createdAt: '2026-10-10T00:00:00Z'
    }
  ];

  const apartments: Apartment[] = [
    { id: 'apt-3', apartmentNumber: 3, entrance: 'א', floor: 2, isSplit: false, currentOwnerAccountId: 'owner-3', currentMultiplier: 1 },
    { id: 'apt-5', apartmentNumber: 5, entrance: 'א', floor: 3, isSplit: false, currentOwnerAccountId: 'owner-5', currentMultiplier: 1 },
    { id: 'apt-7', apartmentNumber: 7, entrance: 'ב', floor: 1, isSplit: false, currentOwnerAccountId: 'owner-7', currentMultiplier: 1 }
  ];

  const owners: OwnerAccount[] = [
    { id: 'owner-3', name: 'משפחת כהן', apartmentIds: ['apt-3'], isMultipleApartments: false, authorizedUsers: [], phones: [], preferredChannel: 'whatsapp', kosherPhone: false, sharedCreditBalanceAgorot: 0 },
    { id: 'owner-5', name: 'משפחת לוי', apartmentIds: ['apt-5'], isMultipleApartments: false, authorizedUsers: [], phones: [], preferredChannel: 'whatsapp', kosherPhone: false, sharedCreditBalanceAgorot: 0 },
    { id: 'owner-7', name: 'משפחת ישראלי', apartmentIds: ['apt-7'], isMultipleApartments: false, authorizedUsers: [], phones: [], preferredChannel: 'whatsapp', kosherPhone: false, sharedCreditBalanceAgorot: 0 }
  ];

  const existingFingerprints = new Set<string>(['fp-already-imported']);

  const classified = classifyBankRows(
    rows,
    existingLedger,
    existingFingerprints,
    [],
    apartments,
    owners
  );

  // Row 0: EXPENSE
  assert.strictEqual(classified[0].classification, 'EXPENSE');
  assert.strictEqual(classified[0].selectedCategory, 'עמלות בנק');

  // Row 1: Matched by description "דירה 3"
  assert.strictEqual(classified[1].classification, 'INCOME_MATCHED');
  assert.strictEqual(classified[1].selectedApartmentNumber, 3);

  // Row 2: Matched to EXPECTED standing order -> converts to confirmed
  assert.strictEqual(classified[2].classification, 'INCOME_MATCHED');
  assert.strictEqual(classified[2].isExpectedStandingOrderMatch, true);
  assert.strictEqual(classified[2].matchedStandingOrderEntryId, 'entry-expected-1');

  // Row 3: Duplicate of MANUAL_1
  assert.strictEqual(classified[3].classification, 'DUPLICATE');
  assert.strictEqual(classified[3].isDuplicate, true);
  assert.strictEqual(classified[3].duplicateLedgerEntryId, 'entry-confirmed-1');
});

test('5. Split Allocation Validation', () => {
  // Total ₪280 = 28,000 agorot
  const validSplit = [
    { apartmentNumber: 9, amountAgorot: 14000, amountShekels: 140 },
    { apartmentNumber: 20, amountAgorot: 14000, amountShekels: 140 }
  ];
  assert.strictEqual(validateSplitAllocations(validSplit, 28000).valid, true);

  // Mismatch sum
  const invalidSplit = [
    { apartmentNumber: 9, amountAgorot: 14000, amountShekels: 140 },
    { apartmentNumber: 20, amountAgorot: 10000, amountShekels: 100 }
  ];
  const res = validateSplitAllocations(invalidSplit, 28000);
  assert.strictEqual(res.valid, false);
  assert.ok(res.error?.includes('אינו תואם לסכום השורה'));
});
