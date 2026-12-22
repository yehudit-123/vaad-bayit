import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import {
  getIsraelTodayIso,
  prepareTransactionalOwnerSummaryUpdate,
  rebuildAllSummaries
} from '../lib/summaryService';
import {
  issueReceiptForPayment,
  markReceiptCancelledForPayment,
  resolvePublicBaseUrl
} from '../lib/verifiedDocsService';
import type { LedgerEntry, BuildingExpense } from '../../src/types/index';
import { actorOf } from '../lib/authMiddleware';
import { requireRecentReauth } from '../lib/adminSession';
import { prepareMonthlyAggregateUpdate } from '../lib/monthlyAggregates';
import { safePrepaymentWarnings } from '../lib/prepaymentWarnings';

const router = express.Router();

// 4. Payments: Record payment inside Firestore transaction and update precomputed summaries atomically
router.post('/ledger/record-payment', async (req, res) => {
  const {
    ownerAccountId,
    apartmentId,
    amountAgorot,
    paymentDate,
    effectiveMonth,
    paymentMethod,
    paymentReference,
    description
  } = req.body;

  if (!ownerAccountId || !apartmentId || !amountAgorot || Number(amountAgorot) <= 0) {
    return res.status(400).json({ error: 'חשבון בעלים, מזהה דירה וסכום תקין באגורות הם שדות חובה' });
  }

  const todayIso = getIsraelTodayIso();
  const cleanDate =
    typeof paymentDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(paymentDate.trim())
      ? paymentDate.trim()
      : todayIso;

  // effectiveMonth is stored only as informational date-month metadata; allocation ALWAYS uses Spec A5 FIFO oldest-open-first.
  const derivedEffectiveMonth =
    typeof effectiveMonth === 'string' && /^\d{4}-\d{2}$/.test(effectiveMonth.trim())
      ? effectiveMonth.trim()
      : cleanDate.slice(0, 7);

  const cleanEmail = actorOf(req).email;
  const amountVal = Math.round(Number(amountAgorot));
  const paymentId = `pay_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const now = new Date().toISOString();

  const entry: LedgerEntry = {
    id: paymentId,
    type: 'PAYMENT',
    paymentStatus: 'CONFIRMED',
    ownerAccountId,
    apartmentId,
    effectiveMonth: derivedEffectiveMonth,
    date: cleanDate,
    amountAgorot: amountVal,
    paymentMethod: paymentMethod || 'BANK_TRANSFER',
    paymentReference: paymentReference || '',
    description: description || 'תשלום דמי ועד',
    createdAt: now,
    createdByAdmin: cleanEmail
  };

  try {
    let needsFullRebuild = false;

    await adminDb.runTransaction(async (transaction) => {
      const ledgerRef = adminDb.collection('ledger').doc(paymentId);
      const ownerRef = adminDb.collection('owner_accounts').doc(ownerAccountId);
      const auditRef = adminDb.collection('audit_logs').doc();

      // All reads happen first via summary preparation
      const summaryPlan = await prepareTransactionalOwnerSummaryUpdate(
        transaction,
        ownerAccountId,
        { upsert: [entry] },
        now
      );
      // Monthly report aggregates, same transaction (reads before writes).
      const aggregatePlan = await prepareMonthlyAggregateUpdate(transaction, { ledger: [{ before: null, after: entry }] }, now);
      needsFullRebuild = summaryPlan.needsFullRebuild || aggregatePlan.needsFullRebuild;

      const currentCredit = summaryPlan.ownerData?.sharedCreditBalanceAgorot || 0;
      const newCredit = summaryPlan.nextOwnerSummary
        ? summaryPlan.nextOwnerSummary.totalBalanceAgorot
        : currentCredit + amountVal;
      aggregatePlan.write();

      transaction.set(ledgerRef, cleanFirestoreData(entry));

      transaction.set(
        ownerRef,
        {
          sharedCreditBalanceAgorot: newCredit,
          updatedAt: now
        },
        { merge: true }
      );

      summaryPlan.writeSummaries();

      transaction.set(
        auditRef,
        cleanFirestoreData({
          timestamp: now,
          adminEmail: cleanEmail,
          adminUid: actorOf(req).uid,
          action: 'RECORD_PAYMENT',
          entityType: 'ledger',
          entityId: paymentId,
          details: `קליטת תשלום בסך ₪${(amountVal / 100).toFixed(2)} עבור דירה ${apartmentId} / חשבון ${ownerAccountId}`,
          beforeValue: { sharedCreditBalanceAgorot: currentCredit },
          afterValue: { paymentId, amountAgorot: amountVal, paymentMethod, paymentReference, newCredit }
        })
      );
    });

    if (needsFullRebuild) {
      await rebuildAllSummaries({ nowIso: now }).catch((e) =>
        console.warn('[Summary] Post-payment rebuild warning:', e?.message)
      );
    }

    // Stage 7: Automatically issue sequential verified Receipt PDF for every newly CONFIRMED payment
    let issuedReceipt: { id: string; receiptNumber: string } | null = null;
    try {
      const { receipt } = await issueReceiptForPayment({
        paymentId,
        baseUrl: resolvePublicBaseUrl(req),
        actorEmail: cleanEmail,
        actorUid: actorOf(req).uid,
        isOnDemand: false
      });
      issuedReceipt = { id: receipt.id, receiptNumber: receipt.receiptNumber };
    } catch (receiptErr: any) {
      console.warn('[Receipts] Auto-issue warning after record-payment:', receiptErr?.message);
    }

    // The money already arrived: always recorded, with a warning past 12 prepaid months (SPEC A5).
    const prepaymentWarnings = await safePrepaymentWarnings([ownerAccountId]);

    return res.json({
      success: true,
      paymentId,
      amountAgorot: amountVal,
      receipt: issuedReceipt,
      prepaymentWarnings
    });
  } catch (err: any) {
    console.error('[Server] record-payment error:', err);
    return res.status(500).json({ error: 'שגיאה בקליטת תשלום: ' + err.message });
  }
});

// 5. Payment Cancellation: Reason required, inside transaction with atomic summary update
router.post('/ledger/cancel-payment', async (req, res) => {
  const { paymentEntryId, reason } = req.body;
  if (!paymentEntryId || !reason || String(reason).trim().length === 0) {
    return res.status(400).json({ error: 'מזהה תשלום וסיבת ביטול הם שדות חובה' });
  }

  // Sensitive action: requires a recent TOTP re-authentication, checked on the server.
  if (!(await requireRecentReauth(req, res))) return;

  const cleanEmail = actorOf(req).email;
  const cleanReason = String(reason).trim();
  const cancelEntryId = `cancel-${paymentEntryId}`;
  const now = new Date().toISOString();

  try {
    let affectedOwnerId = '';
    let cancelledAmount = 0;
    let needsFullRebuild = false;

    await adminDb.runTransaction(async (transaction) => {
      const origRef = adminDb.collection('ledger').doc(paymentEntryId);
      const origSnap = await transaction.get(origRef);

      if (!origSnap.exists) {
        throw new Error(`תשלום ${paymentEntryId} לא נמצא במערכת`);
      }

      const origData = origSnap.data() as LedgerEntry;
      if (origData.type !== 'PAYMENT') {
        throw new Error('ניתן לבטל רק רשומת תשלום (PAYMENT)');
      }
      if (origData.paymentStatus === 'CANCELLED') {
        throw new Error('תשלום זה כבר בוטל בעבר');
      }

      affectedOwnerId = origData.ownerAccountId;
      cancelledAmount = origData.amountAgorot;

      const cancelEntry: LedgerEntry = {
        id: cancelEntryId,
        type: 'PAYMENT_CANCELLATION',
        originalEntryId: paymentEntryId,
        ownerAccountId: origData.ownerAccountId,
        apartmentId: origData.apartmentId,
        effectiveMonth: origData.effectiveMonth,
        date: now.slice(0, 10),
        amountAgorot: -cancelledAmount,
        cancellationReason: cleanReason,
        description: `ביטול תשלום ${paymentEntryId}: ${cleanReason}`,
        createdAt: now,
        createdByAdmin: cleanEmail
      };

      // Remaining reads before any writes
      const summaryPlan = await prepareTransactionalOwnerSummaryUpdate(
        transaction,
        affectedOwnerId,
        {
          patch: [
            {
              id: paymentEntryId,
              fields: {
                paymentStatus: 'CANCELLED',
                cancellationReason: cleanReason,
                cancelledAt: now,
                cancelledBy: cleanEmail
              }
            }
          ],
          upsert: [cancelEntry]
        },
        now
      );
      const cancelledOriginal: LedgerEntry = {
        ...origData,
        id: paymentEntryId,
        paymentStatus: 'CANCELLED',
        cancellationReason: cleanReason,
        cancelledAt: now,
        cancelledBy: cleanEmail
      };
      const aggregatePlan = await prepareMonthlyAggregateUpdate(
        transaction,
        {
          ledger: [
            { before: { ...origData, id: paymentEntryId }, after: cancelledOriginal },
            { before: null, after: cancelEntry }
          ]
        },
        now
      );
      needsFullRebuild = summaryPlan.needsFullRebuild || aggregatePlan.needsFullRebuild;
      aggregatePlan.write();

      const ownerRef = adminDb.collection('owner_accounts').doc(affectedOwnerId);
      const currentCredit = summaryPlan.ownerData?.sharedCreditBalanceAgorot || 0;
      const newCredit = summaryPlan.nextOwnerSummary
        ? summaryPlan.nextOwnerSummary.totalBalanceAgorot
        : currentCredit - cancelledAmount;

      transaction.update(origRef, {
        paymentStatus: 'CANCELLED',
        cancellationReason: cleanReason,
        cancelledAt: now,
        cancelledBy: cleanEmail
      });

      const cancelRef = adminDb.collection('ledger').doc(cancelEntryId);
      transaction.set(cancelRef, cleanFirestoreData(cancelEntry));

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
          action: 'CANCEL_PAYMENT',
          entityType: 'ledger',
          entityId: paymentEntryId,
          details: `ביטול תשלום ${paymentEntryId} בסך ₪${(cancelledAmount / 100).toFixed(2)}. סיבה: ${cleanReason}`,
          beforeValue: { paymentStatus: origData.paymentStatus, sharedCreditBalanceAgorot: currentCredit },
          afterValue: { paymentStatus: 'CANCELLED', cancellationReason: cleanReason, newCredit }
        })
      );
    });

    if (needsFullRebuild) {
      await rebuildAllSummaries({ nowIso: now }).catch((e) =>
        console.warn('[Summary] Post-cancel rebuild warning:', e?.message)
      );
    }

    try {
      if (affectedOwnerId) {
        const queueRef = adminDb.collection('notification_queue').doc();
        await queueRef.set(
          cleanFirestoreData({
            id: queueRef.id,
            type: 'coverage-shortened',
            ownerAccountId: affectedOwnerId,
            payload: {
              reason: `ביטול תשלום: ${cleanReason}`,
              cancelledAmountAgorot: cancelledAmount,
              paymentEntryId
            },
            status: 'PENDING',
            createdAt: now
          })
        );
      }
    } catch (nqErr) {
      console.warn('[Server] Error queuing cancellation notification:', nqErr);
    }

    // Stage 7: Mark linked receipt as CANCELLED (PDF stays archived; QR verification flips to CANCELLED)
    let cancelledReceipt: { cancelled: boolean; receiptId?: string; receiptNumber?: string } = {
      cancelled: false
    };
    try {
      cancelledReceipt = await markReceiptCancelledForPayment({
        paymentId: paymentEntryId,
        reason: cleanReason,
        cancelledAt: now,
        adminEmail: cleanEmail,
        adminUid: actorOf(req).uid
      });
    } catch (rcErr: any) {
      console.warn('[Receipts] Auto-cancel warning after cancel-payment:', rcErr?.message);
    }

    return res.json({
      success: true,
      paymentEntryId,
      cancelEntryId,
      cancelledAmount,
      cancelledReceipt
    });
  } catch (err: any) {
    console.error('[Server] cancel-payment error:', err);
    return res.status(500).json({ error: 'שגיאה בביטול תשלום: ' + err.message });
  }
});

// 6. Refunds: Creates REFUND ledger entry, expense record, and updates summaries atomically
router.post('/ledger/refund', async (req, res) => {
  const {
    ownerAccountId,
    apartmentId,
    amountAgorot,
    refundDate,
    effectiveMonth,
    reason,
    description
  } = req.body;
  if (!ownerAccountId || !apartmentId || !amountAgorot || Number(amountAgorot) <= 0) {
    return res.status(400).json({ error: 'חשבון בעלים, דירה וסכום תקין הם שדות חובה' });
  }

  const todayIso = getIsraelTodayIso();
  const cleanDate =
    typeof refundDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(refundDate.trim())
      ? refundDate.trim()
      : todayIso;
  const resolvedMonth =
    typeof effectiveMonth === 'string' && /^\d{4}-\d{2}$/.test(effectiveMonth.trim())
      ? effectiveMonth.trim()
      : cleanDate.slice(0, 7);

  const cleanEmail = actorOf(req).email;
  const refundAmount = Math.round(Number(amountAgorot));
  const refundId = `ref_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const expenseId = `exp_${refundId}`;
  const now = new Date().toISOString();
  const cleanReason = reason ? String(reason).trim() : 'החזר כספי לדייר';

  const refundEntry: LedgerEntry = {
    id: refundId,
    type: 'REFUND',
    ownerAccountId,
    apartmentId,
    effectiveMonth: resolvedMonth,
    date: cleanDate,
    amountAgorot: -refundAmount,
    description: description || `החזר כספי לדייר: ${cleanReason}`,
    createdAt: now,
    createdByAdmin: cleanEmail
  };

  try {
    let needsFullRebuild = false;

    await adminDb.runTransaction(async (transaction) => {
      const summaryPlan = await prepareTransactionalOwnerSummaryUpdate(
        transaction,
        ownerAccountId,
        { upsert: [refundEntry] },
        now
      );
      const aggregatePlan = await prepareMonthlyAggregateUpdate(transaction, { ledger: [{ before: null, after: refundEntry }] }, now);
      needsFullRebuild = summaryPlan.needsFullRebuild || aggregatePlan.needsFullRebuild;
      aggregatePlan.write();

      const ownerRef = adminDb.collection('owner_accounts').doc(ownerAccountId);
      const currentCredit = summaryPlan.ownerData?.sharedCreditBalanceAgorot || 0;
      const newCredit = summaryPlan.nextOwnerSummary
        ? summaryPlan.nextOwnerSummary.totalBalanceAgorot
        : currentCredit - refundAmount;

      const refundRef = adminDb.collection('ledger').doc(refundId);
      transaction.set(refundRef, cleanFirestoreData(refundEntry));

      const expenseRef = adminDb.collection('expenses').doc(expenseId);
      const expenseRecord: BuildingExpense = {
        id: expenseId,
        month: resolvedMonth,
        date: cleanDate,
        amountAgorot: refundAmount,
        category: 'החזר לדייר',
        description: `החזר כספי לחשבון ${ownerAccountId} (דירה ${apartmentId}): ${cleanReason}`,
        relatedApartmentId: apartmentId,
        relatedOwnerAccountId: ownerAccountId,
        relatedRefundEntryId: refundId,
        createdAt: now,
        createdByAdmin: cleanEmail
      };
      transaction.set(expenseRef, cleanFirestoreData(expenseRecord));

      transaction.set(
        ownerRef,
        {
          sharedCreditBalanceAgorot: newCredit,
          updatedAt: now
        },
        { merge: true }
      );

      // Note: refund expense carries relatedRefundEntryId, so nonRefundExpensesTotalAgorot is unchanged
      // while confirmedPaymentsNetAgorot already subtracts the refund inside summaryPlan.
      summaryPlan.writeSummaries();

      const auditRef = adminDb.collection('audit_logs').doc();
      transaction.set(
        auditRef,
        cleanFirestoreData({
          timestamp: now,
          adminEmail: cleanEmail,
          adminUid: actorOf(req).uid,
          action: 'REFUND_TO_OWNER',
          entityType: 'ledger',
          entityId: refundId,
          details: `ביצוע החזר כספי בסך ₪${(refundAmount / 100).toFixed(2)} לדייר ${ownerAccountId} (דירה ${apartmentId}). נוצרה הוצאת בניין לחודש ${resolvedMonth}.`,
          beforeValue: { sharedCreditBalanceAgorot: currentCredit },
          afterValue: { refundId, expenseId, refundAmount, effectiveMonth: resolvedMonth, newCredit }
        })
      );
    });

    if (needsFullRebuild) {
      await rebuildAllSummaries({ nowIso: now }).catch((e) =>
        console.warn('[Summary] Post-refund rebuild warning:', e?.message)
      );
    }

    try {
      const queueRef = adminDb.collection('notification_queue').doc();
      await queueRef.set(
        cleanFirestoreData({
          id: queueRef.id,
          type: 'coverage-shortened',
          ownerAccountId,
          payload: {
            reason: `החזר כספי: ${cleanReason}`,
            refundAmountAgorot: refundAmount,
            refundId
          },
          status: 'PENDING',
          createdAt: now
        })
      );
    } catch (nqErr) {
      console.warn('[Server] Error queuing refund notification:', nqErr);
    }

    return res.json({ success: true, refundId, expenseId, refundAmount });
  } catch (err: any) {
    console.error('[Server] refund error:', err);
    return res.status(500).json({ error: 'שגיאה בביצוע החזר: ' + err.message });
  }
});

export default router;
