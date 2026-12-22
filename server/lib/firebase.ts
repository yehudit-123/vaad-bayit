import dotenv from 'dotenv';
import { initializeApp as initAdminApp, getApps as getAdminApps } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { getStorage as getAdminStorage } from 'firebase-admin/storage';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { instrumentFirestoreReadsForDev } from './readCounter';

dotenv.config();

// Initialize Firebase Admin SDK
export const adminApp = getAdminApps().length
  ? getAdminApps()[0]
  : initAdminApp({
      projectId: firebaseConfig.projectId,
      storageBucket: firebaseConfig.storageBucket
    });

export const firestoreDbId = (
  firebaseConfig.firestoreDatabaseId &&
  typeof firebaseConfig.firestoreDatabaseId === 'string' &&
  firebaseConfig.firestoreDatabaseId.trim() !== ''
)
  ? firebaseConfig.firestoreDatabaseId.trim()
  : '(default)';

// Explicitly use getAdminFirestore(adminApp, firestoreDbId) with the app and named database
export const adminDb = getAdminFirestore(adminApp, firestoreDbId);
try {
  adminDb.settings({
    ignoreUndefinedProperties: true,
    // Opt-in REST transport for networks that block gRPC/HTTP2 to firestore.googleapis.com
    // (same project and database; production keeps the default gRPC transport).
    ...(process.env.FIRESTORE_PREFER_REST === 'true' ? { preferRest: true } : {})
  });
} catch {
  // Settings might already be frozen
}
instrumentFirestoreReadsForDev(adminDb);

// Initialize Firebase Cloud Storage
export const adminStorage = getAdminStorage(adminApp);
export const storageBucket = adminStorage.bucket(firebaseConfig.storageBucket || undefined);

// Server-side admin configuration from environment variable (no hard-coded fallback; see SPEC A1)
export const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);
if (ADMIN_EMAILS.length === 0) {
  console.warn('[Server] ADMIN_EMAILS is not set: no account will be recognized as admin.');
}

console.log(`[Server] Initialized with ${ADMIN_EMAILS.length} admin email(s) from ADMIN_EMAILS env. Database: ${firestoreDbId}`);

// Helper: NEVER write undefined values to Firestore
export function cleanFirestoreData<T extends Record<string, any>>(obj: T): Record<string, any> {
  const clean: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      clean[key] = value;
    }
  }
  return clean;
}

export function asyncWithTimeout<T>(promise: Promise<T>, timeoutMs = 800): Promise<T | null> {
  let timer: NodeJS.Timeout;
  const timeoutPromise = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timer);
  });
}
