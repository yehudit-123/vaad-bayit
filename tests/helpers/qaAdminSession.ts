import { adminDb } from '../../server/lib/firebase';
import { encryptSecret } from '../../server/lib/security';
import { ADMIN_SESSION_COOKIE, clearSessionVersionCache, encodeAdminSession } from '../../server/lib/adminSession';

/**
 * The in-process QA scenarios call the real route handlers as the admin. There is no auth bypass:
 * the harness stores a completed TOTP enrollment for its admin in the in-memory Firestore and sends
 * a real signed admin session cookie with every admin call, re-authenticated "now", so sensitive
 * actions pass the server's re-authentication check exactly as after a TOTP code in the app.
 */
const QA_SESSION_VERSION = 'qa-harness-session';

export async function seedQaAdminEnrollment(uid: string): Promise<void> {
  clearSessionVersionCache();
  const now = new Date().toISOString();
  await adminDb.collection('admin_secrets').doc(uid).set({
    uid,
    secretEncrypted: encryptSecret('KVKFKRCPNZQUYMLXOVYDSQKJKZDTSRLD'), // test-only
    recoveryCodeHashes: [],
    enrolled: true,
    enrolledAt: now,
    updatedAt: now,
    sessionVersion: QA_SESSION_VERSION
  });
}

/** Cookie header value: a valid session of `uid`, re-authenticated at the current (pinned) time. */
export function qaAdminCookie(uid: string): string {
  const now = Date.now();
  const value = encodeAdminSession({ uid, iat: now, exp: now + 60 * 60 * 1000, reauthAt: now, sv: QA_SESSION_VERSION });
  return `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(value)}`;
}
