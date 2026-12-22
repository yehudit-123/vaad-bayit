import React, { createContext, useContext, useEffect, useState, useRef } from 'react';
import { User, onAuthStateChanged, isSignInWithEmailLink, signInWithEmailLink } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db, fbSignOut } from '../firebase';
import { TOTP_REQUIRED_EVENT } from '../utils/authFetch';
import { UserRole, AuthorizedUserData, AdminProfile } from '../types';
import { ReAuthModal } from '../components/common/ReAuthModal';

interface AuthContextType {
  currentUser: User | null;
  loading: boolean;
  authError: string | null;
  clearAuthError: () => void;
  role: UserRole | null;
  isRegistered: boolean;
  authorizedUserData: AuthorizedUserData | null;
  adminProfile: AdminProfile | null;
  isTotpVerified: boolean;
  setTotpVerified: (verified: boolean) => void;
  signOut: () => Promise<void>;
  currentViewRole: UserRole | null;
  setCurrentViewRole: (role: UserRole) => void;
  previewOwnerAccountId: string | null;
  setPreviewOwnerAccountId: (id: string | null) => void;
  triggerReAuth: (actionTitle: string, callback: () => void) => void;
  refreshUserData: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Helper to enforce a strict timeout on any promise
function withTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutMsg: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(timeoutMsg)), timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timer);
  });
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [role, setRole] = useState<UserRole | null>(null);
  const [currentViewRole, setCurrentViewRole] = useState<UserRole | null>(null);
  const [previewOwnerAccountId, setPreviewOwnerAccountId] = useState<string | null>(null);
  const [isRegistered, setIsRegistered] = useState<boolean>(false);
  const [authorizedUserData, setAuthorizedUserData] = useState<AuthorizedUserData | null>(null);
  const [adminProfile, setAdminProfile] = useState<AdminProfile | null>(null);
  const [isTotpVerified, setIsTotpVerified] = useState<boolean>(false);

  // Re-auth modal state
  const [reAuthOpen, setReAuthOpen] = useState(false);
  const [reAuthActionTitle, setReAuthActionTitle] = useState('');
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);

  const loadingTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Overall fallback timeout for any loading state (10s max)
  useEffect(() => {
    if (loading) {
      loadingTimerRef.current = setTimeout(() => {
        setAuthError('זמן ההמתנה לטעינת נתוני המשתמש פג (10 שניות). אנא בדקו את החיבור לרשת ונסו שוב.');
        setLoading(false);
      }, 10000);
    } else {
      if (loadingTimerRef.current) {
        clearTimeout(loadingTimerRef.current);
        loadingTimerRef.current = null;
      }
    }
    return () => {
      if (loadingTimerRef.current) {
        clearTimeout(loadingTimerRef.current);
      }
    };
  }, [loading]);

  // Check passwordless email link on app start
  useEffect(() => {
    if (typeof window !== 'undefined' && isSignInWithEmailLink(auth, window.location.href)) {
      let email = window.localStorage.getItem('emailForSignIn');
      if (!email) {
        email = window.prompt('נא הזינו את כתובת הדוא״ל להשלמת ההתחברות:');
      }
      if (email) {
        withTimeout(
          signInWithEmailLink(auth, email.trim().toLowerCase(), window.location.href),
          10000,
          'זמן ההמתנה להתחברות באמצעות קישור פג'
        )
          .then(() => {
            window.localStorage.removeItem('emailForSignIn');
            window.history.replaceState({}, document.title, window.location.pathname);
          })
          .catch((err) => {
            console.error('Passwordless sign-in error:', err);
            setAuthError('שגיאה בהתחברות באמצעות קישור הדוא״ל: ' + (err.message || 'נסו שוב'));
            setLoading(false);
          });
      }
    }
  }, []);

  const fetchUserData = async (user: User) => {
    const email = user.email?.toLowerCase();
    if (!email) {
      setIsRegistered(false);
      setRole(null);
      setCurrentViewRole(null);
      setLoading(false);
      return;
    }

    setAuthError(null);

    try {
      let serverRoleData: any = null;
      let serverIsAdmin = false;
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 6000);
        const resp = await fetch('/api/auth/resolve-role', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
          signal: controller.signal
        });
        clearTimeout(timeoutId);

        if (resp.ok) {
          serverRoleData = await resp.json();
          serverIsAdmin = !!serverRoleData?.isAdmin;
        }
      } catch (err: any) {
        console.warn('Could not contact /api/auth/resolve-role within timeout:', err.message);
      }

      // If server recognizes this email as an administrator
      if (serverIsAdmin) {
        let totpEnabled = false;

        // Call server bootstrap endpoint (Firebase Admin SDK on server creates/syncs admin and authorized_users)
        try {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 6000);
          const bootstrapResp = await fetch('/api/auth/bootstrap-admin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email,
              uid: user.uid,
              fullName: user.displayName || 'ניהול ועד הבית'
            }),
            signal: controller.signal
          });
          clearTimeout(timeoutId);

          if (bootstrapResp.ok) {
            const bootstrapData = await bootstrapResp.json();
            totpEnabled = !!bootstrapData.totpEnabled;
            // The server still holds a valid TOTP session for this admin (e.g. after a reload).
            if (totpEnabled && bootstrapData.sessionActive === true) setIsTotpVerified(true);
          }
        } catch (bootstrapErr: any) {
          console.warn('Server bootstrap call note:', bootstrapErr.message);
        }

        // Set admin profile (NO secrets stored in client profile!)
        const adminData: AdminProfile = {
          id: user.uid,
          email,
          fullName: user.displayName || 'ניהול ועד הבית',
          totpEnabled
        };
        setAdminProfile(adminData);

        const authData: AuthorizedUserData = {
          email,
          role: 'ADMIN',
          fullName: user.displayName || 'ניהול ועד הבית',
          phone: user.phoneNumber || ''
        };
        setAuthorizedUserData(authData);

        setRole('ADMIN');
        setCurrentViewRole('ADMIN');
        setIsRegistered(true);
      } else if (serverRoleData && serverRoleData.authorizedUserData) {
        // Fast path: server resolved user from authorized_users
        const userData = serverRoleData.authorizedUserData as AuthorizedUserData;
        setIsRegistered(true);
        setRole(userData.role || 'OWNER');
        setCurrentViewRole(userData.role || 'OWNER');
        setAuthorizedUserData(userData);
      } else {
        // Client Firestore query fallback
        try {
          const authUserDocRef = doc(db, 'authorized_users', email);
          const authUserSnap = await withTimeout(
            getDoc(authUserDocRef),
            6000,
            'זמן ההמתנה לבדיקת הרשאות הדייר במסד הנתונים פג'
          );

          if (authUserSnap.exists()) {
            const userData = authUserSnap.data() as AuthorizedUserData;
            setIsRegistered(true);
            setRole(userData.role);
            setCurrentViewRole(userData.role);
            setAuthorizedUserData(userData);
          } else {
            setIsRegistered(false);
            setRole(null);
            setCurrentViewRole(null);
            setAuthorizedUserData(null);
            setAdminProfile(null);
          }
        } catch (clientFsErr) {
          console.warn('Client Firestore query note (operating with server state):', clientFsErr);
          setIsRegistered(false);
        }
      }
    } catch (err: any) {
      console.error('Error fetching user auth data:', err);
      setAuthError('שגיאה בטעינת נתוני ההרשאות: ' + (err.message || 'אנא בדקו את החיבור לרשת ונסו שוב.'));
      setIsRegistered(false);
    } finally {
      setLoading(false);
    }
  };

  const currentUserRef = useRef<User | null>(null);
  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      const isSameUser = !!(currentUserRef.current && user && currentUserRef.current.uid === user.uid);
      if (!isSameUser) {
        setLoading(true);
      }
      setAuthError(null);
      setCurrentUser(user);
      if (user) {
        await fetchUserData(user);
      } else {
        setRole(null);
        setCurrentViewRole(null);
        setIsRegistered(false);
        setAuthorizedUserData(null);
        setAdminProfile(null);
        setIsTotpVerified(false);
        setPreviewOwnerAccountId(null);
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  // The server rejected an admin request because the TOTP session is missing or expired:
  // return to the TOTP screen (see server/lib/adminSession.ts and src/utils/authFetch.ts).
  useEffect(() => {
    const onTotpRequired = () => setIsTotpVerified(false);
    window.addEventListener(TOTP_REQUIRED_EVENT, onTotpRequired);
    return () => window.removeEventListener(TOTP_REQUIRED_EVENT, onTotpRequired);
  }, []);

  // Revokes the server-side admin TOTP session while the ID token is still valid.
  const clearServerSession = async () => {
    try {
      if (auth.currentUser) await fetch('/api/auth/logout', { method: 'POST' });
    } catch (err) {
      console.warn('Server session sign-out note:', err);
    }
  };

  const signOut = async () => {
    try {
      await clearServerSession();
      await fbSignOut(auth);
    } catch (err) {
      console.warn('Sign out error:', err);
    } finally {
      setIsTotpVerified(false);
      setRole(null);
      setCurrentViewRole(null);
      setPreviewOwnerAccountId(null);
      setAuthError(null);
      setLoading(false);
    }
  };

  const refreshUserData = async () => {
    if (currentUser) {
      setLoading(true);
      await fetchUserData(currentUser);
    }
  };

  const triggerReAuth = (actionTitle: string, callback: () => void) => {
    setReAuthActionTitle(actionTitle);
    setPendingAction(() => callback);
    setReAuthOpen(true);
  };

  const handleReAuthSuccess = () => {
    if (pendingAction) {
      pendingAction();
      setPendingAction(null);
    }
  };

  const clearAuthError = () => {
    setAuthError(null);
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        loading,
        authError,
        clearAuthError,
        role,
        isRegistered,
        authorizedUserData,
        adminProfile,
        isTotpVerified,
        setTotpVerified: setIsTotpVerified,
        signOut,
        currentViewRole,
        setCurrentViewRole,
        previewOwnerAccountId,
        setPreviewOwnerAccountId,
        triggerReAuth,
        refreshUserData
      }}
    >
      {children}
      {reAuthOpen && (
        <ReAuthModal
          isOpen={reAuthOpen}
          onClose={() => {
            setReAuthOpen(false);
            setPendingAction(null);
          }}
          onSuccess={handleReAuthSuccess}
          actionTitle={reAuthActionTitle}
        />
      )}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
