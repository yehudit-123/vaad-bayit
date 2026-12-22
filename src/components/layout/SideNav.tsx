import React from 'react';
import {
  LayoutDashboard,
  CalendarDays,
  Receipt,
  Landmark,
  Users,
  Building2,
  Wrench,
  Send,
  BellRing,
  History,
  FileSpreadsheet,
  FileText,
  SlidersHorizontal,
  CreditCard,
  FileUp,
  ShieldCheck,
  ClipboardList,
  Database,
  LogOut,
  X,
  ChevronDown
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { BrandLogo } from '../common/BrandLogo';
import { BuildingNameText } from '../common/BuildingNameText';

export type NavigationTab =
  | 'dashboard'
  | 'calendar-payments'
  | 'expenses'
  | 'bank-import'
  | 'owners'
  | 'building-structure'
  | 'service-calls'
  | 'send-messages'
  | 'auto-alerts'
  | 'dispatch-log'
  | 'reports'
  | 'documents-receipts'
  | 'rates-settings'
  | 'payment-settings'
  | 'excel-import'
  | 'system-status'
  | 'audit-log'
  | 'seed-runner';

export interface SideNavBadges {
  bankImportPending?: number;
  newServiceCalls?: number;
  missingRecurringAlerts?: number;
}

export interface SideNavProps {
  currentTab: NavigationTab;
  onSelectTab: (tab: NavigationTab) => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  navBadges?: SideNavBadges;
}

interface NavItem {
  id: NavigationTab;
  label: string;
  icon: React.ReactNode;
  badge?: string;
  badgeColor?: 'sand' | 'accent' | 'brand';
  devOnly?: boolean;
}

interface NavGroup {
  groupTitle?: string;
  items: NavItem[];
}

export const SideNav: React.FC<SideNavProps> = ({
  currentTab,
  onSelectTab,
  isOpenMobile,
  onCloseMobile,
  navBadges
}) => {
  const { currentUser, adminProfile, signOut } = useAuth();
  const isDev = Boolean(import.meta.env.DEV);

  const bankPending = navBadges?.bankImportPending || 0;
  const newCalls = navBadges?.newServiceCalls || 0;
  const missingRecurring = navBadges?.missingRecurringAlerts || 0;

  const navGroups: NavGroup[] = [
    {
      items: [
        {
          id: 'dashboard',
          label: 'לוח בקרה',
          icon: <LayoutDashboard className="w-5 h-5" />
        }
      ]
    },
    {
      groupTitle: 'כספים',
      items: [
        {
          id: 'calendar-payments',
          label: 'לוח שנה ותשלומים',
          icon: <CalendarDays className="w-5 h-5" />
        },
        {
          id: 'expenses',
          label: 'הוצאות ותקציב',
          icon: <Receipt className="w-5 h-5" />,
          badge: missingRecurring > 0 ? `${missingRecurring} חסרות` : undefined,
          badgeColor: missingRecurring > 0 ? 'accent' : 'sand'
        },
        {
          id: 'bank-import',
          label: 'ייבוא מהבנק',
          icon: <Landmark className="w-5 h-5" />,
          badge: bankPending > 0 ? `${bankPending} שורות` : undefined,
          badgeColor: bankPending > 0 ? 'accent' : 'sand'
        }
      ]
    },
    {
      groupTitle: 'הבניין',
      items: [
        {
          id: 'owners',
          label: 'בעלי דירות',
          icon: <Users className="w-5 h-5" />
        },
        {
          id: 'building-structure',
          label: 'מבנה ואכלוס',
          icon: <Building2 className="w-5 h-5" />
        },
        {
          id: 'service-calls',
          label: 'קריאות שירות',
          icon: <Wrench className="w-5 h-5" />,
          badge: newCalls > 0 ? `${newCalls} חדשות` : undefined,
          badgeColor: newCalls > 0 ? 'accent' : 'sand'
        }
      ]
    },
    {
      groupTitle: 'תקשורת',
      items: [
        {
          id: 'send-messages',
          label: 'שליחת הודעות',
          icon: <Send className="w-5 h-5" />
        },
        {
          id: 'auto-alerts',
          label: 'התראות אוטומטיות',
          icon: <BellRing className="w-5 h-5" />
        },
        {
          id: 'dispatch-log',
          label: 'יומן שליחה',
          icon: <History className="w-5 h-5" />
        }
      ]
    },
    {
      groupTitle: 'דוחות ומסמכים',
      items: [
        {
          id: 'reports',
          label: 'דוחות',
          icon: <FileSpreadsheet className="w-5 h-5" />
        },
        {
          id: 'documents-receipts',
          label: 'מסמכים וקבלות',
          icon: <FileText className="w-5 h-5" />
        }
      ]
    },
    {
      groupTitle: 'הגדרות',
      items: [
        {
          id: 'rates-settings',
          label: 'תעריפים',
          icon: <SlidersHorizontal className="w-5 h-5" />
        },
        {
          id: 'payment-settings',
          label: 'תשלום מקוון',
          icon: <CreditCard className="w-5 h-5" />
        },
        {
          id: 'excel-import',
          label: 'ייבוא והקמה מאקסל',
          icon: <FileUp className="w-5 h-5" />
        },
        {
          id: 'system-status',
          label: 'אבטחה וסטטוס מערכת',
          icon: <ShieldCheck className="w-5 h-5" />
        },
        {
          id: 'audit-log',
          label: 'יומן פעולות',
          icon: <ClipboardList className="w-5 h-5" />
        },
        {
          id: 'seed-runner',
          label: 'אתחול ודמו',
          icon: <Database className="w-5 h-5" />,
          devOnly: true,
          badge: 'DEV',
          badgeColor: 'accent'
        }
      ]
    }
  ];

  const handleSelect = (tab: NavigationTab) => {
    onSelectTab(tab);
    onCloseMobile();
  };

  const navContent = (
    <div className="flex flex-col h-full bg-brand-950 text-sand-100 select-none">
      {/* Top Header / Building Logo */}
      <div className="p-5 border-b border-brand-900/80 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <BrandLogo size={44} className="ring-1 ring-white/25 rounded-[11px]" />
          <div>
            <h1 className="font-heading font-extrabold text-base tracking-tight text-white leading-tight">
              ועד הבית
            </h1>
            <p className="text-xs text-brand-300 font-medium">
              <BuildingNameText /> • כניסות א׳, ב׳, ג׳
            </p>
          </div>
        </div>

        {/* Mobile close button */}
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="סגירת התפריט"
          className="lg:hidden p-1.5 rounded-lg text-brand-300 hover:text-white hover:bg-brand-900 cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation Groups List */}
      <nav className="flex-1 overflow-y-auto px-3.5 py-4 space-y-6 scrollbar-thin scrollbar-thumb-brand-900">
        {navGroups.map((group, gIdx) => {
          const visibleItems = group.items.filter((item) => !item.devOnly || isDev);
          if (visibleItems.length === 0) return null;

          return (
            <div key={gIdx} className="space-y-1">
              {group.groupTitle && (
                <p className="px-3 text-[12px] font-bold text-brand-400 uppercase tracking-wider mb-2">
                  {group.groupTitle}
                </p>
              )}
              {visibleItems.map((item) => {
                const isActive = currentTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelect(item.id)}
                    className={`
                      w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl text-right font-medium text-sm transition-all duration-150 cursor-pointer
                      ${
                        isActive
                          ? 'bg-brand-700 text-white shadow-soft font-bold'
                          : 'text-brand-100/80 hover:bg-brand-900/60 hover:text-white'
                      }
                    `}
                  >
                    <div className="flex items-center gap-3">
                      <span className={`shrink-0 ${isActive ? 'text-white' : 'text-brand-400'}`}>
                        {item.icon}
                      </span>
                      <span>{item.label}</span>
                    </div>

                    {item.badge && (
                      <span
                        className={`text-[12px] font-bold px-2 py-0.5 rounded-full ${
                          item.badgeColor === 'accent'
                            ? 'bg-accent-500/20 text-accent-300 border border-accent-500/30'
                            : 'bg-brand-900 text-brand-300'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>

      {/* Bottom Profile & Sign out */}
      <div className="p-4 border-t border-brand-900/80 bg-brand-950/90 space-y-3">
        <div className="flex items-center gap-3 px-2">
          <div className="w-10 h-10 motif-arched-avatar bg-brand-800 text-brand-100 flex items-center justify-center font-heading font-bold text-base shrink-0">
            {adminProfile?.fullName ? adminProfile.fullName[0] : 'ג'}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-white truncate">
              {adminProfile?.fullName || 'ניהול ועד הבית'}
            </p>
            <p className="text-xs text-brand-300 truncate">
              {currentUser?.email}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => signOut()}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-full text-xs font-semibold text-brand-200 hover:text-white hover:bg-brand-900/80 transition cursor-pointer"
        >
          <LogOut className="w-4 h-4 text-brand-400" />
          <span>התנתקות מהמערכת</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop fixed sidebar (right side in RTL) */}
      <aside className="hidden lg:block fixed inset-y-0 right-0 w-64 xl:w-72 z-30 shadow-card">
        {navContent}
      </aside>

      {/* Mobile drawer backdrop and slide-over */}
      {isOpenMobile && (
        <div className="lg:hidden fixed inset-0 z-50 flex" dir="rtl">
          <div
            className="fixed inset-0 bg-brand-900/60 backdrop-blur-xs transition-opacity"
            onClick={onCloseMobile}
          />
          <div className="relative w-72 max-w-[85vw] h-full shadow-2xl z-10">
            {navContent}
          </div>
        </div>
      )}
    </>
  );
};
