import * as OTPAuth from 'otpauth';

/**
 * Enrolls a test admin in TOTP through the real API (Auth + Firestore emulators) and returns
 * the server-issued admin session cookie plus the TOTP secret (to produce re-auth codes).
 * Each test file uses its own admin email (see ADMIN_EMAILS in tests/setup/requireEmulators.ts)
 * because enrollment is per admin.
 *
 * The server accepts each code once, so codes come from successive 30-second steps (the current
 * or the next one; the server allows one step of drift). nextTotpCode waits for the next step
 * when both are used.
 */
export interface AdminTotpSession {
  cookie: string; // "vaad_admin_session=<value>", ready for a Cookie header
  totp: OTPAuth.TOTP;
  lastStep: number;
}

const PERIOD_MS = 30_000;

export function sessionCookieFrom(resp: Response): string | null {
  const header = resp.headers.get('set-cookie') || '';
  const match = header.match(/vaad_admin_session=([^;]*)/);
  return match && match[1] ? `vaad_admin_session=${match[1]}` : null;
}

/** A not yet used code of this admin (may wait up to 30 s). Uses the real clock. */
export async function nextTotpCode(session: Pick<AdminTotpSession, 'totp' | 'lastStep'>, now: () => number = Date.now): Promise<string> {
  for (;;) {
    const current = Math.floor(now() / PERIOD_MS);
    const step = Math.max(current, session.lastStep + 1);
    if (step <= current + 1) {
      session.lastStep = step;
      return session.totp.generate({ timestamp: step * PERIOD_MS + 1000 });
    }
    await new Promise((r) => setTimeout(r, (current + 1) * PERIOD_MS - now() + 250));
  }
}

export async function enrollAndVerifyAdmin(baseUrl: string, idToken: string): Promise<AdminTotpSession> {
  const headers = { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' };
  const enroll = await fetch(`${baseUrl}/api/auth/enroll-totp`, { method: 'POST', headers, body: '{}' });
  const enrollBody: any = await enroll.json();
  if (enroll.status !== 200 || !enrollBody.uri) {
    throw new Error(`TOTP enrollment failed (${enroll.status}): ${JSON.stringify(enrollBody)}`);
  }
  const session: AdminTotpSession = { cookie: '', totp: OTPAuth.URI.parse(enrollBody.uri) as OTPAuth.TOTP, lastStep: -1 };
  (session as any).recoveryCodes = enrollBody.recoveryCodes;
  session.cookie = await verifyForSession(baseUrl, idToken, session);
  return session;
}

/** Verifies a fresh code and returns the new session cookie (e.g. after a sign-out). */
export async function verifyForSession(baseUrl: string, idToken: string, session: AdminTotpSession): Promise<string> {
  const verify = await fetch(`${baseUrl}/api/auth/verify-totp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: await nextTotpCode(session) })
  });
  const verifyBody: any = await verify.json();
  const cookie = sessionCookieFrom(verify);
  if (!verifyBody.valid || !cookie) {
    throw new Error(`TOTP verification failed: ${JSON.stringify(verifyBody)}`);
  }
  session.cookie = cookie;
  return cookie;
}

/** The one-time recovery codes shown at enrollment (tests only). */
export function recoveryCodesOf(session: AdminTotpSession): string[] {
  return (session as any).recoveryCodes || [];
}
