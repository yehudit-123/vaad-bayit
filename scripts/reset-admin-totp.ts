// Recovery for a lost authenticator: resets ONE admin's TOTP enrollment.
//   npm run admin:reset-totp -- --email admin@example.com                           -> report only
//   npm run admin:reset-totp -- --email admin@example.com --reason "..." --apply    -> reset
// On the live database (no emulator) it also needs --live. It uses server credentials
// (Application Default Credentials), never a browser session, and writes to the audit log.
// It prints no secret, code or hash.
import os from 'node:os';
import { isLiveDatabase } from '../server/lib/dataMode';
import { AdminTotpResetError, resetAdminTotp } from '../server/lib/adminTotpReset';

function arg(name: string): string {
  const i = process.argv.indexOf(name);
  if (i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1];
  const eq = process.argv.find((a) => a.startsWith(`${name}=`));
  return eq ? eq.slice(name.length + 1) : '';
}

const apply = process.argv.includes('--apply');
const live = isLiveDatabase();
const email = arg('--email');
const reason = arg('--reason');

if (live && apply && !process.argv.includes('--live')) {
  console.error('Refused: this would change the LIVE database. Add --live to confirm.');
  process.exit(1);
}

try {
  const operator = os.userInfo().username || 'unknown';
  const result = await resetAdminTotp({ email, reason, operator, apply });
  console.log(`Database: ${live ? 'LIVE' : 'emulators'}`);
  console.log(`Admin: ${result.email} (uid ${result.uid})`);
  console.log(`Enrolled: ${result.wasEnrolled ? 'yes' : 'no'}${result.hadPendingEnrollment ? ' (unfinished enrollment)' : ''}`);
  if (result.applied) {
    console.log(`Reset done. Every session of this admin is revoked. Audit log entry: ${result.auditLogId}`);
    console.log('At the next sign-in the admin sees the enrollment screen (new QR code and recovery codes).');
  } else {
    console.log('Report only. Run again with --reason "..." --apply to reset.');
  }
  process.exit(0);
} catch (err: any) {
  console.error(err instanceof AdminTotpResetError ? `Refused: ${err.message}` : `Failed: ${err?.message || err}`);
  process.exit(1);
}
