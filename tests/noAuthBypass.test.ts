import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Stage 11a: the development auth bypass and every test-only sign-in shortcut are gone, and
 * nothing test-only can be reached from the app (src/ is the production bundle, server/ and
 * server.ts are the production server). Test helpers live only under tests/ and e2e/.
 */
const FORBIDDEN: Array<[RegExp, string]> = [
  [/DEV_AUTH_BYPASS/, 'the removed DEV_AUTH_BYPASS flag'],
  [/VITE_DEV_AUTH_BYPASS/, 'the removed VITE_DEV_AUTH_BYPASS flag'],
  [/isDevAuthBypassActive|devAuthBypass/, 'the removed bypass helper'],
  [/qa_dev_admin_email|qa-dev-token|qa-dev-admin/, 'the removed fake signed-in user'],
  [/generateCurrentTotpToken/, 'the removed TOTP auto-fill'],
  [/\/api\/auth\/config\b/, 'the removed auth config endpoint'],
  [/\/auth\/reset-totp|seed-authorized-users|set-authorized-user['"]/, 'a removed auth route'],
  [/switchUser/, 'the removed user-switch shortcut'],
  [/E2E_ADMIN_TOTP_SECRET|KVKFKRCPNZQUYMLXOVYDSQKJKZDTSRLD/, 'the test-only TOTP secret']
];

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe('no auth bypass and no test-only shortcut in the app or the server', () => {
  it('src/, server/, server.ts, scripts/ and the env example mention none of the removed shortcuts', () => {
    const files = [...sourceFiles('src'), ...sourceFiles('server'), ...sourceFiles('scripts'), 'server.ts', 'vite.config.ts', '.env.example'];
    const offenders: string[] = [];
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      for (const [pattern, what] of FORBIDDEN) {
        if (pattern.test(text)) offenders.push(`${file}: ${what}`);
      }
    }
    assert.deepEqual(offenders, []);
  });

  it('the server has no route that skips or resets the second factor', () => {
    const auth = fs.readFileSync('server/routes/auth.ts', 'utf8');
    const routes = [...auth.matchAll(/router\.(get|post|put|delete|patch)\('([^']+)'/g)].map((m) => `${m[1].toUpperCase()} ${m[2]}`);
    assert.deepEqual(routes.sort(), [
      'GET /health',
      'POST /admin/manage-authorized-email',
      'POST /auth/admin-status',
      'POST /auth/bootstrap-admin',
      'POST /auth/enroll-totp',
      'POST /auth/logout',
      'POST /auth/resolve-role',
      'POST /auth/verify-totp'
    ]);
  });
});
