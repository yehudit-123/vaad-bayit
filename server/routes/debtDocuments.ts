import express from 'express';
import { allowOwnerDocument } from '../lib/rateLimit';
import { adminDb } from '../lib/firebase';
import { requireAdminUser, requireBuildingUser, type AuthenticatedRequest } from '../lib/authMiddleware';
import { VerifiedDocError, readOrRegeneratePdfFromStorage, renderAndSaveNoDebtPdf, resolvePublicBaseUrl } from '../lib/verifiedDocsService';
import {
  DEBT_STATEMENTS,
  issueDebtStatement,
  issueDebtStatusDocument,
  issueOwnerDebtDocument,
  renderAndSaveDebtStatementPdf
} from '../lib/debtDocuments';
import { apartmentLabel } from '../../src/domain/apartmentLabel';
import { getIsraelTodayIso } from '../lib/summaryService';
import type { DebtStatementRecord, NoDebtCertificateRecord } from '../../src/types';

/**
 * Debt statements (admin) and the owner's own debt-status document (owner portal).
 * Owners are always scoped to their own account on the server.
 */
const router = express.Router();

function sendError(res: express.Response, err: any, fallback: string) {
  if (err instanceof VerifiedDocError) {
    return res.status(err.status).json({ error: err.message, details: err.details });
  }
  console.error('[DebtDocuments]', fallback, err);
  return res.status(500).json({ error: `${fallback}. נסו שוב בעוד רגע.` });
}

export function sanitizeStatementForClient(doc: DebtStatementRecord) {
  return {
    id: doc.id,
    statementNumber: doc.statementNumber,
    sequenceNumber: doc.sequenceNumber,
    year: doc.year,
    apartmentId: doc.apartmentId,
    apartmentNumber: doc.apartmentNumber,
    entrance: doc.entrance,
    entranceNumber: doc.entranceNumber,
    apartmentLabel: doc.apartmentLabel || apartmentLabel(doc),
    floor: doc.floor,
    ownerAccountId: doc.ownerAccountId,
    ownerName: doc.ownerName,
    asOfDate: doc.asOfDate,
    issueDate: doc.issueDate,
    totalDebtAgorot: doc.totalDebtAgorot,
    rows: doc.rows || [],
    status: doc.status,
    fileName: doc.fileName,
    issuedByRole: doc.issuedByRole,
    createdAt: doc.createdAt
  };
}

export function sanitizeCertificateForOwner(doc: NoDebtCertificateRecord) {
  return {
    id: doc.id,
    certificateNumber: doc.certificateNumber,
    apartmentId: doc.apartmentId,
    apartmentNumber: doc.apartmentNumber,
    entrance: doc.entrance,
    entranceNumber: doc.entranceNumber,
    apartmentLabel: doc.apartmentLabel || apartmentLabel(doc),
    asOfDate: doc.asOfDate,
    issueDate: doc.issueDate,
    status: doc.status,
    fileName: doc.fileName
  };
}

function sendPdfAsJson(res: express.Response, pdf: Buffer, fileName: string) {
  res.setHeader('Cache-Control', 'private, no-store');
  return res.status(200).json({
    success: true,
    fileName: fileName.replace(/[^a-zA-Z0-9_.-]/g, ''),
    mimeType: 'application/pdf',
    sizeBytes: pdf.length,
    base64: pdf.toString('base64')
  });
}

/**
 * POST /api/owner/debt-documents  { apartmentId }
 * Owner portal: today's document for one of the caller's own apartments. No debt -> no-debt
 * certificate; open debt -> debt statement. At most 5 per owner account per day.
 */
router.post('/owner/debt-documents', requireBuildingUser, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.buildingUser!;
    if (!user.isAdmin && !allowOwnerDocument(req, res, user.uid)) return;
    const apartmentId = String(req.body?.apartmentId || '').trim();
    if (!apartmentId) return res.status(400).json({ error: 'יש לבחור דירה להפקת המסמך.' });
    const result = await issueOwnerDebtDocument({
      apartmentId,
      ownerAccountId: user.ownerAccountId || '',
      actor: { email: user.email, uid: user.uid, role: user.isAdmin ? 'ADMIN' : 'OWNER' },
      baseUrl: resolvePublicBaseUrl(req)
    });
    return res.status(201).json(
      result.kind === 'NO_DEBT_CERTIFICATE'
        ? { success: true, kind: result.kind, certificate: sanitizeCertificateForOwner(result.certificate) }
        : { success: true, kind: result.kind, statement: sanitizeStatementForClient(result.statement) }
    );
  } catch (err: any) {
    return sendError(res, err, 'שגיאה בהפקת אישור מצב החוב');
  }
});

/**
 * GET /api/owner/documents/:kind/:docId/file  (kind: certificate | statement)
 * The PDF of a certificate or statement of the caller's own account (admin: any).
 */
router.get('/owner/documents/:kind/:docId/file', requireBuildingUser, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.buildingUser!;
    const kind = String(req.params.kind || '');
    if (kind !== 'certificate' && kind !== 'statement') return res.status(400).json({ error: 'סוג מסמך לא תקין.' });
    const collection = kind === 'certificate' ? 'no_debt_certificates' : DEBT_STATEMENTS;
    const snap = await adminDb.collection(collection).doc(String(req.params.docId || '')).get();
    const data = snap.exists ? ({ id: snap.id, ...snap.data() } as any) : null;
    if (!data || (!user.isAdmin && data.ownerAccountId !== user.ownerAccountId)) {
      // Same answer for a missing document and another owner's document.
      return res.status(user.isAdmin ? 404 : 403).json({ error: 'המסמך לא נמצא או שאינו שייך לחשבון שלך.' });
    }
    const baseUrl = resolvePublicBaseUrl(req);
    const pdf = await readOrRegeneratePdfFromStorage(data.storagePath, () =>
      kind === 'certificate'
        ? renderAndSaveNoDebtPdf(data as NoDebtCertificateRecord, baseUrl)
        : renderAndSaveDebtStatementPdf(data as DebtStatementRecord, baseUrl)
    );
    return sendPdfAsJson(res, pdf, data.fileName || `${kind}.pdf`);
  } catch (err: any) {
    return sendError(res, err, 'שגיאה בטעינת המסמך');
  }
});

/**
 * POST /api/debt-documents  { apartmentId, asOfDate }
 * Admin (owner card): one button that issues the right document as of the date: no debt ->
 * no-debt certificate, open debt -> debt statement.
 */
router.post('/debt-documents', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.buildingUser!;
    if (!user.isAdmin && !allowOwnerDocument(req, res, user.uid)) return;
    const apartmentId = String(req.body?.apartmentId || '').trim();
    if (!apartmentId) return res.status(400).json({ error: 'יש לבחור דירה להפקת המסמך.' });
    const asOfDate = String(req.body?.asOfDate || '').trim() || getIsraelTodayIso();
    const result = await issueDebtStatusDocument({
      apartmentId,
      asOfDateIso: asOfDate,
      actor: { email: user.email, uid: user.uid, role: 'ADMIN' },
      baseUrl: resolvePublicBaseUrl(req)
    });
    return res.status(201).json(
      result.kind === 'NO_DEBT_CERTIFICATE'
        ? { success: true, kind: result.kind, certificate: { ...sanitizeCertificateForOwner(result.certificate), ownerName: result.certificate.ownerName, entrance: result.certificate.entrance, balanceAsOfDateAgorot: result.certificate.balanceAsOfDateAgorot, issuedByRole: 'ADMIN' } }
        : { success: true, kind: result.kind, statement: sanitizeStatementForClient(result.statement) }
    );
  } catch (err: any) {
    return sendError(res, err, 'שגיאה בהפקת המסמך');
  }
});

/** GET /api/debt-statements  Admin: list (optional ?ownerAccountId=, at most 50, newest first). */
router.get('/debt-statements', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  try {
    const ownerAccountId = typeof req.query.ownerAccountId === 'string' ? req.query.ownerAccountId.trim() : '';
    const col = adminDb.collection(DEBT_STATEMENTS);
    const snap = ownerAccountId
      ? await col.where('ownerAccountId', '==', ownerAccountId).limit(50).get()
      : await col.orderBy('createdAt', 'desc').limit(50).get();
    const statements = snap.docs
      .map((d) => ({ id: d.id, ...d.data() } as DebtStatementRecord))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return res.json({ success: true, statements: statements.map(sanitizeStatementForClient) });
  } catch (err: any) {
    return sendError(res, err, 'שגיאה בטעינת מסמכי מצב החובות');
  }
});

/** POST /api/debt-statements  { apartmentId, asOfDate } Admin: refused when the apartment has no debt. */
router.post('/debt-statements', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.buildingUser!;
    const apartmentId = String(req.body?.apartmentId || '').trim();
    if (!apartmentId) return res.status(400).json({ error: 'יש לבחור דירה להפקת מסמך מצב חובות.' });
    const asOfDate = String(req.body?.asOfDate || new Date().toISOString().slice(0, 10)).trim();
    const statement = await issueDebtStatement({
      apartmentId,
      asOfDateIso: asOfDate,
      actor: { email: user.email, uid: user.uid, role: 'ADMIN' },
      baseUrl: resolvePublicBaseUrl(req)
    });
    return res.status(201).json({ success: true, statement: sanitizeStatementForClient(statement) });
  } catch (err: any) {
    return sendError(res, err, 'שגיאה בהפקת מסמך מצב חובות');
  }
});

/** GET /api/debt-statements/:id/file  Admin: the PDF as JSON base64 (same transport as certificates). */
router.get('/debt-statements/:statementId/file', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  try {
    const snap = await adminDb.collection(DEBT_STATEMENTS).doc(String(req.params.statementId || '')).get();
    if (!snap.exists) return res.status(404).json({ error: 'מסמך מצב החובות לא נמצא.' });
    const st = { id: snap.id, ...snap.data() } as DebtStatementRecord;
    const baseUrl = resolvePublicBaseUrl(req);
    const pdf = await readOrRegeneratePdfFromStorage(st.storagePath, () => renderAndSaveDebtStatementPdf(st, baseUrl));
    return sendPdfAsJson(res, pdf, st.fileName || `debt-statement-${st.statementNumber}.pdf`);
  } catch (err: any) {
    return sendError(res, err, 'שגיאה בטעינת מסמך מצב החובות');
  }
});

export default router;
