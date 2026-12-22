import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { getIsraelTodayIso, prepareTransactionalOwnerSummaryUpdate, rebuildAllSummaries } from '../lib/summaryService';
import { HttpError } from '../lib/httpError';
import { issueReceiptForPayment, resolvePublicBaseUrl } from '../lib/verifiedDocsService';
import type { LedgerEntry, OwnerAccount } from '../../src/types/index';
import { actorOf } from '../lib/authMiddleware';
import { prepareMonthlyAggregateUpdate } from '../lib/monthlyAggregates';
import { safePrepaymentWarnings } from '../lib/prepaymentWarnings';
import { importDatesBeforeHistoryStart } from '../../src/domain/historyStart';
import { commitImportPlan, planImport, validateImportPayload } from '../lib/excelImport';

const router = express.Router();
const SAFE_ID = /^[a-zA-Z0-9_\-]{1,128}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

// 11. Batch Payments for Quick-Edit Grid.
// Each owner account is written in its own transaction: ledger entries, owner + building
// summaries, monthly aggregates and the audit entry commit together (as record-payment).
const MAX_BATCH_PAYMENTS = 200;
const MAX_PAYMENT_AGOROT = 10_000_000; // ₪100,000: anything larger is a typing mistake

router.post('/ledger/batch-payments', async (req, res) => {
  const { payments } = req.body;
  if (!Array.isArray(payments) || payments.length === 0) {
    return res.status(400).json({ error: 'רשימת תשלומים ריקה או לא תקינה' });
  }
  if (payments.length > MAX_BATCH_PAYMENTS) {
    return res.status(400).json({ error: `אפשר לקלוט עד ${MAX_BATCH_PAYMENTS} תשלומים בפעם אחת.` });
  }

  const actor = actorOf(req);
  const now = new Date().toISOString();
  const today = getIsraelTodayIso();

  const byOwner = new Map<string, LedgerEntry[]>();
  for (const p of payments) {
    const ownerAccountId = typeof p?.ownerAccountId === 'string' ? p.ownerAccountId.trim() : '';
    const apartmentId = typeof p?.apartmentId === 'string' ? p.apartmentId.trim() : '';
    const effectiveMonth = typeof p?.effectiveMonth === 'string' ? p.effectiveMonth.trim() : '';
    const amountVal = Number(p?.amountAgorot);
    if (
      !SAFE_ID.test(ownerAccountId) ||
      !SAFE_ID.test(apartmentId) ||
      !MONTH_RE.test(effectiveMonth) ||
      !Number.isInteger(amountVal) ||
      amountVal <= 0 ||
      amountVal > MAX_PAYMENT_AGOROT
    ) {
      return res.status(400).json({ error: 'אחד התשלומים ברשימה אינו תקין (חשבון, דירה, חודש או סכום). יש לרענן את המסך ולנסות שוב.' });
    }
    const entry: LedgerEntry = {
      id: `pay_qe_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
      type: 'PAYMENT',
      paymentStatus: 'CONFIRMED',
      ownerAccountId,
      apartmentId,
      effectiveMonth,
      date: today,
      amountAgorot: amountVal,
      paymentMethod: ['BANK_TRANSFER', 'STANDING_ORDER', 'CREDIT_CARD'].includes(p.paymentMethod) ? p.paymentMethod : 'BANK_TRANSFER',
      paymentReference: String(p.paymentReference || '').slice(0, 100),
      description: String(p.description || 'תשלום דמי ועד (הזנה מהירה)').slice(0, 200),
      createdAt: now,
      createdByAdmin: actor.email
    };
    byOwner.set(ownerAccountId, [...(byOwner.get(ownerAccountId) || []), entry]);
  }

  const recorded: LedgerEntry[] = [];
  let needsFullRebuild = false;
  try {
    for (const [ownerAccountId, entries] of byOwner) {
      const rebuild = await adminDb.runTransaction(async (tx) => {
        // Reads first: the apartments must belong to this account right now.
        const aptSnaps = await Promise.all(entries.map((e) => tx.get(adminDb.collection('apartments').doc(e.apartmentId))));
        aptSnaps.forEach((snap) => {
          const owner = snap.exists ? snap.data()?.currentOwnerAccountId : undefined;
          if (owner !== ownerAccountId) {
            throw new HttpError(409, 'אחת הדירות ברשימה אינה שייכת עוד לחשבון שסומן. יש לרענן את המסך ולנסות שוב.');
          }
        });
        const summaryPlan = await prepareTransactionalOwnerSummaryUpdate(tx, ownerAccountId, { upsert: entries }, now);
        if (!summaryPlan.ownerData) throw new HttpError(404, 'חשבון הבעלים לא נמצא. יש לרענן את המסך.');
        const aggregatePlan = await prepareMonthlyAggregateUpdate(tx, { ledger: entries.map((e) => ({ before: null, after: e })) }, now);

        const total = entries.reduce((sum, e) => sum + e.amountAgorot, 0);
        const currentCredit = summaryPlan.ownerData.sharedCreditBalanceAgorot || 0;
        const newCredit = summaryPlan.nextOwnerSummary ? summaryPlan.nextOwnerSummary.totalBalanceAgorot : currentCredit + total;

        for (const entry of entries) tx.set(adminDb.collection('ledger').doc(entry.id), cleanFirestoreData(entry));
        tx.set(adminDb.collection('owner_accounts').doc(ownerAccountId), { sharedCreditBalanceAgorot: newCredit, updatedAt: now }, { merge: true });
        summaryPlan.writeSummaries();
        aggregatePlan.write();
        tx.set(adminDb.collection('audit_logs').doc(), cleanFirestoreData({
          timestamp: now,
          adminEmail: actor.email,
          adminUid: actor.uid,
          action: 'BATCH_PAYMENTS_RECORDED',
          entityType: 'ledger',
          entityId: ownerAccountId,
          details: `קליטת תשלומים מרוכזת (הזנה מהירה) לחשבון ${ownerAccountId}: ${entries.length} תשלומים בסך ₪${(total / 100).toFixed(2)}.`,
          beforeValue: { sharedCreditBalanceAgorot: currentCredit },
          afterValue: { paymentIds: entries.map((e) => e.id), totalAgorot: total, newCredit }
        }));
        return summaryPlan.needsFullRebuild || aggregatePlan.needsFullRebuild;
      });
      needsFullRebuild = needsFullRebuild || rebuild;
      recorded.push(...entries);
    }
  } catch (err: any) {
    if (err instanceof HttpError) {
      return res.status(err.status).json({
        error: recorded.length > 0 ? `${err.message} (${recorded.length} תשלומים של חשבונות קודמים ברשימה כבר נקלטו.)` : err.message
      });
    }
    console.error('[Server] batch-payments error:', err);
    return res.status(500).json({ error: 'שגיאה בקליטת תשלומים מרוכזת: ' + err.message });
  }

  if (needsFullRebuild) {
    await rebuildAllSummaries({ nowIso: now }).catch((e) =>
      console.warn('[Summary] Post-batch-payments rebuild warning:', e?.message)
    );
  }

  // Stage 7: a sequential receipt for each newly confirmed payment
  const baseUrl = resolvePublicBaseUrl(req);
  let issuedReceiptsCount = 0;
  for (const entry of recorded) {
    try {
      await issueReceiptForPayment({ paymentId: entry.id, baseUrl, actorEmail: actor.email, actorUid: actor.uid, isOnDemand: false });
      issuedReceiptsCount++;
    } catch (receiptErr: any) {
      console.warn(`[Receipts] Batch auto-issue warning for ${entry.id}:`, receiptErr?.message);
    }
  }

  return res.json({
    success: true,
    count: recorded.length,
    totalAgorot: recorded.reduce((sum, e) => sum + e.amountAgorot, 0),
    issuedReceiptsCount,
    prepaymentWarnings: await safePrepaymentWarnings([...byOwner.keys()])
  });
});

// 12. Full Excel Data Import (idempotent, safe re-run): validated again on the server, written in
// bounded transactions, each with its own audit entry (server/lib/excelImport.ts).
router.post('/ledger/batch-import', async (req, res) => {
  const { validatedData } = req.body;
  if (!validatedData) {
    return res.status(400).json({ error: 'נתוני ייבוא מאומתים הם שדה חובה' });
  }
  // The browser validation is not trusted: nothing before the history start (SPEC A3) is written.
  const tooEarly = importDatesBeforeHistoryStart(validatedData);
  if (tooEarly.length > 0) {
    return res.status(400).json({ error: tooEarly[0], details: tooEarly.slice(0, 20) });
  }
  const invalid = validateImportPayload(validatedData);
  if (invalid.length > 0) {
    return res.status(400).json({ error: `הקובץ לא יובא: ${invalid[0]}. יש לתקן את הקובץ ולטעון אותו שוב.`, details: invalid });
  }

  const actor = actorOf(req);
  const now = new Date().toISOString();
  const importId = `excel_import_${Date.now()}`;

  try {
    const plan = await planImport(validatedData, actor.email, now);
    const { written, skipped } = await commitImportPlan(plan, actor, importId, now);
    const importedCounts = { ...plan.counts, paymentsHistory: written };

    await adminDb.collection('audit_logs').add(cleanFirestoreData({
      timestamp: now,
      adminEmail: actor.email,
      adminUid: actor.uid,
      action: 'EXCEL_DATA_IMPORT',
      entityType: 'import',
      entityId: importId,
      details: `ייבוא נתונים מקובץ אקסל הושלם: נקלטו ${written} תשלומים, ${importedCounts.ownerAccounts} חשבונות, ${importedCounts.ownershipPeriods} תקופות בעלות, ${importedCounts.ratesHistory} תעריפים, ${importedCounts.specialCharges} חיובים מיוחדים. דולגו ${skipped} תשלומים קיימים.`,
      afterValue: { importedCounts, skippedDuplicatesCount: skipped }
    }));

    // A bulk import touches every account: the summaries are rebuilt from the ledger.
    await rebuildAllSummaries({ nowIso: now }).catch((e) =>
      console.warn('[Summary] Post-excel-import rebuild warning:', e?.message)
    );

    const allOwners = await adminDb.collection('owner_summaries').select().get();
    return res.json({
      success: true,
      importedCounts,
      skippedDuplicatesCount: skipped,
      prepaymentWarnings: await safePrepaymentWarnings(allOwners.docs.map((d) => d.id))
    });
  } catch (err: any) {
    console.error('[Server] batch-import error:', err);
    return res.status(500).json({ error: 'שגיאה בייבוא נתוני אקסל: ' + err.message });
  }
});

export default router;
