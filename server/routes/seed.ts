import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import {
  SEED_CHUNK_SIZE,
  checkDevSeedAllowed,
  getSeedLedgerEntries,
  getCompleteSeedDataset
} from '../lib/seedData';
import { commitPrepareBuildingSeedBatch } from '../lib/seedBatch';
import { rebuildAllSummaries } from '../lib/summaryService';
import { actorOf } from '../lib/authMiddleware';
import { refuseOnLiveDatabase } from '../lib/dataMode';
import { runFullDemoSeed } from '../lib/demoSeed';
import { HISTORY_START_LABEL } from '../../src/domain/historyStart';

const router = express.Router();

// Single-document setup/seed status check (1 Firestore read instead of scanning whole collections!)
router.get('/system/setup-status', async (_req, res) => {
  try {
    const statusRef = adminDb.collection('system_meta').doc('setup_status');
    const statusSnap = await statusRef.get();
    if (statusSnap.exists) {
      return res.json({ success: true, ...statusSnap.data() });
    }

    // One-time bootstrap check (1 doc read) if status doc was not yet created
    const probeSnap = await adminDb.collection('apartments').limit(1).get();
    const initialized = !probeSnap.empty;
    const now = new Date().toISOString();
    const statusDoc = {
      initialized,
      apartmentsCount: initialized ? 21 : 0,
      unitsCount: initialized ? 25 : 0,
      ownersCount: initialized ? 19 : 0,
      ledgerEntriesCount: 0,
      updatedAt: now
    };
    await statusRef.set(statusDoc, { merge: true });
    return res.json({ success: true, ...statusDoc });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בבדיקת מצב אתחול: ' + err.message });
  }
});

// Endpoint returning complete building dataset (for immediate render and fallback)
router.get('/admin/demo-data', (req, res) => {
  if (refuseOnLiveDatabase(res)) return;
  const { email: adminEmail } = actorOf(req);
  const data = getCompleteSeedDataset(adminEmail);
  return res.json({ success: true, ...data });
});

// 1. Prepare Step: writes building, rates, owners, apartments, and occupancy history (~130 writes)
router.post('/admin/seed/prepare', async (req, res) => {
  if (!checkDevSeedAllowed(res)) return;
  const { email: adminEmail } = actorOf(req);

  try {
    const { ownersList } = await commitPrepareBuildingSeedBatch(adminEmail);
    const allLedger = getSeedLedgerEntries(adminEmail);
    const totalChunks = Math.ceil(allLedger.length / SEED_CHUNK_SIZE);

    return res.json({
      success: true,
      entrancesCount: 3,
      apartmentsCount: 21,
      unitsCount: 25,
      ownersCount: ownersList.length,
      totalEntries: allLedger.length,
      chunkSize: SEED_CHUNK_SIZE,
      totalChunks
    });
  } catch (err: any) {
    console.error('[Seed Prepare] Error:', err);
    return res.status(500).json({ error: 'שגיאה באתחול מבנה: ' + err.message });
  }
});

// 2. Chunk Step: writes a chunk of up to 175 ledger entries (350 writes per batch <= 400, strictly < 500)
router.post('/admin/seed/chunk', async (req, res) => {
  if (!checkDevSeedAllowed(res)) return;
  const { chunkIndex } = req.body;
  const { email: adminEmail } = actorOf(req);

  const idx = Number(chunkIndex) || 0;
  const allLedger = getSeedLedgerEntries(adminEmail);
  const start = idx * SEED_CHUNK_SIZE;
  const chunk = allLedger.slice(start, start + SEED_CHUNK_SIZE);

  if (chunk.length === 0) {
    return res.json({ success: true, written: 0, currentTotal: allLedger.length, totalEntries: allLedger.length });
  }

  try {
    const batch = adminDb.batch();
    for (const entry of chunk) {
      const clean = cleanFirestoreData(entry);
      batch.set(adminDb.collection('ledger').doc(entry.id), clean);
    }
    await batch.commit();

    const currentTotal = Math.min((idx + 1) * SEED_CHUNK_SIZE, allLedger.length);
    return res.json({
      success: true,
      chunkIndex: idx,
      written: chunk.length,
      currentTotal,
      totalEntries: allLedger.length
    });
  } catch (err: any) {
    console.error(`[Seed Chunk ${idx}] Error:`, err);
    return res.status(500).json({ error: `שגיאה בכתיבת מקטע ${idx + 1}: ${err.message}` });
  }
});

// 3. Finalize Step: writes the audit log
router.post('/admin/seed/finalize', async (req, res) => {
  if (!checkDevSeedAllowed(res)) return;
  const { email: adminEmail } = actorOf(req);
  const { uid: adminUid } = actorOf(req);
  const now = new Date().toISOString();
  const allLedger = getSeedLedgerEntries(adminEmail);

  try {
    const auditRef = adminDb.collection('audit_logs').doc();
    await auditRef.set(cleanFirestoreData({
      id: auditRef.id,
      timestamp: now,
      adminEmail,
      adminUid,
      action: 'SEED_FULL_BUILDING_DATA',
      entityType: 'building',
      entityId: 'main',
      details: `אתחול נתוני הדגמה: בניין לדוגמה, 3 כניסות, 21 דירות, 25 יחידות, 19 חשבונות בעלים, היסטוריית תשלומים מ${HISTORY_START_LABEL} עד היום (${allLedger.length} תנועות), 2 דירות בחוב (2, 10), יחידה ריקה (11ב), תשלום חלקי (15), שולם מראש (7), והוראות קבע צפויות (16, 18).`
    }));

    const { setupStatus } = await rebuildAllSummaries({ nowIso: now, seededBy: adminEmail });

    return res.json({
      success: true,
      summary: {
        entrancesCount: 3,
        apartmentsCount: setupStatus.apartmentsCount,
        unitsCount: setupStatus.unitsCount,
        ownersCount: setupStatus.ownersCount,
        ledgerEntriesCount: setupStatus.ledgerEntriesCount
      }
    });
  } catch (err: any) {
    console.error('[Seed Finalize] Error:', err);
    return res.status(500).json({ error: 'שגיאה בסיום האכלוס: ' + err.message });
  }
});

// Monolithic seed endpoint (emulators only; server/lib/demoSeed.ts)
router.post('/admin/seed-building-data', async (req, res) => {
  if (!checkDevSeedAllowed(res)) return;
  const { email: adminEmail, uid: adminUid } = actorOf(req);
  console.log(`[Seed] Starting comprehensive demo building seed by ${adminEmail}...`);
  try {
    const { ledgerEntriesCount, setupStatus } = await runFullDemoSeed(adminEmail, adminUid);
    console.log(`[Seed] Seed finished successfully! Written ${ledgerEntriesCount} ledger entries & rebuilt summaries.`);
    return res.json({
      success: true,
      entrancesCount: 3,
      apartmentsCount: setupStatus.apartmentsCount,
      unitsCount: setupStatus.unitsCount,
      ledgerEntriesCount: setupStatus.ledgerEntriesCount,
      ownersCount: setupStatus.ownersCount
    });
  } catch (err: any) {
    console.error('[Seed] Error seeding building data:', err);
    return res.status(500).json({ error: 'שגיאה באכלוס נתונים: ' + err.message });
  }
});

export default router;
