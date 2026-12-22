import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Home,
  CreditCard,
  Wrench,
  Bell,
  User,
  FileText,
  Eye,
  LogOut,
  Sparkles,
  AlertTriangle
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { OwnerHomeScreen } from '../owner/OwnerHomeScreen';
import { OwnerDebtDocument } from '../owner/OwnerDebtDocument';
import { OwnerHowToPay } from '../owner/OwnerHowToPay';
import { OwnerRecentPayments } from '../owner/OwnerRecentPayments';
import { bankDetailsFrom } from '../../domain/bankDetails';
import { OwnerPaymentsScreen } from '../owner/OwnerPaymentsScreen';
import { OwnerServiceCallsScreen } from '../owner/OwnerServiceCallsScreen';
import { OwnerAnnouncementsScreen } from '../owner/OwnerAnnouncementsScreen';
import { OwnerProfileScreen } from '../owner/OwnerProfileScreen';
import { OwnerTransparencyScreen } from '../owner/OwnerTransparencyScreen';
import {
  OwnerAccount,
  Apartment,
  AllocationResult,
  LedgerEntry,
  RateRecord,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord,
  Announcement,
  ServiceCall,
  BuildingDocument,
  TransparencyReportSummary
} from '../../types';
import { authApiFetch } from '../../utils/apiClient';
import { fetchSecondaryMetadata } from '../../utils/adminDataCache';
import { getDualDateDisplay } from '../../utils/date';
import { LoadingSkeleton } from '../common/LoadingSkeleton';
import { ErrorState } from '../common/ErrorState';
import { fetchCardPaymentOptions, OwnerCardPaymentScreen, OwnerPaymentResultScreen } from '../owner/OwnerCardPayment';
import { plainHebrewError } from '../../utils/errorMessages';
import { BrandLogo } from '../common/BrandLogo';
import { BuildingNameText } from '../common/BuildingNameText';
import { setBuildingIdentity } from '../../context/buildingIdentityStore';

export type OwnerTab =
  | 'home'
  | 'payments'
  | 'service_calls'
  | 'announcements'
  | 'profile'
  | 'transparency'
  | 'pay'
  | 'pay-result';

export const OwnerLayout: React.FC = () => {
  const {
    currentUser,
    authorizedUserData,
    role,
    currentViewRole,
    setCurrentViewRole,
    previewOwnerAccountId,
    setPreviewOwnerAccountId,
    signOut
  } = useAuth();

  // The card provider returns the payer to /?cardPayment=<intentId> (Stage 10 result page).
  const [cardIntentId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('cardPayment'));
  // The portal data is refreshed once per succeeded intent, never again on a re-render or re-poll.
  const refreshedIntentRef = useRef<string | null>(null);
  const [activeTab, setActiveTab] = useState<OwnerTab>(cardIntentId ? 'pay-result' : 'home');
  const [onlinePaymentEnabled, setOnlinePaymentEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Aggregated data
  const [ownerAccount, setOwnerAccount] = useState<OwnerAccount | null>(null);
  const [apartments, setApartments] = useState<Apartment[]>([]);
  const [rates, setRates] = useState<RateRecord[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntry[]>([]);
  const [occupancyRecords, setOccupancyRecords] = useState<OccupancyHistoryRecord[]>([]);
  const [ownershipRecords, setOwnershipRecords] = useState<OwnershipHistoryRecord[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [serviceCalls, setServiceCalls] = useState<ServiceCall[]>([]);
  const [sharedDocuments, setSharedDocuments] = useState<BuildingDocument[]>([]);
  const [allOwnerAccounts, setAllOwnerAccounts] = useState<OwnerAccount[]>([]);
  const [buildingConfig, setBuildingConfig] = useState<{
    name: string;
    bankName: string;
    bankBranch?: string;
    bankAccountNumber?: string;
    bankAccountName?: string;
    activeRateAgorot: number;
    transparencyEnabled: boolean;
  }>({
    name: '',
    bankName: 'מזרחי-טפחות',
    activeRateAgorot: 14000,
    transparencyEnabled: true
  });
  const [allocation, setAllocation] = useState<AllocationResult | null>(null);
  const [transparencySummary, setTransparencySummary] = useState<TransparencyReportSummary | null>(null);

  const isAdminPreview = role === 'ADMIN' && currentViewRole === 'OWNER';
  const effectiveOwnerAccountId = isAdminPreview
    ? previewOwnerAccountId || allOwnerAccounts[0]?.id || authorizedUserData?.ownerAccountId
    : authorizedUserData?.ownerAccountId;

  const dates = getDualDateDisplay();

  useEffect(() => {
    if (!cardIntentId) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('cardPayment');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }, [cardIntentId]);

  // The Pay button stays disabled unless the server says online payment is active.
  useEffect(() => {
    fetchCardPaymentOptions(isAdminPreview ? effectiveOwnerAccountId || undefined : undefined)
      .then((o) => setOnlinePaymentEnabled(Boolean(o.enabled)))
      .catch(() => setOnlinePaymentEnabled(false));
  }, [effectiveOwnerAccountId, isAdminPreview]);

  // Load all owner accounts for admin selector
  useEffect(() => {
    if (isAdminPreview) {
      // Real owner accounts (admin-only), read once per session (src/utils/adminDataCache.ts).
      fetchSecondaryMetadata()
        .then((res) => {
          if (res && res.owners) {
            setAllOwnerAccounts(res.owners);
          }
        })
        .catch(() => {});
    }
  }, [isAdminPreview]);

  // Load owner portal data
  // Only the latest request may update the screen: when the admin preview's owner changes while an
  // earlier request is still running, the earlier (other owner's) answer is discarded.
  const portalRequestRef = useRef(0);
  const fetchPortalData = useCallback(async () => {
    const requestId = ++portalRequestRef.current;
    const isLatest = () => requestId === portalRequestRef.current;
    setLoading(true);
    setError(null);

    try {
      const q = new URLSearchParams();
      if (effectiveOwnerAccountId) q.set('ownerAccountId', effectiveOwnerAccountId);
      if (currentUser?.email) q.set('email', currentUser.email);

      const res = await authApiFetch<{
        success: boolean;
        ownerAccount: OwnerAccount;
        apartments: Apartment[];
        rates: RateRecord[];
        ledgerEntries: LedgerEntry[];
        occupancyRecords: OccupancyHistoryRecord[];
        ownershipRecords: OwnershipHistoryRecord[];
        announcements: Announcement[];
        serviceCalls: ServiceCall[];
        sharedDocuments?: BuildingDocument[];
        allocation: AllocationResult;
        transparencySummary?: TransparencyReportSummary | null;
        buildingConfig: {
          name: string;
          bankName: string;
          bankBranch?: string;
          bankAccountNumber?: string;
          bankAccountName?: string;
          activeRateAgorot: number;
          transparencyEnabled: boolean;
        };
      }>(`/api/owner/portal-data?${q.toString()}`);

      if (!isLatest()) return;
      if (res && res.ownerAccount) {
        setOwnerAccount(res.ownerAccount);
        setApartments(res.apartments || []);
        setRates(res.rates || []);
        setLedgerEntries(res.ledgerEntries || []);
        setOccupancyRecords(res.occupancyRecords || []);
        setOwnershipRecords(res.ownershipRecords || []);
        setAnnouncements(res.announcements || []);
        setServiceCalls(res.serviceCalls || []);
        setSharedDocuments(res.sharedDocuments || []);
        setAllocation(res.allocation || null);
        setTransparencySummary(res.transparencySummary || null);
        if (res.buildingConfig) {
          setBuildingConfig(res.buildingConfig);
          setBuildingIdentity(res.buildingConfig);
        }
      }
    } catch (err: any) {
      if (!isLatest()) return;
      console.error('Error loading owner portal data:', err);
      setError(plainHebrewError(err, 'שגיאה בטעינת נתוני פורטל דיירים'));
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [effectiveOwnerAccountId, currentUser?.email]);

  useEffect(() => {
    fetchPortalData();
  }, [fetchPortalData]);

  useEffect(() => {
    const onRefreshed = () => {
      fetchPortalData();
    };
    window.addEventListener('app:data-refreshed', onRefreshed);
    return () => window.removeEventListener('app:data-refreshed', onRefreshed);
  }, [fetchPortalData]);

  // The full-page skeleton is for the first load only. Later refreshes (after a card payment,
  // a profile save, a new service call) keep the current screen mounted: swapping it for the
  // skeleton would unmount the payment result page and start its polling (and refresh) again.
  if (loading && !ownerAccount) {
    return (
      <div className="py-8 max-w-4xl mx-auto space-y-6" dir="rtl">
        <LoadingSkeleton type="hero" />
        <LoadingSkeleton type="tiles" />
        <LoadingSkeleton type="table" />
      </div>
    );
  }

  if (error && !ownerAccount) {
    return (
      <div className="py-12 max-w-lg mx-auto" dir="rtl">
        <ErrorState
          title="שגיאה בטעינת נתוני הדייר"
          message={error}
          onRetry={fetchPortalData}
        />
      </div>
    );
  }

  if (!ownerAccount) {
    return (
      <div className="py-12 text-center text-sand-500 max-w-md mx-auto" dir="rtl">
        לא נמצא חשבון בעל דירה משויך. פנה לניהול הוועד.
      </div>
    );
  }

  // Navigation Items
  const navTabs = [
    { id: 'home', label: 'בית', icon: Home },
    { id: 'payments', label: 'תשלומים', icon: CreditCard },
    { id: 'service_calls', label: 'קריאות שירות', icon: Wrench, badge: serviceCalls.filter((c) => c.status !== 'DONE').length },
    { id: 'announcements', label: 'הודעות', icon: Bell, badge: announcements.filter((a) => a.pinned).length },
    { id: 'profile', label: 'פרופיל', icon: User },
    ...(buildingConfig.transparencyEnabled ? [{ id: 'transparency', label: 'שקיפות', icon: FileText }] : [])
  ] as const;

  return (
    <div className="min-h-screen flex flex-col font-sans" dir="rtl">
      {/* 1. Admin Preview Mode Bar */}
      {isAdminPreview && (
        <div className="p-3 bg-accent-50 border-b border-accent-300 text-accent-950 flex flex-wrap items-center justify-between gap-3 sticky top-0 z-40 shadow-xs">
          <div className="flex items-center gap-2">
            <Eye className="w-5 h-5 text-accent-700 shrink-0" />
            <div>
              <span className="font-extrabold text-xs sm:text-sm block">תצוגה מקדימה לקריאה בלבד (מצב מנהל)</span>
              <span className="text-[12px] text-accent-800">
                צפייה בפורטל הדייר כפי שהוא מוצג לדייר הנבחר
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs font-bold text-accent-950 whitespace-nowrap">צפה בחשבון:</label>
            <select
              aria-label="צפה בחשבון"
              value={effectiveOwnerAccountId || ''}
              onChange={(e) => setPreviewOwnerAccountId(e.target.value)}
              className="desk:min-h-[36px] px-3 rounded-xl border border-accent-300 bg-white text-xs font-bold text-sand-800 focus:outline-none focus:ring-2 focus:ring-accent-500 cursor-pointer"
            >
              {allOwnerAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.apartmentIds?.length || 0} דירות)
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setCurrentViewRole('ADMIN')}
              className="px-3 py-1.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white font-bold text-xs shadow-xs cursor-pointer flex items-center gap-1.5 transition-all"
            >
              <span>חזרה לניהול ועד</span>
            </button>
          </div>
        </div>
      )}

      {/* 2. Top Navigation Bar (Desktop & Tablet) */}
      <header className="bg-white border-b border-sand-200 sticky top-0 z-30 shadow-xs">
        {/* Phone: one row (the menu is the bottom bar). From 768px the menu tabs get their own row
            under the title and the account controls, so nothing is squeezed or pushed off the screen. */}
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex items-center justify-between h-18 md:h-auto md:min-h-18 md:flex-wrap md:gap-x-4 md:gap-y-2 md:py-2">
          {/* Building Title & Dual Date */}
          <div className="flex items-center gap-3">
            <BrandLogo size={44} className="drop-shadow-sm" />
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-black text-sand-900 tracking-tight md:whitespace-nowrap">
                  <BuildingNameText />
                </span>
                <span className="text-[12px] bg-brand-50 text-brand-800 font-bold px-2 py-0.5 rounded-full border border-brand-200 md:whitespace-nowrap">
                  פורטל דיירים
                </span>
              </div>
              <div className="text-xs text-sand-500 font-medium flex items-center gap-1.5 mt-0.5 md:whitespace-nowrap">
                <span>{dates.gregorian}</span>
                <span className="text-sand-300">•</span>
                <span className="text-brand-900 font-bold">{dates.hebrew}</span>
              </div>
            </div>
          </div>

          {/* Desktop Navigation Tabs */}
          <nav className="hidden md:flex md:order-last md:w-full md:justify-center items-center gap-1 bg-sand-100 p-1.5 rounded-2xl border border-sand-200">
            {navTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as OwnerTab)}
                  className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-all cursor-pointer relative ${
                    isActive
                      ? 'bg-brand-700 text-white shadow-xs'
                      : 'text-sand-600 hover:text-sand-900 hover:bg-white/60'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{tab.label}</span>
                  {'badge' in tab && tab.badge ? (
                    <span
                      className={`text-[12px] font-black px-1.5 py-0.2 rounded-full ${
                        isActive ? 'bg-white text-brand-900' : 'bg-brand-700 text-white'
                      }`}
                    >
                      {tab.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          {/* User Controls */}
          <div className="flex items-center gap-2">
            <span className="hidden lg:inline max-w-[16rem] truncate text-xs font-semibold text-sand-700 bg-sand-100 px-3 py-1.5 rounded-xl border border-sand-200" title={ownerAccount.name}>
              {ownerAccount.name}
            </span>
            {!isAdminPreview && (
              <button
                type="button"
                onClick={() => void signOut()}
                data-testid="owner-logout"
                className="min-h-[44px] px-3 rounded-xl border border-sand-300 bg-white text-sm font-bold text-sand-700 hover:text-danger-800 hover:border-danger-300 hover:bg-danger-50 cursor-pointer flex items-center gap-1.5"
              >
                <LogOut className="w-4 h-4" />
                <span>התנתקות</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* 3. Main Screen View */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 pb-24 md:pb-12">
        {activeTab === 'home' && (
          <OwnerHomeScreen
            ownerAccount={ownerAccount}
            apartments={apartments}
            allocation={allocation}
            latestAnnouncement={announcements[0] || null}
            transparencyEnabled={buildingConfig.transparencyEnabled}
            onNavigateTab={(tab) => setActiveTab(tab)}
            onlinePaymentEnabled={onlinePaymentEnabled}
            onPay={() => setActiveTab('pay')}
            rates={rates}
            occupancyRecords={occupancyRecords}
            howToPay={<OwnerHowToPay bank={bankDetailsFrom(buildingConfig)} onlinePaymentEnabled={onlinePaymentEnabled} apartments={apartments} className="" />}
            recentPayments={<OwnerRecentPayments ledgerEntries={ledgerEntries} onShowAll={() => setActiveTab('payments')} />}
            /* Owners issue their own debt-status document; the admin preview is read-only. */
            debtDocument={isAdminPreview ? undefined : <OwnerDebtDocument apartments={apartments} />}
          />
        )}

        {activeTab === 'pay' && (
          <OwnerCardPaymentScreen ownerAccountId={isAdminPreview ? effectiveOwnerAccountId || undefined : undefined} onBack={() => setActiveTab('home')} />
        )}

        {activeTab === 'pay-result' && cardIntentId && (
          <OwnerPaymentResultScreen
            intentId={cardIntentId}
            onDone={() => setActiveTab('home')}
            onSucceeded={() => {
              if (refreshedIntentRef.current === cardIntentId) return;
              refreshedIntentRef.current = cardIntentId;
              void fetchPortalData();
            }}
          />
        )}

        {activeTab === 'payments' && (
          <OwnerHowToPay
            bank={bankDetailsFrom(buildingConfig)}
            onlinePaymentEnabled={onlinePaymentEnabled}
            apartments={apartments}
          />
        )}
        {activeTab === 'payments' && (
          <OwnerPaymentsScreen
            ownerAccount={ownerAccount}
            apartments={apartments}
            allocation={allocation}
            ledgerEntries={ledgerEntries}
            rates={rates}
            occupancyRecords={occupancyRecords}
            ownershipRecords={ownershipRecords}
            specialCharges={[]}
          />
        )}

        {activeTab === 'service_calls' && (
          <OwnerServiceCallsScreen
            serviceCalls={serviceCalls}
            ownerAccount={ownerAccount}
            currentUserEmail={currentUser?.email || ''}
            currentUserName={ownerAccount.name}
            defaultEntrance={apartments[0]?.entrance || 'א'}
            onRefreshCalls={fetchPortalData}
          />
        )}

        {activeTab === 'announcements' && (
          <OwnerAnnouncementsScreen announcements={announcements} />
        )}

        {activeTab === 'profile' && (
          <OwnerProfileScreen
            ownerAccount={ownerAccount}
            isAdminPreview={isAdminPreview}
            onRefreshData={fetchPortalData}
          />
        )}

        {activeTab === 'transparency' && (
          <OwnerTransparencyScreen
            ownerAccount={ownerAccount}
            apartments={apartments}
            ledgerEntries={ledgerEntries}
            transparencyEnabled={buildingConfig.transparencyEnabled}
            transparencySummary={transparencySummary}
            sharedDocuments={sharedDocuments}
          />
        )}
      </main>

      {/* 4. Mobile Bottom Tab Bar (Elderly Friendly / Large Touch Targets) */}
      <nav
        aria-label="סרגל ניווט תחתון"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-sand-200 shadow-xl"
        dir="rtl"
      >
        <div className="grid grid-cols-5 h-16 max-w-md mx-auto">
          {navTabs.slice(0, 5).map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as OwnerTab)}
                className={`flex flex-col items-center justify-center gap-1 transition-all relative cursor-pointer ${
                  isActive ? 'text-brand-700 font-black' : 'text-sand-500 hover:text-sand-800 font-semibold'
                }`}
              >
                <div className="relative">
                  <Icon className={`w-5 h-5 ${isActive ? 'stroke-[2.5]' : 'stroke-[1.8]'}`} />
                  {'badge' in tab && tab.badge ? (
                    <span className="absolute -top-1 -right-2 w-3.5 h-3.5 rounded-full bg-brand-700 text-white text-[12px] font-bold flex items-center justify-center">
                      {tab.badge}
                    </span>
                  ) : null}
                </div>
                <span className="text-[12px] tracking-tight">{tab.label}</span>
                {isActive && (
                  <span className="absolute top-0 left-4 right-4 h-0.5 bg-brand-700 rounded-full" />
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
