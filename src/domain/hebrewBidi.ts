import bidiFactory from 'bidi-js';

const bidi = bidiFactory();

const LRI = '\u2066';
const PDI = '\u2069';

const LTR_EXPRESSION_REGEX = new RegExp(
  [
    // 1. URLs
    String.raw`https?:\/\/[^\s)]+`,
    // 2. Email addresses
    String.raw`[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}`,
    // 3. Structured ASCII document codes (e.g., "REC-2026-0001", "CERT-2026-0001")
    String.raw`\b[A-Za-z]{2,}(?:[-/][A-Za-z0-9]+)+\b`,
    // 4. Compound numeric / formula / date expressions (e.g., "12 x ₪140 = ₪1,680.00", "09/03/2026")
    String.raw`[+-]?₪?\d[\d,]*(?:\.\d+)?(?:\s*[x×*\/+=–-]\s*[+-]?₪?\d[\d,]*(?:\.\d+)?)+`,
    // 5. Standalone shekel amounts (e.g., "₪1,680.00", "-₪140.00", "₪0.00")
    String.raw`[+-]?₪\d[\d,]*(?:\.\d+)?`,
    // 6. Multipliers like "x2", "x1.5", "×2"
    String.raw`\b[x×]\d+(?:\.\d+)?\b`,
    // 7. Split-apartment unit numbers in apartment labels ("א׳-a1"): always "a1", never "1a"
    String.raw`(?<![A-Za-z0-9.])[ab]\d{1,2}(?![A-Za-z0-9])`
  ].join('|'),
  'g'
);

/**
 * Wraps LTR numeric, currency, formula, date, identifier, email and URL expressions
 * in Unicode Left-To-Right Isolates (LRI...PDI) in a single non-overlapping pass
 * before running UAX #9 BiDi reordering.
 */
export function isolateLtrExpressions(text: string): string {
  if (!text) return '';
  return text.replace(LTR_EXPRESSION_REGEX, (match) => `${LRI}${match}${PDI}`);
}

/**
 * Converts a single logical RTL Hebrew line (possibly containing mixed numbers,
 * shekel amounts, formulas, dates, apartment units like "9א", references,
 * parentheses, and English emails) into visual left-to-right order for PDFKit.
 */
export function toVisualRtl(line: string): string {
  if (!line) return '';
  const prepared = isolateLtrExpressions(line);
  const levels = bidi.getEmbeddingLevels(prepared, 'rtl');
  const reordered = bidi.getReorderedString(prepared, levels);
  // Remove Unicode BiDi control characters so PDF font rendering never emits missing-glyph boxes
  return reordered.replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '');
}

/**
 * Splits a logical RTL paragraph into wrapped lines BEFORE BiDi reordering.
 * This ensures line 1 always contains the start of the Hebrew sentence and subsequent lines follow naturally.
 */
export function wrapLogicalLines(
  text: string,
  maxWidth: number,
  measureWidth: (visualLine: string) => number
): string[] {
  if (!text) return [''];
  const rawParagraphs = String(text).split(/\r?\n/);
  const result: string[] = [];

  for (const para of rawParagraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      result.push('');
      continue;
    }

    const words = trimmed.split(/\s+/);
    let currentLine = '';

    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (measureWidth(toVisualRtl(candidate)) <= maxWidth || !currentLine) {
        // Handle a single token longer than maxWidth (e.g. very long URL)
        if (!currentLine && measureWidth(toVisualRtl(word)) > maxWidth) {
          let chunk = '';
          for (const ch of [...word]) {
            const nextChunk = chunk + ch;
            if (chunk && measureWidth(toVisualRtl(nextChunk)) > maxWidth) {
              result.push(chunk);
              chunk = ch;
            } else {
              chunk = nextChunk;
            }
          }
          currentLine = chunk;
        } else {
          currentLine = candidate;
        }
      } else {
        result.push(currentLine);
        currentLine = word;
      }
    }

    if (currentLine) {
      result.push(currentLine);
    }
  }

  return result;
}

/**
 * Formats an ISO date ("YYYY-MM-DD" or ISO timestamp) as "DD/MM/YYYY".
 */
export function formatPdfDate(isoDate: string): string {
  if (!isoDate) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

const HEBREW_MONTHS = [
  'ינואר',
  'פברואר',
  'מרץ',
  'אפריל',
  'מאי',
  'יוני',
  'יולי',
  'אוגוסט',
  'ספטמבר',
  'אוקטובר',
  'נובמבר',
  'דצמבר'
];

/**
 * Formats "YYYY-MM" into readable Hebrew month + year (e.g., "אוקטובר 2026").
 */
export function formatPdfMonth(yyyyMm: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(String(yyyyMm || '').trim());
  if (!match) return yyyyMm;
  const idx = Number(match[2]) - 1;
  const monthName = HEBREW_MONTHS[idx] || match[2];
  return `${monthName} ${match[1]}`;
}

/**
 * Formats integer agorot as "₪1,680.00" (or "-₪140.00").
 */
export function formatPdfShekels(agorot: number): string {
  const rounded = Math.round(agorot || 0);
  const sign = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const withCommas = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}₪${withCommas}.${frac}`;
}
