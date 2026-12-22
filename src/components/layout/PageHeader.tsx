import React, { useState, useEffect } from 'react';
import {
  Menu,
  Search,
  PlusCircle,
  Eye,
  ShieldCheck,
  LogOut,
  Calendar,
  Sparkles
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { getDualDateDisplay } from '../../utils/date';
import { Button } from '../common/Button';

export interface PageHeaderProps {
  onOpenMobileNav: () => void;
  onOpenPaymentDialog: () => void;
  searchQuery?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  onOpenMobileNav,
  onOpenPaymentDialog,
  searchQuery = '',
  onSearchChange,
  searchPlaceholder = 'חיפוש מהיר של דירה, דייר או תשלום...'
}) => {
  const {
    currentUser,
    role,
    currentViewRole,
    setCurrentViewRole,
    signOut,
    adminProfile
  } = useAuth();

  const [dates, setDates] = useState(getDualDateDisplay());

  useEffect(() => {
    const timer = setInterval(() => {
      setDates(getDualDateDisplay());
    }, 60000);
    return () => clearInterval(timer);
  }, []);

  // Time-based warm greeting in Hebrew
  const greeting = (() => {
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 12) return 'בוקר טוב';
    if (hour >= 12 && hour < 17) return 'צהריים טובים';
    if (hour >= 17 && hour < 21) return 'ערב טוב';
    return 'לילה טוב';
  })();

  const fullName = adminProfile?.fullName?.trim();
  // Greeting by first name; the generic committee profile is greeted as "ניהול הוועד".
  const adminName = !fullName || fullName.startsWith('ניהול') ? 'ניהול הוועד' : fullName.split(' ')[0];

  return (
    <header className="bg-white border-b border-sand-200/90 sticky top-0 z-20 shadow-xs px-4 sm:px-6 lg:px-8 py-3.5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        {/* Right side (RTL): Mobile Hamburger + Greeting & Dual Date */}
        <div className="flex items-center justify-between md:justify-start gap-4">
          <button
            type="button"
            onClick={onOpenMobileNav}
            className="lg:hidden p-2 rounded-full bg-sand-100 text-brand-900 hover:bg-sand-200 cursor-pointer"
            aria-label="פתח תפריט"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-heading text-lg sm:text-xl font-extrabold text-sand-900 tracking-tight">
                {greeting}, {adminName}
              </h2>
            </div>
            {/* Dual Gregorian and Hebrew Date */}
            <div className="flex items-center gap-2 text-xs text-sand-500 font-medium mt-0.5">
              <Calendar className="w-3.5 h-3.5 text-brand-700 shrink-0" />
              <span>{dates.gregorian}</span>
              <span className="text-sand-300">•</span>
              <span className="text-brand-900 font-bold">{dates.hebrew}</span>
            </div>
          </div>
        </div>

        {/* Center / Left side (RTL): Search box + Actions */}
        <div className="flex flex-wrap items-center gap-3 justify-end">
          {/* Search bar */}
          {onSearchChange && (
            <div className="relative flex-1 sm:w-64 max-w-xs">
              <Search className="w-4 h-4 text-sand-500 absolute right-3.5 top-3" />
              <input
                type="text"
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder || 'חיפוש'}
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                className="w-full pr-9 pl-3.5 py-2 bg-sand-50 border border-sand-300 rounded-full text-xs sm:text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-700 transition"
              />
            </div>
          )}

          {/* Owner-preview switcher (Admin only) moved into page header */}
          {role === 'ADMIN' && (
            <div className="flex items-center bg-sand-100 p-1 rounded-full border border-sand-200 text-xs">
              <button
                type="button"
                onClick={() => setCurrentViewRole('ADMIN')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full font-bold transition-all cursor-pointer ${
                  currentViewRole === 'ADMIN'
                    ? 'bg-brand-700 text-white shadow-xs'
                    : 'text-sand-600 hover:text-sand-900'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">ניהול ועד</span>
              </button>
              <button
                type="button"
                onClick={() => setCurrentViewRole('OWNER')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full font-bold transition-all cursor-pointer ${
                  currentViewRole === 'OWNER'
                    ? 'bg-brand-700 text-white shadow-xs'
                    : 'text-sand-600 hover:text-sand-900'
                }`}
                title="תצוגה מקדימה לקריאה בלבד של פורטל הדיירים"
              >
                <Eye className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">תצוגת דייר</span>
              </button>
            </div>
          )}

          {/* Primary CTA: "רישום תשלום" (opens PaymentDialog) */}
          <Button
            variant="primary"
            size="md"
            onClick={onOpenPaymentDialog}
            icon={<PlusCircle className="w-4 h-4" />}
            className="shadow-soft"
          >
            <span>רישום תשלום</span>
          </Button>
        </div>
      </div>
    </header>
  );
};
