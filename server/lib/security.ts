import crypto from 'crypto';
import { adminDb, cleanFirestoreData } from './firebase';

// Security encryption utilities: AES-256-GCM encryption key is read ONLY from environment variable as hex (64 hex characters = 32 bytes)
function loadAndValidateSecretKey(): Buffer | null {
  const rawKey = process.env.ADMIN_SECRET_KEY;
  if (!rawKey) {
    console.warn('[Security] ADMIN_SECRET_KEY is not set in environment.');
    return null;
  }
  const cleanHex = rawKey.trim();
  const hexPattern = /^[0-9a-fA-F]{64}$/;
  if (!hexPattern.test(cleanHex)) {
    console.error(`[Security] ADMIN_SECRET_KEY validation failed: expected 64 hex characters (32 bytes), received length ${cleanHex.length}.`);
    return null;
  }
  const keyBuf = Buffer.from(cleanHex, 'hex');
  if (keyBuf.length !== 32) {
    console.error(`[Security] ADMIN_SECRET_KEY byte length error: expected 32 bytes, received ${keyBuf.length} bytes.`);
    return null;
  }
  console.log('[Security] ADMIN_SECRET_KEY read as hex and validated successfully (32 bytes).');
  return keyBuf;
}

const ENCRYPTION_KEY = loadAndValidateSecretKey();
export const isEncryptionKeyConfigured = ENCRYPTION_KEY !== null;

export function getEncryptionKey(): Buffer {
  if (!ENCRYPTION_KEY) {
    throw new Error('ADMIN_SECRET_KEY environment variable is not configured or invalid (expected 64 hexadecimal characters). Server encryption is unavailable.');
  }
  return ENCRYPTION_KEY;
}

export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  let encrypted = cipher.update(plaintext, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  return `${iv.toString('hex')}:${authTag}:${encrypted}`;
}

export function decryptSecret(encryptedPayload: string): string {
  const key = getEncryptionKey();
  const [ivHex, authTagHex, encryptedText] = encryptedPayload.split(':');
  if (!ivHex || !authTagHex || !encryptedText) {
    throw new Error('Invalid encrypted payload format');
  }
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(encryptedText, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}

function normalizeRecoveryCode(code: string): string {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Legacy format (before Stage 11a): unkeyed SHA-256. Still accepted for codes issued then. */
export function legacyHashRecoveryCode(code: string): string {
  return crypto.createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex');
}

let recoveryKey: Buffer | null = null;
function recoveryCodeKey(): Buffer {
  if (!recoveryKey) {
    recoveryKey = Buffer.from(
      crypto.hkdfSync('sha256', getEncryptionKey(), Buffer.from('vaad-recovery-codes'), Buffer.from('v1'), 32)
    );
  }
  return recoveryKey;
}

/**
 * One-time recovery (backup) codes are stored only as keyed hashes (HMAC-SHA256 with a key derived
 * from ADMIN_SECRET_KEY, bound to the admin's uid): a copy of the database alone cannot be used to
 * guess them offline.
 */
export function hashRecoveryCode(code: string, uid: string): string {
  const mac = crypto.createHmac('sha256', recoveryCodeKey()).update(`${uid}:${normalizeRecoveryCode(code)}`).digest('hex');
  return `h1:${mac}`;
}

/** Index of the matching stored hash (new or legacy format), or -1. */
export function findRecoveryCodeIndex(hashes: string[], code: string, uid: string): number {
  const keyed = hashRecoveryCode(code, uid);
  const legacy = legacyHashRecoveryCode(code);
  return hashes.findIndex((h) => h === keyed || h === legacy);
}

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 characters, no 0/O, 1/I

/** A new recovery code, e.g. "K7QWM-3PX9T" (10 random characters, 50 bits). */
export function generateRecoveryCode(): string {
  const bytes = crypto.randomBytes(10);
  let out = '';
  for (let i = 0; i < 10; i++) out += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}

export interface AdminSecretRecord {
  uid: string;
  secretEncrypted: string;
  recoveryCodeHashes: string[];
  enrolled: boolean;
  updatedAt: string;
  enrolledAt?: string;
  /** TOTP time step (30 s) of the last accepted code: each code works once. */
  lastUsedStep?: number;
  /** Consecutive wrong codes; at MAX_FAILED_ATTEMPTS the admin is locked for a while. */
  failedAttempts?: number;
  lockedUntil?: number; // ms
  /** Random id carried by the admin session cookie; changing it revokes every session. */
  sessionVersion?: string;
  /** Id of the last verification that wrote this record (makes transaction re-runs idempotent). */
  lastAttemptId?: string;
}

export async function getAdminSecret(uid: string): Promise<AdminSecretRecord | null> {
  const docSnap = await adminDb.collection('admin_secrets').doc(uid).get();
  if (docSnap.exists) {
    return docSnap.data() as AdminSecretRecord;
  }
  return null;
}

/** Replaces the whole record (a new enrollment never keeps fields of an older one). */
export async function saveAdminSecret(uid: string, record: AdminSecretRecord) {
  await adminDb.collection('admin_secrets').doc(uid).set(cleanFirestoreData(record));
}

export async function resetAdminSecret(uid: string) {
  await adminDb.collection('admin_secrets').doc(uid).delete();

  await adminDb.collection('admins').doc(uid).set({
    totpEnabled: false,
    updatedAt: new Date().toISOString()
  }, { merge: true });
}
