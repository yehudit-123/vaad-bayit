/**
 * Development-only client Firestore read tracker.
 * Tracks both direct Firestore SDK reads and server API reads (via X-Firestore-Reads header)
 * per screen load, plus persists daily direct Client SDK reads in localStorage (dev only)
 * without double-counting API reads that are already tallied on the server.
 */

export interface ClientScreenReadEntry {
  screen: string;
  source: string;
  reads: number;
  timestamp: string;
}

export interface DailyClientReadStats {
  date: string;
  clientReadsToday: number;
}

const STORAGE_KEY = 'vaad_dev_client_reads_v1';
const screenReads: Record<string, { total: number; events: ClientScreenReadEntry[] }> = {};

function getIsraelDateString(now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jerusalem',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value || '2026';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const d = parts.find((p) => p.type === 'day')?.value || '01';
    return `${y}-${m}-${d}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

function readDailyClientState(): DailyClientReadStats {
  const today = getIsraelDateString();
  if (typeof window === 'undefined' || !window.localStorage) {
    return { date: today, clientReadsToday: 0 };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { date: today, clientReadsToday: 0 };
    const parsed = JSON.parse(raw) as Partial<DailyClientReadStats>;
    if (parsed && parsed.date === today) {
      return {
        date: today,
        clientReadsToday: Math.max(0, Number(parsed.clientReadsToday || 0))
      };
    }
  } catch {
    // Ignore storage errors
  }
  return { date: today, clientReadsToday: 0 };
}

function writeDailyClientState(state: DailyClientReadStats): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function recordClientRead(screen: string, source: string, reads: number): void {
  if (!import.meta.env.DEV || reads <= 0) return;
  if (!screenReads[screen]) {
    screenReads[screen] = { total: 0, events: [] };
  }
  screenReads[screen].total += reads;
  screenReads[screen].events.push({
    screen,
    source,
    reads,
    timestamp: new Date().toISOString()
  });

  // Only add direct Client SDK reads (source !== 'api') to daily client total so server API reads are never double-counted
  if (source !== 'api') {
    const current = readDailyClientState();
    writeDailyClientState({
      date: current.date,
      clientReadsToday: current.clientReadsToday + reads
    });
  }

  if (typeof window !== 'undefined') {
    (window as any).__FIRESTORE_READ_STATS__ = screenReads;
  }
}

export function recordClientReads(source: string, reads: number): void;
export function recordClientReads(screen: string, source: string, reads: number): void;
export function recordClientReads(arg1: string, arg2: string | number, arg3?: number): void {
  if (typeof arg2 === 'number') {
    recordClientRead(arg1, arg1, arg2);
  } else if (typeof arg3 === 'number') {
    recordClientRead(arg1, arg2, arg3);
  }
}

export function getDailyClientReadStats(): DailyClientReadStats {
  if (!import.meta.env.DEV) {
    return { date: getIsraelDateString(), clientReadsToday: 0 };
  }
  return readDailyClientState();
}

export function resetDailyClientReads(): DailyClientReadStats {
  const fresh: DailyClientReadStats = {
    date: getIsraelDateString(),
    clientReadsToday: 0
  };
  writeDailyClientState(fresh);
  return fresh;
}

export function getClientReadStats() {
  return screenReads;
}
