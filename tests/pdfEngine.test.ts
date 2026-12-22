import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  toVisualRtl,
  wrapLogicalLines,
  formatPdfDate,
  formatPdfMonth,
  formatPdfShekels
} from '../src/domain/hebrewBidi';
import {
  buildSampleNoDebtCertificateData,
  buildSampleReceiptData,
  renderNoDebtCertificatePdf,
  renderReceiptPdf
} from '../server/lib/pdf/documentTemplates';
import pdfSamplesRouter from '../server/routes/pdfSamples';
import { HebrewPdfBuilder } from '../server/lib/pdf/pdfEngine';
import { computeCardCharge } from '../src/domain/cardFees';

const BIDI_CONTROL_REGEX = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/;

describe('Stage 7: Hebrew BiDi & Reusable PDF Engine Tests', () => {
  it('1. preserves LTR currency amounts, multiplication formulas, dates, references, and emails inside RTL lines', () => {
    const cases: Array<{ input: string; expectedSubstring: string }> = [
      { input: '₪1,680.00', expectedSubstring: '₪1,680.00' },
      { input: '12 x ₪140', expectedSubstring: '12 x ₪140' },
      {
        input: 'פירוט חישוב: 12 x ₪140 = ₪1,680.00',
        expectedSubstring: '12 x ₪140 = ₪1,680.00'
      },
      { input: 'תאריך תשלום: 09/03/2026', expectedSubstring: '09/03/2026' },
      { input: 'אסמכתא: 88231', expectedSubstring: '88231' },
      {
        input: 'דוא״ל: cohen.family@example.com',
        expectedSubstring: 'cohen.family@example.com'
      },
      { input: 'קבלה מספר: REC-2026-0001', expectedSubstring: 'REC-2026-0001' }
    ];

    for (const c of cases) {
      const visual = toVisualRtl(c.input);
      assert.ok(
        visual.includes(c.expectedSubstring),
        `Expected "${visual}" to contain "${c.expectedSubstring}" (from "${c.input}")`
      );
      assert.equal(BIDI_CONTROL_REGEX.test(visual), false, `Found stray BiDi control char in "${visual}"`);
    }
  });

  it('2. orders Hebrew visually RTL while keeping mixed unit names (9א, 20ב) and mirrored parentheses natural', () => {
    assert.equal(toVisualRtl('קבלה זו אינה חשבונית מס'), 'סמ תינובשח הניא וז הלבק');

    const unitLine = toVisualRtl('דירות 9א ו-20ב');
    assert.ok(unitLine.includes('9'));
    assert.ok(unitLine.includes('20'));
    assert.ok(unitLine.includes('א'));
    assert.ok(unitLine.includes('ב'));
    assert.equal(BIDI_CONTROL_REGEX.test(unitLine), false);

    const parenLine = toVisualRtl('העברה בנקאית (אסמכתא 88231)');
    assert.ok(
      parenLine.includes('(88231 אתכמסא)'),
      `Expected mirrored parentheses in "${parenLine}"`
    );
    assert.equal(BIDI_CONTROL_REGEX.test(parenLine), false);
  });

  it('3. wraps long Hebrew sentences in logical order before visual reordering', () => {
    const sentence =
      'הננו מאשרים בזאת כי נכון לתאריך 09/03/2026 לדירה 9א אין כל חוב פתוח בגין דמי ועד בית.';
    const lines = wrapLogicalLines(sentence, 180, (s) => s.length * 6);

    assert.ok(lines.length >= 2, `Expected at least 2 wrapped lines, got ${lines.length}`);
    assert.ok(lines[0].startsWith('הננו מאשרים'), `First line was "${lines[0]}"`);
    assert.ok(lines[lines.length - 1].endsWith('בית.'), `Last line was "${lines[lines.length - 1]}"`);
  });

  it('4. formats PDF dates, Hebrew month labels, and shekel amounts accurately', () => {
    assert.equal(formatPdfDate('2026-03-09'), '09/03/2026');
    assert.equal(formatPdfMonth('2026-10'), 'אוקטובר 2026');
    assert.equal(formatPdfShekels(168000), '₪1,680.00');
    assert.equal(formatPdfShekels(-28000), '-₪280.00');
  });

  it('5. renders a valid Receipt PDF embedding bundled Rubik & Assistant fonts and a QR code', async () => {
    const sampleBuilding = {
      buildingName: 'ועד הבית בניין לדוגמה',
      buildingAddress: 'רחוב לדוגמה 1, עיר לדוגמה',
      bankName: 'מזרחי-טפחות'
    };
    const data = buildSampleReceiptData(sampleBuilding, 'https://example.test');
    const buffer = await renderReceiptPdf(data);

    assert.equal(Buffer.isBuffer(buffer), true);
    assert.equal(buffer.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.ok(buffer.length > 20_000, `Expected >20KB PDF, got ${buffer.length}`);

    const latin1 = buffer.toString('latin1');
    assert.ok(latin1.includes('Rubik'), 'Expected Rubik font embedded in Receipt PDF');
    assert.ok(latin1.includes('Assistant'), 'Expected Assistant font embedded in Receipt PDF');
    assert.ok(latin1.includes('/Subtype /Image'), 'Expected embedded QR image in Receipt PDF');
  });

  it('5b. a card payment receipt shows the full amount paid with dues + card fee = total', async () => {
    // The PDF text is font-encoded, so record what the template draws.
    const drawn: { info: any[]; tables: any[]; totals: any[]; paragraphs: string[] } = { info: [], tables: [], totals: [], paragraphs: [] };
    const proto = HebrewPdfBuilder.prototype as any;
    const original = { info: proto.drawInfoGrid, table: proto.drawTable, totals: proto.drawTotalsBox, paragraph: proto.drawParagraph };
    proto.drawInfoGrid = function (items: any[], ...rest: any[]) { drawn.info.push(...items); return original.info.call(this, items, ...rest); };
    proto.drawTable = function (opts: any) { drawn.tables.push(opts); return original.table.call(this, opts); };
    proto.drawTotalsBox = function (rows: any[]) { drawn.totals.push(...rows); return original.totals.call(this, rows); };
    proto.drawParagraph = function (text: string, ...rest: any[]) { drawn.paragraphs.push(text); return original.paragraph.call(this, text, ...rest); };
    try {
      const card = computeCardCharge(14000, { feeRateBasisPoints: 150, fixedFeeAgorot: 100 }); // 14000 + 314 = 14314
      const base = buildSampleReceiptData({ buildingName: 'ועד הבית', buildingAddress: 'רחוב לדוגמה 1' }, 'https://example.test');
      const data = {
        ...base,
        amountAgorot: card.grossAgorot,
        paymentMethodLabel: 'כרטיס אשראי',
        breakdownRows: [{ month: '2026-11', apartmentLabel: 'דירה 5', calculationDetail: '₪140.00', amountAgorot: card.netAgorot }],
        cardBreakdown: card
      };
      const buffer = await renderReceiptPdf(data);
      assert.equal(buffer.subarray(0, 5).toString('ascii'), '%PDF-');
      assert.equal(drawn.info.find((i) => i.label === 'סכום שהתקבל')?.value, formatPdfShekels(card.grossAgorot), 'received = gross');
      const rows = drawn.tables[0].rows;
      assert.deepEqual(rows.map((r: any) => r.amount), [formatPdfShekels(card.netAgorot), formatPdfShekels(card.feeAgorot)], 'dues rows + a card fee row');
      assert.equal(rows[1].month, 'עמלת סליקה');
      assert.deepEqual(drawn.totals.map((t: any) => [t.label, t.value]), [
        ['דמי ועד:', formatPdfShekels(card.netAgorot)],
        ['עמלת סליקה:', formatPdfShekels(card.feeAgorot)],
        ['סה״כ שולם בקבלה זו:', formatPdfShekels(card.grossAgorot)]
      ]);
      assert.ok(drawn.paragraphs.includes(`דמי ועד ${formatPdfShekels(card.netAgorot)} + עמלת סליקה ${formatPdfShekels(card.feeAgorot)} = סה״כ ${formatPdfShekels(card.grossAgorot)}`));

      // A regular payment keeps a single total and no fee row.
      drawn.tables.length = 0; drawn.totals.length = 0;
      await renderReceiptPdf(base);
      assert.equal(drawn.totals.length, 1);
      assert.ok(!drawn.tables[0].rows.some((r: any) => r.month === 'עמלת סליקה'));
    } finally {
      proto.drawInfoGrid = original.info; proto.drawTable = original.table; proto.drawTotalsBox = original.totals; proto.drawParagraph = original.paragraph;
    }
  });

  it('6. renders a valid No-Debt Certificate PDF embedding bundled Rubik & Assistant fonts and a QR code', async () => {
    const sampleBuilding = {
      buildingName: 'ועד הבית בניין לדוגמה',
      buildingAddress: 'רחוב לדוגמה 1, עיר לדוגמה',
      bankName: 'מזרחי-טפחות'
    };
    const data = buildSampleNoDebtCertificateData(sampleBuilding, 'https://example.test');
    const buffer = await renderNoDebtCertificatePdf(data);

    assert.equal(Buffer.isBuffer(buffer), true);
    assert.equal(buffer.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.ok(buffer.length > 20_000, `Expected >20KB PDF, got ${buffer.length}`);

    const latin1 = buffer.toString('latin1');
    assert.ok(latin1.includes('Rubik'), 'Expected Rubik font embedded in Certificate PDF');
    assert.ok(latin1.includes('Assistant'), 'Expected Assistant font embedded in Certificate PDF');
    assert.ok(latin1.includes('/Subtype /Image'), 'Expected embedded QR image in Certificate PDF');
  });

  it('7. protects admin PDF sample endpoints with authentication (returns 401 without token)', async () => {
    const app = express();
    app.use('/api', pdfSamplesRouter);

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;

      const receiptRes = await fetch(`http://127.0.0.1:${port}/api/admin/pdf-samples/receipt`);
      assert.equal(receiptRes.status, 401);

      const certRes = await fetch(
        `http://127.0.0.1:${port}/api/admin/pdf-samples/no-debt-certificate`
      );
      assert.equal(certRes.status, 401);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
