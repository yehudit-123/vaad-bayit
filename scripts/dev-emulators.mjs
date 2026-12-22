// `npm run dev`: the Firebase emulators (Firestore, Auth, Storage + UI) and the app together.
// Emulator data is kept between runs in .emulator-data (see scripts/emulatorData.mjs): it is saved
// every 30 seconds by scripts/dev-session.mjs and loaded with --import on the next start. An empty
// emulator is seeded automatically with the demo data (from the history start). The live database
// is never used in this mode.
//
// Ctrl+C: dev-session makes its final save and exits, the Firebase CLI stops the emulators, and
// then every process this command started that is still running (on Windows the Firestore
// emulator's Java process often is) is stopped. A second Ctrl+C stops everything at once.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { prepareImport, removeStaleExportFolders } from './emulatorData.mjs';
import { descendantsOf, isLeftoverFromProject, killProcess, listProcesses, portOwner, runningDevRoot, stopCommand } from './devProcesses.mjs';

// Ports that a leftover run keeps busy: the Firestore emulator and Vite's HMR websocket.
const CHECKED_PORTS = [
  { port: 8080, what: 'אמולטור Firestore' },
  { port: 24678, what: 'שרת הפיתוח של Vite (רענון חי)' }
];

function checkPortsFree() {
  let blocked = false;
  for (const { port, what } of CHECKED_PORTS) {
    const owner = portOwner(port);
    if (!owner) continue;
    blocked = true;
    const proc = `תהליך ${owner.pid}${owner.name ? `, ${owner.name}` : ''}`;
    console.error('');
    const devRoot = runningDevRoot(owner.pid);
    if (devRoot) {
      console.error(`[dev] פורט ${port} תפוס: npm run dev כבר פועל בחלון אחר (${what}, ${proc}).`);
      console.error('[dev] עצרו אותו שם עם Ctrl+C, או, אם החלון כבר סגור, הריצו:');
      console.error(`    ${stopCommand(devRoot)}`);
      continue;
    }
    if (isLeftoverFromProject(owner)) {
      console.error(`[dev] פורט ${port} תפוס: ${what} נשאר פועל מהרצה קודמת של npm run dev בפרויקט הזה (${proc}).`);
      console.error('[dev] כדי לעצור אותו, הריצו:');
    } else {
      console.error(`[dev] פורט ${port} (${what}) תפוס על ידי תוכנה אחרת (${proc}).`);
      console.error('[dev] אם זו לא תוכנה שאתם צריכים, אפשר לעצור אותה כך:');
    }
    console.error(`    ${stopCommand(owner.pid)}`);
  }
  if (blocked) {
    console.error('[dev] ואחר כך הריצו שוב: npm run dev');
    console.error('');
  }
  return !blocked;
}

if (!checkPortsFree()) process.exit(1);

const stale = removeStaleExportFolders();
if (stale.length) console.log(`[dev] Removed ${stale.length} leftover temporary export folder(s).`);

const importDir = prepareImport();
const hasSavedData = Boolean(importDir);

const env = { ...process.env };
delete env.VAAD_ALLOW_LIVE_DB; // never live in this mode

const args = [
  path.resolve('node_modules/firebase-tools/lib/bin/firebase.js'),
  'emulators:exec',
  '--only', 'auth,firestore,storage',
  '--ui',
  ...(importDir ? [`--import=${path.relative(process.cwd(), importDir)}`] : []),
  // No --export-on-exit: dev-session saves the data while the emulators are running.
  'node scripts/dev-session.mjs'
];

console.log(
  hasSavedData
    ? '[dev] Emulators with your saved data (.emulator-data).'
    : '[dev] Empty emulators: the demo data is seeded on start.'
);
console.log('[dev] App: http://localhost:3000   Emulator UI (sign-in links, data): http://127.0.0.1:4000');
console.log('[dev] Data is saved every 30 seconds. Stop with Ctrl+C. `npm run dev:reset` clears the saved data.');

// node directly (no npx/cmd wrapper, so Ctrl+C does not ask "Terminate batch job?").
const child = spawn(process.execPath, args, { stdio: 'inherit', env });

// The tree is remembered while it is alive: once the CLI exits, a process it left behind is an
// orphan and can no longer be found from the CLI's pid. Keyed by pid + creation time, so a pid
// reused later by an unrelated program is never stopped.
const tracked = new Map();
const keyOf = (p) => `${p.pid}|${p.created}`;
function rememberTree() {
  for (const p of descendantsOf(child.pid, listProcesses())) tracked.set(keyOf(p), p);
}
const firstLook = setTimeout(rememberTree, 15_000);
const treeTimer = setInterval(rememberTree, 20_000);

/** Tracked processes that are still running (same pid and creation time). */
function stillRunning() {
  const alive = new Set(listProcesses().map(keyOf));
  return [...tracked.values()].filter((p) => alive.has(keyOf(p)));
}

let childExited = false;
let childCode = 0;
const childExit = new Promise((resolve) => child.on('exit', (code) => {
  childExited = true;
  childCode = code ?? 0;
  resolve();
}));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Waits (up to `ms`) until dev-session has finished its final save and exited. */
async function waitForSessionExit(ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (!stillRunning().some((p) => p.commandLine.includes('dev-session.mjs'))) return;
    await wait(500);
  }
}

function stopLeftovers() {
  const left = stillRunning();
  for (const p of left) killProcess(p.pid);
  if (left.length) console.log(`[dev] Stopped ${left.length} leftover process(es): ${left.map((p) => `${p.name} ${p.pid}`).join(', ')}.`);
}

let stopping = false;
async function shutdown() {
  if (stopping) {
    console.log('[dev] Second Ctrl+C: stopping everything now.');
    rememberTree();
    stopLeftovers();
    killProcess(child.pid);
    process.exit(130);
  }
  stopping = true;
  clearTimeout(firstLook);
  clearInterval(treeTimer);
  rememberTree(); // the whole tree, before the CLI exits and leaves orphans
  console.log('[dev] Stopping: final save, then the emulators...');
  await Promise.race([childExit, wait(30_000)]);
  await waitForSessionExit(15_000);
  stopLeftovers();
  if (!childExited) killProcess(child.pid);
  process.exit(childCode);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
process.on('SIGHUP', () => void shutdown());

// The CLI ended by itself (an error, or the app server stopped): clean up anything it left.
childExit.then(() => {
  if (stopping) return;
  stopping = true;
  clearTimeout(firstLook);
  clearInterval(treeTimer);
  stopLeftovers();
  process.exit(childCode);
});
