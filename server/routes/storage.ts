import express from 'express';
import { adminDb, storageBucket } from '../lib/firebase';
import { requireBuildingUser, requireAdminUser, AuthenticatedRequest } from '../lib/authMiddleware';
import {
  multerUpload,
  storeServiceCallPhoto,
  storeExpenseInvoice,
  storeBuildingDocument,
  isValidStorageFilename,
  isValidInvoiceFilename,
  isValidDocumentFilename,
  getStorageErrorDetails,
  setStoredFileHeaders
} from '../lib/storageHelpers';

const router = express.Router();

async function canOwnerAccessDocumentUrl(fileUrl: string, storagePath: string): Promise<boolean> {
  // Check transparencyEnabled flag
  let bDoc = await adminDb.collection('buildings').doc('building_main').get();
  if (!bDoc.exists) {
    bDoc = await adminDb.collection('building').doc('main').get();
  }
  const bData = bDoc.exists ? bDoc.data() : null;
  const transparencyEnabled =
    bData?.transparencyEnabled !== undefined ? Boolean(bData.transparencyEnabled) : true;
  if (!transparencyEnabled) return false;

  const byUrl = await adminDb
    .collection('documents')
    .where('fileUrl', '==', fileUrl)
    .where('sharedWithOwners', '==', true)
    .limit(1)
    .get();
  if (!byUrl.empty) return true;

  const byPath = await adminDb
    .collection('documents')
    .where('fileStoragePath', '==', storagePath)
    .where('sharedWithOwners', '==', true)
    .limit(1)
    .get();
  return !byPath.empty;
}

// Service Call Photo Upload Endpoint (Authenticated building user, Cloud Storage backed)
router.post(
  '/api/uploads/service-call-photo',
  requireBuildingUser,
  multerUpload.single('photo'),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'לא התקבל קובץ תמונה' });
      }
      const result = await storeServiceCallPhoto(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype
      );
      return res.json({ success: true, ...result });
    } catch (err: any) {
      console.error('[Storage] Upload photo error:', err?.message || err);
      const { status, message } = getStorageErrorDetails(err);
      return res.status(status).json({ error: message });
    }
  }
);

// Protected Service Call Photo Serving Endpoint
router.get('/api/storage/service-calls/:filename', requireBuildingUser, async (req, res) => {
  const filename = String(req.params.filename || '');
  if (!isValidStorageFilename(filename)) {
    return res.status(400).json({ error: 'שם קובץ אינו תקין' });
  }

  const storagePath = `service-calls/${filename}`;
  try {
    const file = storageBucket.file(storagePath);
    const [exists] = await file.exists();
    if (!exists) {
      return res.status(404).json({ error: 'התמונה לא נמצאה באחסון הענן' });
    }

    setStoredFileHeaders(res, filename);

    const stream = file.createReadStream();
    stream.on('error', (streamErr: any) => {
      console.error('[Storage] Read stream error:', streamErr?.message || streamErr);
      if (!res.headersSent) {
        const { status, message } = getStorageErrorDetails(streamErr);
        res.status(status).json({ error: message });
      } else {
        res.end();
      }
    });
    stream.pipe(res);
  } catch (err: any) {
    console.error('[Storage] Read photo error:', err?.message || err);
    const { status, message } = getStorageErrorDetails(err);
    return res.status(status).json({ error: message });
  }
});

// Expense Invoice Upload Endpoint (Admin only, image or PDF, Cloud Storage backed)
router.post(
  '/api/uploads/expense-invoice',
  requireAdminUser,
  multerUpload.single('invoice'),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'לא התקבל קובץ חשבונית (תמונה או PDF)' });
      }
      const mime = (req.file.mimetype || '').toLowerCase();
      const orig = (req.file.originalname || '').toLowerCase();
      const isAllowed =
        mime.startsWith('image/') ||
        mime === 'application/pdf' ||
        /\.(jpg|jpeg|png|webp|gif|pdf)$/.test(orig);
      if (!isAllowed) {
        return res.status(400).json({ error: 'ניתן לצרף תמונה (JPG/PNG/WebP) או קובץ PDF בלבד' });
      }

      const result = await storeExpenseInvoice(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype
      );
      return res.json({
        success: true,
        invoiceUrl: result.invoiceUrl,
        invoiceStoragePath: result.storagePath,
        invoiceFileName: result.originalName,
        filename: result.filename
      });
    } catch (err: any) {
      console.error('[Storage] Upload invoice error:', err?.message || err);
      const { status, message } = getStorageErrorDetails(err);
      return res.status(status).json({ error: message });
    }
  }
);

// Protected Expense Invoice Serving Endpoint (Admin always; Owner only if shared in transparency area)
router.get(
  '/api/storage/invoices/:filename',
  requireBuildingUser,
  async (req: AuthenticatedRequest, res) => {
    const filename = String(req.params.filename || '');
    if (!isValidInvoiceFilename(filename)) {
      return res.status(400).json({ error: 'שם קובץ חשבונית אינו תקין' });
    }

    const storagePath = `invoices/${filename}`;
    const fileUrl = `/api/storage/invoices/${filename}`;

    try {
      if (!req.buildingUser?.isAdmin) {
        const allowed = await canOwnerAccessDocumentUrl(fileUrl, storagePath);
        if (!allowed) {
          return res.status(403).json({ error: 'מסמך זה זמין למנהל הוועד בלבד' });
        }
      }

      const file = storageBucket.file(storagePath);
      const [exists] = await file.exists();
      if (!exists) {
        return res.status(404).json({ error: 'קובץ החשבונית לא נמצא באחסון הענן' });
      }

      setStoredFileHeaders(res, filename);

      const stream = file.createReadStream();
      stream.on('error', (streamErr: any) => {
        console.error('[Storage] Invoice read stream error:', streamErr?.message || streamErr);
        if (!res.headersSent) {
          const { status, message } = getStorageErrorDetails(streamErr);
          res.status(status).json({ error: message });
        } else {
          res.end();
        }
      });
      stream.pipe(res);
    } catch (err: any) {
      console.error('[Storage] Read invoice error:', err?.message || err);
      const { status, message } = getStorageErrorDetails(err);
      return res.status(status).json({ error: message });
    }
  }
);

// General Building Document Upload Endpoint (Admin only, Cloud Storage backed)
router.post(
  '/api/uploads/document',
  requireAdminUser,
  multerUpload.single('document'),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'לא התקבל קובץ להעלאה' });
      }
      const orig = (req.file.originalname || '').toLowerCase();
      const mime = (req.file.mimetype || '').toLowerCase();
      const isAllowed =
        mime.startsWith('image/') ||
        mime === 'application/pdf' ||
        mime.includes('word') ||
        mime.includes('excel') ||
        mime.includes('spreadsheet') ||
        mime === 'text/plain' ||
        mime === 'text/csv' ||
        /\.(jpg|jpeg|png|webp|gif|pdf|doc|docx|xls|xlsx|csv|txt)$/.test(orig);
      if (!isAllowed) {
        return res.status(400).json({
          error: 'סוג קובץ לא נתמך. ניתן להעלות PDF, תמונות, Word, Excel או CSV'
        });
      }

      const result = await storeBuildingDocument(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype
      );
      return res.json({
        success: true,
        fileUrl: result.fileUrl,
        fileStoragePath: result.storagePath,
        fileName: result.originalName,
        mimeType: result.mimeType,
        fileSize: result.fileSize,
        filename: result.filename
      });
    } catch (err: any) {
      console.error('[Storage] Upload document error:', err?.message || err);
      const { status, message } = getStorageErrorDetails(err);
      return res.status(status).json({ error: message });
    }
  }
);

// Protected Building Document Serving Endpoint (Admin always; Owner ONLY if shared in transparency area)
router.get(
  '/api/storage/documents/:filename',
  requireBuildingUser,
  async (req: AuthenticatedRequest, res) => {
    const filename = String(req.params.filename || '');
    if (!isValidDocumentFilename(filename)) {
      return res.status(400).json({ error: 'שם קובץ המסמך אינו תקין' });
    }

    const storagePath = `documents/${filename}`;
    const fileUrl = `/api/storage/documents/${filename}`;

    try {
      if (!req.buildingUser?.isAdmin) {
        const allowed = await canOwnerAccessDocumentUrl(fileUrl, storagePath);
        if (!allowed) {
          return res.status(403).json({ error: 'מסמך זה זמין למנהל הוועד בלבד' });
        }
      }

      const file = storageBucket.file(storagePath);
      const [exists] = await file.exists();
      if (!exists) {
        return res.status(404).json({ error: 'המסמך לא נמצא באחסון הענן' });
      }

      setStoredFileHeaders(res, filename);

      const stream = file.createReadStream();
      stream.on('error', (streamErr: any) => {
        console.error('[Storage] Document read stream error:', streamErr?.message || streamErr);
        if (!res.headersSent) {
          const { status, message } = getStorageErrorDetails(streamErr);
          res.status(status).json({ error: message });
        } else {
          res.end();
        }
      });
      stream.pipe(res);
    } catch (err: any) {
      console.error('[Storage] Read document error:', err?.message || err);
      const { status, message } = getStorageErrorDetails(err);
      return res.status(status).json({ error: message });
    }
  }
);

export default router;
