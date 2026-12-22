import express from 'express';
import { adminDb } from '../lib/firebase';
import type { AuthenticatedRequest } from '../lib/authMiddleware';
import { resolveScopedOwnerAccountId } from './owner';
import { MONTHLY_REPORTS, renderMonthlyReportPdf } from '../lib/reports/monthlyReport';
import { renderReportPdf, reportFileName, type ReportDocument } from '../lib/reports/reportDocument';
import { monthLabel, parseReportParams } from '../lib/reports/reportService';
import type { LedgerEntry, ReceiptRecord } from '../../src/types';
import { cardAmountsOf, cardBreakdownText } from '../../src/domain/cardFees';

/**
 * Owner portal reports (SPEC A7 transparency area, A11): published anonymous monthly reports
 * and the owner's personal payments/receipts report. Member routes (/api/owner/*): an owner
 * gets only their own account (403 for another account); the admin may preview any account.
 */
const router = express.Router();
const MONTH_RE = /^\d{4}-\d{2}$/;

async function transparencyEnabled(): Promise<boolean> {
  for (const ref of [adminDb.collection('buildings').doc('building_main'), adminDb.collection('building').doc('main')]) {
    const snap = await ref.get();
    if (snap.exists) {
      const v = snap.data()?.transparencyEnabled;
      return v === undefined ? true : Boolean(v);
    }
  }
  return true;
}

function sendPdf(res: express.Response, buffer: Buffer, fileName: string) {
  res.setHeader('Cache-Control', 'private, no-store');
  return res.json({ success: true, fileName, mimeType: 'application/pdf', sizeBytes: buffer.length, base64: buffer.toString('base64') });
}

// Published anonymous monthly reports (transparency area)
router.get('/owner/monthly-reports', async (_req, res) => {
  if (!(await transparencyEnabled())) return res.json({ success: true, enabled: false, reports: [] });
  const snap = await adminDb.collection(MONTHLY_REPORTS).where('status', '==', 'PUBLISHED').get();
  const reports = snap.docs
    .map((d) => d.data())
    .sort((a, b) => String(b.month).localeCompare(String(a.month)))
    .slice(0, 24)
    .map((r) => ({ month: r.month, publishedAt: r.publishedAt, report: r.report }));
  return res.json({ success: true, enabled: true, reports });
});

router.get('/owner/monthly-reports/:month/file', async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH_RE.test(month) || !(await transparencyEnabled())) return res.status(404).json({ error: 'הדוח לא נמצא' });
  const snap = await adminDb.collection(MONTHLY_REPORTS).doc(month).get();
  if (!snap.exists || snap.data()?.status !== 'PUBLISHED') return res.status(404).json({ error: 'הדוח לא נמצא' });
  return sendPdf(res, await renderMonthlyReportPdf(snap.data()!.report), `vaad-monthly-report-${month}.pdf`);
});

const STATUS_HE: Record<string, string> = { CONFIRMED: 'מאושר', CANCELLED: 'בוטל', EXPECTED: 'צפוי (הוראת קבע)' };

// Personal report: the caller's own payments and receipts for a period, as PDF
router.get('/owner/personal-report', async (req: AuthenticatedRequest, res) => {
  const ownerAccountId = resolveScopedOwnerAccountId(req, res, String(req.query.ownerAccountId || '').trim());
  if (ownerAccountId === null) return;
  if (!ownerAccountId) return res.status(403).json({ error: 'לא נמצא חשבון בעלים מורשה.' });
  const p = parseReportParams(req.query);
  try {
    const [ownerSnap, ledgerSnap, receiptsSnap] = await Promise.all([
      adminDb.collection('owner_accounts').doc(ownerAccountId).get(),
      adminDb.collection('ledger').where('ownerAccountId', '==', ownerAccountId).get(),
      adminDb.collection('receipts').where('ownerAccountId', '==', ownerAccountId).get()
    ]);
    const inPeriod = (date: string) => MONTH_RE.test(date.slice(0, 7)) && date.slice(0, 7) >= p.fromMonth && date.slice(0, 7) <= p.toMonth;
    const receiptByPayment = new Map(receiptsSnap.docs.map((d) => [String(d.data().paymentId), { id: d.id, ...d.data() } as ReceiptRecord]));
    const payments = ledgerSnap.docs
      .map((d) => ({ id: d.id, ...d.data() } as LedgerEntry))
      .filter((e) => (e.type === 'PAYMENT' || e.type === 'REFUND') && inPeriod(e.date || `${e.effectiveMonth}-01`))
      .sort((a, b) => String(a.date || a.effectiveMonth).localeCompare(String(b.date || b.effectiveMonth)));

    let confirmedTotal = 0;
    let cardFeesTotal = 0;
    let refundsTotal = 0;
    const rows = payments.map((e) => {
      const status = e.paymentStatus || e.status || 'CONFIRMED';
      // Card payments: the owner sees what they paid (gross) and the breakdown.
      const card = e.type === 'PAYMENT' ? cardAmountsOf(e) : null;
      const amount = card ? card.grossAgorot : Math.abs(Math.round(Number(e.amountAgorot) || 0));
      if (e.type === 'PAYMENT' && status === 'CONFIRMED') {
        confirmedTotal += amount;
        if (card) cardFeesTotal += card.feeAgorot;
      }
      if (e.type === 'REFUND' && status !== 'CANCELLED') refundsTotal += amount;
      const receipt = receiptByPayment.get(e.id);
      return {
        date: e.date || e.effectiveMonth || '',
        kind: e.type === 'REFUND' ? 'החזר' : card ? `תשלום בכרטיס: ${cardBreakdownText(card)}` : 'תשלום',
        apartment: String(e.apartmentId || '').replace(/^apt-/, ''),
        amountAgorot: e.type === 'REFUND' ? -amount : amount,
        status: STATUS_HE[status] || status,
        receipt: receipt?.receiptNumber ? `${receipt.receiptNumber}${receipt.status === 'CANCELLED' ? ' (מבוטלת)' : ''}` : ''
      };
    });
    const period = p.fromMonth === p.toMonth ? monthLabel(p.fromMonth) : `${monthLabel(p.fromMonth)}-${monthLabel(p.toMonth)}`;
    const document: ReportDocument = {
      code: 'דוח-תשלומים-אישי',
      title: 'דוח תשלומים אישי',
      subtitle: 'תשלומים וקבלות של החשבון שלך',
      periodLabel: period,
      info: [
        { label: 'חשבון', value: String(ownerSnap.data()?.name || ''), highlight: true },
        { label: 'תקופה', value: period }
      ],
      sections: [{
        title: 'תשלומים וקבלות',
        columns: [
          { key: 'date', label: 'תאריך', widthRatio: 0.13 },
          { key: 'kind', label: 'סוג', widthRatio: 0.3 },
          { key: 'apartment', label: 'דירה', widthRatio: 0.08 },
          { key: 'amountAgorot', label: 'סכום ששולם', widthRatio: 0.15, money: true },
          { key: 'status', label: 'סטטוס', widthRatio: 0.14 },
          { key: 'receipt', label: 'קבלה', widthRatio: 0.2 }
        ],
        rows,
        emptyText: 'לא נמצאו תשלומים בתקופה שנבחרה.'
      }],
      totals: [
        { label: 'סה״כ תשלומים מאושרים', agorot: confirmedTotal, emphasized: true },
        ...(cardFeesTotal ? [{ label: 'מתוכם עמלות סליקה בכרטיס', agorot: cardFeesTotal }] : []),
        ...(refundsTotal ? [{ label: 'סה״כ החזרים', agorot: refundsTotal }] : [])
      ]
    };
    return sendPdf(res, await renderReportPdf(document), reportFileName(document.code, period, 'pdf'));
  } catch (err: any) {
    console.error('[Reports] personal report error:', err);
    return res.status(500).json({ error: 'שגיאה בהפקת הדוח האישי: ' + err.message });
  }
});

export default router;
