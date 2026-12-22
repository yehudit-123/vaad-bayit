import express from 'express';
import { adminDb } from '../lib/firebase';
import { computeAllocation } from '../../src/domain/allocation';
import { ownerSummaryToAllocationResult } from '../../src/domain/summaries';
import type {
  RateRecord,
  LedgerEntry,
  NotificationQueueItem,
  OwnerAccount,
  OwnerAccountSummary,
  Apartment,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord
} from '../../src/types/index';
import { HISTORY_START_MONTH } from '../../src/domain/historyStart';

/**
 * Read-only ledger queries (admin-only via the access policy): account allocation,
 * scoped ledger entries and the notification queue. Split out of ledger.ts (600-line limit).
 */
const router = express.Router();

// 8. Account Allocation Calculation Endpoint (reads precomputed owner_summaries first = 1 read!)
router.post('/ledger/account-allocation', async (req, res) => {
  const { ownerAccountId, targetMonth, startMonth, endMonth } = req.body;
  if (!ownerAccountId) {
    return res.status(400).json({ error: 'ownerAccountId is required' });
  }

  try {
    // Fast path: if no custom range override, serve directly from precomputed owner_summaries (1 read)
    if (!targetMonth && !endMonth) {
      const summarySnap = await adminDb.collection('owner_summaries').doc(ownerAccountId).get();
      if (summarySnap.exists) {
        const summary = summarySnap.data() as OwnerAccountSummary;
        return res.json({
          success: true,
          allocation: ownerSummaryToAllocationResult(summary),
          fromSummary: true
        });
      }
    }

    const [ownerSnap, aptsSnap, ratesSnap, ledgerSnap, occupancySnap, ownershipSnap] = await Promise.all([
      adminDb.collection('owner_accounts').doc(ownerAccountId).get(),
      adminDb.collection('apartments').where('currentOwnerAccountId', '==', ownerAccountId).get(),
      adminDb.collection('rates').get(),
      adminDb.collection('ledger').where('ownerAccountId', '==', ownerAccountId).get(),
      adminDb.collection('occupancy_history').get(),
      adminDb.collection('ownership_history').where('ownerAccountId', '==', ownerAccountId).get()
    ]);

    if (!ownerSnap.exists) {
      return res.status(404).json({ error: 'חשבון בעלים לא נמצא' });
    }

    const owner = ownerSnap.data() as OwnerAccount;
    const ownerApts: Apartment[] = aptsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as Apartment));
    const rates: RateRecord[] = ratesSnap.docs.map((d) => d.data() as RateRecord);
    const ledgerEntries: LedgerEntry[] = ledgerSnap.docs.map((d) => d.data() as LedgerEntry);
    const occupancyRecords: OccupancyHistoryRecord[] = occupancySnap.docs.map((d) => d.data() as OccupancyHistoryRecord);
    const ownershipRecords: OwnershipHistoryRecord[] = ownershipSnap.docs.map((d) => d.data() as OwnershipHistoryRecord);

    const allocationResult = computeAllocation(
      owner,
      ownerApts,
      rates,
      ledgerEntries,
      occupancyRecords,
      ownershipRecords,
      {
        targetMonth,
        startMonth: startMonth || HISTORY_START_MONTH,
        endMonth
      }
    );

    return res.json({ success: true, allocation: allocationResult });
  } catch (err: any) {
    console.error('[Server] account-allocation error:', err);
    return res.status(500).json({ error: 'שגיאה בחישוב הקצאות: ' + err.message });
  }
});

// 9a. Scoped on-demand ledger entries query (never scans entire building ledger!)
router.get('/ledger/entries', async (req, res) => {
  const ownerAccountId = String(req.query.ownerAccountId || '').trim();
  const apartmentId = String(req.query.apartmentId || '').trim();
  const month = String(req.query.month || '').trim();
  const rawLimit = Number(req.query.limit || 50);
  const maxCap = ownerAccountId ? 500 : 100;
  const pageSize = Math.min(Math.max(1, Number.isFinite(rawLimit) ? rawLimit : 50), maxCap);
  const offset = Math.max(0, Number(req.query.offset || 0) || 0);

  if (!ownerAccountId && !apartmentId && !month) {
    return res.status(400).json({
      error: 'נדרש לפחות מסנן אחד (ownerAccountId, apartmentId או month) לטעינת תנועות כרטסת'
    });
  }

  try {
    let query: FirebaseFirestore.Query = adminDb.collection('ledger');
    // Use single-field equality filter (or two equality filters via zigzag merge-join) with zero composite index requirement
    if (ownerAccountId) {
      query = query.where('ownerAccountId', '==', ownerAccountId);
    } else if (apartmentId) {
      query = query.where('apartmentId', '==', apartmentId);
    } else if (month) {
      query = query.where('effectiveMonth', '==', month);
    }

    const snap = await query.get();
    let entries = snap.docs.map((d) => ({ id: d.id, ...d.data() } as LedgerEntry));

    if (ownerAccountId && apartmentId) {
      entries = entries.filter((e) => e.apartmentId === apartmentId);
    }
    if (month && (ownerAccountId || apartmentId)) {
      entries = entries.filter(
        (e) =>
          e.effectiveMonth === month ||
          String(e.date || '').startsWith(month) ||
          String(e.createdAt || '').startsWith(month)
      );
    }

    entries.sort((a, b) =>
      String(b.date || b.effectiveMonth || b.createdAt || '').localeCompare(
        String(a.date || a.effectiveMonth || a.createdAt || '')
      )
    );

    const total = entries.length;
    const paged = entries.slice(offset, offset + pageSize);
    return res.json({
      success: true,
      entries: paged,
      total,
      pageSize,
      offset,
      hasMore: offset + pageSize < total
    });
  } catch (err: any) {
    console.error('[Server] scoped ledger entries error:', err);
    return res.status(500).json({ error: 'שגיאה בטעינת תנועות כרטסת: ' + err.message });
  }
});

// 9b. Query Ledger Entries for an Account (paginated, default 50)
router.get('/ledger/entries/:ownerAccountId', async (req, res) => {
  const { ownerAccountId } = req.params;
  const rawLimit = Number(req.query.limit || 200);
  const pageSize = Math.min(Math.max(1, Number.isFinite(rawLimit) ? rawLimit : 200), 500);
  try {
    const snap = await adminDb
      .collection('ledger')
      .where('ownerAccountId', '==', ownerAccountId)
      .get();

    const entries = snap.docs.map((d) => ({ id: d.id, ...d.data() } as LedgerEntry));
    entries.sort((a, b) =>
      String(b.effectiveMonth || b.date || '').localeCompare(String(a.effectiveMonth || a.date || ''))
    );
    return res.json({
      success: true,
      entries: entries.slice(0, pageSize),
      total: entries.length,
      hasMore: entries.length > pageSize
    });
  } catch (err: any) {
    console.error('[Server] get entries error:', err);
    return res.status(500).json({ error: 'שגיאה בטעינת תנועות כרטסת: ' + err.message });
  }
});

// 10. Query Notification Queue (Stage 8 queue)
router.get('/ledger/notification-queue', async (_req, res) => {
  try {
    const snap = await adminDb.collection('notification_queue')
      .orderBy('createdAt', 'desc')
      .limit(50)
      .get();
    const queue = snap.docs.map((d) => d.data() as NotificationQueueItem);
    return res.json({ success: true, queue });
  } catch (err: any) {
    console.error('[Server] get notification queue error:', err);
    return res.status(500).json({ error: 'שגיאה בטעינת תור התראות: ' + err.message });
  }
});

export default router;
