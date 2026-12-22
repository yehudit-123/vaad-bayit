import express from 'express';
import { requireAdminUser } from '../lib/authMiddleware';
import { loadBuildingPdfSettings } from '../lib/verifiedDocsPdf';
import {
  buildSampleNoDebtCertificateData,
  buildSampleReceiptData,
  renderNoDebtCertificatePdf,
  renderReceiptPdf
} from '../lib/pdf/documentTemplates';

const router = express.Router();

function resolveRequestBaseUrl(req: express.Request): string {
  const envUrl = (process.env.APP_URL || '').trim();
  if (envUrl) return envUrl.replace(/\/$/, '');
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = forwardedProto || req.protocol || 'https';
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000')
    .split(',')[0]
    .trim();
  return `${proto}://${host}`;
}

function sendPrivatePdf(res: express.Response, pdfBuffer: Buffer, fileName: string) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
  res.setHeader('Content-Length', String(pdfBuffer.length));
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(200).send(pdfBuffer);
}

// Admin-only sample Receipt PDF for visual Hebrew BiDi & layout inspection
router.get('/admin/pdf-samples/receipt', requireAdminUser, async (req, res) => {
  try {
    const building = await loadBuildingPdfSettings();
    const baseUrl = resolveRequestBaseUrl(req);
    const sampleData = buildSampleReceiptData(building, baseUrl);
    const buffer = await renderReceiptPdf(sampleData);
    return sendPrivatePdf(res, buffer, 'sample-receipt.pdf');
  } catch (err: any) {
    console.error('[pdfSamples] Failed generating sample receipt PDF:', err);
    return res.status(500).json({ error: err?.message || 'שגיאה ביצירת דוגמת קבלה' });
  }
});

// Admin-only sample No-Debt Certificate PDF for visual Hebrew BiDi & layout inspection
router.get('/admin/pdf-samples/no-debt-certificate', requireAdminUser, async (req, res) => {
  try {
    const building = await loadBuildingPdfSettings();
    const baseUrl = resolveRequestBaseUrl(req);
    const sampleData = buildSampleNoDebtCertificateData(building, baseUrl);
    const buffer = await renderNoDebtCertificatePdf(sampleData);
    return sendPrivatePdf(res, buffer, 'sample-no-debt-certificate.pdf');
  } catch (err: any) {
    console.error('[pdfSamples] Failed generating sample no-debt PDF:', err);
    return res.status(500).json({ error: err?.message || 'שגיאה ביצירת דוגמת אישור היעדר חובות' });
  }
});

export default router;
