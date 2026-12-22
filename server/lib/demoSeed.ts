import { adminDb, ADMIN_EMAILS, cleanFirestoreData } from './firebase';
import { rebuildAllSummaries } from './summaryService';
import { commitPrepareBuildingSeedBatch } from './seedBatch';
import { getSeedLedgerEntries, SEED_CHUNK_SIZE } from './seedData';
import { assertEmulatorDatabase, isUsingEmulators } from './dataMode';
import { HISTORY_START_LABEL } from '../../src/domain/historyStart';

/**
 * The full demo seed (from the history start): building, rates, owners and authorized users,
 * apartments, ownership and occupancy, ledger, audit entry, then all summaries. Emulators only:
 * it refuses to run against the live database.
 */
export async function runFullDemoSeed(adminEmail: string, adminUid: string) {
  assertEmulatorDatabase('Demo seed');
  const { now } = await commitPrepareBuildingSeedBatch(adminEmail);

  const ledgerEntries = getSeedLedgerEntries(adminEmail);
  for (let i = 0; i < ledgerEntries.length; i += SEED_CHUNK_SIZE) {
    const batch = adminDb.batch();
    for (const entry of ledgerEntries.slice(i, i + SEED_CHUNK_SIZE)) {
      batch.set(adminDb.collection('ledger').doc(entry.id), cleanFirestoreData(entry));
    }
    await batch.commit();
  }

  const auditRef = adminDb.collection('audit_logs').doc();
  await auditRef.set(cleanFirestoreData({
    id: auditRef.id,
    timestamp: now,
    adminEmail,
    adminUid,
    action: 'SEED_FULL_BUILDING_DATA',
    entityType: 'building',
    entityId: 'main',
    details: `אתחול נתוני הדגמה: בניין לדוגמה, 21 דירות, 25 יחידות, בעלים כולל מרובי דירות, היסטוריית תשלומים מ${HISTORY_START_LABEL} עד היום (${ledgerEntries.length} תנועות), 3 דירות בפיגור (2, 10, 15), הוראות קבע צפויות (16, 18) ותשלום מראש של 3 חודשים (7).`
  }));

  const { setupStatus } = await rebuildAllSummaries({ nowIso: now, seededBy: adminEmail });
  return { ledgerEntriesCount: ledgerEntries.length, setupStatus };
}

/**
 * `npm run dev`: seed an EMPTY emulator once (no apartments yet). Data kept between runs
 * (emulator import/export) is never re-seeded; `npm run dev:reset` clears it.
 */
export async function ensureEmulatorDemoSeed(): Promise<'seeded' | 'existing' | 'skipped'> {
  if (!isUsingEmulators()) return 'skipped';
  const existing = await adminDb.collection('apartments').limit(1).get();
  if (!existing.empty) {
    // Also the "ready" signal for the browser tests when an earlier test file already seeded the emulator.
    console.log('[Seed] Emulator data existing: not re-seeded.');
    return 'existing';
  }
  const adminEmail = ADMIN_EMAILS[0] || 'dev-admin@example.com';
  const { ledgerEntriesCount } = await runFullDemoSeed(adminEmail, 'emulator-auto-seed');
  console.log(`[Seed] Empty emulator: demo data seeded from ${HISTORY_START_LABEL} (${ledgerEntriesCount} ledger entries).`);
  return 'seeded';
}
