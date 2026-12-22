import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { actorOf, type AuthenticatedRequest } from '../lib/authMiddleware';
import { requireRecentReauth } from '../lib/adminSession';
import { rebuildAllSummaries } from '../lib/summaryService';
import { openingFromBuildingData, readMonthlyAggregates, REPORT_MONTHS } from '../lib/monthlyAggregates';
import { buildReport, parseReportParams, REPORT_TYPES, type ReportType } from '../lib/reports/reportService';
import { renderReportExcel, renderReportPdf, reportFileName } from '../lib/reports/reportDocument';
import {
  createOrRefreshDraft,
  loadMonthlyReportSettings,
  MONTHLY_REPORTS,
  publishMonthlyReport,
  renderMonthlyReportPdf,
  saveMonthlyReportSettings
} from '../lib/reports/monthlyReport';
import { emptyMonthlyAggregate, netFlowBefore, yearOutflows, type MonthlyAggregate } from '../../src/domain/monthlyAggregates';
import { HISTORY_START_YEAR } from '../../src/domain/historyStart';
import { buildMonthMovements, isValidMonth, lastDayOfMonth } from '../../src/domain/monthMovements';
import { normalizeExpenseDoc } from './dashboardSummary';
import type { LedgerEntry } from '../../src/types';
import { openingAdjustmentAgorot } from '../../src/domain/summaries';
import type { BuildingSummaryDoc } from '../../src/types';

/**
 * Stage 9 admin reports (SPEC A11) and the opening bank balance (SPEC A8).
 * All routes are admin-only through the access policy (/api/admin/*).
 */
const router = express.Router();
const MONTH_RE = /^\d{4}-\d{2}$/;
const isReportType = (t: string): t is ReportType => (REPORT_TYPES as readonly string[]).includes(t);

function sendFile(res: express.Response, buffer: Buffer, fileName: string, mimeType: string) {
  res.setHeader('Cache-Control', 'private, no-store');
  return res.json({ success: true, fileName, mimeType, sizeBytes: buffer.length, base64: buffer.toString('base64') });
}

// ---------------------------------------------------------------------------
// Detail lists (paginated, 50 per page) — declared before /:type
// ---------------------------------------------------------------------------
router.get('/admin/reports/details', async (req, res) => {
  try {
    const kind = req.query.kind === 'expenses' ? 'expenses' : 'ledger';
    const p = parseReportParams(req.query);
    const from = `${p.fromMonth}-01`;
    const to = `${p.toMonth}-31`;
    let query = adminDb.collection(kind).where('date', '>=', from).where('date', '<=', to).orderBy('date', 'desc').limit(51);
    const cursor = String(req.query.cursor || '');
    if (cursor) {
      const cursorSnap = await adminDb.collection(kind).doc(cursor).get();
      if (cursorSnap.exists) query = query.startAfter(cursorSnap);
    }
    const snap = await query.get();
    const docs = snap.docs.slice(0, 50).map((d) => ({ id: d.id, ...d.data() }));
    return res.json({ success: true, kind, items: docs, nextCursor: snap.docs.length > 50 ? docs[docs.length - 1].id : null });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בטעינת פירוט הדוח: ' + err.message });
  }
});

// Expenses and refunds per month of one year, for the calendar screen: the same monthly
// aggregates as the income and expense report (at most 12 document reads).
router.get('/admin/reports/month-totals', async (req, res) => {
  const year = Number(req.query.year);
  if (!Number.isInteger(year) || year < HISTORY_START_YEAR || year > 2100) {
    return res.status(400).json({ error: 'invalid_year', message: 'שנה לא תקינה' });
  }
  try {
    const aggregates = await readMonthlyAggregates(`${year}-01`, `${year}-12`);
    return res.json({ success: true, year, ...yearOutflows(aggregates, year) });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בטעינת סיכומי החודשים: ' + err.message });
  }
});

/**
 * Calendar "פירוט תנועות החודש": every payment and expense of one month, by date. Two scoped
 * queries (ledger by payment date, expenses by month), about one read per movement.
 */
router.get('/admin/reports/month-movements', async (req, res) => {
  const month = String(req.query.month || '').trim();
  if (!isValidMonth(month)) return res.status(400).json({ error: 'invalid_month', message: 'החודש שנבחר אינו תקין.' });
  try {
    const [ledgerSnap, expSnap] = await Promise.all([
      adminDb.collection('ledger').where('date', '>=', `${month}-01`).where('date', '<=', lastDayOfMonth(month)).get(),
      adminDb.collection('expenses').where('month', '==', month).get()
    ]);
    const ledger = ledgerSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LedgerEntry));
    const expenses = expSnap.docs.map((d) => normalizeExpenseDoc(d.id, d.data()));
    return res.json({ success: true, month, movements: buildMonthMovements(month, ledger, expenses) });
  } catch (err: any) {
    console.error('[Reports] month-movements error:', err);
    return res.status(500).json({ error: 'לא הצלחנו לטעון את תנועות החודש. נסו שוב בעוד רגע.' });
  }
});

router.get('/admin/reports/bank-imports', async (_req, res) => {
  try {
    const snap = await adminDb.collection('bank_imports').orderBy('createdAt', 'desc').limit(50).get();
    const imports = snap.docs.map((d) => {
      const x = d.data();
      return {
        id: d.id,
        dateRangeStart: x.dateRangeStart || '',
        dateRangeEnd: x.dateRangeEnd || '',
        closingBalanceAgorot: Number.isInteger(x.closingBalanceAgorot) ? x.closingBalanceAgorot : null,
        status: x.status || 'COMPLETED',
        hasStatementRows: Array.isArray(x.statementRows) && x.statementRows.length > 0,
        createdAt: x.createdAt || ''
      };
    });
    return res.json({ success: true, imports });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בטעינת ייבואי הבנק: ' + err.message });
  }
});

// ---------------------------------------------------------------------------
// Reports: on-screen result and exports
// ---------------------------------------------------------------------------
router.get('/admin/reports/:type', async (req, res) => {
  const type = String(req.params.type);
  if (!isReportType(type)) return res.status(404).json({ error: 'not_found', message: 'סוג דוח לא מוכר' });
  try {
    const built = await buildReport(type, parseReportParams(req.query));
    return res.json({
      success: true,
      type,
      params: built.params,
      result: built.result,
      notices: built.document.notices || [],
      info: built.document.info
    });
  } catch (err: any) {
    console.error('[Reports] build error:', err);
    return res.status(500).json({ error: 'שגיאה בהפקת הדוח: ' + err.message });
  }
});

router.get('/admin/reports/:type/export', async (req, res) => {
  const type = String(req.params.type);
  if (!isReportType(type)) return res.status(404).json({ error: 'not_found', message: 'סוג דוח לא מוכר' });
  const format = req.query.format === 'xlsx' ? 'xlsx' : 'pdf';
  try {
    const { document } = await buildReport(type, parseReportParams(req.query));
    const buffer = format === 'pdf' ? await renderReportPdf(document) : await renderReportExcel(document);
    return sendFile(
      res,
      buffer,
      reportFileName(document.code, document.periodLabel, format),
      format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
  } catch (err: any) {
    console.error('[Reports] export error:', err);
    return res.status(500).json({ error: 'שגיאה בייצוא הדוח: ' + err.message });
  }
});

// ---------------------------------------------------------------------------
// Anonymous monthly report: settings, preview (draft), approval
// ---------------------------------------------------------------------------
router.get('/admin/monthly-reports', async (_req, res) => {
  try {
    const [settings, snap] = await Promise.all([
      loadMonthlyReportSettings(),
      adminDb.collection(MONTHLY_REPORTS).orderBy('month', 'desc').limit(24).get()
    ]);
    return res.json({ success: true, settings, reports: snap.docs.map((d) => d.data()) });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בטעינת הדוחות החודשיים: ' + err.message });
  }
});

router.put('/admin/monthly-reports/settings', async (req: AuthenticatedRequest, res) => {
  const day = Number(req.body?.dayOfMonth);
  if (!Number.isInteger(day) || day < 1 || day > 28) {
    return res.status(400).json({ error: 'יום ההפקה חייב להיות בין 1 ל-28' });
  }
  const settings = { dayOfMonth: day, autoSend: req.body?.autoSend === true };
  const actor = actorOf(req);
  await saveMonthlyReportSettings(settings);
  await adminDb.collection('audit_logs').add(cleanFirestoreData({
    timestamp: new Date().toISOString(),
    adminEmail: actor.email,
    adminUid: actor.uid,
    action: 'UPDATE_MONTHLY_REPORT_SETTINGS',
    entityType: 'building',
    entityId: 'building_main',
    details: `הגדרות דוח חודשי: יום ${day} בחודש, ${settings.autoSend ? 'שליחה אוטומטית' : 'אישור ידני'}`,
    afterValue: settings
  }));
  return res.json({ success: true, settings });
});

router.post('/admin/monthly-reports/:month/draft', async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH_RE.test(month)) return res.status(400).json({ error: 'חודש לא תקין' });
  try {
    return res.json({ success: true, report: await createOrRefreshDraft(month) });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בהכנת הדוח החודשי: ' + err.message });
  }
});

router.post('/admin/monthly-reports/:month/publish', async (req: AuthenticatedRequest, res) => {
  const month = String(req.params.month);
  if (!MONTH_RE.test(month)) return res.status(400).json({ error: 'חודש לא תקין' });
  try {
    return res.json({ success: true, report: await publishMonthlyReport(month, actorOf(req)) });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בפרסום הדוח החודשי: ' + err.message });
  }
});

router.get('/admin/monthly-reports/:month/file', async (req, res) => {
  const month = String(req.params.month);
  const snap = MONTH_RE.test(month) ? await adminDb.collection(MONTHLY_REPORTS).doc(month).get() : null;
  if (!snap?.exists) return res.status(404).json({ error: 'הדוח החודשי לא נמצא' });
  return sendFile(res, await renderMonthlyReportPdf(snap.data()!.report), `vaad-monthly-report-${month}.pdf`, 'application/pdf');
});

// ---------------------------------------------------------------------------
// Opening bank balance (SPEC A8): re-authentication + audit log
// ---------------------------------------------------------------------------
router.get('/admin/opening-balance', async (_req, res) => {
  const snap = await adminDb.collection('buildings').doc('building_main').get();
  const data = snap.exists ? snap.data() : null;
  return res.json({
    success: true,
    ...openingFromBuildingData(data),
    setAt: data?.openingBankBalanceSetAt || null
  });
});

router.post('/admin/opening-balance', async (req: AuthenticatedRequest, res) => {
  const amount = Number(req.body?.amountAgorot);
  const date = String(req.body?.date || '');
  if (!Number.isInteger(amount) || Math.abs(amount) > 100_000_000_00) {
    return res.status(400).json({ error: 'סכום יתרת הפתיחה חייב להיות מספר שלם באגורות' });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '2000-01-01' || date > new Date().toISOString().slice(0, 10)) {
    return res.status(400).json({ error: 'תאריך יתרת הפתיחה אינו תקין' });
  }
  if (!(await requireRecentReauth(req, res))) return;

  const actor = actorOf(req);
  const now = new Date().toISOString();
  let needsFullRebuild = false;
  try {
    await adminDb.runTransaction(async (tx) => {
      const configRef = adminDb.collection('buildings').doc('building_main');
      const summaryRef = adminDb.collection('building_summary').doc('main');
      const [configSnap, summarySnap, monthsSnap] = await Promise.all([
        tx.get(configRef),
        tx.get(summaryRef),
        tx.get(adminDb.collection(REPORT_MONTHS).where('month', '<=', date.slice(0, 7)))
      ]);
      const before = openingFromBuildingData(configSnap.exists ? configSnap.data() : null);
      const aggregates = monthsSnap.docs.map((d) => ({ ...emptyMonthlyAggregate(d.id), ...(d.data() as MonthlyAggregate) }));
      const preOpeningNetAgorot = netFlowBefore(aggregates, date);

      tx.set(configRef, {
        openingBankBalanceAgorot: amount,
        openingBankBalanceDate: date,
        openingBankBalanceSetAt: now,
        openingBankBalanceSetBy: actor.email,
        updatedAt: now
      }, { merge: true });

      if (summarySnap.exists) {
        const prev = summarySnap.data() as BuildingSummaryDoc;
        const next = { ...prev, openingBalanceAgorot: amount, openingBalanceDate: date, preOpeningNetAgorot };
        next.committeeBalanceAgorot = prev.ledgerNetAgorot - prev.nonRefundExpensesTotalAgorot + openingAdjustmentAgorot(next);
        tx.set(summaryRef, cleanFirestoreData({ ...next, updatedAt: now }));
      } else {
        needsFullRebuild = true;
      }

      tx.set(adminDb.collection('audit_logs').doc(), cleanFirestoreData({
        timestamp: now,
        adminEmail: actor.email,
        adminUid: actor.uid,
        action: 'SET_OPENING_BANK_BALANCE',
        entityType: 'building',
        entityId: 'building_main',
        details: `עדכון יתרת פתיחה בבנק: ₪${(amount / 100).toFixed(2)} נכון ל-${date}`,
        beforeValue: before,
        afterValue: { amountAgorot: amount, date }
      }));
    });
    if (needsFullRebuild) await rebuildAllSummaries({ nowIso: now });
    return res.json({ success: true, amountAgorot: amount, date });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בעדכון יתרת הפתיחה: ' + err.message });
  }
});

export default router;
