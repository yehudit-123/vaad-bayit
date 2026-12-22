import React from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Navbar } from './components/layout/Navbar';
import { AdminLayout } from './components/layout/AdminLayout';
import { OwnerLayout } from './components/layout/OwnerLayout';
import { LoginScreen } from './components/auth/LoginScreen';
import { UnauthorizedScreen } from './components/auth/UnauthorizedScreen';
import { Admin2FAScreen } from './components/auth/Admin2FAScreen';
import { VerifyDocumentPage } from './components/public/VerifyDocumentPage';
import { Loader2, AlertTriangle, LogOut, Database } from 'lucide-react';
import { LIVE_DATABASE_IN_DEV, USING_EMULATORS } from './firebase';

/**
 * Development data mode: a clear red banner while the local app is connected to the LIVE database
 * (`npm run dev:live`), and a small note on the emulators (`npm run dev`). Never shown in production.
 */
const DataModeBanner: React.FC = () => {
  if (LIVE_DATABASE_IN_DEV) {
    return (
      <aside role="alert" aria-label="חיבור למסד הנתונים האמיתי" className="bg-danger-700 text-white font-bold px-4 py-2.5 text-center text-sm sm:text-base flex items-center justify-center gap-2 border-b-4 border-danger-900 w-full sticky top-0 z-[60]">
        <Database className="w-5 h-5 shrink-0" />
        <span>זהירות: סביבת הפיתוח מחוברת למסד הנתונים האמיתי. כל שינוי כאן הוא שינוי בנתונים אמיתיים.</span>
      </aside>
    );
  }
  if (USING_EMULATORS) {
    return (
      <aside aria-label="סביבת אמולטורים" className="bg-brand-100 text-brand-950 px-4 py-1 text-center text-xs border-b border-brand-200 w-full">
        סביבת פיתוח מקומית (אמולטורים של Firebase) עם נתוני הדגמה. מסד הנתונים האמיתי אינו בשימוש.
      </aside>
    );
  }
  return null;
};

const AppContent: React.FC = () => {
  const {
    currentUser,
    loading,
    authError,
    isRegistered,
    role,
    isTotpVerified,
    currentViewRole,
    signOut
  } = useAuth();

  const showsAdminShell =
    !authError && !loading && Boolean(currentUser) && isRegistered && role === 'ADMIN' && isTotpVerified && currentViewRole === 'ADMIN';

  const renderScreen = () => {
    // Explicit Hebrew error display with timeout resolution and sign out button
    if (authError) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-3xl shadow-xl border border-danger-200 p-8 text-center space-y-5">
            <div className="w-14 h-14 bg-danger-100 text-danger-700 rounded-2xl flex items-center justify-center mx-auto shadow-inner">
              <AlertTriangle className="w-8 h-8" />
            </div>
            <div className="space-y-2">
              <h2 className="text-xl font-bold text-sand-900">שגיאה בהתחברות למערכת</h2>
              <p className="text-sm text-sand-600 leading-relaxed">{authError}</p>
            </div>
            <button
              onClick={() => signOut()}
              className="w-full py-3 px-4 bg-danger-600 hover:bg-danger-700 text-white font-bold rounded-xl transition duration-150 shadow flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>התנתק ונסה שוב</span>
            </button>
          </div>
        </div>
      );
    }

    if (loading) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center p-4">
          <div className="flex flex-col items-center gap-3">
            <Loader2 className="w-10 h-10 text-brand-700 animate-spin" />
            <p className="text-lg font-bold text-sand-700">בטעינת מערכת ועד הבית...</p>
          </div>
        </div>
      );
    }

    // Not logged in
    if (!currentUser) {
      return <LoginScreen />;
    }

    // Logged in but not in authorized list
    if (!isRegistered) {
      return <UnauthorizedScreen />;
    }

    // Admin role: TOTP enrollment (first time) or the TOTP code, always (also enforced on the server)
    if (role === 'ADMIN' && !isTotpVerified) {
      return <Admin2FAScreen />;
    }

    if (currentViewRole === 'ADMIN') {
      return <AdminLayout />;
    }

    return <OwnerLayout />;
  };

  return (
    <div className="min-h-screen bg-sand-50 flex flex-col font-sans" dir="rtl">
      {/* QA #13: on the admin screens the banners sit beside the fixed side menu, never over it. */}
      <div className={showsAdminShell ? 'lg:mr-64 xl:mr-72' : undefined}>
        <DataModeBanner />
      </div>
      {renderScreen()}
    </div>
  );
};

function extractPublicVerifyToken(): string | null {
  if (typeof window === 'undefined') return null;
  const match = window.location.pathname.match(/^\/verify\/([^/?#]+)\/?$/);
  if (!match || !match[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export default function App() {
  const verifyToken = extractPublicVerifyToken();
  if (verifyToken) {
    return <VerifyDocumentPage token={verifyToken} />;
  }

  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}
