import express from 'express';
import { FieldPath } from 'firebase-admin/firestore';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { requireAdminUser, requireBuildingUser, AuthenticatedRequest } from '../lib/authMiddleware';
import { deleteBuildingDocumentFile, getStorageErrorDetails } from '../lib/storageHelpers';
import type { BuildingDocument, DocumentFolder } from '../../src/types/index';

const router = express.Router();

const VALID_FOLDERS: DocumentFolder[] = ['invoices', 'insurance', 'protocols', 'other'];

function normalizeDoc(id: string, raw: Record<string, any>): BuildingDocument {
  const folder = VALID_FOLDERS.includes(raw.folder) ? (raw.folder as DocumentFolder) : 'other';
  return {
    id,
    title: String(raw.title || raw.fileName || 'מסמך ללא שם'),
    folder,
    date: String(raw.date || (typeof raw.createdAt === 'string' ? raw.createdAt.slice(0, 10) : '')),
    fileUrl: String(raw.fileUrl || ''),
    fileStoragePath: raw.fileStoragePath || undefined,
    fileName: String(raw.fileName || 'document'),
    fileSize: typeof raw.fileSize === 'number' ? raw.fileSize : undefined,
    mimeType: raw.mimeType || undefined,
    notes: raw.notes || undefined,
    isExpenseInvoice: Boolean(raw.isExpenseInvoice),
    relatedExpenseId: raw.relatedExpenseId || undefined,
    sharedWithOwners: Boolean(raw.sharedWithOwners),
    uploadedByAdmin: raw.uploadedByAdmin || undefined,
    createdAt: raw.createdAt || '',
    updatedAt: raw.updatedAt || undefined
  };
}

/** Expenses with an attached invoice (a non-empty `invoiceUrl`). */
function expensesWithInvoice() {
  return adminDb.collection('expenses').where('invoiceUrl', '>', '');
}

/**
 * The number of entries GET /documents returns without filters, from aggregation counts (about 3
 * reads instead of every document and expense). An expense invoice appears either as its own
 * `doc_inv_<expenseId>` document or, when that document is missing, as an entry built from the
 * expense. Every write path keeps `doc_inv_<id>` only while expense <id> has an invoice
 * (routes/expenses.ts: create, update, delete), so the entries built from expenses number
 * (expenses with an invoice) - (`doc_inv_` documents).
 */
export async function countListedDocuments(): Promise<number> {
  const docs = adminDb.collection('documents');
  const [all, invoiceExpenses, linked] = await Promise.all([
    docs.count().get(),
    expensesWithInvoice().count().get(),
    docs.where(FieldPath.documentId(), '>=', 'doc_inv_').where(FieldPath.documentId(), '<', 'doc_inv`').count().get()
  ]);
  return all.data().count + Math.max(0, invoiceExpenses.data().count - linked.data().count);
}

// 0. Admin: the counts the documents screen shows before a list is opened (receipts and verified
// documents panel, archive toggle). Certificates and statements are listed 50 at most, so their
// counts are capped the same way.
router.get('/documents/section-counts', requireAdminUser, async (_req, res) => {
  try {
    const [documents, certificates, statements] = await Promise.all([
      countListedDocuments(),
      adminDb.collection('no_debt_certificates').orderBy('createdAt', 'desc').limit(50).count().get(),
      adminDb.collection('debt_statements').orderBy('createdAt', 'desc').limit(50).count().get()
    ]);
    return res.json({ success: true, documents, certificates: certificates.data().count, statements: statements.data().count });
  } catch (err: any) {
    console.error('[Documents] counts error:', err);
    return res.status(500).json({ error: 'שגיאה בטעינת מספר המסמכים: ' + err.message });
  }
});

// 1. Admin list all building documents (including auto-linked expense invoices)
router.get('/documents', requireAdminUser, async (req, res) => {
  try {
    const folderFilter = String(req.query.folder || 'all').trim();
    const searchFilter = String(req.query.search || '').trim().toLowerCase();
    const startDate = String(req.query.startDate || '').trim();
    const endDate = String(req.query.endDate || '').trim();

    // Only expenses that carry an invoice can add an entry below (an expense without `invoiceUrl`
    // is skipped), so only those are read, not the whole expenses collection.
    const [docsSnap, expensesSnap] = await Promise.all([
      adminDb.collection('documents').get(),
      expensesWithInvoice().get()
    ]);

    const docsMap = new Map<string, BuildingDocument>();
    docsSnap.docs.forEach((d) => {
      docsMap.set(d.id, normalizeDoc(d.id, d.data()));
    });

    // Guarantee any expense with an attached invoice appears in the 'invoices' folder
    expensesSnap.docs.forEach((d) => {
      const exp = d.data();
      if (!exp.invoiceUrl) return;
      const linkedDocId = `doc_inv_${d.id}`;
      if (!docsMap.has(linkedDocId)) {
        docsMap.set(
          linkedDocId,
          normalizeDoc(linkedDocId, {
            title: `חשבונית: ${exp.category || 'הוצאה'} - ${exp.description || ''}`.trim(),
            folder: 'invoices',
            date: exp.date || (exp.month ? `${exp.month}-01` : ''),
            fileUrl: exp.invoiceUrl,
            fileStoragePath: exp.invoiceStoragePath,
            fileName: exp.invoiceFileName || 'invoice',
            notes: exp.supplierName ? `ספק: ${exp.supplierName}` : undefined,
            isExpenseInvoice: true,
            relatedExpenseId: d.id,
            sharedWithOwners: false,
            createdAt: exp.createdAt || ''
          })
        );
      }
    });

    let documents = Array.from(docsMap.values()).sort((a, b) =>
      String(b.date || b.createdAt || '').localeCompare(String(a.date || a.createdAt || ''))
    );

    if (folderFilter !== 'all' && VALID_FOLDERS.includes(folderFilter as DocumentFolder)) {
      documents = documents.filter((doc) => doc.folder === folderFilter);
    }
    if (searchFilter) {
      documents = documents.filter(
        (doc) =>
          doc.title.toLowerCase().includes(searchFilter) ||
          doc.fileName.toLowerCase().includes(searchFilter) ||
          (doc.notes || '').toLowerCase().includes(searchFilter)
      );
    }
    if (startDate) {
      documents = documents.filter((doc) => (doc.date || '') >= startDate);
    }
    if (endDate) {
      documents = documents.filter((doc) => (doc.date || '') <= endDate);
    }

    return res.json({ success: true, documents });
  } catch (err: any) {
    console.error('[Documents] list error:', err);
    return res.status(500).json({ error: 'שגיאה בטעינת רשימת המסמכים: ' + err.message });
  }
});

// 2. Admin create building document record (after uploading file to Cloud Storage)
router.post('/documents', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  const {
    title,
    folder,
    date,
    fileUrl,
    fileStoragePath,
    fileName,
    fileSize,
    mimeType,
    notes,
    sharedWithOwners
  } = req.body;

  const cleanTitle = String(title || '').trim();
  const cleanFolder = String(folder || 'other').trim() as DocumentFolder;
  const cleanDate = String(date || new Date().toISOString().slice(0, 10)).trim();
  const cleanUrl = String(fileUrl || '').trim();
  const adminEmail = req.buildingUser?.email || 'admin';
  const adminUid = req.buildingUser?.uid || 'admin';

  if (!cleanTitle) {
    return res.status(400).json({ error: 'יש להזין שם/כותרת למסמך' });
  }
  if (!VALID_FOLDERS.includes(cleanFolder)) {
    return res.status(400).json({ error: 'תיקייה לא תקינה' });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    return res.status(400).json({ error: 'תאריך מסמך לא תקין (YYYY-MM-DD)' });
  }
  if (!cleanUrl) {
    return res.status(400).json({ error: 'חובה להעלות קובץ לפני השמירה' });
  }

  const now = new Date().toISOString();
  const docId = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const docRecord: BuildingDocument = {
    id: docId,
    title: cleanTitle,
    folder: cleanFolder,
    date: cleanDate,
    fileUrl: cleanUrl,
    fileStoragePath: fileStoragePath ? String(fileStoragePath) : undefined,
    fileName: String(fileName || 'document'),
    fileSize: typeof fileSize === 'number' ? fileSize : undefined,
    mimeType: mimeType ? String(mimeType) : undefined,
    notes: notes ? String(notes).trim() : undefined,
    isExpenseInvoice: false,
    sharedWithOwners: Boolean(sharedWithOwners),
    uploadedByAdmin: adminEmail,
    createdAt: now,
    updatedAt: now
  };

  try {
    await adminDb.collection('documents').doc(docId).set(cleanFirestoreData(docRecord));

    const auditRef = adminDb.collection('audit_logs').doc();
    await auditRef.set(
      cleanFirestoreData({
        id: auditRef.id,
        timestamp: now,
        adminEmail,
        adminUid,
        action: 'CREATE_DOCUMENT',
        entityType: 'documents',
        entityId: docId,
        details: `העלאת מסמך "${cleanTitle}" לתיקיית ${cleanFolder}${docRecord.sharedWithOwners ? ' (משותף באזור השקיפות)' : ' (למנהל בלבד)'}`,
        afterValue: docRecord
      })
    );

    return res.json({ success: true, document: docRecord });
  } catch (err: any) {
    console.error('[Documents] create error:', err);
    return res.status(500).json({ error: 'שגיאה בשמירת המסמך: ' + err.message });
  }
});

// 3. Admin update document metadata or toggle transparency sharing
router.patch('/documents/:id', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  const docId = String(req.params.id || '').trim();
  const { title, folder, date, notes, sharedWithOwners } = req.body;
  const adminEmail = req.buildingUser?.email || 'admin';
  const adminUid = req.buildingUser?.uid || 'admin';

  try {
    const docRef = adminDb.collection('documents').doc(docId);
    const snap = await docRef.get();

    // If toggling sharing on an auto-linked expense invoice that wasn't materialized yet, create it cleanly
    let prevDoc: BuildingDocument | null = snap.exists ? normalizeDoc(snap.id, snap.data()!) : null;
    if (!prevDoc && docId.startsWith('doc_inv_')) {
      const expId = docId.slice('doc_inv_'.length);
      const expSnap = await adminDb.collection('expenses').doc(expId).get();
      if (expSnap.exists && expSnap.data()?.invoiceUrl) {
        const exp = expSnap.data()!;
        prevDoc = normalizeDoc(docId, {
          title: `חשבונית: ${exp.category || 'הוצאה'} - ${exp.description || ''}`.trim(),
          folder: 'invoices',
          date: exp.date || (exp.month ? `${exp.month}-01` : ''),
          fileUrl: exp.invoiceUrl,
          fileStoragePath: exp.invoiceStoragePath,
          fileName: exp.invoiceFileName || 'invoice',
          isExpenseInvoice: true,
          relatedExpenseId: expId,
          sharedWithOwners: false,
          createdAt: exp.createdAt || new Date().toISOString()
        });
      }
    }

    if (!prevDoc) {
      return res.status(404).json({ error: 'המסמך לא נמצא' });
    }

    const now = new Date().toISOString();
    const updated: BuildingDocument = {
      ...prevDoc,
      title: title !== undefined ? String(title).trim() || prevDoc.title : prevDoc.title,
      folder:
        folder !== undefined && VALID_FOLDERS.includes(folder)
          ? (folder as DocumentFolder)
          : prevDoc.folder,
      date: date !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : prevDoc.date,
      notes: notes !== undefined ? String(notes).trim() || undefined : prevDoc.notes,
      sharedWithOwners:
        sharedWithOwners !== undefined ? Boolean(sharedWithOwners) : prevDoc.sharedWithOwners,
      updatedAt: now
    };

    await docRef.set(cleanFirestoreData(updated), { merge: true });

    const sharingChanged = prevDoc.sharedWithOwners !== updated.sharedWithOwners;
    const auditRef = adminDb.collection('audit_logs').doc();
    await auditRef.set(
      cleanFirestoreData({
        id: auditRef.id,
        timestamp: now,
        adminEmail,
        adminUid,
        action: sharingChanged ? 'TOGGLE_DOCUMENT_SHARING' : 'UPDATE_DOCUMENT',
        entityType: 'documents',
        entityId: docId,
        details: sharingChanged
          ? `${updated.sharedWithOwners ? 'שיתוף' : 'ביטול שיתוף'} מסמך "${updated.title}" באזור השקיפות לדיירים`
          : `עדכון פרטי מסמך "${updated.title}"`,
        beforeValue: prevDoc,
        afterValue: updated
      })
    );

    return res.json({ success: true, document: updated });
  } catch (err: any) {
    console.error('[Documents] patch error:', err);
    return res.status(500).json({ error: 'שגיאה בעדכון המסמך: ' + err.message });
  }
});

// 4. Admin delete document (also removes Cloud Storage file for standalone docs)
router.delete('/documents/:id', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  const docId = String(req.params.id || '').trim();
  const adminEmail = req.buildingUser?.email || 'admin';
  const adminUid = req.buildingUser?.uid || 'admin';

  try {
    const docRef = adminDb.collection('documents').doc(docId);
    const snap = await docRef.get();
    if (!snap.exists) {
      return res.status(404).json({ error: 'המסמך לא נמצא' });
    }
    const prevDoc = normalizeDoc(snap.id, snap.data()!);
    if (prevDoc.isExpenseInvoice) {
      return res.status(400).json({
        error: 'חשבונית המשויכת להוצאה נמחקת או מוחלפת דרך מסך ההוצאות'
      });
    }

    if (prevDoc.fileStoragePath || prevDoc.fileUrl) {
      try {
        await deleteBuildingDocumentFile(prevDoc.fileStoragePath || prevDoc.fileUrl);
      } catch (gcsErr: any) {
        const { status, message } = getStorageErrorDetails(gcsErr);
        return res.status(status).json({ error: message });
      }
    }

    await docRef.delete();

    const auditRef = adminDb.collection('audit_logs').doc();
    await auditRef.set(
      cleanFirestoreData({
        id: auditRef.id,
        timestamp: new Date().toISOString(),
        adminEmail,
        adminUid,
        action: 'DELETE_DOCUMENT',
        entityType: 'documents',
        entityId: docId,
        details: `מחיקת מסמך "${prevDoc.title}" מתיקיית ${prevDoc.folder}`,
        beforeValue: prevDoc
      })
    );

    return res.json({ success: true });
  } catch (err: any) {
    console.error('[Documents] delete error:', err);
    return res.status(500).json({ error: 'שגיאה במחיקת המסמך: ' + err.message });
  }
});

// 5. Owner transparency shared documents endpoint (only sharedWithOwners == true & transparency enabled)
router.get('/owner/shared-documents', requireBuildingUser, async (_req, res) => {
  try {
    let bDoc = await adminDb.collection('buildings').doc('building_main').get();
    if (!bDoc.exists) {
      bDoc = await adminDb.collection('building').doc('main').get();
    }
    const bData = bDoc.exists ? bDoc.data() : null;
    const enabled = bData?.transparencyEnabled !== undefined ? Boolean(bData.transparencyEnabled) : true;
    if (!enabled) {
      return res.json({ success: true, documents: [] });
    }

    const snap = await adminDb
      .collection('documents')
      .where('sharedWithOwners', '==', true)
      .get();

    const documents = snap.docs
      .map((d) => {
        const doc = normalizeDoc(d.id, d.data());
        return {
          id: doc.id,
          title: doc.title,
          folder: doc.folder,
          date: doc.date,
          fileUrl: doc.fileUrl,
          fileName: doc.fileName,
          mimeType: doc.mimeType,
          notes: doc.notes,
          isExpenseInvoice: doc.isExpenseInvoice,
          sharedWithOwners: true
        };
      })
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

    return res.json({ success: true, documents });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בטעינת מסמכים משותפים: ' + err.message });
  }
});

export default router;
