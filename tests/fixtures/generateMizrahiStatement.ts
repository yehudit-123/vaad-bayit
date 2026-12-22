/**
 * Test-only: generates tests/fixtures/sample_mizrahi_statement.pdf, an invented Mizrahi-Tefahot
 * "balance and movements" printout. Every value in it (account, name, dates, amounts, balances,
 * references) is invented. It keeps the layout of the bank's printout as the parser reads it:
 * header lines made of separate text runs, and one table row per movement with separate cells
 * (one movement without a running balance, like same-day movements in the real printout).
 *
 * Run: npx tsx tests/fixtures/generateMizrahiStatement.ts
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import PDFDocument from 'pdfkit';
import { toVisualRtl } from '../../src/domain/hebrewBidi';

const OUT = path.resolve('tests/fixtures/sample_mizrahi_statement.pdf');
const FONT = path.resolve('server/assets/fonts/Rubik-Regular.ttf');
const FONT_BOLD = path.resolve('server/assets/fonts/Rubik-Bold.ttf');

export const STATEMENT = {
  printedAt: { date: '15/03/2026', time: '09:41' },
  accountNumber: '456-789123',
  accountName: 'ועד הבית בניין לדוגמה',
  rangeStart: '14/02/2026',
  rangeEnd: '15/03/2026',
  // Newest first, as the bank prints them. balance '' = not printed for that movement.
  rows: [
    { date: '12/03/26', description: 'עמלת פעולה בערוץ ישיר', amount: '-5.90', balance: '6,412.35', reference: '7' },
    { date: '09/03/26', description: 'ב.הפועלים-ביט (י)', amount: '1,250.00', balance: '', reference: '88231' },
    { date: '09/03/26', description: 'העברה באינטרנט (י)', amount: '-1,500.00', balance: '6,418.25', reference: '31570' },
    { date: '23/02/26', description: 'זיכוי - בנק לאומי (י)', amount: '340.00', balance: '6,668.25', reference: '88207' },
    { date: '17/02/26', description: 'העברה באינטרנט (י)', amount: '-1,200.00', balance: '6,328.25', reference: '5512' }
  ]
};

const PAGE_RIGHT = 555;

/** Registers a font with fontkit pinned to 'ltr': toVisualRtl already gives visual order (as pdfEngine.ts). */
function registerLtrFont(doc: PDFKit.PDFDocument, name: string, file: string) {
  doc.registerFont(name, file);
  doc.font(name);
  const fk = (doc as any)._font?.font;
  if (fk && typeof fk.layout === 'function') {
    const original = fk.layout.bind(fk);
    fk.layout = (str: string, features?: any, script?: string, language?: string, direction?: string) =>
      original(str, features, script, language, direction || 'ltr');
  }
}
const isHebrew = (s: string) => /[\u0590-\u05FF]/.test(s);

/**
 * Draws one header line right-aligned as separate runs, in visual (left-to-right) order,
 * the way a browser prints a mixed Hebrew/number line. `runs` is in reading (logical) order.
 */
function headerLine(doc: PDFKit.PDFDocument, y: number, runs: string[], size = 10, bold = false) {
  doc.font(bold ? 'bold' : 'regular').fontSize(size);
  const visualRuns = runs.slice().reverse().map((r) => (isHebrew(r) ? toVisualRtl(r) : r));
  const gap = size * 0.35;
  const widths = visualRuns.map((r) => doc.widthOfString(r));
  let x = PAGE_RIGHT - widths.reduce((a, b) => a + b, 0) - gap * (visualRuns.length - 1);
  visualRuns.forEach((r, i) => {
    doc.text(r, x, y, { lineBreak: false });
    x += widths[i] + gap;
  });
}

/** Table cells, drawn right to left in column order: date, description, amount, balance, reference. */
const COLUMNS = [
  { right: 555, width: 60 }, // date
  { right: 480, width: 150 }, // description
  { right: 310, width: 80 }, // amount
  { right: 210, width: 80 }, // balance
  { right: 110, width: 60 } // reference
];

function tableRow(doc: PDFKit.PDFDocument, y: number, cells: string[], bold = false) {
  doc.font(bold ? 'bold' : 'regular').fontSize(10);
  cells.forEach((cell, i) => {
    if (!cell) return;
    const text = isHebrew(cell) ? toVisualRtl(cell) : cell;
    const w = doc.widthOfString(text);
    doc.text(text, COLUMNS[i].right - w, y, { lineBreak: false });
  });
}

export async function generateStatement(outFile = OUT): Promise<void> {
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: 'Sample statement (invented data)', Producer: 'vaad-tech test fixture' } });
  const done = new Promise<void>((resolve, reject) => {
    const out = fs.createWriteStream(outFile);
    out.on('finish', () => resolve());
    out.on('error', reject);
    doc.pipe(out);
  });
  registerLtrFont(doc, 'regular', FONT);
  registerLtrFont(doc, 'bold', FONT_BOLD);
  const s = STATEMENT;
  headerLine(doc, 40, ['הדפסה בוצעה בתאריך', s.printedAt.date, 'בשעה', s.printedAt.time]);
  headerLine(doc, 56, ['חשבון מספר', s.accountNumber]);
  headerLine(doc, 72, [s.accountName]);
  headerLine(doc, 100, ['עובר ושב -', 'יתרה ותנועות בחשבון'], 14);
  headerLine(doc, 140, ['יתרה ותנועות בחשבון'], 22, true);
  headerLine(doc, 190, ['תנועות בחשבון מתאריך', s.rangeStart, 'עד', s.rangeEnd, '-', '30', 'ימים אחרונים']);
  tableRow(doc, 220, ['תאריך', 'סוג תנועה', 'זכות/חובה', 'יתרה בש"ח', 'אסמכתה'], true);
  headerLine(doc, 245, ['תנועות אחרונות']);
  s.rows.forEach((r, i) => tableRow(doc, 270 + i * 24, [r.date, r.description, r.amount, r.balance, r.reference]));
  headerLine(doc, 400, ['(י)-פעולה בערוץ ישיר. (פ)-פעולה על ידי בנקאי.'], 9);
  doc.end();
  await done;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateStatement().then(() => console.log(`Written ${OUT}`));
}
