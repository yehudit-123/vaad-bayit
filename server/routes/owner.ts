import express from 'express';
import { isPhoneType, normalizePhonesForType, resolveOwnerPhoneType } from '../../src/domain/israeliPhone';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import {
  buildOwnerAccountSummary,
  ownerSummaryToAllocationResult
} from '../../src/domain/summaries';
import { getCurrentIsraelMonth } from '../lib/summaryService';
import { readOwnerPaymentsPage } from '../lib/ownerPaymentsHistory';
import { requireBuildingUser, actorOf, type AuthenticatedRequest } from '../lib/authMiddleware';
import type {
  OwnerAccount,
  OwnerAccountSummary,
  Apartment,
  RateRecord,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord
} from '../../src/types/index';
import { HISTORY_START_MONTH } from '../../src/domain/historyStart';
import { bankDetailsFrom } from '../../src/domain/bankDetails';
import { serviceCallForOwner } from '../lib/serviceCallView';
import { buildingIdentityFrom } from '../../src/domain/buildingIdentity';

const router = express.Router();

export function sortAnnouncements(items: any[]): any[] {
  return [...items].sort((a, b) => {
    if (a.pinned && !b.pinned) return -1;
    if (!a.pinned && b.pinned) return 1;
    return String(b.publishedAt || b.createdAt || '').localeCompare(String(a.publishedAt || a.createdAt || ''));
  });
}

/**
 * Helper: Lazily builds and persists ONLY a single owner's summary if missing on cold start.
 */
async function ensureSingleOwnerSummary(
  ownerAccount: OwnerAccount,
  rates: RateRecord[]
): Promise<OwnerAccountSummary> {
  const currentMonth = getCurrentIsraelMonth();
  const [aptsSnap, ledgerSnap, occSnap, ownSnap] = await Promise.all([
    adminDb.collection('apartments').where('currentOwnerAccountId', '==', ownerAccount.id).get(),
    adminDb.collection('ledger').where('ownerAccountId', '==', ownerAccount.id).get(),
    adminDb.collection('occupancy_history').get(),
    adminDb.collection('ownership_history').where('ownerAccountId', '==', ownerAccount.id).get()
  ]);

  const ownerApts = aptsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as Apartment));
  const ownerLedger = ledgerSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LedgerEntry));
  const occRecords = occSnap.docs.map((d) => ({ id: d.id, ...d.data() } as OccupancyHistoryRecord));
  const ownRecords = ownSnap.docs.map((d) => ({ id: d.id, ...d.data() } as OwnershipHistoryRecord));

  const summary = buildOwnerAccountSummary({
    owner: ownerAccount,
    ownerApartments: ownerApts,
    rates,
    ownerLedger,
    occupancyRecords: occRecords,
    ownershipRecords: ownRecords,
    currentMonth
  });

  await adminDb
    .collection('owner_summaries')
    .doc(ownerAccount.id)
    .set(cleanFirestoreData(summary));

  return summary;
}

export function resolveScopedOwnerAccountId(
  req: AuthenticatedRequest,
  res: express.Response,
  requestedOwnerId: string
): string | null {
  const user = req.buildingUser;
  if (!user) {
    res.status(401).json({ error: 'נדרשת הזדהות במערכת' });
    return null;
  }
  if (user.isAdmin) {
    return requestedOwnerId || user.ownerAccountId || '';
  }
  if (!user.ownerAccountId) {
    res.status(403).json({ error: 'לא נמצא חשבון בעלים מורשה.' });
    return null;
  }
  if (requestedOwnerId && requestedOwnerId !== user.ownerAccountId) {
    res.status(403).json({ error: 'אין הרשאה לגשת לנתוני חשבון של דייר אחר.' });
    return null;
  }
  return user.ownerAccountId;
}

// 1. Owner Portal Aggregated Data Endpoint (~12-16 Firestore reads total, strictly < 30!)
router.get('/owner/portal-data', requireBuildingUser, async (req: AuthenticatedRequest, res) => {
  const reqOwnerId = req.query.ownerAccountId ? String(req.query.ownerAccountId).trim() : '';
  const reqEmail = req.query.email ? String(req.query.email).trim().toLowerCase() : '';
  const user = req.buildingUser!;

  try {
    let targetOwnerId = resolveScopedOwnerAccountId(req, res, reqOwnerId);
    if (targetOwnerId === null) return;

    if (!targetOwnerId && user.isAdmin && reqEmail) {
      const authUserSnap = await adminDb.collection('authorized_users').doc(reqEmail).get();
      if (authUserSnap.exists && authUserSnap.data()?.ownerAccountId) {
        targetOwnerId = String(authUserSnap.data()!.ownerAccountId);
      }
    }
    if (!targetOwnerId && user.isAdmin) {
      // Admin preview fallback when no owner selected yet: read just 1 summary doc
      const firstSnap = await adminDb.collection('owner_summaries').limit(1).get();
      if (!firstSnap.empty) {
        targetOwnerId = firstSnap.docs[0].id;
      } else {
        const firstOwnerSnap = await adminDb.collection('owner_accounts').limit(1).get();
        if (!firstOwnerSnap.empty) targetOwnerId = firstOwnerSnap.docs[0].id;
      }
    }

    if (!targetOwnerId) {
      return res.status(404).json({ error: 'לא נמצא חשבון בעלים מתאים' });
    }

    // Fetch ONLY this owner's account + precomputed summary + small bounded building resources (~13 reads total)
    const [
      ownerSnap,
      summarySnap,
      buildingMainSnap,
      buildingSummarySnap,
      annSnap,
      callsSnap,
      sharedDocsSnap,
      ratesSnap
    ] = await Promise.all([
      adminDb.collection('owner_accounts').doc(targetOwnerId).get(),
      adminDb.collection('owner_summaries').doc(targetOwnerId).get(),
      adminDb.collection('building').doc('main').get(),
      adminDb.collection('building_summary').doc('main').get(),
      adminDb.collection('announcements').limit(10).get(),
      adminDb.collection('service_calls').orderBy('createdAt', 'desc').limit(10).get(),
      adminDb.collection('documents').where('sharedWithOwners', '==', true).limit(15).get(),
      adminDb.collection('rates').limit(10).get()
    ]);

    if (!ownerSnap.exists) {
      return res.status(404).json({ error: 'לא נמצא חשבון בעלים מתאים' });
    }

    const ownerAccount = { id: ownerSnap.id, ...ownerSnap.data() } as OwnerAccount;
    const allRates: RateRecord[] = ratesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as RateRecord));

    const ownerSummary: OwnerAccountSummary = summarySnap.exists
      ? (summarySnap.data() as OwnerAccountSummary)
      : await ensureSingleOwnerSummary(ownerAccount, allRates);

    const allocation = ownerSummaryToAllocationResult(ownerSummary);

    // Reconstruct owned apartments from summary breakdown (0 extra Firestore reads!)
    const ownerApts: Apartment[] = (ownerSummary.apartmentsBreakdown || []).map((b) => ({
      id: b.apartmentId,
      apartmentNumber: b.apartmentNumber,
      entrance: b.entrance,
      entranceNumber: b.entranceNumber,
      floor: b.floor,
      isSplit: b.isSplit,
      splitEffectiveMonth: b.splitEffectiveMonth || null,
      currentMultiplier: b.currentMultiplier,
      currentOwnerAccountId: ownerAccount.id,
      ownerAccountId: ownerAccount.id,
      units: b.units
    }));

    // Recent payments preview from summary (full month ledger is fetched on demand via /owner/month-details)
    const recentLedgerEntries: LedgerEntry[] = (ownerSummary.recentPayments || []).map((p) => ({
      id: p.id,
      type: p.type,
      apartmentId: p.apartmentId,
      ownerAccountId: ownerAccount.id,
      effectiveMonth: p.effectiveMonth,
      date: p.date,
      amountAgorot: p.amountAgorot,
      paymentStatus: p.paymentStatus,
      paymentMethod: p.paymentMethod,
      paymentReference: p.paymentReference,
      description: p.description,
      ...(p.cancellationReason ? { cancellationReason: p.cancellationReason } : {}),
      createdAt: p.date,
      ...(p.receiptId ? { receiptId: p.receiptId } : {}),
      ...(p.receiptNumber ? { receiptNumber: p.receiptNumber } : {}),
      ...(p.receiptStatus ? { receiptStatus: p.receiptStatus } : {})
    }));

    const rawCalls = callsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const announcements = sortAnnouncements(annSnap.docs.map((d) => ({ id: d.id, ...d.data() })));

    const buildingData = buildingMainSnap.exists ? buildingMainSnap.data() : null;
    const transparencyEnabled =
      buildingData?.transparencyEnabled !== undefined
        ? Boolean(buildingData.transparencyEnabled)
        : true;

    const sharedDocuments = transparencyEnabled
      ? sharedDocsSnap.docs
          .map((d) => {
            const doc = d.data();
            return {
              id: d.id,
              title: String(doc.title || doc.fileName || 'מסמך'),
              folder: doc.folder || 'other',
              date: String(doc.date || ''),
              fileUrl: String(doc.fileUrl || ''),
              fileName: String(doc.fileName || 'document'),
              mimeType: doc.mimeType || undefined,
              notes: doc.notes || undefined,
              isExpenseInvoice: Boolean(doc.isExpenseInvoice),
              sharedWithOwners: true
            };
          })
          .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
      : [];

    // Synthetic earliest ownership record from summary so year-range filters work with 0 extra reads
    const ownershipRecords: OwnershipHistoryRecord[] = ownerApts.map((apt) => ({
      id: `summary-own-${apt.id}`,
      apartmentId: apt.id,
      ownerAccountId: ownerAccount.id,
      ownerName: ownerAccount.name,
      startDate: `${ownerSummary.earliestOwnershipStartMonth || HISTORY_START_MONTH}-01`,
      endDate: null,
      createdAdminEmail: 'system',
      createdAt: ownerSummary.updatedAt
    }));

    const bSum = buildingSummarySnap.exists ? (buildingSummarySnap.data() as any) : null;
    const transparencySummary = bSum
      ? {
          incomeThisMonthAgorot: Number(bSum.currentMonthCollectedAgorot || 0),
          expensesThisMonthAgorot: Number(bSum.currentMonthExpensesAgorot || 0),
          committeeBalanceAgorot: Number(bSum.committeeBalanceAgorot || 0),
          totalReserveAgorot: Number(bSum.committeeBalanceAgorot || 0),
          totalDebtAgorot: Number(bSum.totalDebtAgorot || 0),
          pendingStandingOrderDebtAgorot: Number(bSum.pendingStandingOrderDebtAgorot || 0),
          apartmentsWithDebtCount: Number(bSum.apartmentsWithDebtCount || 0),
          pendingStandingOrderApartmentsCount: Number(bSum.pendingStandingOrderApartmentsCount || 0),
          recentReceiptsCount: Number(bSum.currentMonthCounts?.paid || 0)
        }
      : null;

    return res.json({
      success: true,
      ownerAccount,
      ownerSummary,
      apartments: ownerApts,
      rates: allRates,
      specialCharges: [],
      ledgerEntries: recentLedgerEntries,
      // Same occupancy source as the admin screens (src/domain/occupancy.ts), from the summary.
      occupancyRecords: (ownerSummary.apartmentsBreakdown || []).flatMap((b) => b.occupancyRecords || []),
      ownershipRecords,
      announcements,
      sharedDocuments,
      transparencySummary,
      serviceCalls: rawCalls.map((c: any) =>
        // The admin's owner preview sees exactly what that owner sees.
        serviceCallForOwner(c, user.isAdmin && reqEmail ? reqEmail : user.email)
      ),
      allocation,
      buildingConfig: {
        name: buildingIdentityFrom(buildingData).name,
        address: buildingIdentityFrom(buildingData).address,
        city: buildingIdentityFrom(buildingData).city,
        ...bankDetailsFrom(buildingData),
        activeRateAgorot: buildingData?.activeRateAgorot || 14000,
        transparencyEnabled
      }
    });
  } catch (err: any) {
    console.error('[Server] owner/portal-data error:', err);
    return res.status(500).json({ error: 'שגיאה בטעינת נתוני פורטל דיירים: ' + err.message });
  }
});

// 1b. On-Demand Month Ledger Details for an Owner (authoritative owner_summaries statuses + FIFO allocated payments + cancelled payments)
router.get('/owner/month-details', requireBuildingUser, async (req: AuthenticatedRequest, res) => {
  const reqOwnerId = String(req.query.ownerAccountId || '').trim();
  const ownerAccountId = resolveScopedOwnerAccountId(req, res, reqOwnerId);
  if (ownerAccountId === null) return;
  const month = String(req.query.month || '').trim();
  const apartmentId = String(req.query.apartmentId || '').trim();

  if (!ownerAccountId || !/^\d{4}-\d{2}$/.test(month)) {
    return res.status(400).json({ error: 'מזהה חשבון וחודש (YYYY-MM) הינם שדות חובה' });
  }

  try {
    const [summarySnap, ledgerSnap] = await Promise.all([
      adminDb.collection('owner_summaries').doc(ownerAccountId).get(),
      adminDb.collection('ledger').where('ownerAccountId', '==', ownerAccountId).get()
    ]);

    const ownerSummary = summarySnap.exists
      ? (summarySnap.data() as OwnerAccountSummary)
      : null;

    const allEntries: LedgerEntry[] = ledgerSnap.docs.map(
      (d) => ({ id: d.id, ...d.data() } as LedgerEntry)
    );

    const year = month.slice(0, 4);
    const allMonthStatusesMap = ownerSummary?.monthStatusesByYear || {};

    // Collect ordered charge intervals from authoritative owner_summaries (oldest month first, apartmentNumber ascending)
    const flatCharges: Array<{
      apartmentId: string;
      apartmentNumber: number;
      month: string;
      required: number;
      allocated: number;
      status: any;
    }> = [];

    for (const yr of Object.keys(allMonthStatusesMap).sort()) {
      const byApt = allMonthStatusesMap[yr] || {};
      for (const [aptId, list] of Object.entries(byApt)) {
        for (const ms of list || []) {
          if (ms.isOutsideOwnership || ms.status === 'NOT_RELEVANT') continue;
          flatCharges.push({
            apartmentId: aptId,
            apartmentNumber: ms.apartmentNumber,
            month: ms.month,
            required: ms.requiredAmountAgorot || 0,
            allocated: ms.allocatedAmountAgorot || 0,
            status: ms
          });
        }
      }
    }
    flatCharges.sort((a, b) => {
      const cmp = a.month.localeCompare(b.month);
      return cmp !== 0 ? cmp : a.apartmentNumber - b.apartmentNumber;
    });

    // Determine the credit interval(s) covered by charges in the requested month (filtered by apartmentId if provided)
    const targetIntervals: Array<{ start: number; end: number; apartmentId: string }> = [];
    let runningChargeCursor = 0;
    for (const ch of flatCharges) {
      const start = runningChargeCursor;
      const end = start + ch.required;
      runningChargeCursor = end;
      if (ch.month === month && (!apartmentId || ch.apartmentId === apartmentId)) {
        if (ch.required > 0) {
          targetIntervals.push({ start, end, apartmentId: ch.apartmentId });
        }
      }
    }

    // Walk confirmed payments chronologically (net of refunds) to find exact FIFO contribution to this month
    const sortKey = (e: LedgerEntry) => {
      const d = String(e.date || (typeof e.createdAt === 'string' ? e.createdAt.slice(0, 10) : '') || e.effectiveMonth || '');
      return `${d}|${String(e.createdAt || '')}|${e.id}`;
    };

    const totalRefundsAgorot = allEntries.reduce((sum, e) => {
      if (e.type !== 'REFUND') return sum;
      const st = e.paymentStatus || e.status;
      if (st === 'CANCELLED') return sum;
      return sum + Math.abs(Math.round(e.amountAgorot || 0));
    }, 0);

    const confirmedPayments = allEntries
      .filter((e) => {
        if (e.type !== 'PAYMENT') return false;
        const st = e.paymentStatus || e.status;
        return st === 'CONFIRMED' || !st;
      })
      .sort((a, b) => sortKey(a).localeCompare(sortKey(b)));

    const allocatedByPaymentId = new Map<string, number>();
    let cumulativeCredit = 0;
    let remainingRefundToOffset = totalRefundsAgorot;

    for (const p of confirmedPayments) {
      let effectiveAmount = Math.abs(Math.round(p.amountAgorot || 0));
      if (remainingRefundToOffset > 0) {
        const offset = Math.min(effectiveAmount, remainingRefundToOffset);
        effectiveAmount -= offset;
        remainingRefundToOffset -= offset;
      }
      const pStart = cumulativeCredit;
      const pEnd = cumulativeCredit + effectiveAmount;
      cumulativeCredit = pEnd;

      if (effectiveAmount <= 0 || targetIntervals.length === 0) continue;

      let overlap = 0;
      for (const iv of targetIntervals) {
        overlap += Math.max(0, Math.min(iv.end, pEnd) - Math.max(iv.start, pStart));
      }
      if (overlap > 0) {
        allocatedByPaymentId.set(p.id, overlap);
      }
    }

    const resultMap = new Map<string, LedgerEntry & { allocatedToMonthAgorot?: number }>();

    // 1. Confirmed payments that actually allocated funds to this month
    for (const p of confirmedPayments) {
      const allocAmt = allocatedByPaymentId.get(p.id);
      if (allocAmt && allocAmt > 0) {
        resultMap.set(p.id, { ...p, allocatedToMonthAgorot: allocAmt });
      }
    }

    // 2. Cancelled or Expected payments associated with this month (by date, cancelledAt, or effectiveMonth)
    for (const e of allEntries) {
      if (apartmentId && e.apartmentId && e.apartmentId !== apartmentId) continue;

      const entryDateMonth = String(e.date || '').slice(0, 7);
      const cancelDateMonth = String(e.cancelledAt || '').slice(0, 7);
      const st = e.paymentStatus || e.status;

      if (e.type === 'PAYMENT' && st === 'CANCELLED') {
        if (
          entryDateMonth === month ||
          cancelDateMonth === month ||
          e.effectiveMonth === month
        ) {
          resultMap.set(e.id, { ...e, paymentStatus: 'CANCELLED', allocatedToMonthAgorot: 0 });
        }
      } else if (e.type === 'PAYMENT' && st === 'EXPECTED') {
        if (e.effectiveMonth === month || entryDateMonth === month) {
          resultMap.set(e.id, { ...e, allocatedToMonthAgorot: 0 });
        }
      } else if (
        e.type === 'SPECIAL_CHARGE' ||
        e.type === 'CHARGE_ADJUSTMENT' ||
        e.type === 'REFUND'
      ) {
        if (e.effectiveMonth === month || entryDateMonth === month) {
          resultMap.set(e.id, e);
        }
      }
    }

    const entries = Array.from(resultMap.values()).sort((a, b) =>
      String(b.date || b.createdAt || '').localeCompare(String(a.date || a.createdAt || ''))
    );

    // Authoritative month statuses for this month directly from owner_summaries
    const monthStatuses = Object.entries(allMonthStatusesMap[year] || {})
      .filter(([aptId]) => !apartmentId || aptId === apartmentId)
      .flatMap(([, list]) => (list || []).filter((m) => m.month === month));

    return res.json({
      success: true,
      ownerAccountId,
      month,
      monthStatuses,
      ownerBalanceAgorot: ownerSummary?.totalBalanceAgorot ?? null,
      entries
    });
  } catch (err: any) {
    console.error('[Server] owner/month-details error:', err);
    return res.status(500).json({ error: 'שגיאה בטעינת פירוט חודש: ' + err.message });
  }
});

// 1c. Owner payments history, 50 per page, newest month first ("טען עוד" asks for the next page).
// Query: ?ownerAccountId=&year=YYYY (optional)&cursor= (from the previous page)&withTotals=1
router.get('/owner/payments-history', requireBuildingUser, async (req: AuthenticatedRequest, res) => {
  try {
    const requestedOwnerId = String(req.query.ownerAccountId || '').trim();
    const targetOwnerId = resolveScopedOwnerAccountId(req, res, requestedOwnerId);
    if (targetOwnerId === null) return;

    if (!targetOwnerId) {
      return res.status(403).json({ error: 'לא נמצא חשבון בעלים מורשה.' });
    }

    const page = await readOwnerPaymentsPage({
      ownerAccountId: targetOwnerId,
      year: String(req.query.year || ''),
      cursor: String(req.query.cursor || ''),
      withTotals: req.query.withTotals === '1'
    });
    return res.json({ success: true, ownerAccountId: targetOwnerId, ...page });
  } catch (err: any) {
    console.error('[Server] owner/payments-history error:', err);
    return res.status(500).json({ error: 'שגיאה בטעינת היסטוריית תשלומים.' });
  }
});

// 2. Owner Profile Update Endpoint
router.post('/owner/profile', requireBuildingUser, async (req: AuthenticatedRequest, res) => {
  const { ownerAccountId: reqOwnerId, name, phones, phoneType } = req.body;
  const ownerAccountId = resolveScopedOwnerAccountId(req, res, String(reqOwnerId || '').trim());
  if (ownerAccountId === null) return;
  if (!ownerAccountId) {
    return res.status(400).json({ error: 'מזהה חשבון דייר הוא שדה חובה' });
  }
  if (phoneType !== undefined && !isPhoneType(phoneType)) {
    return res.status(400).json({ error: 'יש לבחור סוג טלפון: סמארטפון, או טלפון כשר או קווי' });
  }

  if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 100)) {
    return res.status(400).json({ error: 'יש להזין שם (עד 100 תווים).' });
  }
  if (phones !== undefined && (!Array.isArray(phones) || phones.length > 5)) {
    return res.status(400).json({ error: 'אפשר לשמור עד 5 מספרי טלפון.' });
  }

  const now = new Date().toISOString();
  const updateData: Record<string, any> = { updatedAt: now };

  if (name !== undefined) updateData.name = String(name).trim();

  // Phones and phone type are validated together: a smartphone (WhatsApp) needs a mobile number.
  if (Array.isArray(phones) || phoneType !== undefined) {
    let currentPhones: string[] = Array.isArray(phones) ? phones.map((p: unknown) => String(p)) : [];
    let effectiveType = phoneType;
    if (!Array.isArray(phones) || effectiveType === undefined) {
      const snap = await adminDb.collection('owner_accounts').doc(ownerAccountId).get();
      const current = (snap.data() || {}) as any;
      if (!Array.isArray(phones)) currentPhones = current.phones || [];
      if (effectiveType === undefined) effectiveType = resolveOwnerPhoneType(current);
    }
    const normalized = normalizePhonesForType(currentPhones, effectiveType);
    if (!normalized.ok) return res.status(400).json({ error: normalized.error });
    updateData.phones = normalized.phones;
    if (phoneType !== undefined) updateData.phoneType = phoneType;
  }

  try {
    await adminDb.collection('owner_accounts').doc(ownerAccountId).set(updateData, { merge: true });

    await adminDb.collection('audit_logs').add(cleanFirestoreData({
      timestamp: now,
      adminEmail: actorOf(req).email,
      adminUid: actorOf(req).uid,
      action: 'UPDATE_OWNER_PROFILE',
      entityType: 'owner_accounts',
      entityId: ownerAccountId,
      details: `עדכון פרטי פרופיל לחשבון דייר ${ownerAccountId}`,
      afterValue: updateData
    }));

    return res.json({ success: true, updateData });
  } catch (err: any) {
    console.error('[Server] update profile error:', err);
    return res.status(500).json({ error: 'שגיאה בעדכון פרופיל: ' + err.message });
  }
});

export default router;
