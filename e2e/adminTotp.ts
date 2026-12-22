/**
 * Browser tests sign the admin in with the REAL second factor (there is no bypass): before the
 * server starts serving, the e2e admin is enrolled on the Auth/Firestore emulators with a known,
 * test-only TOTP secret, and the tests compute real codes from it. Nothing here is part of the app.
 *
 * Each code is accepted once by the server, so codes are taken from successive 30-second steps
 * (the current or the next step; the server accepts one step of drift). When both are used, the
 * helper waits for the next step.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as OTPAuth from 'otpauth';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import type { Page } from 'playwright-core';

/** Test-only values: used on the emulators only (startServer refuses to run without them). */
export const E2E_ADMIN_SECRET_KEY = 'e2e0'.repeat(16);
export const E2E_ADMIN_TOTP_SECRET = 'KVKFKRCPNZQUYMLXOVYDSQKJKZDTSRLD'; // base32, test-only

const PERIOD_MS = 30_000;
const totp = new OTPAuth.TOTP({ algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(E2E_ADMIN_TOTP_SECRET) });

function adminSdk() {
  const config = JSON.parse(fs.readFileSync(path.resolve('firebase-applet-config.json'), 'utf8'));
  const app = getApps()[0] || initializeApp({ projectId: config.projectId });
  const dbId = String(config.firestoreDatabaseId || '').trim() || '(default)';
  return { auth: getAuth(app), db: getFirestore(app, dbId) };
}

/** Same format as server/lib/security.ts encryptSecret (AES-256-GCM, "iv:tag:data" in hex). */
function encryptForServer(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(E2E_ADMIN_SECRET_KEY, 'hex'), iv);
  const data = cipher.update(plaintext, 'utf8', 'hex') + cipher.final('hex');
  return `${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${data}`;
}

/** Creates the admin's Auth user (if needed) and stores a completed enrollment with the test secret. */
export async function enrollE2eAdmin(email: string): Promise<string> {
  for (const v of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST']) {
    if (!process.env[v]) throw new Error(`${v} is not set: the test admin is enrolled on the emulators only.`);
  }
  const { auth, db } = adminSdk();
  const user = await auth.getUserByEmail(email).catch(() => auth.createUser({ email, emailVerified: true }));
  const now = new Date().toISOString();
  await db.collection('admin_secrets').doc(user.uid).set({
    uid: user.uid,
    secretEncrypted: encryptForServer(E2E_ADMIN_TOTP_SECRET),
    recoveryCodeHashes: [],
    enrolled: true,
    enrolledAt: now,
    updatedAt: now,
    sessionVersion: crypto.randomBytes(16).toString('hex'),
    failedAttempts: 0
  });
  await db.collection('admins').doc(user.uid).set({ id: user.uid, email, totpEnabled: true, updatedAt: now }, { merge: true });
  lastUsedStep = -1;
  return user.uid;
}

let lastUsedStep = -1;

/** A real, not yet used code for the test admin (waits for the next 30-second step if needed). */
export async function nextAdminTotpCode(): Promise<string> {
  for (;;) {
    const current = Math.floor(Date.now() / PERIOD_MS);
    const step = Math.max(current, lastUsedStep + 1);
    if (step <= current + 1) {
      lastUsedStep = step;
      return totp.generate({ timestamp: step * PERIOD_MS + 1000 });
    }
    await new Promise((r) => setTimeout(r, (current + 1) * PERIOD_MS - Date.now() + 250));
  }
}

/** Real TOTP code for any secret (the enrollment test reads the manual key from the screen). */
export function totpCodeFor(secretBase32: string, timestamp = Date.now()): string {
  return new OTPAuth.TOTP({ algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secretBase32) }).generate({ timestamp });
}

/** On the admin's TOTP prompt: types a real code and waits until the admin screens open. */
export async function passAdminTotp(page: Page): Promise<void> {
  const prompt = page.locator('[data-testid="totp-prompt"]');
  await prompt.waitFor({ timeout: 60_000 });
  await prompt.locator('input[inputmode="numeric"]').fill(await nextAdminTotpCode());
  await prompt.locator('button[type="submit"]').click();
  await prompt.waitFor({ state: 'detached', timeout: 30_000 });
}

/** The re-authentication dialog of a sensitive action ("אימות מנהל מוגבר"): types a real code. */
export async function passReAuthDialog(page: Page): Promise<void> {
  const dialog = page.locator('[role="dialog"]').filter({ hasText: 'אימות מנהל מוגבר' });
  await dialog.waitFor({ timeout: 15_000 });
  await dialog.locator('input').first().fill(await nextAdminTotpCode());
  await dialog.locator('button[type="submit"]').click();
  await dialog.waitFor({ state: 'detached', timeout: 15_000 });
}
