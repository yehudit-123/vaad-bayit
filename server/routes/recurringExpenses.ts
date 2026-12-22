import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { requireAdminUser, AuthenticatedRequest } from '../lib/authMiddleware';
import { evaluateRecurringExpenseAlerts } from '../../src/domain/expensesAndBudget';
import { getIsraelTodayIso, normalizeExpenseDoc } from './dashboardSummary';
import type { RecurringExpense } from '../../src/types/index';

const router = express.Router();

// ---------------------------------------------------------------------------
// Recurring Expenses Definitions + Missing-from-Bank Alerts (bounded reads)
// ---------------------------------------------------------------------------

router.get('/recurring-expenses', requireAdminUser, async (req, res) => {
  try {
    const todayIso = getIsraelTodayIso();
    const targetMonth =
      typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
        ? req.query.month
        : todayIso.slice(0, 7);

    const [recSnap, expSnap] = await Promise.all([
      adminDb.collection('recurring_expenses').get(),
      adminDb.collection('expenses').orderBy('createdAt', 'desc').limit(50).get()
    ]);

    const recurringExpenses: RecurringExpense[] = recSnap.docs
      .map((d) => ({ id: d.id, ...d.data() } as RecurringExpense))
      .sort((a, b) => (a.expectedDayOfMonth || 1) - (b.expectedDayOfMonth || 1));

    const expenses = expSnap.docs.map((d) => normalizeExpenseDoc(d.id, d.data()));
    const alerts = evaluateRecurringExpenseAlerts(recurringExpenses, expenses, targetMonth, todayIso);

    return res.json({
      success: true,
      month: targetMonth,
      recurringExpenses,
      alerts
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בטעינת הוצאות קבועות: ' + err.message });
  }
});

router.post('/recurring-expenses', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  const { title, category, expectedAmountAgorot, expectedDayOfMonth, supplierName, active } = req.body;
  const cleanTitle = String(title || '').trim();
  const cleanCategory = String(category || '').trim();
  const amount = Math.round(Number(expectedAmountAgorot));
  const day = Math.round(Number(expectedDayOfMonth));

  if (!cleanTitle || !cleanCategory) {
    return res.status(400).json({ error: 'שם הוצאה קבועה וסוג הוצאה הינם שדות חובה' });
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ error: 'סכום צפוי חייב להיות חיובי' });
  }
  if (!Number.isFinite(day) || day < 1 || day > 28) {
    return res.status(400).json({ error: 'יום החיוב הצפוי בחודש חייב להיות בין 1 ל-28' });
  }

  const now = new Date().toISOString();
  const recId = `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const recDoc: RecurringExpense = {
    id: recId,
    title: cleanTitle,
    category: cleanCategory,
    expectedAmountAgorot: amount,
    expectedDayOfMonth: day,
    supplierName: supplierName ? String(supplierName).trim() : undefined,
    active: active !== false,
    createdAt: now,
    updatedAt: now
  };

  try {
    await adminDb.collection('recurring_expenses').doc(recId).set(cleanFirestoreData(recDoc));
    const auditRef = adminDb.collection('audit_logs').doc();
    await auditRef.set(
      cleanFirestoreData({
        id: auditRef.id,
        timestamp: now,
        adminEmail: req.buildingUser?.email || 'admin',
        adminUid: req.buildingUser?.uid || 'admin',
        action: 'CREATE_RECURRING_EXPENSE',
        entityType: 'recurring_expense',
        entityId: recId,
        details: `הגדרת הוצאה קבועה: ${cleanTitle} (${cleanCategory}), ₪${(amount / 100).toFixed(2)} ביום ${day} לחודש`,
        afterValue: recDoc
      })
    );
    return res.json({ success: true, recurringExpense: recDoc });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בשמירת הוצאה קבועה: ' + err.message });
  }
});

router.put('/recurring-expenses/:id', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  const { id } = req.params;
  const { title, category, expectedAmountAgorot, expectedDayOfMonth, supplierName, active } = req.body;
  const cleanTitle = String(title || '').trim();
  const cleanCategory = String(category || '').trim();
  const amount = Math.round(Number(expectedAmountAgorot));
  const day = Math.round(Number(expectedDayOfMonth));

  if (!cleanTitle || !cleanCategory || !Number.isFinite(amount) || amount <= 0 || day < 1 || day > 28) {
    return res.status(400).json({ error: 'נתוני ההוצאה הקבועה אינם תקינים' });
  }

  const now = new Date().toISOString();
  try {
    const ref = adminDb.collection('recurring_expenses').doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return res.status(404).json({ error: 'הוצאה קבועה לא נמצאה' });
    }
    const prev = snap.data() as RecurringExpense;
    const updated: RecurringExpense = {
      ...prev,
      id,
      title: cleanTitle,
      category: cleanCategory,
      expectedAmountAgorot: amount,
      expectedDayOfMonth: day,
      supplierName: supplierName ? String(supplierName).trim() : undefined,
      active: active !== false,
      updatedAt: now
    };
    await ref.set(cleanFirestoreData(updated));

    const auditRef = adminDb.collection('audit_logs').doc();
    await auditRef.set(
      cleanFirestoreData({
        id: auditRef.id,
        timestamp: now,
        adminEmail: req.buildingUser?.email || 'admin',
        adminUid: req.buildingUser?.uid || 'admin',
        action: 'UPDATE_RECURRING_EXPENSE',
        entityType: 'recurring_expense',
        entityId: id,
        details: `עדכון הוצאה קבועה: ${cleanTitle} (${cleanCategory}), ₪${(amount / 100).toFixed(2)} ביום ${day}`,
        beforeValue: prev,
        afterValue: updated
      })
    );
    return res.json({ success: true, recurringExpense: updated });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בעדכון הוצאה קבועה: ' + err.message });
  }
});

router.delete('/recurring-expenses/:id', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  const { id } = req.params;
  const now = new Date().toISOString();
  try {
    const ref = adminDb.collection('recurring_expenses').doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return res.status(404).json({ error: 'הוצאה קבועה לא נמצאה' });
    }
    const prev = snap.data();
    await ref.delete();
    const auditRef = adminDb.collection('audit_logs').doc();
    await auditRef.set(
      cleanFirestoreData({
        id: auditRef.id,
        timestamp: now,
        adminEmail: req.buildingUser?.email || 'admin',
        adminUid: req.buildingUser?.uid || 'admin',
        action: 'DELETE_RECURRING_EXPENSE',
        entityType: 'recurring_expense',
        entityId: id,
        details: `מחיקת הוצאה קבועה: ${prev?.title || id}`,
        beforeValue: prev
      })
    );
    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה במחיקת הוצאה קבועה: ' + err.message });
  }
});

export default router;
