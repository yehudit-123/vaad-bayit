import React, { useState } from 'react';
import { signInWithPopup, sendSignInLinkToEmail } from 'firebase/auth';
import { auth, googleProvider } from '../../firebase';
import { Button } from '../common/Button';
import { Input } from '../common/Input';
import { Mail, Shield, CheckCircle2, AlertTriangle, Sparkles } from 'lucide-react';
import { plainHebrewError } from '../../utils/errorMessages';
import { BrandLogo } from '../common/BrandLogo';

export const LoginScreen: React.FC = () => {
  const [email, setEmail] = useState('');
  const [isSendingLink, setIsSendingLink] = useState(false);
  const [linkSent, setLinkSent] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [error, setError] = useState('');

  const handleGoogleSignIn = async () => {
    setError('');
    setIsGoogleLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: any) {
      console.error('Google sign-in error:', err);
      setError('אירעה שגיאה בכניסה עם גוגל: ' + (plainHebrewError(err, 'נסה שוב')));
    } finally {
      setIsGoogleLoading(false);
    }
  };

  const handleSendEmailLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email || !email.includes('@')) {
      setError('נא להזין כתובת דוא"ל תקינה');
      return;
    }

    setIsSendingLink(true);
    try {
      const actionCodeSettings = {
        url: window.location.origin + window.location.pathname,
        handleCodeInApp: true,
      };
      await sendSignInLinkToEmail(auth, email.trim().toLowerCase(), actionCodeSettings);
      window.localStorage.setItem('emailForSignIn', email.trim().toLowerCase());
      setLinkSent(true);
    } catch (err: any) {
      console.error('Email link error:', err);
      setError('שגיאה בשליחת קישור התחברות: ' + (plainHebrewError(err, 'נסה שוב')));
    } finally {
      setIsSendingLink(false);
    }
  };

  return (
    <div className="min-h-screen bg-sand-50/80 flex flex-col justify-center items-center p-4 sm:p-6" dir="rtl">
      {/* Main Centered Login Card */}
      <div className="max-w-md w-full bg-white rounded-3xl shadow-soft border border-sand-200/90 p-7 sm:p-9 text-right space-y-6">
        {/* Header Branding with Arched Window Signature Motif */}
        <div className="flex flex-col items-center text-center">
          <BrandLogo size={72} className="mb-3.5 drop-shadow-md" />
          <h1 className="font-heading text-2xl sm:text-3xl font-extrabold text-sand-900 tracking-tight">
            ועד הבית
          </h1>
          <p className="text-xs sm:text-sm text-sand-500 font-medium mt-1">
            מערכת ניהול לוועד ולבעלי הדירות
          </p>
        </div>

        {error && (
          <div className="p-3.5 bg-danger-50 border border-danger-200 text-danger-800 text-xs sm:text-sm rounded-2xl flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 text-danger-600 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* 1. Primary Option: Google Sign-In */}
        <div className="space-y-4">
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={isGoogleLoading}
            className="w-full min-h-[48px] rounded-full border border-sand-300 bg-white hover:bg-sand-50 text-sand-700 hover:text-sand-900 font-heading font-semibold text-sm sm:text-base flex items-center justify-center gap-3 transition-all duration-150 shadow-xs active:scale-[0.99] cursor-pointer disabled:opacity-60"
          >
            {isGoogleLoading ? (
              <span className="text-xs text-sand-500">מתחבר עם Google...</span>
            ) : (
              <>
                <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                  />
                </svg>
                <span>כניסה מהירה עם Google</span>
              </>
            )}
          </button>

          {/* Divider */}
          <div className="relative my-5 text-center">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-sand-200"></div>
            </div>
            <span className="relative bg-white px-3.5 text-xs text-sand-500 font-medium">
              או קישור כניסה ללא סיסמה
            </span>
          </div>

          {/* 2. Passwordless Email Link */}
          {linkSent ? (
            <div className="p-4 bg-brand-50 border border-brand-200 rounded-2xl text-brand-950 space-y-2">
              <div className="flex items-center gap-2 font-bold text-sm">
                <CheckCircle2 className="w-5 h-5 text-brand-700 shrink-0" />
                <span>קישור התחברות נשלח בהצלחה!</span>
              </div>
              <p className="text-xs text-brand-900/80 leading-relaxed">
                שלחנו קישור מאובטח לכתובת <strong>{email}</strong>. יש לפתוח את תיבת הדוא״ל וללחוץ על הקישור לכניסה ישירה.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSendEmailLink} className="space-y-4">
              <Input
                label="כתובת דוא״ל רשומה"
                type="email"
                placeholder="name@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                icon={<Mail className="w-4 h-4" />}
                helperText="הזינו את המייל הרשום אצל ועד הבית"
              />

              <Button
                type="submit"
                variant="primary"
                isLoading={isSendingLink}
                className="w-full min-h-[46px]"
              >
                שליחת קישור כניסה לדוא״ל
              </Button>
            </form>
          )}
        </div>

        {/* Security & Access Notice */}
        <div className="pt-5 border-t border-sand-100 flex items-start gap-2.5 text-sand-500 text-xs">
          <Shield className="w-4 h-4 text-brand-700 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            המערכת מאובטחת. גישה מורשית לדיירי הבניין ולמנהל הוועד על בסיס כתובות דוא״ל שאושרו מראש.
          </p>
        </div>
      </div>
    </div>
  );
};
