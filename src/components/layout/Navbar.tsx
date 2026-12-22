import React, { useState, useEffect } from 'react';
import { LogOut, Download, Eye, ShieldCheck, User, Sparkles } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { getDualDateDisplay } from '../../utils/date';
import { StatusBadge } from '../common/StatusBadge';
import { Button } from '../common/Button';
import { BrandLogo } from '../common/BrandLogo';

export const Navbar: React.FC = () => {
  const { currentUser, role, currentViewRole, setCurrentViewRole, signOut } = useAuth();
  const [dates, setDates] = useState(getDualDateDisplay());
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      setDates(getDualDateDisplay());
    }, 60000);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    return () => {
      clearInterval(timer);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, []);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setDeferredPrompt(null);
    }
  };

  return (
    <header className="bg-white border-b border-sand-200 sticky top-0 z-30 shadow-xs" dir="rtl">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-20">
          {/* Logo & Building Title */}
          <div className="flex items-center gap-3">
            <BrandLogo size={48} className="drop-shadow-sm" />
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xl font-extrabold text-sand-900 tracking-tight">
                  ועד הבית
                </span>
                <span className="text-xs bg-brand-50 text-brand-700 font-semibold px-2 py-0.5 rounded-md border border-brand-200">
                  3 כניסות (21 דירות, 25 יח׳)
                </span>
              </div>
              {/* Dual Gregorian and Hebrew Date */}
              <div className="flex items-center gap-2 text-xs text-sand-500 font-medium mt-0.5">
                <span>{dates.gregorian}</span>
                <span className="text-sand-300">•</span>
                <span className="text-brand-900 font-semibold">{dates.hebrew}</span>
              </div>
            </div>
          </div>

          {/* User Controls & Info */}
          <div className="flex items-center gap-3">
            {deferredPrompt && (
              <Button
                variant="outline"
                size="md"
                onClick={handleInstallClick}
                icon={<Download className="w-4 h-4 text-brand-700" />}
                className="hidden sm:inline-flex text-xs py-2"
              >
                התקן אפליקציה
              </Button>
            )}

            {/* Requirement 9: Owner-view switcher visible strictly to ADMIN */}
            {role === 'ADMIN' && (
              <div className="flex items-center bg-sand-100 p-1 rounded-xl border border-sand-200 text-xs">
                <button
                  type="button"
                  onClick={() => setCurrentViewRole('ADMIN')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer ${
                    currentViewRole === 'ADMIN'
                      ? 'bg-brand-700 text-white shadow-xs'
                      : 'text-sand-600 hover:text-sand-900'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>ניהול ועד</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentViewRole('OWNER')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer ${
                    currentViewRole === 'OWNER'
                      ? 'bg-brand-700 text-white shadow-xs'
                      : 'text-sand-600 hover:text-sand-900'
                  }`}
                  title="תצוגה מקדימה לקריאה בלבד של פורטל הדיירים"
                >
                  <Eye className="w-4 h-4" />
                  <span>תצוגת דייר (תצוגה מקדימה)</span>
                </button>
              </div>
            )}

            {/* Status Badge */}
            <StatusBadge status={role || 'OWNER'} size="md" />

            {/* User Email & Sign Out */}
            <div className="flex items-center gap-2">
              <span className="hidden lg:inline text-xs font-medium text-sand-500 max-w-[150px] truncate">
                {currentUser?.email}
              </span>
              <Button
                variant="ghost"
                size="md"
                onClick={signOut}
                title="התנתקות מהמערכת"
                icon={<LogOut className="w-5 h-5 text-sand-500 hover:text-danger-600" />}
                className="p-2 text-sand-600 hover:text-danger-700 hover:bg-danger-50 cursor-pointer"
              >
                <span className="hidden sm:inline">יציאה</span>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
};
