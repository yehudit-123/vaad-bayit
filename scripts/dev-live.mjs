// `npm run dev:live`: the local app connected to the LIVE database. Explicit command only.
// The admin signs in with the real TOTP step, and the app shows a red banner on every screen while connected.
import { spawn } from 'node:child_process';

const env = { ...process.env };
for (const key of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST']) delete env[key];
env.VAAD_ALLOW_LIVE_DB = 'true';

console.warn('==================================================================');
console.warn(' LIVE DATABASE: the local app is connected to the real data.');
console.warn(' Every change here changes real data.');
console.warn('==================================================================');

const child = spawn('npx', ['tsx', 'server.ts'], { stdio: 'inherit', shell: true, env });
child.on('exit', (code) => process.exit(code ?? 0));
