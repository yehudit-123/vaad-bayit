import { adminDb } from './firebase';
import { checkMonthlyAggregatesConsistency, loadOpeningBalance, preOpeningNetFromData } from './monthlyAggregates';
import { getCurrentIsraelMonth, normalizeExpense } from './summaryService';
import { buildOwnerAccountSummary, buildBuildingSummary } from '../../src/domain/summaries';
import { addMonths, resolveApartmentsForOwner } from '../../src/domain/allocation';
import type {
  Apartment,
  BuildingSummaryDoc,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnerAccount,
  OwnerAccountSummary,
  OwnershipHistoryRecord,
  RateRecord
} from '../../src/types/index';

/**
 * Read-only consistency check: stored owner_summaries, building_summary and the monthly report
 * aggregates vs a full recompute from the canonical ledger and expenses.
 * Split out of summaryService.ts (600-line limit).
 */
export interface SummaryDiffItem {
  field: string;
  label: string;
  storedValue: string | number | null;
  computedValue: string | number | null;
}

export interface OwnerSummaryConsistencyDiff {
  ownerAccountId: string;
  ownerName: string;
  status: 'MISSING' | 'MISMATCH' | 'ORPHAN';
  diffs: SummaryDiffItem[];
}

export interface SummaryConsistencyReport {
  consistent: boolean;
  checkedAt: string;
  checkedOwnersCount: number;
  storedBuildingSummaryMissing: boolean;
  buildingDiffs: SummaryDiffItem[];
  ownerDiffs: OwnerSummaryConsistencyDiff[];
}

/**
 * Compares currently stored owner_summaries & building_summary/main against a fresh
 * full recomputation from the canonical `ledger` collection (read-only, no writes).
 */
export async function checkSummaryConsistency(): Promise<SummaryConsistencyReport> {
  const nowIso = new Date().toISOString();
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
    latestImportSnap,
    storedOwnersSnap,
    storedBuildingSnap
  ] = await Promise.all([
    adminDb.collection('owner_accounts').get(),
    adminDb.collection('apartments').get(),
    adminDb.collection('rates').get(),
    adminDb.collection('ledger').get(),
    adminDb.collection('occupancy_history').get(),
    adminDb.collection('ownership_history').get(),
    adminDb.collection('expenses').get(),
    adminDb.collection('bank_imports').orderBy('createdAt', 'desc').limit(1).get(),
    adminDb.collection('owner_summaries').get(),
    adminDb.collection('building_summary').doc('main').get()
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
    : ({ id: latestImportSnap.docs[0].id, ...latestImportSnap.docs[0].data() } as any);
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

  const ledgerByOwner = new Map<string, LedgerEntry[]>();
  for (const e of allLedger) {
    if (!e.ownerAccountId) continue;
    const list = ledgerByOwner.get(e.ownerAccountId) || [];
    list.push(e);
    ledgerByOwner.set(e.ownerAccountId, list);
  }

  const ownershipByOwner = new Map<string, OwnershipHistoryRecord[]>();
  for (const r of ownershipRecords) {
    if (!r.ownerAccountId) continue;
    const list = ownershipByOwner.get(r.ownerAccountId) || [];
    list.push(r);
    ownershipByOwner.set(r.ownerAccountId, list);
  }

  const computedOwnerSummaries = owners.map((owner) => {
    const ownerOwnRecords = ownershipByOwner.get(owner.id) || [];
    const ownerApartments = resolveApartmentsForOwner(owner, apartments, ownerOwnRecords);
    return buildOwnerAccountSummary({
      owner,
      ownerApartments,
      rates,
      ownerLedger: ledgerByOwner.get(owner.id) || [],
      occupancyRecords,
      ownershipRecords: ownerOwnRecords,
      currentMonth,
      nextMonth,
      nowIso
    });
  });

  const computedBuilding = buildBuildingSummary({
    ownerSummaries: computedOwnerSummaries,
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

  const storedOwnersMap = new Map<string, OwnerAccountSummary>();
  storedOwnersSnap.docs.forEach((d) => {
    storedOwnersMap.set(d.id, d.data() as OwnerAccountSummary);
  });

  const ownerDiffs: OwnerSummaryConsistencyDiff[] = [];
  const computedOwnerIds = new Set<string>();

  for (const comp of computedOwnerSummaries) {
    computedOwnerIds.add(comp.ownerAccountId);
    const stored = storedOwnersMap.get(comp.ownerAccountId);
    if (!stored) {
      ownerDiffs.push({
        ownerAccountId: comp.ownerAccountId,
        ownerName: comp.ownerName,
        status: 'MISSING',
        diffs: [
          {
            field: 'document',
            label: 'מסמך סיכום',
            storedValue: 'חסר',
            computedValue: 'קיים בחישוב'
          }
        ]
      });
      continue;
    }

    const diffs: SummaryDiffItem[] = [];
    const checkField = (field: string, label: string, a: string | number | null, b: string | number | null) => {
      if (a !== b) diffs.push({ field, label, storedValue: a, computedValue: b });
    };

    checkField('totalBalanceAgorot', 'יתרה כוללת (אג׳)', stored.totalBalanceAgorot ?? 0, comp.totalBalanceAgorot);
    checkField('totalDebtAgorot', 'בפיגור (אג׳)', stored.totalDebtAgorot ?? 0, comp.totalDebtAgorot);
    checkField(
      'pendingStandingOrderDebtAgorot',
      'ממתין להוראת קבע (אג׳)',
      stored.pendingStandingOrderDebtAgorot ?? 0,
      comp.pendingStandingOrderDebtAgorot ?? 0
    );
    checkField(
      'confirmedPaymentsNetAgorot',
      'סך תשלומים מאושרים נטו (אג׳)',
      stored.confirmedPaymentsNetAgorot ?? 0,
      comp.confirmedPaymentsNetAgorot
    );
    checkField('coveredUntilMonth', 'מכוסה עד חודש', stored.coveredUntilMonth ?? null, comp.coveredUntilMonth ?? null);
    checkField('expectedPendingCount', 'מספר הו״ק צפויות', stored.expectedPendingCount ?? 0, comp.expectedPendingCount);

    const currYear = currentMonth.slice(0, 4);
    const storedYearMap = stored.monthStatusesByYear?.[currYear] || {};
    const compYearMap = comp.monthStatusesByYear?.[currYear] || {};
    const allYearAptIds = Array.from(new Set([...Object.keys(storedYearMap), ...Object.keys(compYearMap)])).sort();
    for (const aptId of allYearAptIds) {
      const storedSig = (storedYearMap[aptId] || [])
        .map((m) => `${m.month}:${m.status}:${m.allocatedAmountAgorot}:${m.remainingDebtAgorot}`)
        .join('|');
      const compSig = (compYearMap[aptId] || [])
        .map((m) => `${m.month}:${m.status}:${m.allocatedAmountAgorot}:${m.remainingDebtAgorot}`)
        .join('|');
      if (storedSig !== compSig) {
        diffs.push({
          field: `monthStatusesByYear.${currYear}.${aptId}`,
          label: `סטטוסי חודשים ${currYear} (${aptId})`,
          storedValue: storedSig.slice(0, 120),
          computedValue: compSig.slice(0, 120)
        });
      }
    }

    if (diffs.length > 0) {
      ownerDiffs.push({
        ownerAccountId: comp.ownerAccountId,
        ownerName: comp.ownerName,
        status: 'MISMATCH',
        diffs
      });
    }
  }

  for (const [storedId, storedDoc] of storedOwnersMap.entries()) {
    if (!computedOwnerIds.has(storedId)) {
      ownerDiffs.push({
        ownerAccountId: storedId,
        ownerName: storedDoc.ownerName || storedId,
        status: 'ORPHAN',
        diffs: [
          {
            field: 'document',
            label: 'מסמך סיכום עודף',
            storedValue: 'קיים ב-owner_summaries',
            computedValue: 'לא קיים ב-owner_accounts'
          }
        ]
      });
    }
  }

  const buildingDiffs: SummaryDiffItem[] = [];
  const storedBuildingMissing = !storedBuildingSnap.exists;
  if (!storedBuildingMissing) {
    const sb = storedBuildingSnap.data() as BuildingSummaryDoc;
    const cmpB = (field: string, label: string, a: string | number | null, b: string | number | null) => {
      if (a !== b) buildingDiffs.push({ field, label, storedValue: a, computedValue: b });
    };
    cmpB('committeeBalanceAgorot', 'יתרת קופת הוועד (אג׳)', sb.committeeBalanceAgorot ?? 0, computedBuilding.committeeBalanceAgorot);
    cmpB('ledgerNetAgorot', 'הכנסות מאושרות נטו (אג׳)', sb.ledgerNetAgorot ?? 0, computedBuilding.ledgerNetAgorot);
    cmpB(
      'nonRefundExpensesTotalAgorot',
      'סך הוצאות הבניין (אג׳)',
      sb.nonRefundExpensesTotalAgorot ?? 0,
      computedBuilding.nonRefundExpensesTotalAgorot
    );
    cmpB('totalDebtAgorot', 'סך בפיגור (אג׳)', sb.totalDebtAgorot ?? 0, computedBuilding.totalDebtAgorot);
    cmpB(
      'pendingStandingOrderDebtAgorot',
      'ממתין להוראת קבע (אג׳)',
      sb.pendingStandingOrderDebtAgorot ?? 0,
      computedBuilding.pendingStandingOrderDebtAgorot ?? 0
    );
    cmpB('currentMonth', 'חודש שוטף בסיכום', sb.currentMonth || '', computedBuilding.currentMonth);
    cmpB(
      'currentMonthCollectedAgorot',
      'נגבה בחודש השוטף (אג׳)',
      sb.currentMonthCollectedAgorot ?? 0,
      computedBuilding.currentMonthCollectedAgorot
    );
    cmpB('expectedPendingCount', 'הו״ק ממתינות', sb.expectedPendingCount ?? 0, computedBuilding.expectedPendingCount);
  }

  const monthly = await checkMonthlyAggregatesConsistency(allLedger, expenses);
  if (!monthly.consistent) {
    buildingDiffs.push({
      field: 'report_months',
      label: 'סיכומים חודשיים לדוחות',
      storedValue: `חודשים לא תואמים: ${monthly.mismatchedMonths.join(', ')}`,
      computedValue: 'חישוב מלא מהכרטסת וההוצאות'
    });
  }

  return {
    consistent: !storedBuildingMissing && buildingDiffs.length === 0 && ownerDiffs.length === 0,
    checkedAt: nowIso,
    checkedOwnersCount: computedOwnerSummaries.length,
    storedBuildingSummaryMissing: storedBuildingMissing,
    buildingDiffs,
    ownerDiffs
  };
}

