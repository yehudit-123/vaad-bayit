import type { Transaction } from 'firebase-admin/firestore';
import {
  loadOpeningBalance,
  preOpeningNetFromData,
  writeAllMonthlyAggregates
} from './monthlyAggregates';
import { adminDb, cleanFirestoreData } from './firebase';
import {
  buildOwnerAccountSummary,
  buildBuildingSummary,
  applyOwnerSummaryDeltaToBuildingSummary,
  applyExpenseDeltaToBuildingSummary
} from '../../src/domain/summaries';
import { addMonths, resolveApartmentsForOwner } from '../../src/domain/allocation';
import { resolveExpenseMonth } from '../../src/domain/expensesAndBudget';
import type {
  Apartment,
  BuildingExpense,
  BuildingSummaryDoc,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnerAccount,
  OwnerAccountSummary,
  OwnershipHistoryRecord,
  RateRecord,
  SystemSetupStatusDoc
} from '../../src/types/index';
import { committeeDisplayName } from '../../src/domain/buildingIdentity';
import { getBuildingIdentity } from './buildingIdentity';

export function getIsraelTodayIso(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jerusalem',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback below
  }
  return new Date().toISOString().slice(0, 10);
}

export function getCurrentIsraelMonth(): string {
  return getIsraelTodayIso().slice(0, 7);
}

export function normalizeExpense(id: string, raw: Record<string, any>): BuildingExpense {
  const date =
    typeof raw.date === 'string' && raw.date.length >= 10
      ? raw.date.slice(0, 10)
      : raw.month && /^\d{4}-\d{2}$/.test(raw.month)
        ? `${raw.month}-01`
        : '';
  return {
    id,
    month: resolveExpenseMonth({ month: raw.month, date }),
    date,
    amountAgorot: Math.round(Number(raw.amountAgorot || 0)),
    category: String(raw.category || 'אחר'),
    description: String(raw.description || ''),
    relatedRefundEntryId: raw.relatedRefundEntryId || undefined,
    createdAt: raw.createdAt || ''
  };
}

export interface PendingLedgerOps {
  upsert?: LedgerEntry[];
  patch?: Array<{ id: string; fields: Partial<LedgerEntry> }>;
}

export interface TransactionalOwnerSummaryPlan {
  ownerData: OwnerAccount | null;
  prevOwnerSummary: OwnerAccountSummary | null;
  nextOwnerSummary: OwnerAccountSummary | null;
  nextBuildingSummary: BuildingSummaryDoc | null;
  needsFullRebuild: boolean;
  writeSummaries: () => void;
}

/**
 * MUST be called inside `adminDb.runTransaction` BEFORE any `tx.set`/`tx.update`/`tx.delete`.
 * Reads only the single owner's scoped documents + `building_summary/main`, computes
 * the updated `owner_summaries/{ownerAccountId}` and O(1) delta on `building_summary/main`,
 * and returns `writeSummaries()` to commit atomically with the ledger mutation.
 */
export async function prepareTransactionalOwnerSummaryUpdate(
  tx: Transaction,
  ownerAccountId: string,
  pendingOps: PendingLedgerOps,
  nowIso = new Date().toISOString(),
  overrides?: {
    apartments?: Apartment[];
    occupancyRecords?: OccupancyHistoryRecord[];
  }
): Promise<TransactionalOwnerSummaryPlan> {
  const currentMonth = getCurrentIsraelMonth();
  const nextMonth = addMonths(currentMonth, 1);

  const ownerRef = adminDb.collection('owner_accounts').doc(ownerAccountId);
  const ownerSummaryRef = adminDb.collection('owner_summaries').doc(ownerAccountId);
  const buildingSummaryRef = adminDb.collection('building_summary').doc('main');

  const [
    ownerSnap,
    aptsSnap,
    ratesSnap,
    ledgerSnap,
    occSnap,
    ownSnap,
    prevOwnerSummarySnap,
    prevBuildingSnap
  ] = await Promise.all([
    tx.get(ownerRef),
    tx.get(adminDb.collection('apartments').where('currentOwnerAccountId', '==', ownerAccountId)),
    tx.get(adminDb.collection('rates')),
    tx.get(adminDb.collection('ledger').where('ownerAccountId', '==', ownerAccountId)),
    tx.get(adminDb.collection('occupancy_history')),
    tx.get(adminDb.collection('ownership_history').where('ownerAccountId', '==', ownerAccountId)),
    tx.get(ownerSummaryRef),
    tx.get(buildingSummaryRef)
  ]);

  if (!ownerSnap.exists) {
    return {
      ownerData: null,
      prevOwnerSummary: null,
      nextOwnerSummary: null,
      nextBuildingSummary: null,
      needsFullRebuild: false,
      writeSummaries: () => {}
    };
  }

  const ownerData = { id: ownerSnap.id, ...ownerSnap.data() } as OwnerAccount;
  const ownershipRecords = ownSnap.docs.map((d) => ({ id: d.id, ...d.data() } as OwnershipHistoryRecord));

  // Collect apartments currently owned + any extra apartments referenced in ownership_history or owner.apartmentIds
  const aptMap = new Map<string, Apartment>();
  for (const d of aptsSnap.docs) {
    aptMap.set(d.id, { id: d.id, ...d.data() } as Apartment);
  }
  const extraAptIds = new Set<string>();
  for (const r of ownershipRecords) {
    if (r.apartmentId && !aptMap.has(r.apartmentId)) extraAptIds.add(r.apartmentId);
  }
  for (const aid of ownerData.apartmentIds || []) {
    if (aid && !aptMap.has(aid)) extraAptIds.add(aid);
  }
  if (extraAptIds.size > 0) {
    const extraSnaps = await Promise.all(
      Array.from(extraAptIds).map((id) => tx.get(adminDb.collection('apartments').doc(id)))
    );
    for (const s of extraSnaps) {
      if (s.exists) {
        aptMap.set(s.id, { id: s.id, ...s.data() } as Apartment);
      }
    }
  }
  if (overrides?.apartments) {
    for (const apt of overrides.apartments) {
      aptMap.set(apt.id, apt);
    }
  }

  const ownerApartments = resolveApartmentsForOwner(
    ownerData,
    Array.from(aptMap.values()),
    ownershipRecords
  );
  const rates = ratesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as RateRecord));

  const occMap = new Map<string, OccupancyHistoryRecord>();
  for (const d of occSnap.docs) {
    occMap.set(d.id, { id: d.id, ...d.data() } as OccupancyHistoryRecord);
  }
  if (overrides?.occupancyRecords) {
    for (const r of overrides.occupancyRecords) {
      occMap.set(r.id, r);
    }
  }
  const occupancyRecords = Array.from(occMap.values());

  const ledgerMap = new Map<string, LedgerEntry>();
  for (const d of ledgerSnap.docs) {
    ledgerMap.set(d.id, { id: d.id, ...d.data() } as LedgerEntry);
  }
  if (pendingOps.patch) {
    for (const p of pendingOps.patch) {
      const existing = ledgerMap.get(p.id);
      if (existing) {
        ledgerMap.set(p.id, { ...existing, ...p.fields });
      }
    }
  }
  if (pendingOps.upsert) {
    for (const entry of pendingOps.upsert) {
      ledgerMap.set(entry.id, entry);
    }
  }

  const ownerLedger = Array.from(ledgerMap.values());
  const nextOwnerSummary = buildOwnerAccountSummary({
    owner: ownerData,
    ownerApartments,
    rates,
    ownerLedger,
    occupancyRecords,
    ownershipRecords,
    currentMonth,
    nextMonth,
    nowIso
  });

  const prevOwnerSummary = prevOwnerSummarySnap.exists
    ? (prevOwnerSummarySnap.data() as OwnerAccountSummary)
    : null;
  const prevBuilding = prevBuildingSnap.exists
    ? (prevBuildingSnap.data() as BuildingSummaryDoc)
    : null;

  const canDeltaUpdateBuilding = Boolean(
    prevBuilding && prevBuilding.currentMonth === currentMonth
  );

  const nextBuildingSummary = canDeltaUpdateBuilding && prevBuilding
    ? applyOwnerSummaryDeltaToBuildingSummary(
        prevBuilding,
        prevOwnerSummary,
        nextOwnerSummary,
        nowIso
      )
    : null;

  return {
    ownerData,
    prevOwnerSummary,
    nextOwnerSummary,
    nextBuildingSummary,
    needsFullRebuild: !canDeltaUpdateBuilding,
    writeSummaries: () => {
      tx.set(ownerSummaryRef, cleanFirestoreData(nextOwnerSummary));
      if (nextBuildingSummary) {
        tx.set(buildingSummaryRef, cleanFirestoreData(nextBuildingSummary));
      }
    }
  };
}

/**
 * MUST be called inside `adminDb.runTransaction` BEFORE writes.
 * Updates `building_summary/main` atomically when a non-refund expense is created, updated, or deleted.
 */
export async function prepareTransactionalExpenseSummaryUpdate(
  tx: Transaction,
  deltaNonRefundAgorot: number,
  nowIso = new Date().toISOString()
): Promise<{ needsFullRebuild: boolean; writeBuildingSummary: () => void }> {
  const buildingSummaryRef = adminDb.collection('building_summary').doc('main');
  const snap = await tx.get(buildingSummaryRef);
  const currentMonth = getCurrentIsraelMonth();

  if (!snap.exists) {
    return { needsFullRebuild: true, writeBuildingSummary: () => {} };
  }
  const prevBuilding = snap.data() as BuildingSummaryDoc;
  if (prevBuilding.currentMonth !== currentMonth) {
    return { needsFullRebuild: true, writeBuildingSummary: () => {} };
  }

  const nextBuilding = applyExpenseDeltaToBuildingSummary(
    prevBuilding,
    deltaNonRefundAgorot,
    nowIso
  );

  return {
    needsFullRebuild: false,
    writeBuildingSummary: () => {
      tx.set(buildingSummaryRef, cleanFirestoreData(nextBuilding));
    }
  };
}

/**
 * Full deterministic rebuild of `owner_summaries/*`, `building_summary/main`,
 * and `system_meta/setup_status`. Used on seed, bulk import, rate change,
 * monthly charge generation, special charges, bank import commit, or month rollover.
 */
export async function rebuildAllSummaries(options?: {
  nowIso?: string;
  seededBy?: string;
}): Promise<{
  ownerSummaries: OwnerAccountSummary[];
  buildingSummary: BuildingSummaryDoc;
  setupStatus: SystemSetupStatusDoc;
}> {
  const nowIso = options?.nowIso || new Date().toISOString();
  const currentMonth = getCurrentIsraelMonth();
  const nextMonth = addMonths(currentMonth, 1);

  const [
    ownersSnap,
    aptsSnap,
    ratesSnap,
    ledgerSnap,
    occSnap,
    ownSnap,
    expSnap,
    latestImportSnap
  ] = await Promise.all([
    adminDb.collection('owner_accounts').get(),
    adminDb.collection('apartments').get(),
    adminDb.collection('rates').get(),
    adminDb.collection('ledger').get(),
    adminDb.collection('occupancy_history').get(),
    adminDb.collection('ownership_history').get(),
    adminDb.collection('expenses').get(),
    adminDb.collection('bank_imports').orderBy('createdAt', 'desc').limit(1).get()
  ]);

  const owners = ownersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as OwnerAccount));
  const apartments = aptsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as Apartment));
  const rates = ratesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as RateRecord));
  const allLedger = ledgerSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LedgerEntry));
  const occupancyRecords = occSnap.docs.map((d) => ({ id: d.id, ...d.data() } as OccupancyHistoryRecord));
  const ownershipRecords = ownSnap.docs.map((d) => ({ id: d.id, ...d.data() } as OwnershipHistoryRecord));
  const expenses = expSnap.docs.map((d) => normalizeExpense(d.id, d.data()));
  const opening = await loadOpeningBalance();

  const latestImportRaw = latestImportSnap.empty
    ? null
    : { id: latestImportSnap.docs[0].id, ...latestImportSnap.docs[0].data() } as any;
  const latestBankImport: BuildingSummaryDoc['latestBankImport'] = latestImportRaw
    ? {
        id: latestImportRaw.id,
        dateRangeStart: String(latestImportRaw.dateRangeStart || ''),
        dateRangeEnd: String(latestImportRaw.dateRangeEnd || ''),
        closingBalanceAgorot: Number.isInteger(latestImportRaw.closingBalanceAgorot)
          ? latestImportRaw.closingBalanceAgorot
          : null,
        createdAt: String(latestImportRaw.createdAt || '')
      }
    : null;

  // Group ledger & ownership by ownerAccountId in O(N)
  const ledgerByOwner = new Map<string, LedgerEntry[]>();
  for (const e of allLedger) {
    if (!e.ownerAccountId) continue;
    let list = ledgerByOwner.get(e.ownerAccountId);
    if (!list) {
      list = [];
      ledgerByOwner.set(e.ownerAccountId, list);
    }
    list.push(e);
  }

  const ownershipByOwner = new Map<string, OwnershipHistoryRecord[]>();
  for (const r of ownershipRecords) {
    if (!r.ownerAccountId) continue;
    let list = ownershipByOwner.get(r.ownerAccountId);
    if (!list) {
      list = [];
      ownershipByOwner.set(r.ownerAccountId, list);
    }
    list.push(r);
  }

  const ownerSummaries: OwnerAccountSummary[] = owners.map((owner) => {
    const ownerOwnRecords = ownershipByOwner.get(owner.id) || [];
    const ownerApartments = resolveApartmentsForOwner(owner, apartments, ownerOwnRecords);
    const ownerLedger = ledgerByOwner.get(owner.id) || [];
    return buildOwnerAccountSummary({
      owner,
      ownerApartments,
      rates,
      ownerLedger,
      occupancyRecords,
      ownershipRecords: ownerOwnRecords,
      currentMonth,
      nextMonth,
      nowIso
    });
  });

  const buildingSummary = buildBuildingSummary({
    ownerSummaries,
    apartments,
    rates,
    occupancyRecords,
    expenses,
    latestBankImport,
    currentMonth,
    nextMonth,
    nowIso,
    opening: { ...opening, preOpeningNetAgorot: preOpeningNetFromData(allLedger, expenses, opening.date) }
  });

  const entrancesSet = new Set(apartments.map((a) => a.entrance).filter(Boolean));
  const setupStatus: SystemSetupStatusDoc = {
    id: 'setup_status',
    initialized: apartments.length > 0,
    buildingName: committeeDisplayName(await getBuildingIdentity()),
    entrancesCount: entrancesSet.size || 3,
    apartmentsCount: apartments.length,
    unitsCount: buildingSummary.totalUnits,
    ownersCount: owners.length,
    ledgerEntriesCount: allLedger.length,
    summariesBuiltAt: nowIso,
    updatedAt: nowIso,
    ...(options?.seededBy ? { lastSeededAt: nowIso, seededAt: nowIso, seededBy: options.seededBy } : {})
  };

  const existingSummariesSnap = await adminDb.collection('owner_summaries').get();
  const validOwnerIds = new Set(ownerSummaries.map((s) => s.ownerAccountId));

  // Commit all summaries (and remove any orphaned summaries) in a single batch (well under 500 writes: ~23 docs)
  const batch = adminDb.batch();
  for (const docSnap of existingSummariesSnap.docs) {
    if (!validOwnerIds.has(docSnap.id)) {
      batch.delete(docSnap.ref);
    }
  }
  for (const s of ownerSummaries) {
    batch.set(adminDb.collection('owner_summaries').doc(s.ownerAccountId), cleanFirestoreData(s));
  }
  batch.set(adminDb.collection('building_summary').doc('main'), cleanFirestoreData(buildingSummary));
  batch.set(adminDb.collection('system_meta').doc('setup_status'), cleanFirestoreData(setupStatus), {
    merge: true
  });
  await batch.commit();

  // Monthly report aggregates (Stage 9): written only where they changed.
  await writeAllMonthlyAggregates(allLedger, expenses, nowIso);

  return { ownerSummaries, buildingSummary, setupStatus };
}
