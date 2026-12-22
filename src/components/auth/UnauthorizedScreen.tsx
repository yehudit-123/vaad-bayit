import React from 'react';
import { ShieldX, LogOut, PhoneCall } from 'lucide-react';
import { Button } from '../common/Button';
import { useAuth } from '../../context/AuthContext';

export const UnauthorizedScreen: React.FC = () => {
  const { currentUser, signOut } = useAuth();

  return (
    <div className="min-h-screen bg-sand-50 flex flex-col justify-center items-center p-4" dir="rtl">
      <div className="max-w-md w-full bg-white rounded-3xl shadow-xl border border-sand-200 p-8 text-center space-y-6">
        <div className="w-20 h-20 bg-warning-100 text-warning-800 rounded-3xl flex items-center justify-center mx-auto shadow-inner">
          <ShieldX className="w-10 h-10" />
        </div>

        <div className="space-y-2">
          <h2 className="text-2xl font-bold text-sand-900">
            אינך רשום במערכת
          </h2>
          <p className="text-sand-600 text-base leading-relaxed">
            כתובת הדוא״ל{' '}
            <span className="font-semibold text-sand-900 dir-ltr inline-block">
              {currentUser?.email}
            </span>{' '}
            אינה מוגדרת כמשתמש מורשה בבניין.
          </p>
        </div>

        <div className="p-4 bg-sand-50 border border-sand-200 rounded-2xl text-sm text-sand-700 text-right space-y-2">
          <div className="flex items-center gap-2 font-bold text-sand-900">
            <PhoneCall className="w-4 h-4 text-brand-700" />
            <span>כיצד לקבל גישה?</span>
          </div>
          <p>
            אנא פנה לניהול ועד הבית בבקשה להוסיף את כתובת הדוא״ל שלך לרשימת הדיירים המורשים של דירתך.
          </p>
        </div>

        <div className="pt-2">
          <Button
            variant="secondary"
            size="lg"
            onClick={signOut}
            icon={<LogOut className="w-5 h-5" />}
            className="w-full"
          >
            התנתקות וניסיון עם חשבון אחר
          </Button>
        </div>
      </div>
    </div>
  );
};
