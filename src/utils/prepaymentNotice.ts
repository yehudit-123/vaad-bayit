/**
 * Prepayment warnings from the server (SPEC A5: money that already arrived is always recorded;
 * the admin is warned when an owner's credit goes beyond 12 months). Any screen that records a
 * payment announces them; the admin layout shows them until dismissed.
 */
export const PREPAYMENT_WARNING_EVENT = 'app:prepayment-warnings';

export function announcePrepaymentWarnings(warnings: unknown): void {
  if (!Array.isArray(warnings) || warnings.length === 0) return;
  window.dispatchEvent(new CustomEvent(PREPAYMENT_WARNING_EVENT, { detail: warnings.map(String) }));
}
