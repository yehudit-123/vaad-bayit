import express from 'express';
import fs from 'fs';
import { FieldValue } from 'firebase-admin/firestore';
import { PDFParse } from 'pdf-parse';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { multerUpload } from '../lib/storageHelpers';
import {
  parseMizrahiPdfText,
  parseBankExcelBuffer,
  BANK_PRESETS
} from '../../src/domain/bankParser';
import {
  classifyBankRows,
  DEFAULT_EXPENSE_CATEGORIES,
  DEFAULT_NON_APT_INCOME_CATEGORIES,
  BankMappingRule,
  ClassifiedBankRow
} from '../../src/domain/bankClassification';
import type { LedgerEntry, OwnerAccount, Apartment } from '../../src/types/index';
import { resolvePublicBaseUrl } from '../lib/verifiedDocsService';
import { commitBankImport } from '../lib/bankCommit';
import { isProductionEnv } from '../lib/runtimeEnv';
import { actorOf } from '../lib/authMiddleware';
import { requireRecentReauth } from '../lib/adminSession';

const router = express.Router();

// Paginated Bank Import History (50 per page max)
router.get('/bank/imports', async (req, res) => {
  try {
    const cursor = String(req.query.cursor || '').trim();
    const rawPageSize = Number(req.query.pageSize || req.query.limit || 50);
    const pageSize = Math.min(Math.max(1, Number.isFinite(rawPageSize) ? Math.floor(rawPageSize) : 50), 50);

    let query: FirebaseFirestore.Query = adminDb
      .collection('bank_imports')
      .orderBy('createdAt', 'desc')
      .limit(pageSize + 1);

    if (cursor) {
      const cursorSnap = await adminDb.collection('bank_imports').doc(cursor).get();
      if (cursorSnap.exists) {
        query = adminDb
          .collection('bank_imports')
          .orderBy('createdAt', 'desc')
          .startAfter(cursorSnap)
          .limit(pageSize + 1);
      }
    }

    const snap = await query.get();
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const nextCursor = hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1].id : null;
    // The stored statement rows are only needed by the reconciliation report, not by this list.
    const imports = pageDocs.map((d) => {
      const { statementRows, ...rest } = d.data();
      return { id: d.id, ...rest, statementRowsCount: Array.isArray(statementRows) ? statementRows.length : 0, status: rest.status || 'COMPLETED' };
    });

    return res.json({
      success: true,
      imports,
      pageSize,
      hasMore,
      nextCursor
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בטעינת היסטוריית ייבוא בנק: ' + err.message });
  }
});

// Bank Review Server-Side Draft Endpoints
router.get('/bank/draft', async (_req, res) => {
  try {
    const draftDoc = await adminDb.collection('bank_import_drafts').doc('current_draft').get();
    if (!draftDoc.exists) {
      return res.json({ hasDraft: false, draft: null });
    }
    return res.json({ hasDraft: true, draft: draftDoc.data() });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בטעינת טיוטת ייבוא מהשרת: ' + err.message });
  }
});

router.post('/bank/draft', async (req, res) => {
  try {
    const { rows, metadata } = req.body;
    if (!rows || !Array.isArray(rows)) {
      return res.status(400).json({ error: 'נתוני שורות חסרים' });
    }
    const draftData = {
      metadata: metadata || null,
      rows,
      savedBy: actorOf(req).email,
      updatedAt: new Date().toISOString()
    };
    await adminDb.collection('bank_import_drafts').doc('current_draft').set(cleanFirestoreData(draftData));
    return res.json({ success: true, message: 'טיוטת ייבוא נשמרה בשרת בהצלחה' });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בשמירת טיוטת ייבוא בשרת: ' + err.message });
  }
});

router.delete('/bank/draft', async (_req, res) => {
  try {
    await adminDb.collection('bank_import_drafts').doc('current_draft').delete();
    return res.json({ success: true, message: 'טיוטת הייבוא נמחקה מהשרת' });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה במחיקת טיוטת ייבוא: ' + err.message });
  }
});

// Bank File Upload & Parsing Endpoint
router.post('/bank/upload-and-parse', multerUpload.single('bankFile'), async (req, res) => {
  try {
    let fileBuffer: Buffer | null = null;
    let fileName = '';

    if (req.file) {
      fileBuffer = req.file.buffer;
      fileName = req.file.originalname || 'statement.pdf';
    } else if (req.body?.fileBase64) {
      fileBuffer = Buffer.from(req.body.fileBase64, 'base64');
      fileName = req.body.fileName || 'statement.pdf';
    } else {
      const isDev = !isProductionEnv();
      const samplePdfPath = './tests/fixtures/sample_mizrahi_statement.pdf';
      if (isDev && fs.existsSync(samplePdfPath)) {
        fileBuffer = fs.readFileSync(samplePdfPath);
        fileName = 'sample_mizrahi_statement.pdf';
      }
    }

    if (!fileBuffer) {
      return res.status(400).json({ error: 'נא להעלות קובץ תנועות בנק (PDF או Excel)' });
    }

    const isPdf = fileName.toLowerCase().endsWith('.pdf') || fileBuffer.subarray(0, 5).toString().includes('%PDF');
    let parsedResult;

    if (isPdf) {
      const parser = new PDFParse(new Uint8Array(fileBuffer));
      await (parser as any).load();
      const textObj = await parser.getText();
      parsedResult = parseMizrahiPdfText(textObj.text);
    } else {
      const presetId = req.body?.presetId || 'mizrahi_tefahot';
      const preset = BANK_PRESETS.find((p) => p.id === presetId) || BANK_PRESETS[0];
      parsedResult = await parseBankExcelBuffer(fileBuffer, preset);
    }

    // Scope ledger reads ONLY to EXPECTED standing orders + months present in the statement (never full ledger!)
    const monthSet = new Set<string>();
    for (const r of parsedResult.rows) {
      if (r.date && r.date.length >= 7) {
        const m = r.date.slice(0, 7);
        monthSet.add(m);
      }
    }
    const relevantMonths = Array.from(monthSet).slice(0, 10);
    const candidateFingerprints = Array.from(
      new Set(parsedResult.rows.map((r) => r.fingerprint).filter(Boolean))
    );

    const [expectedLedgerSnap, monthLedgerSnap, aptsSnap, ownersSnap, rulesSnap, fpSnaps] = await Promise.all([
      adminDb.collection('ledger').where('paymentStatus', '==', 'EXPECTED').get(),
      relevantMonths.length > 0
        ? adminDb.collection('ledger').where('effectiveMonth', 'in', relevantMonths).get()
        : Promise.resolve(null),
      adminDb.collection('apartments').get(),
      adminDb.collection('owner_accounts').get(),
      adminDb.collection('bank_mapping_rules').get(),
      candidateFingerprints.length > 0
        ? Promise.all(
            candidateFingerprints.map((fp) => adminDb.collection('bank_fingerprints').doc(fp).get())
          )
        : Promise.resolve([])
    ]);

    const ledgerMap = new Map<string, LedgerEntry>();
    expectedLedgerSnap.docs.forEach((d) => ledgerMap.set(d.id, { id: d.id, ...d.data() } as LedgerEntry));
    monthLedgerSnap?.docs.forEach((d) => ledgerMap.set(d.id, { id: d.id, ...d.data() } as LedgerEntry));
    const ledger: LedgerEntry[] = Array.from(ledgerMap.values());

    const apts: Apartment[] = aptsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as Apartment));
    const owners: OwnerAccount[] = ownersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as OwnerAccount));
    const rules: BankMappingRule[] = rulesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as BankMappingRule));
    const existingFingerprints = new Set<string>();
    for (const snap of fpSnaps) {
      if (snap.exists) existingFingerprints.add(snap.id);
    }

    const classifiedRows = classifyBankRows(
      parsedResult.rows,
      ledger,
      existingFingerprints,
      rules,
      apts,
      owners
    );

    return res.json({
      success: true,
      presetId: parsedResult.presetId,
      metadata: parsedResult.metadata,
      rows: classifiedRows,
      warnings: parsedResult.warnings
    });
  } catch (err: any) {
    console.error('[Server] bank upload and parse error:', err);
    return res.status(500).json({ error: 'שגיאה בפענוח קובץ הבנק: ' + err.message });
  }
});

// Bank Mapping Rules Endpoints (Firestore-backed)
router.get('/bank/rules', async (_req, res) => {
  try {
    const snap = await adminDb.collection('bank_mapping_rules').get();
    const rules = snap.docs.map((d) => ({ id: d.id, ...d.data() } as BankMappingRule));
    return res.json({ success: true, rules });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בטעינת כללי התאמת בנק: ' + err.message });
  }
});

router.post('/bank/rules', async (req, res) => {
  const { pattern, matchType, targetType, targetId, targetLabel, splitAllocations } = req.body;
  if (!pattern || !targetType || !targetId) {
    return res.status(400).json({ error: 'תבנית טקסט, סוג יעד ומזהה יעד הם שדות חובה' });
  }

  const newRule: BankMappingRule = {
    id: `rule_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    pattern: String(pattern).trim(),
    matchType: matchType === 'EXACT' ? 'EXACT' : 'CONTAINS',
    targetType,
    targetId,
    targetLabel: targetLabel || targetId,
    splitAllocations,
    createdAt: new Date().toISOString()
  };

  try {
    await adminDb.collection('bank_mapping_rules').doc(newRule.id).set(cleanFirestoreData(newRule));
    return res.json({ success: true, rule: newRule });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בשמירת כלל התאמת בנק: ' + err.message });
  }
});

router.delete('/bank/rules/:id', async (req, res) => {
  const { id } = req.params;
  // Sensitive action: requires a recent TOTP re-authentication, checked on the server.
  if (!(await requireRecentReauth(req, res))) return;
  try {
    await adminDb.collection('bank_mapping_rules').doc(id).delete();
    return res.json({ success: true, message: 'הכלל נמחק בהצלחה' });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה במחיקת כלל התאמה: ' + err.message });
  }
});

// Bank Categories Endpoints (Single shared list of expense & income types for Stage 5 + Stage 6b)
router.get('/bank/categories', async (_req, res) => {
  try {
    const docSnap = await adminDb.collection('bank_config').doc('categories').get();
    const data = docSnap.exists ? docSnap.data() : null;
    const customCategories: string[] = Array.isArray(data?.customCategories) ? data.customCategories : [];
    const customIncomeCategories: string[] = Array.isArray(data?.customIncomeCategories)
      ? data.customIncomeCategories
      : [];

    const expenseCategories = Array.from(new Set([...DEFAULT_EXPENSE_CATEGORIES, ...customCategories]));
    const incomeCategories = Array.from(
      new Set([...DEFAULT_NON_APT_INCOME_CATEGORIES, ...customIncomeCategories])
    );

    return res.json({
      success: true,
      expenseCategories,
      incomeCategories
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בטעינת קטגוריות בנק: ' + err.message });
  }
});

router.post('/bank/categories', async (req, res) => {
  const { name, kind } = req.body;
  const cleanName = String(name || '').trim();
  const targetKind: 'expense' | 'income' = kind === 'income' ? 'income' : 'expense';
  if (!cleanName) {
    return res.status(400).json({ error: 'שם קטגוריה לא תקין' });
  }

  try {
    const catRef = adminDb.collection('bank_config').doc('categories');
    if (targetKind === 'income') {
      if (!DEFAULT_NON_APT_INCOME_CATEGORIES.includes(cleanName)) {
        await catRef.set(
          {
            customIncomeCategories: FieldValue.arrayUnion(cleanName),
            updatedAt: new Date().toISOString()
          },
          { merge: true }
        );
      }
    } else if (!DEFAULT_EXPENSE_CATEGORIES.includes(cleanName)) {
      await catRef.set(
        {
          customCategories: FieldValue.arrayUnion(cleanName),
          updatedAt: new Date().toISOString()
        },
        { merge: true }
      );
    }

    const docSnap = await catRef.get();
    const data = docSnap.exists ? docSnap.data() : null;
    const customCategories: string[] = Array.isArray(data?.customCategories) ? data.customCategories : [];
    const customIncomeCategories: string[] = Array.isArray(data?.customIncomeCategories)
      ? data.customIncomeCategories
      : [];
    const expenseCategories = Array.from(new Set([...DEFAULT_EXPENSE_CATEGORIES, ...customCategories]));
    const incomeCategories = Array.from(
      new Set([...DEFAULT_NON_APT_INCOME_CATEGORIES, ...customIncomeCategories])
    );

    return res.json({
      success: true,
      categories: expenseCategories,
      expenseCategories,
      incomeCategories
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בשמירת קטגוריה: ' + err.message });
  }
});

// Bank Commit Approved Rows Endpoint: one transaction per row, resumable and idempotent
// (server/lib/bankCommit.ts). A rerun of an interrupted commit continues where it stopped.
router.post('/bank/commit', async (req, res) => {
  const { approvedRows, statementRows, closingBalanceAgorot, dateRangeStart, dateRangeEnd } = req.body;
  if (!Array.isArray(approvedRows) || approvedRows.length === 0) {
    return res.status(400).json({ error: 'לא נבחרו שורות מאושרות לרישום' });
  }
  try {
    const result = await commitBankImport({
      approvedRows: approvedRows as ClassifiedBankRow[],
      statementRows: Array.isArray(statementRows) ? statementRows : undefined,
      closingBalanceAgorot,
      dateRangeStart,
      dateRangeEnd,
      actor: actorOf(req),
      baseUrl: resolvePublicBaseUrl(req)
    });
    return res.json({ success: true, ...result });
  } catch (commitErr: any) {
    console.error('[Server] bank commit error:', commitErr);
    return res.status(500).json({
      error:
        'הרישום נעצר באמצע (הייבוא מסומן כחלקי). אפשר לאשר שוב: שורות שכבר נרשמו לא יירשמו פעמיים. פרטים: ' +
        commitErr.message
    });
  }
});

export default router;
