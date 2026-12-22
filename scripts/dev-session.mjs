// Runs INSIDE `firebase emulators:exec` (started by `npm run dev`): starts the app server and saves
// the emulator data every 30 seconds while everything is running: Auth + Storage
// (.emulator-data/cli) and the app's named Firestore database (.emulator-data/firestore).
// On Ctrl+C it tries one last save; the periodic saves make sure at most ~30 s of changes are lost.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { snapshotAuthAndStorage, snapshotNamedDatabase } from './emulatorData.mjs';

const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const storageHost = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
if (!firestoreHost || !authHost || !storageHost) {
  console.error('[dev] dev-session runs only inside the emulators (use `npm run dev`).');
  process.exit(1);
}

const SAVE_EVERY_MS = 30_000;
let lastSavedAt = null;
let saving = Promise.resolve();
const save = (reason) => {
  saving = saving
    .then(async () => {
      await snapshotNamedDatabase(firestoreHost);
      await snapshotAuthAndStorage(authHost, storageHost);
      lastSavedAt = new Date();
      if (reason !== 'periodic') console.log(`[dev] Emulator data saved (${reason}).`);
    })
    .catch((err) => {
      if (reason === 'exit') {
        const when = lastSavedAt ? lastSavedAt.toLocaleTimeString('he-IL') : 'not yet';
        console.log(`[dev] Emulators already stopping; data from the last save (${when}) is kept.`);
      } else {
        console.warn(`[dev] Could not save emulator data (${reason}): ${err.message}`);
      }
    });
  return saving;
};

// Started with node directly (no npx/cmd wrapper, so Ctrl+C does not ask "Terminate batch job?").
const tsxCli = path.resolve('node_modules/tsx/dist/cli.mjs');
const server = spawn(process.execPath, [tsxCli, 'server.ts'], { stdio: 'inherit', env: process.env });
// First save shortly after start (after the automatic seed of an empty emulator), then every 30 s.
const first = setTimeout(() => void save('start'), 20_000);
const timer = setInterval(() => void save('periodic'), SAVE_EVERY_MS);

let stopping = false;
async function stop(code) {
  if (stopping) return;
  stopping = true;
  clearTimeout(first);
  clearInterval(timer);
  await save('exit'); // best effort: on Ctrl+C the emulators are stopping at the same time
  process.exit(code);
}
process.on('SIGINT', () => void stop(0));
process.on('SIGTERM', () => void stop(0));
server.on('exit', (code) => void stop(code ?? 0));
