/** Agorot as a shekel amount with two decimals, "‏1,680.00 ₪" (payment forms and dialogs). */
export function formatShekels(agorot: number): string {
  return new Intl.NumberFormat('he-IL', {
    style: 'currency',
    currency: 'ILS',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(agorot / 100);
}
