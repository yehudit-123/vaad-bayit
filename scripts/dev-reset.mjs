// `npm run dev:reset`: deletes the saved LOCAL emulator data (.emulator-data). Touches nothing else.
// Stop `npm run dev` first: a running session saves its data again when it exits.
// The next `npm run dev` starts from empty emulators and seeds the demo data again.
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve('.emulator-data');
if (path.basename(DATA_DIR) !== '.emulator-data') throw new Error('Unexpected emulator data path');

if (!existsSync(DATA_DIR)) {
  console.log('[dev:reset] No saved emulator data. The next `npm run dev` starts with fresh demo data.');
} else {
  rmSync(DATA_DIR, { recursive: true, force: true });
  console.log('[dev:reset] Local emulator data deleted. The next `npm run dev` starts with fresh demo data.');
}
