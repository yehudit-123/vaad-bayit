import type express from 'express';
import { isProductionEnv } from './runtimeEnv';

/**
 * Which database this server uses (single source of truth).
 *
 * - emulators: FIRESTORE_EMULATOR_HOST is set (`npm run dev`, tests). The Admin SDK then talks
 *   to the local Firestore, Auth and Storage emulators; the browser follows (server.ts passes the
 *   mode to Vite).
 * - live: the real project database. Production (NODE_ENV=production) always runs live. In
 *   development, live needs the explicit `npm run dev:live` command (VAAD_ALLOW_LIVE_DB=true).
 */
export type DataMode = 'emulators' | 'live';

const EMULATOR_VARS = ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST'] as const;

export function isUsingEmulators(): boolean {
  return Boolean(process.env.FIRESTORE_EMULATOR_HOST);
}

export function dataMode(): DataMode {
  return isUsingEmulators() ? 'emulators' : 'live';
}

export function isLiveDatabase(): boolean {
  return !isUsingEmulators();
}

/**
 * Startup safety checks. Returns the list of problems (empty = safe to start).
 * server.ts refuses to start when any is returned.
 */
export function startupSafetyProblems(): string[] {
  const problems: string[] = [];
  const set = EMULATOR_VARS.filter((v) => Boolean(process.env[v]));
  if (set.length > 0 && set.length < EMULATOR_VARS.length) {
    problems.push(
      `Partial emulator configuration (${set.join(', ')} set, ${EMULATOR_VARS.filter((v) => !set.includes(v)).join(', ')} missing): ` +
        'some data would go to the live project. Start with `npm run dev`.'
    );
  }
  if (isProductionEnv()) {
    if (isUsingEmulators()) problems.push('NODE_ENV=production must not run on the Firebase emulators.');
    return problems;
  }
  if (isLiveDatabase()) {
    if (process.env.VAAD_ALLOW_LIVE_DB !== 'true') {
      problems.push(
        'Local development runs on the Firebase emulators: use `npm run dev`. ' +
          'To connect the local app to the live database, use the explicit `npm run dev:live` command.'
      );
    }
  }
  return problems;
}

export const LIVE_DATA_REFUSAL = 'פעולה זו מיועדת לנתוני הדגמה בלבד, וחסומה כשהשרת מחובר למסד הנתונים האמיתי.';

/** Demo / seed / reset actions run only on the emulators. Returns false (and answers 403) on live. */
export function refuseOnLiveDatabase(res: express.Response): boolean {
  if (!isLiveDatabase()) return false;
  res.status(403).json({ error: LIVE_DATA_REFUSAL });
  return true;
}

/** Same guard for code paths without a response (the automatic seed). */
export function assertEmulatorDatabase(action: string): void {
  if (isLiveDatabase()) throw new Error(`${action} refused: the server is connected to the live database.`);
}

/** Example values from .env.example: never accepted in production. */
const EXAMPLE_SECRET_VALUES = new Set([
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
  'CHANGE_ME_STRONG_RANDOM_SCHEDULER_SECRET'
]);

/**
 * Production configuration (NODE_ENV=production): the server refuses to start without the
 * real secrets and public address. Only names are reported, never values.
 */
export function productionConfigProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const problems: string[] = [];
  const value = (name: string) => String(env[name] || '').trim();
  const isExample = (v: string) => EXAMPLE_SECRET_VALUES.has(v);

  const adminEmails = value('ADMIN_EMAILS').split(',').map((e) => e.trim()).filter(Boolean);
  if (adminEmails.length === 0 || adminEmails.some((e) => !e.includes('@') || e.endsWith('@example.com'))) {
    problems.push('ADMIN_EMAILS must list the real admin email address(es).');
  }
  const adminKey = value('ADMIN_SECRET_KEY');
  if (!/^[0-9a-fA-F]{64}$/.test(adminKey) || isExample(adminKey)) {
    problems.push('ADMIN_SECRET_KEY must be a new random 64-character hex value (openssl rand -hex 32).');
  }
  const verifyKey = value('DOCUMENT_VERIFY_SECRET');
  if (verifyKey.length < 32 || isExample(verifyKey) || verifyKey === adminKey) {
    problems.push('DOCUMENT_VERIFY_SECRET must be its own random value of at least 32 characters (openssl rand -hex 32).');
  }
  const schedulerSecret = value('SCHEDULER_SECRET');
  if (schedulerSecret.length < 32 || isExample(schedulerSecret)) {
    problems.push('SCHEDULER_SECRET must be a random value of at least 32 characters (openssl rand -hex 32).');
  }
  const publicUrl = value('PUBLIC_APP_URL');
  if (!/^https:\/\/[^/\s]+/i.test(publicUrl) || /example\.com|MY_APP_URL|localhost/i.test(publicUrl)) {
    problems.push('PUBLIC_APP_URL must be the public https address of the app (used in QR codes and payment links).');
  }
  return problems;
}
