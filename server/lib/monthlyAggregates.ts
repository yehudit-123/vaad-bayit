import type { Transaction } from 'firebase-admin/firestore';
import { adminDb, cleanFirestoreData } from './firebase';
import type { BuildingExpense, LedgerEntry } from '../../src/types';
import {
  applyDelta,
  buildMonthlyAggregates,
  deltasForChanges,
  emptyMonthlyAggregate,
  netFlowBefore,
  normalizeAggregate,
  type ExpenseChange,
  type LedgerChange,
  type MonthlyAggregate
} from '../../src/domain/monthlyAggregates';
import { HISTORY_START_DATE } from '../../src/domain/historyStart';

/**
 * Server side of the monthly report aggregates (`report_months/{YYYY-MM}`), see
 * src/domain/monthlyAggregates.ts. Clients never read or write these documents directly.
 */
export const REPORT_MONTHS = 'report_months';
const BUILDING_CONFIG_REFS = [
  () => adminDb.collection('buildings').doc('building_main'),
  () => adminDb.collection('building').doc('main')
];

export const DEFAULT_OPENING_BALANCE_DATE = HISTORY_START_DATE;

export interface OpeningBalanceSetting {
  amountAgorot: number | null; // null until the admin sets it
  date: string; // YYYY-MM-DD
}

export function openingFromBuildingData(data: any): OpeningBalanceSetting {
  const amount = data?.openingBankBalanceAgorot;
  const date = typeof data?.openingBankBalanceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.openingBankBalanceDate)
    ? data.openingBankBalanceDate
    : DEFAULT_OPENING_BALANCE_DATE;
  return { amountAgorot: Number.isInteger(amount) ? amount : null, date };
}

/** Opening bank balance setting (outside a transaction). */
export async function loadOpeningBalance(): Promise<OpeningBalanceSetting> {
  for (const ref of BUILDING_CONFIG_REFS) {
    const snap = await ref().get();
    if (snap.exists) return openingFromBuildingData(snap.data());
  }
  return { amountAgorot: null, date: DEFAULT_OPENING_BALANCE_DATE };
}

function hasCashBefore(delta: MonthlyAggregate, date: string): boolean {
  const month = date.slice(0, 7);
  const day = date.slice(8, 10);
  if (delta.month < month) {
    return delta.incomeAgorot !== 0 || delta.refundsAgorot !== 0 || delta.expensesAgorot !== 0;
  }
  if (delta.month === month) {
    return Object.entries(delta.dailyNetAgorot).some(([d, v]) => d < day && v !== 0);
  }
  return false;
}

export interface MonthlyAggregatePlan {
  months: string[];
  /** True when a change is dated before the opening-balance date: run rebuildAllSummaries after the commit. */
  needsFullRebuild: boolean;
  write: () => void;
}

/**
 * MUST be called inside `adminDb.runTransaction` BEFORE any write (Firestore reads-before-writes).
 * Reads only the affected month documents (and the building config), and returns `write()`
 * to apply contribution(after) - contribution(before) in the same transaction.
 */
export async function prepareMonthlyAggregateUpdate(
  tx: Transaction,
  changes: { ledger?: LedgerChange[]; expenses?: ExpenseChange[] },
  nowIso = new Date().toISOString()
): Promise<MonthlyAggregatePlan> {
  const deltas = deltasForChanges(changes.ledger, changes.expenses);
  const months = [...deltas.keys()].sort();
  if (months.length === 0) return { months, needsFullRebuild: false, write: () => {} };

  const refs = months.map((m) => adminDb.collection(REPORT_MONTHS).doc(m));
  const [configSnap, ...monthSnaps] = await Promise.all([
    tx.get(BUILDING_CONFIG_REFS[0]()),
    ...refs.map((r) => tx.get(r))
  ]);
  const opening = openingFromBuildingData(configSnap.exists ? configSnap.data() : null);
  const needsFullRebuild = months.some((m) => hasCashBefore(deltas.get(m)!, opening.date));

  const next = months.map((m, i) => {
    const current = monthSnaps[i].exists
      ? ({ ...emptyMonthlyAggregate(m), ...(monthSnaps[i].data() as MonthlyAggregate) })
      : emptyMonthlyAggregate(m);
    return applyDelta(current, deltas.get(m)!, 1);
  });

  return {
    months,
    needsFullRebuild,
    write: () => {
      next.forEach((agg, i) => tx.set(refs[i], cleanFirestoreData({ ...agg, updatedAt: nowIso })));
    }
  };
}

/**
 * Full rebuild from all ledger entries and expenses (backfill, bulk import, demo seed, admin
 * rebuild). Writes only the months whose content changed and deletes months that no longer
 * have any data. Called from rebuildAllSummaries, which already holds all the data.
 */
export async function writeAllMonthlyAggregates(
  ledger: LedgerEntry[],
  expenses: BuildingExpense[],
  nowIso = new Date().toISOString()
): Promise<{ aggregates: MonthlyAggregate[]; written: number; deleted: number }> {
  const computed = buildMonthlyAggregates(ledger, expenses);
  const existingSnap = await adminDb.collection(REPORT_MONTHS).get();
  const existing = new Map(existingSnap.docs.map((d) => [d.id, d.data() as MonthlyAggregate]));

  const ops: Array<(b: FirebaseFirestore.WriteBatch) => void> = [];
  let written = 0;
  let deleted = 0;
  for (const [month, agg] of computed) {
    const prev = existing.get(month);
    if (prev && normalizeAggregate({ ...emptyMonthlyAggregate(month), ...prev }) === normalizeAggregate(agg)) continue;
    written++;
    ops.push((b) => b.set(adminDb.collection(REPORT_MONTHS).doc(month), cleanFirestoreData({ ...agg, updatedAt: nowIso })));
  }
  for (const month of existing.keys()) {
    if (!computed.has(month)) {
      deleted++;
      ops.push((b) => b.delete(adminDb.collection(REPORT_MONTHS).doc(month)));
    }
  }
  for (let i = 0; i < ops.length; i += 400) {
    const batch = adminDb.batch();
    ops.slice(i, i + 400).forEach((op) => op(batch));
    await batch.commit();
  }
  return { aggregates: [...computed.values()].sort((a, b) => a.month.localeCompare(b.month)), written, deleted };
}

/** Net cash flow dated before the opening-balance date (already contained in the opening balance). */
export function preOpeningNetFromData(ledger: LedgerEntry[], expenses: BuildingExpense[], openingDate: string): number {
  return netFlowBefore([...buildMonthlyAggregates(ledger, expenses).values()], openingDate);
}

/** Reads monthly aggregates for an inclusive month range (one query, at most ~12 docs per year). */
export async function readMonthlyAggregates(fromMonth: string, toMonth: string): Promise<MonthlyAggregate[]> {
  const snap = await adminDb
    .collection(REPORT_MONTHS)
    .where('month', '>=', fromMonth)
    .where('month', '<=', toMonth)
    .get();
  return snap.docs
    .map((d) => ({ ...emptyMonthlyAggregate(d.id), ...(d.data() as MonthlyAggregate) }))
    .sort((a, b) => a.month.localeCompare(b.month));
}

/** Compares stored aggregates with a full recompute (read-only). */
export async function checkMonthlyAggregatesConsistency(
  ledger: LedgerEntry[],
  expenses: BuildingExpense[]
): Promise<{ consistent: boolean; mismatchedMonths: string[] }> {
  const computed = buildMonthlyAggregates(ledger, expenses);
  const snap = await adminDb.collection(REPORT_MONTHS).get();
  const stored = new Map(snap.docs.map((d) => [d.id, { ...emptyMonthlyAggregate(d.id), ...(d.data() as MonthlyAggregate) }]));
  const months = new Set([...computed.keys(), ...stored.keys()]);
  const mismatchedMonths: string[] = [];
  for (const m of months) {
    const a = computed.get(m) || emptyMonthlyAggregate(m);
    const b = stored.get(m) || emptyMonthlyAggregate(m);
    if (normalizeAggregate(a) !== normalizeAggregate(b)) mismatchedMonths.push(m);
  }
  return { consistent: mismatchedMonths.length === 0, mismatchedMonths: mismatchedMonths.sort() };
}
