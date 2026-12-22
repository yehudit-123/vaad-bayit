import { initializeApp } from 'firebase/app';
import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as fbSignOut,
  sendSignInLinkToEmail,
  isSignInWithEmailLink,
  signInWithEmailLink,
  connectAuthEmulator
} from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  getDocFromServer,
  connectFirestoreEmulator
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

/**
 * Development data mode, set by the local server (server.ts -> Vite): 'emulators' for `npm run dev`,
 * 'live' for `npm run dev:live`. Approved exception to the connection-settings rule: ONLY in a
 * development build on the emulators does the browser connect to the local emulators. Production
 * builds (import.meta.env.DEV === false) keep the live settings below exactly as they are.
 */
export const USING_EMULATORS = Boolean(import.meta.env.DEV && import.meta.env.VITE_DATA_MODE === 'emulators');
export const LIVE_DATABASE_IN_DEV = Boolean(import.meta.env.DEV && import.meta.env.VITE_DATA_MODE !== 'emulators');

// Verify the app connects to the correct Firestore database ID from the Firebase config
const firestoreDbId = (firebaseConfig.firestoreDatabaseId && typeof firebaseConfig.firestoreDatabaseId === 'string' && firebaseConfig.firestoreDatabaseId.trim() !== '')
  ? firebaseConfig.firestoreDatabaseId.trim()
  : '(default)';

// Initialize Firestore with auto-detect long polling and multi-tab persistent cache
export const db = initializeFirestore(
  app,
  {
    experimentalAutoDetectLongPolling: true,
    // On the emulators: memory cache only, so emulator data never mixes with the live cache.
    localCache: !USING_EMULATORS && typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined'
      ? persistentLocalCache({ tabManager: persistentMultipleTabManager() })
      : undefined
  },
  firestoreDbId
);
console.log(`[Firebase] Initialized Firestore (experimentalAutoDetectLongPolling: true) on database: ${firestoreDbId}`);
export const auth = getAuth(app);

if (USING_EMULATORS) {
  const [fsHost, fsPort] = String(import.meta.env.VITE_FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  connectFirestoreEmulator(db, fsHost, Number(fsPort) || 8080);
  connectAuthEmulator(auth, `http://${import.meta.env.VITE_AUTH_EMULATOR_HOST || '127.0.0.1:9099'}`, { disableWarnings: true });
  console.log('[Firebase] Development on the local emulators (Firestore, Auth). The live database is not used.');
}

// Explicitly configure browserLocalPersistence so sessions persist across reloads and preview restarts
setPersistence(auth, browserLocalPersistence).catch((err) => {
  console.warn('[Firebase] setPersistence error:', err);
});

export const googleProvider = new GoogleAuthProvider();
// Force account selection dialog so users can switch accounts quickly
googleProvider.setCustomParameters({ prompt: 'select_account' });
export { fbSignOut };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Connection test helper
export async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error: any) {
    if (error?.code === 'unavailable' || error?.message?.includes('the client is offline')) {
      console.warn('Firestore initial connection handshake in progress...');
    }
  }
}

