import { getAuth } from 'firebase-admin/auth';
import { adminApp } from '../../server/lib/firebase';

/**
 * Real Firebase ID tokens from the Auth EMULATOR (never the live project).
 * Users are created with the Admin SDK and signed in through the emulator's REST API.
 */
const PASSWORD = 'emulator-only-password';

function emulatorHost(): string {
  const host = (process.env.FIREBASE_AUTH_EMULATOR_HOST || '').trim();
  if (!host) throw new Error('FIREBASE_AUTH_EMULATOR_HOST is not set (run tests with npm test)');
  return host;
}

export async function getEmulatorIdToken(email: string, emailVerified = true): Promise<string> {
  const auth = getAuth(adminApp);
  try {
    await auth.getUserByEmail(email);
  } catch {
    await auth.createUser({ email, password: PASSWORD, emailVerified });
  }

  const resp = await fetch(
    `http://${emulatorHost()}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true })
    }
  );
  const body: any = await resp.json();
  if (!resp.ok || !body.idToken) {
    throw new Error(`Auth emulator sign-in failed for ${email}: ${JSON.stringify(body)}`);
  }
  return body.idToken as string;
}
