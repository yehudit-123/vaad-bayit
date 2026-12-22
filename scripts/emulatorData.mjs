// Local emulator data kept between `npm run dev` runs (git-ignored):
//   .emulator-data/cli/export_<n>/   Auth + Storage (saved through their emulators, loaded with --import)
//   .emulator-data/firestore/        snapshots of the app's NAMED Firestore database
// scripts/dev-session.mjs saves everything every 30 seconds while the emulators run.
// Why not the CLI's --export-on-exit: under `emulators:exec` it runs twice on Ctrl+C and races the
// shutdown ("Did not find any running emulators"), leaving firebase-export-* folders behind; and its
// final folder rename fails with EPERM on some Windows setups. So every save is written straight
// into a NEW folder, never renamed. The CLI export also covers only the "(default)" Firestore
// database, so the app's named database is saved through the Firestore emulator REST API.
import fs from 'node:fs';
import path from 'node:path';

export const DATA_ROOT = path.resolve('.emulator-data');
export const CLI_DIR = path.join(DATA_ROOT, 'cli');
export const FIRESTORE_DIR = path.join(DATA_ROOT, 'firestore');

const config = JSON.parse(fs.readFileSync(path.resolve('firebase-applet-config.json'), 'utf8'));
export const PROJECT_ID = config.projectId;
export const DATABASE_ID = (config.firestoreDatabaseId || '').trim() || '(default)';

const METADATA = 'firebase-export-metadata.json';
const byNumberDesc = (a, b) => Number(b.split('_').pop()) - Number(a.split('_').pop());

/** Newest Firestore snapshot folder name (firestore_export_<n>), or null. */
export function latestFirestoreSnapshot() {
  if (!fs.existsSync(FIRESTORE_DIR)) return null;
  const names = fs.readdirSync(FIRESTORE_DIR)
    .filter((n) => /^firestore_export_\d+$/.test(n) && fs.existsSync(path.join(FIRESTORE_DIR, n, `${n}.overall_export_metadata`)))
    .sort(byNumberDesc);
  return names[0] || null;
}

/** Newest complete Auth + Storage save (.emulator-data/cli/export_<n>), or null. */
export function latestCliExport() {
  if (!fs.existsSync(CLI_DIR)) return null;
  const names = fs.readdirSync(CLI_DIR)
    .filter((n) => /^export_\d+$/.test(n) && fs.existsSync(path.join(CLI_DIR, n, METADATA)))
    .sort(byNumberDesc);
  return names[0] ? path.join(CLI_DIR, names[0]) : null;
}

/**
 * Prepares the folder to pass to `--import`: the newest Auth + Storage save, with its metadata
 * pointing Firestore at the newest named-database snapshot. Returns the folder, or null when
 * nothing is saved yet.
 */
export function prepareImport() {
  const snapshot = latestFirestoreSnapshot();
  let dir = latestCliExport();
  if (!dir && !snapshot) return null;
  if (!dir) {
    dir = path.join(CLI_DIR, 'export_0'); // Firestore only (no Auth/Storage saved yet)
    fs.mkdirSync(dir, { recursive: true });
  }
  const metaPath = path.join(dir, METADATA);
  const meta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, 'utf8')) : { version: 'vaad-dev' };
  if (snapshot) {
    const rel = path.relative(dir, path.join(FIRESTORE_DIR, snapshot)).split(path.sep).join('/');
    meta.firestore = { version: meta.firestore?.version || '1.22.0', path: rel, metadata_file: `${rel}/${snapshot}.overall_export_metadata` };
  } else {
    delete meta.firestore;
  }
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
  return dir;
}

/** Deletes older saves, keeping `keep`. A folder still in use (Windows) is skipped and removed later. */
function pruneOlder(parent, pattern, keep) {
  if (!fs.existsSync(parent)) return;
  for (const n of fs.readdirSync(parent)) {
    const full = path.join(parent, n);
    if (pattern.test(n) && full !== keep) {
      try {
        fs.rmSync(full, { recursive: true, force: true });
      } catch {
        /* still in use by the running emulators; removed on a later save */
      }
    }
  }
}

/** Saves the named database (emulator REST export) and keeps only the newest snapshot. */
export async function snapshotNamedDatabase(firestoreHost) {
  fs.mkdirSync(FIRESTORE_DIR, { recursive: true });
  const resp = await fetch(`http://${firestoreHost}/emulator/v1/projects/${PROJECT_ID}:export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ database: `projects/${PROJECT_ID}/databases/${DATABASE_ID}`, export_directory: FIRESTORE_DIR })
  });
  if (!resp.ok) throw new Error(`Firestore emulator export failed (${resp.status}): ${await resp.text()}`);
  const newest = latestFirestoreSnapshot();
  pruneOlder(FIRESTORE_DIR, /^firestore_export_\d+$/, newest && path.join(FIRESTORE_DIR, newest));
  return newest;
}

const CLI_VERSION = JSON.parse(fs.readFileSync(path.resolve('node_modules/firebase-tools/package.json'), 'utf8')).version;

async function fetchJsonToFile(url, file) {
  const resp = await fetch(url, { headers: { Authorization: 'Bearer owner' } });
  if (!resp.ok) throw new Error(`${url} -> ${resp.status}: ${await resp.text()}`);
  fs.writeFileSync(file, await resp.text());
}

/**
 * Saves Auth and Storage straight into a new folder (.emulator-data/cli/export_<n>), the same
 * requests firebase-tools makes internally, but without its final folder rename (which fails on
 * some Windows setups with EPERM). The metadata file is written last, so a save interrupted by
 * Ctrl+C is never loaded. Older saves are pruned.
 */
export async function snapshotAuthAndStorage(authHost, storageHost) {
  const target = path.join(CLI_DIR, `export_${Date.now()}`);
  const authDir = path.join(target, 'auth_export');
  const storageDir = path.join(target, 'storage_export');
  fs.mkdirSync(authDir, { recursive: true });
  fs.mkdirSync(storageDir, { recursive: true });
  try {
    const idt = `http://${authHost}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}`;
    await fetchJsonToFile(`${idt}/accounts:batchGet?maxResults=-1`, path.join(authDir, 'accounts.json'));
    await fetchJsonToFile(`http://${authHost}/emulator/v1/projects/${PROJECT_ID}/config`, path.join(authDir, 'config.json'));
    const resp = await fetch(`http://${storageHost}/internal/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: storageDir, initiatedBy: 'vaad-dev' })
    });
    if (!resp.ok) throw new Error(`Storage emulator export failed (${resp.status}): ${await resp.text()}`);
    fs.writeFileSync(path.join(target, METADATA), JSON.stringify({
      version: CLI_VERSION,
      auth: { version: CLI_VERSION, path: 'auth_export' },
      storage: { version: CLI_VERSION, path: 'storage_export' }
    }, null, 2));
  } catch (err) {
    fs.rmSync(target, { recursive: true, force: true });
    throw err;
  }
  pruneOlder(CLI_DIR, /^export_\d+$/, target);
  return target;
}

/**
 * Removes temporary folders a failed CLI export left in the project root (firebase-export-*).
 * Called before the emulators start, when nothing can be writing to them.
 */
export function removeStaleExportFolders(root = process.cwd()) {
  const removed = [];
  for (const name of fs.readdirSync(root)) {
    const full = path.join(root, name);
    if (/^firebase-export-\d+[A-Za-z0-9]*$/.test(name) && fs.statSync(full).isDirectory()) {
      fs.rmSync(full, { recursive: true, force: true });
      removed.push(name);
    }
  }
  return removed;
}
