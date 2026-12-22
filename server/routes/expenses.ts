import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { requireAdminUser, AuthenticatedRequest } from '../lib/authMiddleware';
import { deleteExpenseInvoiceFile } from '../lib/storageHelpers';
import {
  prepareTransactionalExpenseSummaryUpdate,
  rebuildAllSummaries
} from '../lib/summaryService';
import { normalizeExpenseDoc } from './dashboardSummary';
import type { BuildingExpense } from '../../src/types/index';
import { prepareMonthlyAggregateUpdate } from '../lib/monthlyAggregates';

const router = express.Router();

// ---------------------------------------------------------------------------
// Expenses CRUD (Paginated 50/page + atomic building_summary update + auto-link invoice)
// ---------------------------------------------------------------------------

function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm) + 1;
}

router.get('/expenses', requireAdminUser, async (req, res) => {
  try {
    const mode = String(req.query.mode || '').trim();
    const monthFilter = String(req.query.month || '').trim();
    const cursor = String(req.query.cursor || '').trim();

    // Budget mode: the months the annual budget shows (?from=YYYY-MM&to=YYYY-MM, at most 24 months),
    // or without a range the latest 250 expenses (older clients).
    if (mode === 'budget') {
      const from = String(req.query.from || '').trim();
      const to = String(req.query.to || '').trim();
      const isMonth = (m: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
      const ranged = isMonth(from) && isMonth(to) && from <= to && monthsBetween(from, to) <= 24;
      const snap = ranged
        ? await adminDb.collection('expenses').where('month', '>=', from).where('month', '<=', to).get()
        : await adminDb.collection('expenses').orderBy('createdAt', 'desc').limit(250).get();
      const expenses = snap.docs
        .map((d) => normalizeExpenseDoc(d.id, d.data()))
        .sort((a, b) => (b.date || b.month || '').localeCompare(a.date || a.month || ''));
      return res.json({
        success: true,
        expenses,
        hasMore: false,
        nextCursor: null,
        pageSize: expenses.length
      });
    }

    const rawPageSize = Number(req.query.pageSize || req.query.limit || 50);
    const pageSize = Math.min(Math.max(1, Number.isFinite(rawPageSize) ? rawPageSize : 50), 50);

    let query: FirebaseFirestore.Query = monthFilter && /^\d{4}-\d{2}$/.test(monthFilter)
      ? adminDb.collection('expenses').where('month', '==', monthFilter).limit(pageSize + 1)
      : adminDb.collection('expenses').orderBy('createdAt', 'desc').limit(pageSize + 1);

    if (cursor && !monthFilter) {
      const cursorSnap = await adminDb.collection('expenses').doc(cursor).get();
      if (cursorSnap.exists) {
        query = adminDb
          .collection('expenses')
          .orderBy('createdAt', 'desc')
          .startAfter(cursorSnap)
          .limit(pageSize + 1);
      }
    }

    const snap = await query.get();
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const nextCursor = hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1].id : null;

    const expenses = pageDocs
      .map((d) => normalizeExpenseDoc(d.id, d.data()))
      .sort((a, b) => (b.date || b.month || '').localeCompare(a.date || a.month || ''));

    return res.json({
      success: true,
      expenses,
      pageSize,
      hasMore,
      nextCursor
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בטעינת הוצאות: ' + err.message });
  }
});

router.post('/expenses', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  const {
    date,
    amountAgorot,
    category,
    description,
    supplierName,
    paymentMethod,
    paymentReference,
    invoiceUrl,
    invoiceStoragePath,
    invoiceFileName,
    isRecurring,
    recurringExpenseId
  } = req.body;

  const cleanDate = String(date || '').trim();
  const cleanCategory = String(category || '').trim();
  const cleanDesc = String(description || '').trim();
  const amount = Math.round(Number(amountAgorot));

  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    return res.status(400).json({ error: 'תאריך לא תקין (נדרש YYYY-MM-DD)' });
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ error: 'סכום ההוצאה חייב להיות חיובי' });
  }
  if (!cleanCategory) {
    return res.status(400).json({ error: 'יש לבחור סוג הוצאה' });
  }
  if (!cleanDesc) {
    return res.status(400).json({ error: 'יש להזין תיאור הוצאה' });
  }

  const now = new Date().toISOString();
  const expenseId = `exp_man_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const adminEmail = req.buildingUser?.email || 'admin';
  const adminUid = req.buildingUser?.uid || 'admin';

  const expenseDoc: BuildingExpense = {
    id: expenseId,
    month: cleanDate.slice(0, 7),
    date: cleanDate,
    amountAgorot: amount,
    category: cleanCategory,
    description: cleanDesc,
    supplierName: supplierName ? String(supplierName).trim() : undefined,
    paymentMethod: paymentMethod ? String(paymentMethod) : 'BANK_TRANSFER',
    paymentReference: paymentReference ? String(paymentReference).trim() : undefined,
    invoiceUrl: invoiceUrl ? String(invoiceUrl) : undefined,
    invoiceStoragePath: invoiceStoragePath ? String(invoiceStoragePath) : undefined,
    invoiceFileName: invoiceFileName ? String(invoiceFileName) : undefined,
    isRecurring: Boolean(isRecurring),
    recurringExpenseId: recurringExpenseId ? String(recurringExpenseId) : undefined,
    recordedFromBankImport: false,
    createdAt: now,
    updatedAt: now,
    createdByAdmin: adminEmail
  };

  try {
    let needsFullRebuild = false;

    await adminDb.runTransaction(async (tx) => {
      const summaryPlan = await prepareTransactionalExpenseSummaryUpdate(tx, amount, now);
      const aggregatePlan = await prepareMonthlyAggregateUpdate(tx, { expenses: [{ before: null, after: expenseDoc }] }, now);
      needsFullRebuild = summaryPlan.needsFullRebuild || aggregatePlan.needsFullRebuild;

      const expRef = adminDb.collection('expenses').doc(expenseId);
      tx.set(expRef, cleanFirestoreData(expenseDoc));
      aggregatePlan.write();

      // Spec A8: invoices attached to expenses are automatically saved in documents (invoices folder)
      if (expenseDoc.invoiceUrl) {
        const docId = `doc_inv_${expenseId}`;
        tx.set(
          adminDb.collection('documents').doc(docId),
          cleanFirestoreData({
            id: docId,
            title: `חשבונית: ${cleanCategory} - ${cleanDesc}`,
            folder: 'invoices',
            date: cleanDate,
            fileUrl: expenseDoc.invoiceUrl,
            fileStoragePath: expenseDoc.invoiceStoragePath,
            fileName: expenseDoc.invoiceFileName || 'invoice',
            notes: expenseDoc.supplierName ? `ספק: ${expenseDoc.supplierName}` : undefined,
            isExpenseInvoice: true,
            relatedExpenseId: expenseId,
            createdAt: now
          })
        );
      }

      summaryPlan.writeBuildingSummary();

      const auditRef = adminDb.collection('audit_logs').doc();
      tx.set(
        auditRef,
        cleanFirestoreData({
          id: auditRef.id,
          timestamp: now,
          adminEmail,
          adminUid,
          action: 'CREATE_EXPENSE',
          entityType: 'expense',
          entityId: expenseId,
          details: `רישום הוצאה ידנית: ${cleanCategory} - ${cleanDesc} בסך ₪${(amount / 100).toFixed(2)} (${cleanDate})`,
          afterValue: expenseDoc
        })
      );
    });

    if (needsFullRebuild) {
      await rebuildAllSummaries({ nowIso: now }).catch((e) =>
        console.warn('[Summary] Post-create-expense rebuild warning:', e?.message)
      );
    }

    return res.json({ success: true, expense: expenseDoc });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בשמירת ההוצאה: ' + err.message });
  }
});

router.put('/expenses/:id', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  const { id } = req.params;
  const {
    date,
    amountAgorot,
    category,
    description,
    supplierName,
    paymentMethod,
    paymentReference,
    invoiceUrl,
    invoiceStoragePath,
    invoiceFileName,
    removeInvoice,
    isRecurring,
    recurringExpenseId
  } = req.body;

  const cleanDate = String(date || '').trim();
  const cleanCategory = String(category || '').trim();
  const cleanDesc = String(description || '').trim();
  const amount = Math.round(Number(amountAgorot));

  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    return res.status(400).json({ error: 'תאריך לא תקין (נדרש YYYY-MM-DD)' });
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ error: 'סכום ההוצאה חייב להיות חיובי' });
  }
  if (!cleanCategory || !cleanDesc) {
    return res.status(400).json({ error: 'סוג הוצאה ותיאור הינם שדות חובה' });
  }

  const now = new Date().toISOString();
  const adminEmail = req.buildingUser?.email || 'admin';
  const adminUid = req.buildingUser?.uid || 'admin';

  try {
    const expRef = adminDb.collection('expenses').doc(id);
    const prevSnap = await expRef.get();
    if (!prevSnap.exists) {
      return res.status(404).json({ error: 'ההוצאה לא נמצאה' });
    }
    const prevData = normalizeExpenseDoc(prevSnap.id, prevSnap.data()!);

    let nextInvoiceUrl = prevData.invoiceUrl;
    let nextInvoiceStoragePath = prevData.invoiceStoragePath;
    let nextInvoiceFileName = prevData.invoiceFileName;
    let oldFileToDelete: string | undefined;

    if (removeInvoice) {
      oldFileToDelete = prevData.invoiceStoragePath || prevData.invoiceUrl;
      nextInvoiceUrl = undefined;
      nextInvoiceStoragePath = undefined;
      nextInvoiceFileName = undefined;
    } else if (invoiceUrl && invoiceUrl !== prevData.invoiceUrl) {
      oldFileToDelete = prevData.invoiceStoragePath || prevData.invoiceUrl;
      nextInvoiceUrl = String(invoiceUrl);
      nextInvoiceStoragePath = invoiceStoragePath ? String(invoiceStoragePath) : undefined;
      nextInvoiceFileName = invoiceFileName ? String(invoiceFileName) : undefined;
    }

    const updatedExpense: BuildingExpense = {
      ...prevData,
      month: cleanDate.slice(0, 7),
      date: cleanDate,
      amountAgorot: amount,
      category: cleanCategory,
      description: cleanDesc,
      supplierName: supplierName ? String(supplierName).trim() : undefined,
      paymentMethod: paymentMethod ? String(paymentMethod) : prevData.paymentMethod,
      paymentReference: paymentReference ? String(paymentReference).trim() : undefined,
      invoiceUrl: nextInvoiceUrl,
      invoiceStoragePath: nextInvoiceStoragePath,
      invoiceFileName: nextInvoiceFileName,
      isRecurring: isRecurring !== undefined ? Boolean(isRecurring) : prevData.isRecurring,
      recurringExpenseId:
        recurringExpenseId !== undefined ? recurringExpenseId || undefined : prevData.recurringExpenseId,
      updatedAt: now
    };

    const deltaAgorot = prevData.relatedRefundEntryId ? 0 : amount - prevData.amountAgorot;
    let needsFullRebuild = false;

    await adminDb.runTransaction(async (tx) => {
      const summaryPlan = deltaAgorot !== 0
        ? await prepareTransactionalExpenseSummaryUpdate(tx, deltaAgorot, now)
        : { needsFullRebuild: false, writeBuildingSummary: () => {} };
      // Monthly report aggregates: the "before" version is read inside the transaction.
      const beforeSnap = await tx.get(expRef);
      const before = beforeSnap.exists ? normalizeExpenseDoc(beforeSnap.id, beforeSnap.data()!) : null;
      const aggregatePlan = await prepareMonthlyAggregateUpdate(tx, { expenses: [{ before, after: updatedExpense }] }, now);
      needsFullRebuild = summaryPlan.needsFullRebuild || aggregatePlan.needsFullRebuild;

      tx.set(expRef, cleanFirestoreData(updatedExpense));
      aggregatePlan.write();

      const docRef = adminDb.collection('documents').doc(`doc_inv_${id}`);
      if (updatedExpense.invoiceUrl) {
        tx.set(
          docRef,
          cleanFirestoreData({
            id: `doc_inv_${id}`,
            title: `חשבונית: ${cleanCategory} - ${cleanDesc}`,
            folder: 'invoices',
            date: cleanDate,
            fileUrl: updatedExpense.invoiceUrl,
            fileStoragePath: updatedExpense.invoiceStoragePath,
            fileName: updatedExpense.invoiceFileName || 'invoice',
            notes: updatedExpense.supplierName ? `ספק: ${updatedExpense.supplierName}` : undefined,
            isExpenseInvoice: true,
            relatedExpenseId: id,
            createdAt: prevData.createdAt || now
          })
        );
      } else {
        tx.delete(docRef);
      }

      summaryPlan.writeBuildingSummary();

      const auditRef = adminDb.collection('audit_logs').doc();
      tx.set(
        auditRef,
        cleanFirestoreData({
          id: auditRef.id,
          timestamp: now,
          adminEmail,
          adminUid,
          action: 'UPDATE_EXPENSE',
          entityType: 'expense',
          entityId: id,
          details: `עדכון הוצאה: ${cleanCategory} - ${cleanDesc} בסך ₪${(amount / 100).toFixed(2)}`,
          beforeValue: prevData,
          afterValue: updatedExpense
        })
      );
    });

    if (needsFullRebuild) {
      await rebuildAllSummaries({ nowIso: now }).catch((e) =>
        console.warn('[Summary] Post-update-expense rebuild warning:', e?.message)
      );
    }

    if (oldFileToDelete) {
      await deleteExpenseInvoiceFile(oldFileToDelete).catch((e) =>
        console.warn('[Expenses] Failed deleting replaced invoice file:', e?.message)
      );
    }

    return res.json({ success: true, expense: updatedExpense });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בעדכון ההוצאה: ' + err.message });
  }
});

router.delete('/expenses/:id', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  const { id } = req.params;
  const now = new Date().toISOString();
  const adminEmail = req.buildingUser?.email || 'admin';
  const adminUid = req.buildingUser?.uid || 'admin';

  try {
    const expRef = adminDb.collection('expenses').doc(id);
    const snap = await expRef.get();
    if (!snap.exists) {
      return res.status(404).json({ error: 'ההוצאה לא נמצאה' });
    }
    const prevData = normalizeExpenseDoc(snap.id, snap.data()!);
    const deltaAgorot = prevData.relatedRefundEntryId ? 0 : -prevData.amountAgorot;
    let needsFullRebuild = false;

    await adminDb.runTransaction(async (tx) => {
      const summaryPlan = deltaAgorot !== 0
        ? await prepareTransactionalExpenseSummaryUpdate(tx, deltaAgorot, now)
        : { needsFullRebuild: false, writeBuildingSummary: () => {} };
      const beforeSnap = await tx.get(expRef);
      const before = beforeSnap.exists ? normalizeExpenseDoc(beforeSnap.id, beforeSnap.data()!) : null;
      const aggregatePlan = await prepareMonthlyAggregateUpdate(tx, { expenses: [{ before, after: null }] }, now);
      needsFullRebuild = summaryPlan.needsFullRebuild || aggregatePlan.needsFullRebuild;

      tx.delete(expRef);
      aggregatePlan.write();
      tx.delete(adminDb.collection('documents').doc(`doc_inv_${id}`));
      summaryPlan.writeBuildingSummary();

      const auditRef = adminDb.collection('audit_logs').doc();
      tx.set(
        auditRef,
        cleanFirestoreData({
          id: auditRef.id,
          timestamp: now,
          adminEmail,
          adminUid,
          action: 'DELETE_EXPENSE',
          entityType: 'expense',
          entityId: id,
          details: `מחיקת הוצאה: ${prevData.category} - ${prevData.description} (₪${(prevData.amountAgorot / 100).toFixed(2)})`,
          beforeValue: prevData
        })
      );
    });

    if (needsFullRebuild) {
      await rebuildAllSummaries({ nowIso: now }).catch((e) =>
        console.warn('[Summary] Post-delete-expense rebuild warning:', e?.message)
      );
    }

    if (prevData.invoiceStoragePath || prevData.invoiceUrl) {
      await deleteExpenseInvoiceFile(prevData.invoiceStoragePath || prevData.invoiceUrl).catch((e) =>
        console.warn('[Expenses] Failed deleting invoice file:', e?.message)
      );
    }

    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה במחיקת ההוצאה: ' + err.message });
  }
});

export default router;
