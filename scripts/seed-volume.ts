/**
 * Realistic-volume dataset, EMULATORS ONLY (not the normal demo seed): about five years of use of
 * the building (history from VAAD_HISTORY_START_OVERRIDE, default 2022-01, up to today): the demo
 * building, owners and apartments (25 units), a payment every month for every apartment, a receipt
 * for each, a bank statement every month, expenses with their invoices, protocols, service calls,
 * announcements, notifications with their send log, debt documents, monthly reports and the audit
 * log, then all summaries rebuilt.
 *
 * The earlier history start is an environment override honoured only on the emulators
 * (src/domain/historyStart.ts); it is never written to the app's settings. The app server that
 * shows this data must run with the same VAAD_HISTORY_START_OVERRIDE (npm run perf:reads does).
 *
 * Run inside emulators:  firebase emulators:exec --only auth,firestore,storage "npm run seed:volume"
 * It CLEARS the emulator Firestore database first. It refuses to run without local emulator hosts.
 */
const LOCAL = /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/;
for (const v of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST']) {
  if (!LOCAL.test(String(process.env[v] || '').trim())) {
    console.error(`[seed:volume] ${v} is not a local emulator host. This script runs on the Firebase emulators only.`);
    process.exit(1);
  }
}
if (process.env.VAAD_ALLOW_LIVE_DB) {
  console.error('[seed:volume] Refusing: VAAD_ALLOW_LIVE_DB is set.');
  process.exit(1);
}
process.env.VAAD_HISTORY_START_OVERRIDE = process.env.VAAD_HISTORY_START_OVERRIDE || '2022-01';
process.env.VAAD_READ_METER_PERSIST = 'false';

export async function seedVolume(): Promise<Record<string, number>> {
  // Loaded after the environment is set: the history start is read when the modules load.
  const { adminDb, cleanFirestoreData, storageBucket, ADMIN_EMAILS } = await import('../server/lib/firebase');
  const { assertEmulatorDatabase } = await import('../server/lib/dataMode');
  const { HISTORY_START_MONTH } = await import('../src/domain/historyStart');
  const { commitPrepareBuildingSeedBatch } = await import('../server/lib/seedBatch');
  const { getSeedLedgerEntries } = await import('../server/lib/seedData');
  const { getSeedExpenses } = await import('../server/lib/seedExpenses');
  const { israelTodayIso } = await import('../server/lib/seedDates');
  const { rebuildAllSummaries } = await import('../server/lib/summaryService');
  const { createOrRefreshDraft } = await import('../server/lib/reports/monthlyReport');
  const { buildVolumeDocs } = await import('./perf/volumeData');

  assertEmulatorDatabase('Volume seed');
  if (HISTORY_START_MONTH !== process.env.VAAD_HISTORY_START_OVERRIDE) {
    throw new Error(`History start override not applied (${HISTORY_START_MONTH}); use YYYY-MM before 2026-01.`);
  }
  const adminEmail = ADMIN_EMAILS[0] || 'dev-admin@example.com';

  // Clear the emulator database (emulator REST API; there is no such call on a real database).
  const config = JSON.parse((await import('node:fs')).readFileSync('firebase-applet-config.json', 'utf8'));
  const dbId = (config.firestoreDatabaseId || '').trim() || '(default)';
  const del = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${config.projectId}/databases/${dbId}/documents`, { method: 'DELETE' });
  if (!del.ok) throw new Error(`Could not clear the emulator database (${del.status})`);

  const t0 = Date.now();
  const { now, ownersList } = await commitPrepareBuildingSeedBatch(adminEmail);
  const ledger = getSeedLedgerEntries(adminEmail);
  const expenses = getSeedExpenses(adminEmail, now);
  const volume = buildVolumeDocs({ adminEmail, nowIso: now, today: israelTodayIso(), ledger, expenses, owners: ownersList });

  const writes: Array<[string, string, any]> = [];
  for (const entry of ledger) writes.push(['ledger', entry.id, { ...entry, ...(volume.ledgerReceiptFields.get(entry.id) || {}) }]);
  for (const [collection, docs] of Object.entries(volume.collections)) for (const d of docs) writes.push([collection, d.id, d]);
  writes.push(['counters', 'receipts', { ...volume.receiptsCounter, updatedAt: now }]);
  for (let i = 0; i < writes.length; i += 400) {
    const batch = adminDb.batch();
    for (const [collection, id, data] of writes.slice(i, i + 400)) batch.set(adminDb.collection(collection).doc(id), cleanFirestoreData(data));
    await batch.commit();
  }
  // One placeholder file for every generated document (files live in Storage, never in Firestore).
  await storageBucket.file('documents/volume/placeholder.pdf').save(Buffer.from('%PDF-1.4\n% volume placeholder\n'), { contentType: 'application/pdf' });

  await rebuildAllSummaries({ nowIso: now, seededBy: adminEmail });

  // Anonymous monthly reports for every completed month, published.
  const currentMonth = israelTodayIso().slice(0, 7);
  let reports = 0;
  for (let m = HISTORY_START_MONTH; m < currentMonth; m = nextMonth(m)) {
    const draft = await createOrRefreshDraft(m);
    await adminDb.collection('monthly_reports').doc(m).set({ ...draft, status: 'PUBLISHED', publishedAt: `${nextMonth(m)}-05T09:00:00.000Z`, publishedBy: adminEmail }, { merge: true });
    reports++;
  }

  const counts: Record<string, number> = { ledger: ledger.length, expenses: expenses.length, monthly_reports: reports };
  for (const [collection, docs] of Object.entries(volume.collections)) counts[collection] = docs.length;
  console.log(`[seed:volume] History from ${HISTORY_START_MONTH}: ${writes.length} documents written in ${Math.round((Date.now() - t0) / 1000)}s.`);
  console.log(`[seed:volume] ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  return counts;
}

function nextMonth(m: string): string {
  const [y, mo] = m.split('-').map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
}

// Run directly (npm run seed:volume); also imported by the read measurement (e2e/perfReads.ts).
if (process.argv[1] && /seed-volume\.ts$/.test(process.argv[1])) {
  seedVolume().then(() => process.exit(0)).catch((err) => {
    console.error('[seed:volume] failed:', err);
    process.exit(1);
  });
}
