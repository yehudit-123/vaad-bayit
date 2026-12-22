import express from 'express';
import { allowOwnerDocument, verifyPageRateLimit } from '../lib/rateLimit';
import { adminDb, storageBucket } from '../lib/firebase';
import {
  requireAdminUser,
  requireBuildingUser,
  type AuthenticatedRequest
} from '../lib/authMiddleware';
import { apartmentLabel } from '../../src/domain/apartmentLabel';
import {
  verifyVerificationToken
} from '../lib/verifyTokens';
import { DEBT_STATEMENTS, issueNoDebtCertificate } from '../lib/debtDocuments';
import {
  VerifiedDocError,
  issueReceiptForPayment,
  readOrRegeneratePdfFromStorage,
  renderAndSaveNoDebtPdf,
  renderAndSaveReceiptPdf,
  resolvePublicBaseUrl
} from '../lib/verifiedDocsService';
import { buildPublicVerificationPayload } from '../../src/domain/verifiedDocuments';
import type { DebtStatementRecord, NoDebtCertificateRecord, ReceiptRecord } from '../../src/types';

const router = express.Router();

// Strip verificationToken from list payloads unless needed? Actually token is safe for authorized owner/admin,
// and public verify never lists documents. Keep payloads lean.
function sanitizeReceiptForClient(doc: ReceiptRecord) {
  return {
    id: doc.id,
    receiptNumber: doc.receiptNumber,
    sequenceNumber: doc.sequenceNumber,
    year: doc.year,
    paymentId: doc.paymentId,
    ownerAccountId: doc.ownerAccountId,
    accountName: doc.accountName,
    apartmentsSummary: doc.apartmentsSummary,
    amountAgorot: doc.amountAgorot,
    paymentDate: doc.paymentDate,
    issueDate: doc.issueDate,
    paymentMethod: doc.paymentMethod,
    paymentMethodLabel: doc.paymentMethodLabel,
    paymentReference: doc.paymentReference,
    breakdownRows: doc.breakdownRows || [],
    cardBreakdown: doc.cardBreakdown,
    status: doc.status,
    fileName: doc.fileName,
    cancelledAt: doc.cancelledAt,
    cancellationReason: doc.cancellationReason,
    createdAt: doc.createdAt
  };
}

function sanitizeCertForClient(doc: NoDebtCertificateRecord) {
  return {
    id: doc.id,
    certificateNumber: doc.certificateNumber,
    sequenceNumber: doc.sequenceNumber,
    year: doc.year,
    apartmentId: doc.apartmentId,
    apartmentNumber: doc.apartmentNumber,
    entrance: doc.entrance,
    entranceNumber: doc.entranceNumber,
    apartmentLabel: doc.apartmentLabel || apartmentLabel(doc),
    floor: doc.floor,
    unitsLabel: doc.unitsLabel,
    ownerAccountId: doc.ownerAccountId,
    ownerName: doc.ownerName,
    asOfDate: doc.asOfDate,
    issueDate: doc.issueDate,
    balanceAsOfDateAgorot: doc.balanceAsOfDateAgorot,
    coveredUntilMonth: doc.coveredUntilMonth,
    status: doc.status,
    fileName: doc.fileName,
    createdByAdmin: doc.createdByAdmin,
    createdBy: doc.createdBy || doc.createdByAdmin,
    issuedByRole: doc.issuedByRole || 'ADMIN',
    createdAt: doc.createdAt
  };
}

/**
 * GET /api/receipts
 * Admin: list receipts (optional ?ownerAccountId=..., capped at 50)
 * Owner: strictly scoped to their own ownerAccountId
 */
router.get('/receipts', requireBuildingUser, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.buildingUser!;
    const requestedOwnerId =
      typeof req.query.ownerAccountId === 'string' ? req.query.ownerAccountId.trim() : '';
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);

    let ownerFilter: string | null = null;
    if (user.isAdmin) {
      ownerFilter = requestedOwnerId || null;
    } else {
      if (!user.ownerAccountId) {
        return res.status(403).json({ error: 'לא נמצא חשבון בעלים משויך.' });
      }
      if (requestedOwnerId && requestedOwnerId !== user.ownerAccountId) {
        return res.status(403).json({ error: 'אין הרשאה לגשת לנתוני חשבון של דייר אחר.' });
      }
      ownerFilter = user.ownerAccountId;
    }

    let snap;
    if (ownerFilter) {
      snap = await adminDb
        .collection('receipts')
        .where('ownerAccountId', '==', ownerFilter)
        .limit(limit)
        .get();
    } else {
      snap = await adminDb
        .collection('receipts')
        .orderBy('createdAt', 'desc')
        .limit(limit)
        .get();
    }

    const receipts: ReceiptRecord[] = [];
    snap.forEach((d) => receipts.push({ id: d.id, ...d.data() } as ReceiptRecord));
    receipts.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

    return res.json({
      success: true,
      receipts: receipts.map(sanitizeReceiptForClient)
    });
  } catch (err: any) {
    console.error('[Receipts] list error:', err);
    return res.status(500).json({ error: 'שגיאה בטעינת רשימת הקבלות: ' + err.message });
  }
});

/**
 * POST /api/receipts/generate-for-payment
 * Generates (or returns existing) official Receipt PDF for a CONFIRMED payment (including historical payments).
 * Allowed for Admin OR the owner of that payment.
 */
router.post(
  '/receipts/generate-for-payment',
  requireBuildingUser,
  async (req: AuthenticatedRequest, res) => {
    try {
      const user = req.buildingUser!;
      const paymentId = String(req.body?.paymentId || '').trim();
      const paymentSnap = paymentId ? await adminDb.collection('ledger').doc(paymentId).get() : null;

      // Ownership is checked FIRST: an owner gets 403 for any payment that is not theirs
      // (including one that does not exist), before any other validation.
      if (!user.isAdmin) {
        const paymentOwner = paymentSnap?.exists ? (paymentSnap.data() as any)?.ownerAccountId : undefined;
        if (!paymentId || !user.ownerAccountId || paymentOwner !== user.ownerAccountId) {
          return res.status(403).json({ error: 'אין הרשאה להפיק קבלה עבור תשלום של דייר אחר.' });
        }
        if (!allowOwnerDocument(req, res, user.uid)) return;
      }

      if (!paymentId) {
        return res.status(400).json({ error: 'חסר מזהה תשלום (paymentId).' });
      }
      if (!paymentSnap?.exists) {
        return res.status(404).json({ error: 'רשומת התשלום לא נמצאה.' });
      }

      const baseUrl = resolvePublicBaseUrl(req);
      const { receipt, alreadyExisted } = await issueReceiptForPayment({
        paymentId,
        baseUrl,
        actorEmail: user.email,
        actorUid: user.uid,
        isOnDemand: true
      });

      return res.json({
        success: true,
        alreadyExisted,
        receipt: sanitizeReceiptForClient(receipt)
      });
    } catch (err: any) {
      if (err instanceof VerifiedDocError) {
        return res.status(err.status).json({ error: err.message, details: err.details });
      }
      console.error('[Receipts] generate-for-payment error:', err);
      return res.status(500).json({ error: 'שגיאה בהפקת הקבלה: ' + err.message });
    }
  }
);

/** True when the receipt record holds everything needed to render its PDF again. */
function canRegenerateReceipt(receipt: ReceiptRecord): boolean {
  return Boolean(
    receipt.storagePath &&
      receipt.receiptNumber &&
      receipt.issueDate &&
      Number.isInteger(receipt.amountAgorot) &&
      (receipt.verificationToken || receipt.verificationTokenId)
  );
}

/**
 * The receipt PDF from Cloud Storage; when the stored file is missing it is rebuilt from the
 * receipt record. Returns null when neither is possible (the caller answers 404, not 500).
 */
async function loadReceiptPdf(receipt: ReceiptRecord, baseUrl: string): Promise<Buffer | null> {
  if (!canRegenerateReceipt(receipt)) {
    if (!receipt.storagePath) return null;
    const file = storageBucket.file(receipt.storagePath);
    const [exists] = await file.exists();
    if (!exists) return null;
    const [buffer] = await file.download();
    return buffer;
  }
  return readOrRegeneratePdfFromStorage(receipt.storagePath, () => renderAndSaveReceiptPdf(receipt, baseUrl));
}

/**
 * GET /api/receipts/:receiptId/pdf
 * Streams private receipt PDF from Cloud Storage.
 * Strictly restricted to Admin OR the owner who owns this receipt.
 */
router.get(
  '/receipts/:receiptId/pdf',
  requireBuildingUser,
  async (req: AuthenticatedRequest, res) => {
    try {
      const user = req.buildingUser!;
      const receiptId = String(req.params.receiptId || '').trim();
      const snap = await adminDb.collection('receipts').doc(receiptId).get();

      if (!snap.exists) {
        return res.status(404).json({ error: 'הקבלה המבוקשת לא נמצאה.' });
      }

      const receipt = { id: snap.id, ...snap.data() } as ReceiptRecord;
      if (!user.isAdmin && receipt.ownerAccountId !== user.ownerAccountId) {
        return res.status(403).json({ error: 'אין הרשאה לצפות בקבלה של דייר אחר.' });
      }

      const pdfBuffer = await loadReceiptPdf(receipt, resolvePublicBaseUrl(req));
      if (!pdfBuffer) {
        return res.status(404).json({ error: 'קובץ הקבלה לא נמצא.' });
      }

      const safeFilename = (receipt.fileName || `receipt-${receipt.receiptNumber}.pdf`).replace(
        /[^a-zA-Z0-9_.-]/g,
        ''
      );
      const disposition = req.query.download === '1' ? 'attachment' : 'inline';

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Length', String(pdfBuffer.length));
      res.setHeader('Content-Disposition', `${disposition}; filename="${safeFilename}"`);
      res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.status(200).end(pdfBuffer);
    } catch (err: any) {
      console.error('[Receipts] pdf download error:', err);
      return res.status(500).json({ error: 'שגיאה בטעינת קובץ הקבלה: ' + err.message });
    }
  }
);

/**
 * GET /api/receipts/:receiptId/file
 * Returns receipt PDF encoded as base64 inside application/json. Originally added to work
 * around a hosting proxy that rejected binary PDF responses; kept because it is harmless and
 * lets the client decode the file into a local Blob URL for Admin and the owning account.
 */
router.get(
  '/receipts/:receiptId/file',
  requireBuildingUser,
  async (req: AuthenticatedRequest, res) => {
    try {
      const user = req.buildingUser!;
      const receiptId = String(req.params.receiptId || '').trim();
      const snap = await adminDb.collection('receipts').doc(receiptId).get();

      if (!snap.exists) {
        return res.status(404).json({ error: 'הקבלה המבוקשת לא נמצאה.' });
      }

      const receipt = { id: snap.id, ...snap.data() } as ReceiptRecord;
      if (!user.isAdmin && receipt.ownerAccountId !== user.ownerAccountId) {
        return res.status(403).json({ error: 'אין הרשאה לצפות בקבלה של דייר אחר.' });
      }

      const pdfBuffer = await loadReceiptPdf(receipt, resolvePublicBaseUrl(req));
      if (!pdfBuffer) {
        return res.status(404).json({ error: 'קובץ הקבלה לא נמצא.' });
      }

      const safeFilename = (receipt.fileName || `receipt-${receipt.receiptNumber}.pdf`).replace(
        /[^a-zA-Z0-9_.-]/g,
        ''
      );

      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json({
        success: true,
        fileName: safeFilename,
        mimeType: 'application/pdf',
        sizeBytes: pdfBuffer.length,
        base64: pdfBuffer.toString('base64')
      });
    } catch (err: any) {
      console.error('[Receipts] file download error:', err);
      return res.status(500).json({ error: 'שגיאה בטעינת קובץ הקבלה: ' + err.message });
    }
  }
);

/**
 * GET /api/certificates
 * Admin-only: list issued no-debt certificates (optional ?apartmentId= or ?ownerAccountId=)
 */
router.get('/certificates', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  try {
    const apartmentId =
      typeof req.query.apartmentId === 'string' ? req.query.apartmentId.trim() : '';
    const ownerAccountId =
      typeof req.query.ownerAccountId === 'string' ? req.query.ownerAccountId.trim() : '';

    let snap;
    if (apartmentId) {
      snap = await adminDb
        .collection('no_debt_certificates')
        .where('apartmentId', '==', apartmentId)
        .limit(50)
        .get();
    } else if (ownerAccountId) {
      snap = await adminDb
        .collection('no_debt_certificates')
        .where('ownerAccountId', '==', ownerAccountId)
        .limit(50)
        .get();
    } else {
      snap = await adminDb
        .collection('no_debt_certificates')
        .orderBy('createdAt', 'desc')
        .limit(50)
        .get();
    }

    const certificates: NoDebtCertificateRecord[] = [];
    snap.forEach((d) => certificates.push({ id: d.id, ...d.data() } as NoDebtCertificateRecord));
    certificates.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

    return res.json({
      success: true,
      certificates: certificates.map(sanitizeCertForClient)
    });
  } catch (err: any) {
    console.error('[Certificates] list error:', err);
    return res.status(500).json({ error: 'שגיאה בטעינת אישורי היעדר חובות: ' + err.message });
  }
});

/**
 * POST /api/certificates/no-debt
 * Admin-only: issue a numbered No-Debt Certificate for an apartment as of a chosen date.
 * Allowed ONLY when apartment has zero open debt as of that date.
 */
router.post('/certificates/no-debt', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.buildingUser!;
    const apartmentId = String(req.body?.apartmentId || '').trim();
    const asOfDate = String(req.body?.asOfDate || new Date().toISOString().slice(0, 10)).trim();

    if (!apartmentId) {
      return res.status(400).json({ error: 'יש לבחור דירה להפקת אישור היעדר חובות.' });
    }

    const baseUrl = resolvePublicBaseUrl(req);
    const certificate = await issueNoDebtCertificate({
      apartmentId,
      asOfDateIso: asOfDate,
      actor: { email: user.email, uid: user.uid, role: 'ADMIN' },
      baseUrl
    });

    return res.status(201).json({
      success: true,
      certificate: sanitizeCertForClient(certificate)
    });
  } catch (err: any) {
    if (err instanceof VerifiedDocError) {
      return res.status(err.status).json({ error: err.message, details: err.details });
    }
    console.error('[Certificates] issue error:', err);
    return res.status(500).json({ error: 'שגיאה בהפקת אישור היעדר חובות: ' + err.message });
  }
});

/**
 * GET /api/certificates/:certId/pdf
 * Admin-only: streams private No-Debt Certificate PDF from Cloud Storage.
 */
router.get(
  '/certificates/:certId/pdf',
  requireAdminUser,
  async (req: AuthenticatedRequest, res) => {
    try {
      const certId = String(req.params.certId || '').trim();
      const snap = await adminDb.collection('no_debt_certificates').doc(certId).get();
      if (!snap.exists) {
        return res.status(404).json({ error: 'אישור היעדר החובות לא נמצא.' });
      }

      const cert = { id: snap.id, ...snap.data() } as NoDebtCertificateRecord;
      const baseUrl = resolvePublicBaseUrl(req);
      const pdfBuffer = await readOrRegeneratePdfFromStorage(cert.storagePath, () =>
        renderAndSaveNoDebtPdf(cert, baseUrl)
      );

      const safeFilename = (cert.fileName || `no-debt-${cert.certificateNumber}.pdf`).replace(
        /[^a-zA-Z0-9_.-]/g,
        ''
      );
      const disposition = req.query.download === '1' ? 'attachment' : 'inline';

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Length', String(pdfBuffer.length));
      res.setHeader('Content-Disposition', `${disposition}; filename="${safeFilename}"`);
      res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.status(200).end(pdfBuffer);
    } catch (err: any) {
      console.error('[Certificates] pdf download error:', err);
      return res.status(500).json({ error: 'שגיאה בטעינת אישור היעדר החובות: ' + err.message });
    }
  }
);

/**
 * GET /api/certificates/:certId/file
 * Admin-only: returns No-Debt Certificate PDF as JSON base64 (same transport as receipts).
 */
router.get(
  '/certificates/:certId/file',
  requireAdminUser,
  async (req: AuthenticatedRequest, res) => {
    try {
      const certId = String(req.params.certId || '').trim();
      const snap = await adminDb.collection('no_debt_certificates').doc(certId).get();
      if (!snap.exists) {
        return res.status(404).json({ error: 'אישור היעדר החובות לא נמצא.' });
      }

      const cert = { id: snap.id, ...snap.data() } as NoDebtCertificateRecord;
      const baseUrl = resolvePublicBaseUrl(req);
      const pdfBuffer = await readOrRegeneratePdfFromStorage(cert.storagePath, () =>
        renderAndSaveNoDebtPdf(cert, baseUrl)
      );

      const safeFilename = (cert.fileName || `no-debt-${cert.certificateNumber}.pdf`).replace(
        /[^a-zA-Z0-9_.-]/g,
        ''
      );

      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json({
        success: true,
        fileName: safeFilename,
        mimeType: 'application/pdf',
        sizeBytes: pdfBuffer.length,
        base64: pdfBuffer.toString('base64')
      });
    } catch (err: any) {
      console.error('[Certificates] file download error:', err);
      return res.status(500).json({ error: 'שגיאה בטעינת אישור היעדר החובות: ' + err.message });
    }
  }
);

/**
 * GET /api/public/verify/:token
 * Public, unauthenticated, IP rate-limited QR verification endpoint.
 * 1) Validates HMAC signature in memory FIRST (0 Firestore reads for invalid/forged tokens).
 * 2) Returns STRICTLY: status (VALID / CANCELLED / NOT_FOUND), documentType, documentNumber, amount, date.
 *    ZERO PII (no names, emails, phones, or apartment numbers).
 */
router.get('/public/verify/:token', verifyPageRateLimit, async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const rawToken = String(req.params.token || '');
    const verification = verifyVerificationToken(rawToken);

    if (!verification.valid) {
      return res.status(200).json(buildPublicVerificationPayload(null));
    }

    const { tokenId } = verification;

    // Look up in receipts first (max 1 read)
    const receiptSnap = await adminDb
      .collection('receipts')
      .where('verificationTokenId', '==', tokenId)
      .limit(1)
      .get();

    if (!receiptSnap.empty) {
      const r = receiptSnap.docs[0].data() as ReceiptRecord;
      return res.status(200).json(
        buildPublicVerificationPayload({
          kind: 'RECEIPT',
          status: r.status,
          receiptNumber: r.receiptNumber,
          amountAgorot: r.amountAgorot,
          paymentDate: r.paymentDate,
          issueDate: r.issueDate,
          cancelledAt: r.cancelledAt
        })
      );
    }

    // Look up in no_debt_certificates (max 1 read)
    const certSnap = await adminDb
      .collection('no_debt_certificates')
      .where('verificationTokenId', '==', tokenId)
      .limit(1)
      .get();

    if (!certSnap.empty) {
      const c = certSnap.docs[0].data() as NoDebtCertificateRecord;
      return res.status(200).json(
        buildPublicVerificationPayload({
          kind: 'NO_DEBT_CERTIFICATE',
          status: c.status,
          certificateNumber: c.certificateNumber,
          balanceAsOfDateAgorot: c.balanceAsOfDateAgorot,
          asOfDate: c.asOfDate,
          issueDate: c.issueDate
        })
      );
    }

    // Look up in debt_statements (max 1 read)
    const stSnap = await adminDb
      .collection(DEBT_STATEMENTS)
      .where('verificationTokenId', '==', tokenId)
      .limit(1)
      .get();

    if (!stSnap.empty) {
      const st = stSnap.docs[0].data() as DebtStatementRecord;
      return res.status(200).json(
        buildPublicVerificationPayload({
          kind: 'DEBT_STATEMENT',
          status: st.status,
          statementNumber: st.statementNumber,
          totalDebtAgorot: st.totalDebtAgorot,
          asOfDate: st.asOfDate,
          issueDate: st.issueDate
        })
      );
    }

    return res.status(200).json(buildPublicVerificationPayload(null));
  } catch (err: any) {
    console.error('[PublicVerify] error:', err);
    return res.status(500).json({
      error: 'verification_error',
      message: 'אירעה שגיאה בעת אימות המסמך. נסו שוב בעוד רגע.'
    });
  }
});

export default router;
