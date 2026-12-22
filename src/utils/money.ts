/**
 * Financial utility strictly storing currency in integer agorot (100 agorot = 1 ILS).
 * Never uses floating point math for monetary calculations.
 */

/**
 * Format agorot integer into Hebrew NIS display string (e.g. 14000 agorot -> "₪140.00")
 */
export function formatAgorot(agorot: number): string {
  const isNegative = agorot < 0;
  const abs = Math.abs(Math.round(agorot));
  const shekels = Math.floor(abs / 100);
  const cents = abs % 100;
  const shekelFormatted = shekels.toLocaleString('he-IL');
  const centsFormatted = cents.toString().padStart(2, '0');
  return `${isNegative ? '-' : ''}₪${shekelFormatted}.${centsFormatted}`;
}

/**
 * Parses user input string (e.g. "140", "140.50", "₪ 140.00") into integer agorot
 */
export function parseToAgorot(input: string | number): number {
  if (typeof input === 'number') {
    return Math.round(input * 100);
  }
  const clean = input.replace(/[^\d.-]/g, '');
  if (!clean || clean === '-') return 0;

  const parts = clean.split('.');
  const shekels = parseInt(parts[0], 10) || 0;
  if (parts.length === 1) {
    return shekels * 100;
  }
  const centsRaw = parts[1].padEnd(2, '0').slice(0, 2);
  const cents = parseInt(centsRaw, 10) || 0;
  return shekels >= 0 ? shekels * 100 + cents : shekels * 100 - cents;
}

/**
 * Converts agorot to shekels string for input fields (e.g. 14000 -> "140.00")
 */
export function agorotToInputString(agorot: number): string {
  const shekels = (agorot / 100).toFixed(2);
  return shekels;
}
