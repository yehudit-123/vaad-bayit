import express from 'express';
import { adminDb } from '../lib/firebase';
import { requireAdminUser } from '../lib/authMiddleware';
import { rebuildAllSummaries } from '../lib/summaryService';
import {
  evaluateRecurringExpenseAlerts,
  resolveExpenseMonth
} from '../../src/domain/expensesAndBudget';
import { compareApartments } from '../../src/domain/apartmentLabel';
import type {
  Apartment,
  BuildingExpense,
  BuildingSummaryDoc,
  OwnerAccountSummary,
  RateRecord,
  RecurringExpense,
  ServiceCall,
  LedgerEntry,
  DashboardLiveSummary
} from '../../src/types/index';
import { buildingIdentityFrom } from '../../src/domain/buildingIdentity';

const router = express.Router();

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

export function normalizeExpenseDoc(id: string, raw: Record<string, any>): BuildingExpense {
  const date =
    typeof raw.date === 'string' && raw.date.length >= 10
      ? raw.date.slice(0, 10)
      : raw.month && /^\d{4}-\d{2}$/.test(raw.month)
        ? `${raw.month}-01`
        : '';
  const month = resolveExpenseMonth({ month: raw.month, date });
  return {
    id,
    month,
    date,
    amountAgorot: Math.round(Number(raw.amountAgorot || 0)),
    category: String(raw.category || 'אחר'),
    description: String(raw.description || ''),
    supplierName: raw.supplierName || undefined,
    paymentMethod: raw.paymentMethod || 'BANK_TRANSFER',
    paymentReference: raw.paymentReference || undefined,
    invoiceUrl: raw.invoiceUrl || undefined,
    invoiceStoragePath: raw.invoiceStoragePath || undefined,
    invoiceFileName: raw.invoiceFileName || undefined,
    isRecurring: Boolean(raw.isRecurring),
    recurringExpenseId: raw.recurringExpenseId || undefined,
    recordedFromBankImport: Boolean(raw.recordedFromBankImport),
    relatedApartmentId: raw.relatedApartmentId || undefined,
    relatedOwnerAccountId: raw.relatedOwnerAccountId || undefined,
    relatedRefundEntryId: raw.relatedRefundEntryId || undefined,
    createdAt: raw.createdAt || '',
    updatedAt: raw.updatedAt || undefined,
    createdByAdmin: raw.createdByAdmin || undefined
  };
}

async function loadSummariesOrBuild(currentMonth: string): Promise<{
  buildingSummary: BuildingSummaryDoc;
  ownerSummaries: OwnerAccountSummary[];
}> {
  const [buildingSnap, ownerSummariesSnap] = await Promise.all([
    adminDb.collection('building_summary').doc('main').get(),
    adminDb.collection('owner_summaries').get()
  ]);

  if (
    buildingSnap.exists &&
    !ownerSummariesSnap.empty &&
    (buildingSnap.data() as BuildingSummaryDoc).currentMonth === currentMonth
  ) {
    return {
      buildingSummary: buildingSnap.data() as BuildingSummaryDoc,
      ownerSummaries: ownerSummariesSnap.docs.map((d) => d.data() as OwnerAccountSummary)
    };
  }

  // Lazy cold-start or month-rollover rebuild (runs once per month, never on normal reads)
  const rebuilt = await rebuildAllSummaries();
  return {
    buildingSummary: rebuilt.buildingSummary,
    ownerSummaries: rebuilt.ownerSummaries
  };
}

/**
 * Low-read Admin Overview endpoint (~55-65 reads total, strictly < 100 reads!).
 * Powers AdminLayout + DashboardScreen + CalendarPaymentsScreen with ZERO full-ledger reads.
 */
router.get('/admin/overview', requireAdminUser, async (_req, res) => {
  try {
    const todayIso = getIsraelTodayIso();
    const currentMonth = todayIso.slice(0, 7);

    const [
      { buildingSummary, ownerSummaries },
      aptsSnap,
      ratesSnap,
      recSnap,
      currentMonthExpSnap,
      openCallsSnap,
      draftSnap,
      buildingConfigSnap,
      occSnap
    ] = await Promise.all([
      loadSummariesOrBuild(currentMonth),
      adminDb.collection('apartments').get(),
      adminDb.collection('rates').get(),
      adminDb.collection('recurring_expenses').get(),
      adminDb.collection('expenses').where('month', '==', currentMonth).get(),
      adminDb.collection('service_calls').where('status', 'in', ['NEW', 'IN_PROGRESS']).limit(20).get(),
      adminDb.collection('bank_import_drafts').doc('current_draft').get(),
      adminDb.collection('building').doc('main').get(),
      // Split-unit occupancy (a few dozen records at most): every admin screen reads it through
      // the shared function in src/domain/occupancy.ts, so it comes with the first load.
      adminDb.collection('occupancy_history').get()
    ]);

    const occupancyRecords = occSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    const apartments: Apartment[] = aptsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() } as Apartment))
      .sort(compareApartments);

    const rates: RateRecord[] = ratesSnap.docs
      .map((d) => ({ id: d.id, ...d.data() } as RateRecord))
      .sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth));

    const currentMonthExpenses = currentMonthExpSnap.docs
      .map((d) => normalizeExpenseDoc(d.id, d.data()))
      .sort((a, b) => (b.date || b.month || '').localeCompare(a.date || a.month || ''));

    const recurringExpenses: RecurringExpense[] = recSnap.docs
      .map((d) => ({ id: d.id, ...d.data() } as RecurringExpense))
      .sort((a, b) => (a.expectedDayOfMonth || 1) - (b.expectedDayOfMonth || 1));

    const recurringAlerts = evaluateRecurringExpenseAlerts(
      recurringExpenses,
      currentMonthExpenses,
      currentMonth,
      todayIso
    );

    const openCalls = openCallsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as ServiceCall));
    const newCalls = openCalls.filter((c) => c.status === 'NEW');
    const inProgressCalls = openCalls.filter((c) => c.status === 'IN_PROGRESS');
    const latestOpen = openCalls
      .slice()
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, 5)
      .map((c) => ({
        id: c.id,
        description: c.description,
        entrance: c.entrance,
        location: c.location,
        status: c.status,
        createdAt: String(c.createdAt || '')
      }));

    const draftData = draftSnap.exists ? draftSnap.data() : null;
    const draftRows = Array.isArray(draftData?.rows) ? draftData.rows : [];
    const draftUnmatchedCount = draftRows.filter(
      (r: any) => r.classification === 'UNMATCHED' || (!r.approved && !r.isDuplicate)
    ).length;

    const latestImport = buildingSummary.latestBankImport || null;
    const importedThisMonth = Boolean(
      latestImport &&
        (latestImport.createdAt.startsWith(currentMonth) ||
          latestImport.dateRangeEnd.startsWith(currentMonth))
    );

    const alertDays = Number(buildingConfigSnap.exists ? buildingConfigSnap.data()?.standingOrderAlertDays : 5) || 5;

    const liveSummary: DashboardLiveSummary = {
      currentMonth,
      expenses: currentMonthExpenses,
      recurringExpenses,
      recurringAlerts,
      serviceCalls: {
        newCount: newCalls.length,
        inProgressCount: inProgressCalls.length,
        totalOpen: openCalls.length,
        latestOpen
      },
      bankImport: {
        hasDraft: draftRows.length > 0,
        draftUnmatchedCount,
        draftTotalRows: draftRows.length,
        draftUpdatedAt: draftData?.updatedAt || null,
        latestImport,
        importedThisMonth
      },
      unconfirmedStandingOrders: {
        count: buildingSummary.expectedPendingCount,
        overdueCount: buildingSummary.expectedPendingCount,
        alertDays,
        totalAgorot: buildingSummary.expectedPendingAgorot
      }
    };

    return res.json({
      success: true,
      // Building identity from the settings document read above (no extra read).
      building: buildingIdentityFrom(buildingConfigSnap.exists ? buildingConfigSnap.data() : null),
      buildingSummary,
      occupancyRecords,
      ownerSummaries,
      apartments,
      rates,
      liveSummary
    });
  } catch (err: any) {
    console.error('[AdminOverview] error:', err);
    return res.status(500).json({ error: 'שגיאה בטעינת נתוני לוח הבקרה: ' + err.message });
  }
});

/**
 * Low-read Payments Table overview (~47 reads total, strictly < 100 reads!).
 */
router.get('/admin/payments-overview', requireAdminUser, async (_req, res) => {
  try {
    const currentMonth = getIsraelTodayIso().slice(0, 7);
    const [{ buildingSummary, ownerSummaries }, aptsSnap, ratesSnap] = await Promise.all([
      loadSummariesOrBuild(currentMonth),
      adminDb.collection('apartments').get(),
      adminDb.collection('rates').get()
    ]);

    const apartments: Apartment[] = aptsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() } as Apartment))
      .sort(compareApartments);

    const rates: RateRecord[] = ratesSnap.docs
      .map((d) => ({ id: d.id, ...d.data() } as RateRecord))
      .sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth));

    return res.json({
      success: true,
      buildingSummary,
      ownerSummaries,
      apartments,
      rates
    });
  } catch (err: any) {
    console.error('[PaymentsOverview] error:', err);
    return res.status(500).json({ error: 'שגיאה בטעינת טבלת תשלומים: ' + err.message });
  }
});

/**
 * Scoped live dashboard summary endpoint (~12 reads total).
 */
router.get('/admin/dashboard-summary', requireAdminUser, async (_req, res) => {
  try {
    const todayIso = getIsraelTodayIso();
    const currentMonth = todayIso.slice(0, 7);

    const [
      expSnap,
      recSnap,
      callsSnap,
      draftSnap,
      buildingSummarySnap,
      buildingSnap
    ] = await Promise.all([
      adminDb.collection('expenses').where('month', '==', currentMonth).get(),
      adminDb.collection('recurring_expenses').get(),
      adminDb.collection('service_calls').where('status', 'in', ['NEW', 'IN_PROGRESS']).limit(20).get(),
      adminDb.collection('bank_import_drafts').doc('current_draft').get(),
      adminDb.collection('building_summary').doc('main').get(),
      adminDb.collection('building').doc('main').get()
    ]);

    const expenses = expSnap.docs
      .map((d) => normalizeExpenseDoc(d.id, d.data()))
      .sort((a, b) => (b.date || b.month || '').localeCompare(a.date || a.month || ''));

    const recurringExpenses: RecurringExpense[] = recSnap.docs
      .map((d) => ({ id: d.id, ...d.data() } as RecurringExpense))
      .sort((a, b) => (a.expectedDayOfMonth || 1) - (b.expectedDayOfMonth || 1));

    const recurringAlerts = evaluateRecurringExpenseAlerts(
      recurringExpenses,
      expenses,
      currentMonth,
      todayIso
    );

    const calls = callsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as ServiceCall));
    const newCalls = calls.filter((c) => c.status === 'NEW');
    const inProgressCalls = calls.filter((c) => c.status === 'IN_PROGRESS');
    const latestOpen = calls
      .slice()
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, 5)
      .map((c) => ({
        id: c.id,
        description: c.description,
        entrance: c.entrance,
        location: c.location,
        status: c.status,
        createdAt: String(c.createdAt || '')
      }));

    const draftData = draftSnap.exists ? draftSnap.data() : null;
    const draftRows = Array.isArray(draftData?.rows) ? draftData.rows : [];
    const draftUnmatchedCount = draftRows.filter(
      (r: any) => r.classification === 'UNMATCHED' || (!r.approved && !r.isDuplicate)
    ).length;

    const bSum = buildingSummarySnap.exists ? (buildingSummarySnap.data() as BuildingSummaryDoc) : null;
    let latestImport = bSum?.latestBankImport || null;
    if (!latestImport && !bSum) {
      const latestSnap = await adminDb
        .collection('bank_imports')
        .orderBy('createdAt', 'desc')
        .limit(1)
        .get();
      if (!latestSnap.empty) {
        const raw = latestSnap.docs[0].data() as any;
        latestImport = {
          id: latestSnap.docs[0].id,
          dateRangeStart: String(raw.dateRangeStart || ''),
          dateRangeEnd: String(raw.dateRangeEnd || ''),
          closingBalanceAgorot: Number(raw.closingBalanceAgorot || 0),
          createdAt: String(raw.createdAt || '')
        };
      }
    }

    const importedThisMonth = Boolean(
      latestImport &&
        (latestImport.createdAt.startsWith(currentMonth) ||
          latestImport.dateRangeEnd.startsWith(currentMonth))
    );

    const alertDays = Number(buildingSnap.exists ? buildingSnap.data()?.standingOrderAlertDays : 5) || 5;
    let expectedCount = bSum?.expectedPendingCount ?? 0;
    let totalExpectedAgorot = bSum?.expectedPendingAgorot ?? 0;
    let overdueCount = expectedCount;

    if (!bSum) {
      const ledgerSnap = await adminDb
        .collection('ledger')
        .where('paymentStatus', '==', 'EXPECTED')
        .get();
      const expectedEntries = ledgerSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LedgerEntry));
      expectedCount = expectedEntries.length;
      overdueCount = 0;
      totalExpectedAgorot = 0;
      const nowMs = Date.now();
      for (const e of expectedEntries) {
        totalExpectedAgorot += Math.round(e.amountAgorot || 0);
        const createdMs = new Date(e.date || e.createdAt || '').getTime();
        if (!Number.isNaN(createdMs) && (nowMs - createdMs) / (1000 * 60 * 60 * 24) >= alertDays) {
          overdueCount++;
        }
      }
    }

    const summary: DashboardLiveSummary = {
      currentMonth,
      expenses,
      recurringExpenses,
      recurringAlerts,
      serviceCalls: {
        newCount: newCalls.length,
        inProgressCount: inProgressCalls.length,
        totalOpen: calls.length,
        latestOpen
      },
      bankImport: {
        hasDraft: draftRows.length > 0,
        draftUnmatchedCount,
        draftTotalRows: draftRows.length,
        draftUpdatedAt: draftData?.updatedAt || null,
        latestImport,
        importedThisMonth
      },
      unconfirmedStandingOrders: {
        count: expectedCount,
        overdueCount,
        alertDays,
        totalAgorot: totalExpectedAgorot
      }
    };

    return res.json({ success: true, summary });
  } catch (err: any) {
    console.error('[DashboardSummary] error:', err);
    return res.status(500).json({ error: 'שגיאה בטעינת נתוני לוח הבקרה: ' + err.message });
  }
});

export default router;
