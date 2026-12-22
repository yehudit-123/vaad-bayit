import crypto from 'crypto';
import * as OTPAuth from 'otpauth';
import { adminDb, cleanFirestoreData } from './firebase';
import { decryptSecret, findRecoveryCodeIndex, getAdminSecret, type AdminSecretRecord } from './security';

/**
 * Single place that checks an admin's TOTP code (or one-time recovery code) against the
 * encrypted secret stored server-side. Used by /api/auth/verify-totp and by the
 * re-authentication check of sensitive actions.
 *
 * - Each TOTP code is accepted once (the time step of the last accepted code is stored).
 * - MAX_FAILED_ATTEMPTS wrong codes in a row lock the admin's second factor for LOCKOUT_MS.
 *   The counter lives in Firestore, so it holds across server instances and restarts.
 * - A recovery code is removed in the same transaction that accepts it.
 * - Recovery codes are accepted only after the enrollment was completed with a TOTP code.
 */
export const TOTP_PERIOD_SECONDS = 30;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MS = 15 * 60 * 1000;

export const TOTP_LOCKED_MESSAGE = 'בוצעו יותר מדי ניסיונות שגויים. האימות הדו-שלבי נחסם זמנית; נסו שוב בעוד 15 דקות.';

export interface TotpCheckResult {
  valid: boolean;
  notEnrolled?: boolean;
  /** Seconds until the lockout ends (the code was not checked). */
  lockedForSeconds?: number;
  /** The code was right but already used. */
  replayed?: boolean;
  usedRecoveryCode?: boolean;
  remainingCodesCount?: number;
  /** True when this verification completed a first enrollment. */
  completedEnrollment?: boolean;
  /** The session version the admin's session cookie must carry (set on success). */
  sessionVersion?: string;
}

const secretRef = (uid: string) => adminDb.collection('admin_secrets').doc(uid);

export function newSessionVersion(): string {
  return crypto.randomBytes(16).toString('hex');
}

export async function isTotpEnrolled(uid: string): Promise<boolean> {
  const record = await getAdminSecret(uid);
  return Boolean(record?.enrolled && record.secretEncrypted);
}

/** True when the input looks like a recovery code rather than a 6-digit TOTP code. */
export function looksLikeRecoveryCode(rawCode: string): boolean {
  return !/^\d{6}$/.test(String(rawCode || '').trim());
}

function totpFor(record: AdminSecretRecord): OTPAuth.TOTP {
  return new OTPAuth.TOTP({
    algorithm: 'SHA1',
    digits: 6,
    period: TOTP_PERIOD_SECONDS,
    secret: OTPAuth.Secret.fromBase32(decryptSecret(record.secretEncrypted))
  });
}

async function markEnrolled(uid: string): Promise<void> {
  try {
    await adminDb.collection('admins').doc(uid).set({ totpEnabled: true, updatedAt: new Date().toISOString() }, { merge: true });
  } catch (err: any) {
    console.warn('[TOTP] admins doc update note:', err.message);
  }
}

export async function verifyAdminTotp(
  uid: string,
  rawCode: string,
  options: { allowRecoveryCode: boolean }
): Promise<TotpCheckResult> {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return { valid: false };

  // Firestore may run the transaction callback again after a commit it could not confirm. The
  // attempt id written with every outcome lets a re-run recognise its own committed write (and
  // return the same result) instead of reading it as a replayed code or a second failure.
  const attemptId = crypto.randomBytes(12).toString('hex');
  let computed: TotpCheckResult | null = null;

  const result = await adminDb.runTransaction(async (tx): Promise<TotpCheckResult> => {
    const snap = await tx.get(secretRef(uid));
    const record = snap.exists ? (snap.data() as AdminSecretRecord) : null;
    if (computed && record?.lastAttemptId === attemptId) return computed;
    computed = null;
    if (!record || !record.secretEncrypted) return { valid: false, notEnrolled: true };

    const now = Date.now();
    if (record.lockedUntil && record.lockedUntil > now) {
      return { valid: false, lockedForSeconds: Math.ceil((record.lockedUntil - now) / 1000) };
    }

    const nowIso = new Date(now).toISOString();
    const succeed = (patch: Partial<AdminSecretRecord>, extra: Partial<TotpCheckResult>): TotpCheckResult => {
      const sessionVersion = patch.sessionVersion || record.sessionVersion || newSessionVersion();
      tx.set(
        secretRef(uid),
        cleanFirestoreData({ ...patch, sessionVersion, failedAttempts: 0, lockedUntil: 0, lastAttemptId: attemptId, updatedAt: nowIso }),
        { merge: true }
      );
      computed = { valid: true, sessionVersion, ...extra };
      return computed;
    };
    const fail = (): TotpCheckResult => {
      const failed = Number(record.failedAttempts || 0) + 1;
      const locked = failed >= MAX_FAILED_ATTEMPTS;
      tx.set(
        secretRef(uid),
        { failedAttempts: locked ? 0 : failed, lockedUntil: locked ? now + LOCKOUT_MS : 0, lastAttemptId: attemptId, updatedAt: nowIso },
        { merge: true }
      );
      computed = locked ? { valid: false, lockedForSeconds: Math.ceil(LOCKOUT_MS / 1000) } : { valid: false };
      return computed;
    };

    if (looksLikeRecoveryCode(code)) {
      if (!options.allowRecoveryCode || !record.enrolled) return fail();
      const hashes = Array.isArray(record.recoveryCodeHashes) ? record.recoveryCodeHashes : [];
      const index = findRecoveryCodeIndex(hashes, code, uid);
      if (index === -1) return fail();
      const remaining = hashes.filter((_, i) => i !== index);
      return succeed({ recoveryCodeHashes: remaining }, { usedRecoveryCode: true, remainingCodesCount: remaining.length });
    }

    const totp = totpFor(record);
    const delta = totp.validate({ token: code, window: 1, timestamp: now });
    if (delta === null) return fail();
    const step = Math.floor(now / 1000 / TOTP_PERIOD_SECONDS) + delta;
    if (typeof record.lastUsedStep === 'number' && step <= record.lastUsedStep) {
      return { valid: false, replayed: true };
    }
    if (!record.enrolled) {
      return succeed(
        { lastUsedStep: step, enrolled: true, enrolledAt: nowIso, sessionVersion: newSessionVersion() },
        { completedEnrollment: true }
      );
    }
    return succeed({ lastUsedStep: step }, {});
  });

  if (result.completedEnrollment) await markEnrolled(uid);
  return result;
}

/** Hebrew message for a refused code. */
export function totpFailureMessage(result: TotpCheckResult): string {
  if (result.lockedForSeconds) return TOTP_LOCKED_MESSAGE;
  if (result.replayed) return 'קוד זה כבר נוצל. המתינו לקוד הבא באפליקציית האימות.';
  return 'קוד אימות שגוי או שפג תוקפו';
}
