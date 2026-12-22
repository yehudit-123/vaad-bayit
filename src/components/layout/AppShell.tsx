import React, { useState } from 'react';
import { SideNav, NavigationTab, SideNavBadges } from './SideNav';
import { PageHeader } from './PageHeader';
import { BuildingNameText } from '../common/BuildingNameText';

export interface AppShellProps {
  currentTab: NavigationTab;
  onSelectTab: (tab: NavigationTab) => void;
  onOpenPaymentDialog: () => void;
  searchQuery?: string;
  onSearchChange?: (val: string) => void;
  navBadges?: SideNavBadges;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  currentTab,
  onSelectTab,
  onOpenPaymentDialog,
  searchQuery,
  onSearchChange,
  navBadges,
  children
}) => {
  const [isOpenMobile, setIsOpenMobile] = useState(false);

  return (
    <div className="min-h-screen bg-sand-50 flex" dir="rtl">
      {/* Fixed Right Side Navigation (Desktop + Mobile drawer) */}
      <SideNav
        currentTab={currentTab}
        onSelectTab={onSelectTab}
        isOpenMobile={isOpenMobile}
        onCloseMobile={() => setIsOpenMobile(false)}
        navBadges={navBadges}
      />

      {/* Main Content Area (offset right margin by sidebar width on lg screens) */}
      <div className="flex-1 lg:mr-64 xl:mr-72 min-w-0 flex flex-col min-h-screen">
        <PageHeader
          onOpenMobileNav={() => setIsOpenMobile(true)}
          onOpenPaymentDialog={onOpenPaymentDialog}
          searchQuery={searchQuery}
          onSearchChange={onSearchChange}
        />

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-8">
          {children}
        </main>

        <footer className="bg-white border-t border-sand-200/80 py-6 px-6 text-center text-xs text-sand-500 font-medium">
          <BuildingNameText committee /> • מערכת ניהול תקציב והקצאות
        </footer>
      </div>
    </div>
  );
};
