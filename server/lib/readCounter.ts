import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type express from 'express';

interface RequestReadContext {
  endpoint: string;
  reads: number;
  breakdown: Record<string, number>;
}

export interface EndpointReadStat {
  endpoint: string;
  calls: number;
  lastReads: number;
  maxReads: number;
  totalReads: number;
  lastBreakdown: Record<string, number>;
  lastAt: string;
}

export interface DailyReadSummary {
  date: string;
  /** Which database these reads went to: emulator reads are free and never count toward the quota. */
  dataMode: 'emulator' | 'live';
  quotaLimit: number;
  serverReadsToday: number;
  requestReadsToday: number;
  backgroundReadsToday: number;
  endpointStats: EndpointReadStat[];
}

interface PersistedDailyReads {
  date: string;
  requestReadsToday: number;
  backgroundReadsToday: number;
}

const DAILY_QUOTA_LIMIT = 50000;

function dataMode(): 'emulator' | 'live' {
  return process.env.FIRESTORE_EMULATOR_HOST ? 'emulator' : 'live';
}

// One daily file per database: emulator reads (free) never mix with live reads.
function dailyReadsFile(): string {
  return path.join(os.tmpdir(), `vaad-dev-firestore-reads-${dataMode()}.json`);
}

const readStorage = new AsyncLocalStorage<RequestReadContext>();
const endpointStats = new Map<string, EndpointReadStat>();
let isInstrumented = false;

function isDevMode(): boolean {
  return process.env.NODE_ENV !== 'production';
}

function shouldPersistDailyReads(): boolean {
  // Test servers (browser tests, unit tests) set VAAD_READ_METER_PERSIST=false so their reads
  // never land in the developer's daily total.
  return isDevMode() && !process.env.VITEST && process.env.NODE_ENV !== 'test' && process.env.VAAD_READ_METER_PERSIST !== 'false';
}

export function getIsraelDateString(now: Date = new Date()): string {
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

let dailyState: PersistedDailyReads = {
  date: getIsraelDateString(),
  requestReadsToday: 0,
  backgroundReadsToday: 0
};

function loadPersistedDailyReads(): void {
  if (!shouldPersistDailyReads()) return;
  try {
    if (!fs.existsSync(dailyReadsFile())) return;
    const raw = fs.readFileSync(dailyReadsFile(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedDailyReads>;
    const today = getIsraelDateString();
    if (parsed && parsed.date === today) {
      dailyState = {
        date: today,
        requestReadsToday: Math.max(0, Number(parsed.requestReadsToday || 0)),
        backgroundReadsToday: Math.max(0, Number(parsed.backgroundReadsToday || 0))
      };
    }
  } catch {
    // Ignore corrupt or inaccessible temp file in dev
  }
}

function persistDailyReads(): void {
  if (!shouldPersistDailyReads()) return;
  try {
    fs.writeFileSync(dailyReadsFile(), JSON.stringify(dailyState), 'utf8');
  } catch {
    // Best-effort persistence in dev
  }
}

function ensureCurrentDate(): void {
  const today = getIsraelDateString();
  if (dailyState.date !== today) {
    dailyState = {
      date: today,
      requestReadsToday: 0,
      backgroundReadsToday: 0
    };
    endpointStats.clear();
    persistDailyReads();
  }
}

loadPersistedDailyReads();

export function recordServerFirestoreRead(source: string, docCount: number): void {
  if (!isDevMode()) return;
  ensureCurrentDate();
  const billed = Math.max(1, docCount);
  const ctx = readStorage.getStore();
  if (ctx) {
    ctx.reads += billed;
    ctx.breakdown[source] = (ctx.breakdown[source] || 0) + billed;
    dailyState.requestReadsToday += billed;
  } else {
    dailyState.backgroundReadsToday += billed;
  }
  persistDailyReads();
}

export function getCurrentRequestReadCount(): number {
  return readStorage.getStore()?.reads || 0;
}

export function getEndpointReadStats(): EndpointReadStat[] {
  ensureCurrentDate();
  return Array.from(endpointStats.values()).sort((a, b) => b.totalReads - a.totalReads || b.lastReads - a.lastReads);
}

export function getDailyReadSummary(): DailyReadSummary {
  ensureCurrentDate();
  return {
    date: dailyState.date,
    dataMode: dataMode(),
    quotaLimit: DAILY_QUOTA_LIMIT,
    serverReadsToday: dailyState.requestReadsToday + dailyState.backgroundReadsToday,
    requestReadsToday: dailyState.requestReadsToday,
    backgroundReadsToday: dailyState.backgroundReadsToday,
    endpointStats: getEndpointReadStats()
  };
}

export function resetEndpointReadStats(): void {
  endpointStats.clear();
  dailyState = {
    date: getIsraelDateString(),
    requestReadsToday: 0,
    backgroundReadsToday: 0
  };
  persistDailyReads();
}

/** Billed reads of a snapshot: a query costs its documents (at least 1), a document or an aggregation 1. */
function billedReadsOf(snap: any): number {
  if (snap && typeof snap.size === 'number') return Math.max(1, snap.size);
  return 1;
}

function collectionOf(refOrQuery: any): string {
  if (typeof refOrQuery?.path === 'string') return refOrQuery.path.split('/')[0] || 'doc';
  return refOrQuery?._queryOptions?.collectionId || (typeof refOrQuery?.id === 'string' ? refOrQuery.id : 'query');
}

function wrapTransactionPrototype(txProto: any): void {
  if (!txProto || txProto.__readCountWrapped) return;
  txProto.__readCountWrapped = true;
  const origGet = txProto.get;
  const origGetAll = txProto.getAll;
  if (typeof origGet === 'function') {
    txProto.get = async function (refOrQuery: any, ...rest: any[]) {
      const snap = await origGet.call(this, refOrQuery, ...rest);
      recordServerFirestoreRead(`tx:${collectionOf(refOrQuery)}`, billedReadsOf(snap));
      return snap;
    };
  }
  if (typeof origGetAll === 'function') {
    txProto.getAll = async function (...args: any[]) {
      const snaps = await origGetAll.apply(this, args);
      const first = args.find((a) => a && typeof a.path === 'string');
      recordServerFirestoreRead(`tx:${collectionOf(first)}`, Array.isArray(snaps) ? snaps.length : 1);
      return snaps;
    };
  }
}

/**
 * Instruments the Admin SDK in development ONLY to count Firestore reads per HTTP request and per
 * day, without touching any connection settings. Covered: document reads (`doc.get()` and
 * `getAll()`, which `doc.get()` uses internally, so each document is counted once), query reads
 * (`query.get()`), and reads inside transactions (`tx.get()` / `tx.getAll()`). Not covered: reads
 * made by the browser's client SDK (counted separately in the browser) and realtime listeners.
 */
export function instrumentFirestoreReadsForDev(adminDb: any): void {
  if (!isDevMode() || isInstrumented || !adminDb) return;
  isInstrumented = true;

  try {
    const firestoreProto = Object.getPrototypeOf(adminDb);
    const colRef = adminDb.collection('_read_counter_probe');
    const queryProto = Object.getPrototypeOf(Object.getPrototypeOf(colRef));

    if (firestoreProto && typeof firestoreProto.getAll === 'function' && !firestoreProto.__readCountWrapped) {
      const origGetAll = firestoreProto.getAll;
      firestoreProto.getAll = async function (...args: any[]) {
        const snaps = await origGetAll.apply(this, args);
        const first = args.find((a) => a && typeof a.path === 'string');
        recordServerFirestoreRead(`doc:${collectionOf(first)}`, Array.isArray(snaps) ? snaps.length : 1);
        return snaps;
      };
      firestoreProto.__readCountWrapped = true;
    }

    if (queryProto && typeof queryProto.get === 'function' && !queryProto.__readCountWrapped) {
      const origQueryGet = queryProto.get;
      queryProto.get = async function (...args: any[]) {
        const snap = await origQueryGet.apply(this, args);
        recordServerFirestoreRead(`query:${collectionOf(this)}`, billedReadsOf(snap));
        return snap;
      };
      queryProto.__readCountWrapped = true;
    }

    // Aggregation queries (`query.count().get()`): billed one read per up to 1,000 index entries counted.
    const aggregateProto = typeof colRef.count === 'function' ? Object.getPrototypeOf(colRef.count()) : null;
    if (aggregateProto && typeof aggregateProto.get === 'function' && !aggregateProto.__readCountWrapped) {
      const origAggregateGet = aggregateProto.get;
      aggregateProto.get = async function (...args: any[]) {
        const snap = await origAggregateGet.apply(this, args);
        const counted = Number(snap?.data?.()?.count || 0);
        recordServerFirestoreRead(`count:${collectionOf(this?._query)}`, Math.max(1, Math.ceil(counted / 1000)));
        return snap;
      };
      aggregateProto.__readCountWrapped = true;
    }

    // The Transaction class is reached through the first transaction (same SDK instance as adminDb).
    if (firestoreProto && typeof firestoreProto.runTransaction === 'function' && !firestoreProto.__txReadCountWrapped) {
      const origRun = firestoreProto.runTransaction;
      firestoreProto.runTransaction = function (updateFunction: any, ...rest: any[]) {
        return origRun.call(
          this,
          (tx: any) => {
            wrapTransactionPrototype(Object.getPrototypeOf(tx));
            return updateFunction(tx);
          },
          ...rest
        );
      };
      firestoreProto.__txReadCountWrapped = true;
    }
  } catch (err) {
    console.warn('[ReadCounter] Dev instrumentation skipped:', err);
  }
}

/**
 * Express middleware that tracks Firestore reads per API request in development
 * and exposes `X-Firestore-Reads` header + console log.
 */
export function firestoreReadCounterMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (!isDevMode() || !req.path.startsWith('/api')) {
    next();
    return;
  }

  const normalizedPath = req.path
    .replace(/\/apt-\d+/g, '/:apartmentId')
    .replace(/\/owner-[a-zA-Z0-9_-]+/g, '/:ownerId')
    .replace(/\/[a-zA-Z0-9_-]{18,}/g, '/:id');
  const endpoint = `${req.method} ${normalizedPath}`;
  const ctx: RequestReadContext = { endpoint, reads: 0, breakdown: {} };

  const origEnd = res.end.bind(res);
  (res as any).end = (...args: any[]) => {
    if (!res.headersSent) {
      res.setHeader('X-Firestore-Reads', String(ctx.reads));
    }
    if (ctx.reads > 0) {
      const prev = endpointStats.get(endpoint);
      endpointStats.set(endpoint, {
        endpoint,
        calls: (prev?.calls || 0) + 1,
        lastReads: ctx.reads,
        maxReads: Math.max(prev?.maxReads || 0, ctx.reads),
        totalReads: (prev?.totalReads || 0) + ctx.reads,
        lastBreakdown: { ...ctx.breakdown },
        lastAt: new Date().toISOString()
      });
      console.log(`[FirestoreReads] ${endpoint} -> ${ctx.reads} reads`, ctx.breakdown);
    }
    return origEnd(...args);
  };

  readStorage.run(ctx, () => next());
}
