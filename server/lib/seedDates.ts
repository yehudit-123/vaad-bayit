/**
 * Dates for the demo seed: nothing in the demo data may be dated after "today" (Asia/Jerusalem).
 * Pure helpers (no database), shared by the ledger and expense seed builders and their tests.
 */

/** Today's date (YYYY-MM-DD) in Asia/Jerusalem. */
export function israelTodayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** The earlier of two YYYY-MM-DD dates. */
export function notAfter(date: string, latest: string): string {
  return date <= latest ? date : latest;
}

/** `${date}T${time}`, but never later than `nowIso` (a seeded record is never created in the future). */
export function seedTimestamp(date: string, time: string, nowIso: string): string {
  const iso = `${date}T${time}.000Z`;
  return iso <= nowIso ? iso : nowIso;
}
