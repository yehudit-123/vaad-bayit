// `npm start` (production, e.g. Cloud Run): always NODE_ENV=production, so the server serves the
// built app and uses the live database (the dev-only startup checks do not apply).
import { spawn } from 'node:child_process';

const env = { ...process.env, NODE_ENV: 'production' };
const child = spawn('npx', ['tsx', 'server.ts'], { stdio: 'inherit', shell: true, env });
child.on('exit', (code) => process.exit(code ?? 0));
