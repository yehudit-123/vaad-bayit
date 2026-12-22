/**
 * Preloaded into every test process (see the "test" script in package.json).
 *
 * Safety net: tests must never touch the live Firestore / Auth / Storage.
 * `firebase emulators:exec` sets the *_EMULATOR_HOST variables, which make the
 * Admin SDK talk to the local emulators instead of production. If they are
 * missing or point anywhere other than this machine, abort before any test runs.
 */

// Test reads never go into the developer's daily read meter (server/lib/readCounter.ts).
process.env.VAAD_READ_METER_PERSIST = 'false';

// Same transport as the documented dev setup (.env.example). Tests that move Date.now forward
// (re-auth window) would otherwise break gRPC call deadlines and hang without a local .env.
process.env.FIRESTORE_PREFER_REST ??= 'true';

const REQUIRED = [
  'FIRESTORE_EMULATOR_HOST',
  'FIREBASE_AUTH_EMULATOR_HOST',
  'FIREBASE_STORAGE_EMULATOR_HOST'
] as const;

const problems: string[] = [];
for (const name of REQUIRED) {
  const value = (process.env[name] || '').trim();
  if (!value) {
    problems.push(`${name} is not set`);
  } else if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(value)) {
    problems.push(`${name} does not point to a local emulator`);
  }
}

if (problems.length > 0) {
  console.error(
    '\n[tests] Refusing to run outside the Firebase emulators:\n  - ' +
      problems.join('\n  - ') +
      '\nRun the suite with "npm test" (it starts the emulators automatically).\n'
  );
  process.exit(1);
}

// Deterministic test configuration, independent of the developer's local .env
// (dotenv never overrides variables that are already set). Tests never use real secrets.
// One admin per test file that enrolls TOTP (files run in parallel on the same emulators).
process.env.ADMIN_EMAILS =
  'admin@example.com,admin-totp@example.com,admin-receipts@example.com,admin-reports@example.com,admin-bank@example.com,admin-reports-ui@example.com,admin-history@example.com,admin-payments@example.com,admin-datamode@example.com,admin-reset@example.com,admin-occupancy@example.com,admin-review@example.com';
process.env.ADMIN_SECRET_KEY = '7e57'.repeat(16); // 64 hex chars, test-only
process.env.DOCUMENT_VERIFY_SECRET = 'd0c5'.repeat(16); // test-only
process.env.SCHEDULER_SECRET = 'test-scheduler-secret';
// There is no auth bypass: admin tests enroll TOTP with real codes (tests/helpers/adminTotpSession.ts).
