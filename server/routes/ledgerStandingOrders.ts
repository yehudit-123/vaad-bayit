import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import {
  getCurrentIsraelMonth,
  prepareTransactionalOwnerSummaryUpdate,
  rebuildAllSummaries
} from '../lib/summaryService';
import { issueReceiptForPayment, resolvePublicBaseUrl } from '../lib/verifiedDocsService';
import type { LedgerEntry, OwnerAccount } from '../../src/types/index';
import { actorOf } from '../lib/authMiddleware';
import { prepareMonthlyAggregateUpdate } from '../lib/monthlyAggregates';
import { safePrepaymentWarnings } from '../lib/prepaymentWarnings';

const router = express.Router();
const SAFE_ID = /^[a-zA-Z0-9_\-]{1,128}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

// Configure Standing Order for an owner account (account + audit entry in one transaction)
router.post('/ledger/standing-orders/configure', async (req, res) => {
  const { ownerAccountId, amountAgorot, dayOfMonth, active } = req.body;
  if (typeof ownerAccountId !== 'string' || !SAFE_ID.test(ownerAccountId)) {
    return res.status(400).json({ error: 'מזהה חשבון בעלים הוא שדה חובה' });
  }
  const amount = Number(amountAgorot || 0);
  const day = Number(dayOfMonth || 1);
  if (!Number.isInteger(amount) || amount < 0 || amount > 10_000_000 || !Number.isInteger(day) || day < 1 || day > 31) {
    return res.status(400).json({ error: 'סכום הוראת הקבע או יום החיוב אינם תקינים.' });
  }
  if (Boolean(active) && amount === 0) {
    return res.status(400).json({ error: 'יש להזין סכום להוראת קבע פעילה.' });
  }

  const actor = actorOf(req);
  const now = new Date().toISOString();
  const standingOrder = { amountAgorot: amount, dayOfMonth: day, active: Boolean(active) };

  try {
    const ownerRef = adminDb.collection('owner_accounts').doc(ownerAccountId);
    const found = await adminDb.runTransaction(async (tx) => {
      const ownerSnap = await tx.get(ownerRef);
      if (!ownerSnap.exists) return false;
      const prevStandingOrder = ownerSnap.data()?.standingOrder || null;
      tx.set(ownerRef, { standingOrder, updatedAt: now }, { merge: true });
      tx.set(adminDb.collection('audit_logs').doc(), cleanFirestoreData({
        timestamp: now,
        adminEmail: actor.email,
        adminUid: actor.uid,
        action: 'CONFIGURE_STANDING_ORDER',
        entityType: 'owner_accounts',
        entityId: ownerAccountId,
        details: `הגדרת הוראת קבע לחשבון ${ownerAccountId}: ${standingOrder.active ? `פעילה (₪${(standingOrder.amountAgorot / 100).toFixed(2)} ביום ${standingOrder.dayOfMonth} לחודש)` : 'מושבתת'}`,
        beforeValue: prevStandingOrder,
        afterValue: standingOrder
      }));
      return true;
    });
    if (!found) return res.status(404).json({ error: 'חשבון בעלים לא נמצא' });
    return res.json({ success: true, ownerAccountId, standingOrder });
  } catch (err: any) {
    console.error('[Server] configure standing order error:', err);
    return res.status(500).json({ error: 'שגיאה בעדכון הוראת קבע: ' + err.message });
  }
});

// Generate the EXPECTED payment of each active standing order for a month (idempotent).
// Each account in its own transaction: the ledger entry, the owner and building summaries and
// the audit entry commit together.
router.post('/ledger/standing-orders/generate-expected', async (req, res) => {
  const { month } = req.body || {};
  if (month !== undefined && month !== '' && (typeof month !== 'string' || !MONTH_RE.test(month))) {
    return res.status(400).json({ error: 'החודש אינו תקין (נדרש YYYY-MM).' });
  }
  const targetMonth: string = month || getCurrentIsraelMonth();
  const actor = actorOf(req);
  const timestamp = new Date().toISOString();

  try {
    const ownersSnap = await adminDb.collection('owner_accounts').get();
    let generatedCount = 0;
    let skippedCount = 0;
    let needsFullRebuild = false;

    for (const doc of ownersSnap.docs) {
      const owner = { id: doc.id, ...doc.data() } as OwnerAccount;
      const so = owner.standingOrder;
      if (!so || !so.active || !Number.isInteger(so.amountAgorot) || so.amountAgorot <= 0) continue;

      const expectedDocId = `so-expected-${owner.id}-${targetMonth}`;
      const entryRef = adminDb.collection('ledger').doc(expectedDocId);
      const outcome = await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(entryRef);
        if (snap.exists) return { created: false, rebuild: false };
        const expectedEntry: LedgerEntry = {
          id: expectedDocId,
          type: 'PAYMENT',
          paymentStatus: 'EXPECTED',
          paymentMethod: 'STANDING_ORDER',
          ownerAccountId: owner.id,
          apartmentId: (owner.apartmentIds && owner.apartmentIds[0]) || '',
          effectiveMonth: targetMonth,
          amountAgorot: so.amountAgorot,
          description: `תשלום צפוי בהוראת קבע (יום ${so.dayOfMonth} לחודש)`,
          createdAt: timestamp,
          createdByAdmin: actor.email
        };
        const summaryPlan = await prepareTransactionalOwnerSummaryUpdate(tx, owner.id, { upsert: [expectedEntry] }, timestamp);
        tx.set(entryRef, cleanFirestoreData(expectedEntry));
        summaryPlan.writeSummaries();
        tx.set(adminDb.collection('audit_logs').doc(), cleanFirestoreData({
          timestamp,
          adminEmail: actor.email,
          adminUid: actor.uid,
          action: 'GENERATE_EXPECTED_PAYMENT',
          entityType: 'ledger',
          entityId: expectedDocId,
          details: `תשלום צפוי בהוראת קבע לחודש ${targetMonth} לחשבון ${owner.id}: ₪${(so.amountAgorot / 100).toFixed(2)}.`,
          afterValue: { targetMonth, ownerAccountId: owner.id, amountAgorot: so.amountAgorot }
        }));
        return { created: true, rebuild: summaryPlan.needsFullRebuild };
      });
      if (outcome.created) generatedCount++;
      else skippedCount++;
      needsFullRebuild = needsFullRebuild || outcome.rebuild;
    }

    if (needsFullRebuild) {
      await rebuildAllSummaries({ nowIso: timestamp }).catch((e) =>
        console.warn('[Summary] Post-generate-expected rebuild warning:', e?.message)
      );
    }

    return res.json({ success: true, targetMonth, generatedCount, skippedCount });
  } catch (err: any) {
    console.error('[Server] generate expected payments error:', err);
    return res.status(500).json({ error: 'שגיאה בהפקת תשלומים צפויים: ' + err.message });
  }
});

// Manual CONFIRM of an EXPECTED payment by the admin (updates summaries atomically inside tx)
router.post('/ledger/standing-orders/confirm', async (req, res) => {
  const { paymentEntryId } = req.body;
  if (!paymentEntryId) {
    return res.status(400).json({ error: 'מזהה תשלום הוא שדה חובה' });
  }

  const cleanEmail = actorOf(req).email;
  const now = new Date().toISOString();

  try {
    let confirmedAmount = 0;
    let ownerId = '';
    let needsFullRebuild = false;

    await adminDb.runTransaction(async (transaction) => {
      const entryRef = adminDb.collection('ledger').doc(paymentEntryId);
      const entrySnap = await transaction.get(entryRef);

      if (!entrySnap.exists) {
        throw new Error(`רשומת תשלום ${paymentEntryId} לא נמצאה`);
      }

      const data = entrySnap.data() as LedgerEntry;
      if (data.paymentStatus !== 'EXPECTED') {
        throw new Error(`התשלום במצב ${data.paymentStatus}, ניתן לאשר אך ורק תשלום בסטטוס צפוי (EXPECTED)`);
      }

      confirmedAmount = data.amountAgorot;
      ownerId = data.ownerAccountId;

      const summaryPlan = await prepareTransactionalOwnerSummaryUpdate(
        transaction,
        ownerId,
        {
          patch: [
            {
              id: paymentEntryId,
              fields: {
                paymentStatus: 'CONFIRMED',
                confirmedAt: now,
                confirmedByAdmin: cleanEmail
              }
            }
          ]
        },
        now
      );
      const before: LedgerEntry = { ...data, id: paymentEntryId };
      const aggregatePlan = await prepareMonthlyAggregateUpdate(
        transaction,
        { ledger: [{ before, after: { ...before, paymentStatus: 'CONFIRMED', confirmedAt: now, confirmedByAdmin: cleanEmail } }] },
        now
      );
      needsFullRebuild = summaryPlan.needsFullRebuild || aggregatePlan.needsFullRebuild;
      aggregatePlan.write();

      const ownerRef = adminDb.collection('owner_accounts').doc(ownerId);
      const currentCredit = summaryPlan.ownerData?.sharedCreditBalanceAgorot || 0;
      const newCredit = summaryPlan.nextOwnerSummary
        ? summaryPlan.nextOwnerSummary.totalBalanceAgorot
        : currentCredit + confirmedAmount;

      transaction.update(entryRef, {
        paymentStatus: 'CONFIRMED',
        confirmedAt: now,
        confirmedByAdmin: cleanEmail
      });

      transaction.set(
        ownerRef,
        {
          sharedCreditBalanceAgorot: newCredit,
          updatedAt: now
        },
        { merge: true }
      );

      summaryPlan.writeSummaries();

      const auditRef = adminDb.collection('audit_logs').doc();
      transaction.set(
        auditRef,
        cleanFirestoreData({
          timestamp: now,
          adminEmail: cleanEmail,
          adminUid: actorOf(req).uid,
          action: 'CONFIRM_STANDING_ORDER_PAYMENT',
          entityType: 'ledger',
          entityId: paymentEntryId,
          details: `אישור ידני של תשלום הו״ק צפוי ${paymentEntryId} בסך ₪${(confirmedAmount / 100).toFixed(2)} לחשבון ${ownerId}.`,
          beforeValue: { paymentStatus: 'EXPECTED', sharedCreditBalanceAgorot: currentCredit },
          afterValue: { paymentStatus: 'CONFIRMED', newCredit }
        })
      );
    });

    if (needsFullRebuild) {
      await rebuildAllSummaries({ nowIso: now }).catch((e) =>
        console.warn('[Summary] Post-SO-confirm rebuild warning:', e?.message)
      );
    }

    let issuedReceipt: { id: string; receiptNumber: string } | null = null;
    try {
      const { receipt } = await issueReceiptForPayment({
        paymentId: paymentEntryId,
        baseUrl: resolvePublicBaseUrl(req),
        actorEmail: cleanEmail,
        actorUid: actorOf(req).uid,
        isOnDemand: false
      });
      issuedReceipt = { id: receipt.id, receiptNumber: receipt.receiptNumber };
    } catch (receiptErr: any) {
      console.warn('[Receipts] Auto-issue warning after SO confirm:', receiptErr?.message);
    }

    return res.json({ success: true, paymentEntryId, confirmedAmount, receipt: issuedReceipt, prepaymentWarnings: await safePrepaymentWarnings([ownerId]) });
  } catch (err: any) {
    console.error('[Server] confirm standing order error:', err);
    return res.status(500).json({ error: 'שגיאה באישור הוראת קבע: ' + err.message });
  }
});

// Admin alert when standing order is unconfirmed after N days
router.get('/ledger/standing-orders/unconfirmed-alerts', async (req, res) => {
  const alertDaysThreshold = Number(req.query.alertDays) || 5;

  try {
    const [ledgerSnap, ownersSnap] = await Promise.all([
      adminDb.collection('ledger').where('paymentStatus', '==', 'EXPECTED').get(),
      adminDb.collection('owner_accounts').get()
    ]);

    const ownersMap = new Map<string, OwnerAccount>();
    ownersSnap.docs.forEach((d) => ownersMap.set(d.id, d.data() as OwnerAccount));

    const today = new Date();
    const alerts: Array<{
      entry: LedgerEntry;
      ownerName: string;
      daysOverdue: number;
      expectedDate: string;
    }> = [];

    const nowIso = today.toISOString();

    for (const doc of ledgerSnap.docs) {
      const entry = doc.data() as LedgerEntry;
      const owner = ownersMap.get(entry.ownerAccountId);
      const dayOfMonth = owner?.standingOrder?.dayOfMonth || 1;

      const [year, month] = entry.effectiveMonth.split('-');
      const expectedDate = new Date(parseInt(year, 10), parseInt(month, 10) - 1, dayOfMonth);

      const diffTime = today.getTime() - expectedDate.getTime();
      const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

      if (diffDays >= alertDaysThreshold) {
        alerts.push({
          entry,
          ownerName: owner?.name || 'בעל דירה',
          daysOverdue: diffDays,
          expectedDate: `${entry.effectiveMonth}-${String(dayOfMonth).padStart(2, '0')}`
        });

        try {
          const queueDocId = `alert-so-${entry.id}`;
          const qRef = adminDb.collection('notification_queue').doc(queueDocId);
          const qSnap = await qRef.get();
          if (!qSnap.exists) {
            await qRef.set(cleanFirestoreData({
              id: queueDocId,
              type: 'standing-order-unconfirmed',
              ownerAccountId: entry.ownerAccountId,
              apartmentId: entry.apartmentId,
              payload: {
                paymentEntryId: entry.id,
                amountAgorot: entry.amountAgorot,
                effectiveMonth: entry.effectiveMonth,
                daysOverdue: diffDays,
                ownerName: owner?.name || ''
              },
              status: 'PENDING',
              createdAt: nowIso
            }));
          }
        } catch {}
      }
    }

    return res.json({ success: true, count: alerts.length, alerts });
  } catch (err: any) {
    console.error('[Server] unconfirmed alerts error:', err);
    return res.status(500).json({ error: 'שגיאה באיתור התראות הו״ק: ' + err.message });
  }
});

export default router;
