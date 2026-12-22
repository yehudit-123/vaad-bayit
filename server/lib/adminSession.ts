import crypto from 'crypto';
import type { Request, Response } from 'express';
import { adminDb } from './firebase';
import { getEncryptionKey, type AdminSecretRecord } from './security';
import { isProductionEnv } from './runtimeEnv';
import { newSessionVersion, totpFailureMessage, verifyAdminTotp, looksLikeRecoveryCode } from './totp';
import { LIMITS, clientIp, sendRateLimited } from './rateLimit';
import type { AuthenticatedRequest } from './authMiddleware';

/**
 * Server-side admin second factor (SPEC A8).
 *
 * After the admin verifies a TOTP code, the server sets a short-lived signed session cookie
 * (HttpOnly, SameSite=Strict, bound to the admin's Firebase uid). Admin requests need BOTH a
 * valid Firebase ID token and this session; the cookie alone grants nothing.
 *
 * The cookie carries the admin's current session version (admin_secrets/{uid}.sessionVersion).
 * Sign-out and a TOTP reset change or delete it, which revokes every copy of the cookie on every
 * server instance within SESSION_VERSION_CACHE_MS (immediately on the instance that handled it).
 *
 * Sensitive actions additionally need a recent re-authentication: a TOTP verification within
 * REAUTH_WINDOW_MS, or a valid TOTP code sent with the request.
 */
export const ADMIN_SESSION_COOKIE = 'vaad_admin_session';
export const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
export const REAUTH_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
export const SESSION_VERSION_CACHE_MS = 30 * 1000;

export interface AdminSessionPayload {
  uid: string;
  iat: number; // issued at (ms)
  exp: number; // expires at (ms)
  reauthAt: number; // last TOTP verification (ms)
  sv: string; // session version (must equal admin_secrets/{uid}.sessionVersion)
}

let cachedKey: Buffer | null = null;
function sessionKey(): Buffer {
  if (!cachedKey) {
    // Derived from ADMIN_SECRET_KEY; a separate key from the one that encrypts TOTP secrets.
    cachedKey = Buffer.from(
      crypto.hkdfSync('sha256', getEncryptionKey(), Buffer.from('vaad-admin-session'), Buffer.from('v1'), 32)
    );
  }
  return cachedKey;
}

function sign(data: string): string {
  return crypto.createHmac('sha256', sessionKey()).update(data).digest('base64url');
}

/** Signed cookie value for a session payload (exported for tests that build specific sessions). */
export function encodeAdminSession(payload: AdminSessionPayload): string {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${data}.${sign(data)}`;
}

function decode(token: string): AdminSessionPayload | null {
  const [data, signature] = token.split('.');
  if (!data || !signature) return null;
  const expected = Buffer.from(sign(data));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (typeof payload?.uid !== 'string' || typeof payload?.exp !== 'number' || typeof payload?.sv !== 'string') return null;
    return payload as AdminSessionPayload;
  } catch {
    return null;
  }
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers?.cookie || '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

function cookieAttributes(maxAgeSeconds: number): string {
  const attrs = [`Max-Age=${maxAgeSeconds}`, 'Path=/api', 'HttpOnly', 'SameSite=Strict'];
  if (isProductionEnv()) attrs.push('Secure');
  return attrs.join('; ');
}

// ---- Session version (server-side revocation) ----

const versionCache = new Map<string, { version: string | null; at: number }>();

/** The admin's current session version, or null when not enrolled (no session is valid then). */
async function currentSessionVersion(uid: string): Promise<string | null> {
  const cached = versionCache.get(uid);
  if (cached && Date.now() - cached.at < SESSION_VERSION_CACHE_MS && Date.now() >= cached.at) return cached.version;
  const snap = await adminDb.collection('admin_secrets').doc(uid).get();
  const record = snap.exists ? (snap.data() as AdminSecretRecord) : null;
  const version = record?.enrolled && record.secretEncrypted && record.sessionVersion ? record.sessionVersion : null;
  versionCache.set(uid, { version, at: Date.now() });
  return version;
}

/** Records a version this instance just wrote (or null after a reset). */
export function noteSessionVersion(uid: string, version: string | null): void {
  versionCache.set(uid, { version, at: Date.now() });
}

/** Forgets cached versions (tests; the reset script runs in another process). */
export function clearSessionVersionCache(): void {
  versionCache.clear();
}

/** The valid session of this uid, or null (missing, forged, expired, revoked or another user's). */
export async function readAdminSession(req: Request, uid: string): Promise<AdminSessionPayload | null> {
  const raw = readCookie(req, ADMIN_SESSION_COOKIE);
  if (!raw) return null;
  const payload = decode(raw);
  if (!payload || payload.uid !== uid || payload.exp <= Date.now()) return null;
  const version = await currentSessionVersion(uid);
  if (!version || version !== payload.sv) return null;
  return payload;
}

export async function hasValidAdminSession(req: Request, uid: string): Promise<boolean> {
  return (await readAdminSession(req, uid)) !== null;
}

/** Issues a new session (or refreshes the re-authentication time) after a TOTP verification. */
export async function issueAdminSession(req: Request, res: Response, uid: string, sessionVersion: string): Promise<void> {
  noteSessionVersion(uid, sessionVersion);
  const now = Date.now();
  const existing = await readAdminSession(req, uid);
  const payload: AdminSessionPayload = existing
    ? { ...existing, reauthAt: now }
    : { uid, iat: now, exp: now + ADMIN_SESSION_TTL_MS, reauthAt: now, sv: sessionVersion };
  const maxAge = Math.max(1, Math.floor((payload.exp - now) / 1000));
  res.append('Set-Cookie', `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(encodeAdminSession(payload))}; ${cookieAttributes(maxAge)}`);
}

export function clearAdminSession(res: Response): void {
  res.append('Set-Cookie', `${ADMIN_SESSION_COOKIE}=; ${cookieAttributes(0)}`);
}

/**
 * Sign-out: a new session version for an enrolled admin, so every copy of the old cookie (on any
 * device) stops working. Harmless for owners and for admins who are not enrolled.
 */
export async function revokeAdminSessions(uid: string): Promise<void> {
  const ref = adminDb.collection('admin_secrets').doc(uid);
  const version = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const record = snap.exists ? (snap.data() as AdminSecretRecord) : null;
    if (!record?.enrolled) return null;
    const next = newSessionVersion();
    tx.set(ref, { sessionVersion: next, updatedAt: new Date().toISOString() }, { merge: true });
    return next;
  });
  noteSessionVersion(uid, version);
}

/**
 * Rate limits for one TOTP or recovery-code attempt (per IP and per admin; recovery codes have a
 * stricter limit of their own). Sends 429 and returns false when refused.
 */
export function allowTotpAttempt(req: Request, res: Response, uid: string, code: string): boolean {
  if (!LIMITS.totpPerIp.allow(res, `ip:${clientIp(req)}`)) return false;
  if (!LIMITS.totpPerUser.allow(res, `uid:${uid}`)) return false;
  if (looksLikeRecoveryCode(code) && !LIMITS.recoveryPerUser.allow(res, `uid:${uid}`)) return false;
  return true;
}

/**
 * Re-authentication for sensitive actions (rate change, payment cancellation, debtor-name
 * publishing, deleting a mapping rule, the opening bank balance, retroactive occupancy changes,
 * cancelling a split). Sends 403 { error: 'reauth_required' } and returns false when the admin
 * has not verified TOTP within REAUTH_WINDOW_MS and sent no valid code.
 */
export async function requireRecentReauth(req: AuthenticatedRequest, res: Response): Promise<boolean> {
  const uid = req.buildingUser?.uid;
  if (!uid) {
    res.status(401).json({ error: 'נדרשת הזדהות במערכת' });
    return false;
  }

  const session = await readAdminSession(req, uid);
  if (session && Date.now() - session.reauthAt <= REAUTH_WINDOW_MS) return true;

  const code = typeof req.body?.totpCode === 'string' ? req.body.totpCode.trim() : '';
  if (code) {
    if (!allowTotpAttempt(req, res, uid, code)) return false;
    const result = await verifyAdminTotp(uid, code, { allowRecoveryCode: false });
    if (result.valid && result.sessionVersion) {
      await issueAdminSession(req, res, uid, result.sessionVersion);
      return true;
    }
    if (result.lockedForSeconds) {
      sendRateLimited(res, totpFailureMessage(result), result.lockedForSeconds);
      return false;
    }
    res.status(403).json({ error: 'invalid_totp', requiresTotp: true, message: totpFailureMessage(result) });
    return false;
  }

  res.status(403).json({
    error: 'reauth_required',
    requiresTotp: true,
    message: 'פעולה זו מחייבת אימות מחדש בקוד אימות דו-שלבי (TOTP)'
  });
  return false;
}
