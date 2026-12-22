import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Apartment,
  OwnerAccount,
  OwnerAccountSummary,
  BuildingSummaryDoc,
  RateRecord,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord,
  DashboardLiveSummary
} from '../../types';
import { AppShell } from './AppShell';
import { NavigationTab } from './SideNav';
import { DashboardScreen } from '../admin/DashboardScreen';
import { CalendarPaymentsScreen } from '../admin/CalendarPaymentsScreen';
import { ExpensesBudgetScreen } from '../admin/expenses/ExpensesBudgetScreen';
import { OwnersSection } from '../admin/OwnersSection';
import { BuildingStructureScreen } from '../admin/BuildingStructureScreen';
import { RatesSettingsScreen } from '../admin/RatesSettingsScreen';
import { ComingSoonScreen } from '../admin/ComingSoonScreen';
import { ReportsScreen } from '../admin/reports/ReportsScreen';
import { AdminServiceCallsScreen } from '../admin/AdminServiceCallsScreen';
import { BankImportReviewScreen } from '../admin/bank/BankImportReviewScreen';
import { DataEntryDashboard } from '../admin/dataEntry/DataEntryDashboard';
import { SystemHealthStatus } from '../admin/SystemHealthStatus';
import { AuditLogViewer } from '../admin/AuditLogViewer';
import { DocumentsScreen } from '../admin/documents/DocumentsScreen';
import { SendLogScreen } from '../admin/notifications/SendLogScreen';
import { NotificationRulesScreen } from '../admin/notifications/NotificationRulesScreen';
import { CommunicationsSendScreen } from '../admin/notifications/CommunicationsSendScreen';
import { DemoSeedRunner } from '../admin/DemoSeedRunner';
import { PaymentDialog } from '../common/PaymentDialog';
import { PaymentSettingsScreen } from '../admin/settings/PaymentSettingsScreen';
import { LoadingSkeleton } from '../common/LoadingSkeleton';
import { ErrorState } from '../common/ErrorState';
import { apiFetch } from '../../utils/apiClient';
import { fetchAdminOverview, fetchSecondaryMetadata } from '../../utils/adminDataCache';
import { FileSpreadsheet } from 'lucide-react';
import { PrepaymentWarningBanner } from '../admin/PrepaymentWarningBanner';
import { setBuildingIdentity } from '../../context/buildingIdentityStore';

interface AdminOverviewResponse {
  success: boolean;
  buildingSummary: BuildingSummaryDoc;
  ownerSummaries: OwnerAccountSummary[];
  apartments: Apartment[];
  rates: RateRecord[];
  liveSummary: DashboardLiveSummary;
  occupancyRecords?: OccupancyHistoryRecord[];
  building?: { name: string; address: string; city: string };
}

const SECONDARY_TABS = new Set<NavigationTab>([
  'owners',
  'building-structure',
  'bank-import',
  'expenses',
  'excel-import'
]);

function synthesizeOwnersFromSummaries(summaries: OwnerAccountSummary[]): OwnerAccount[] {
  return summaries.map((s) => ({
    id: s.ownerAccountId,
    name: s.ownerName,
    apartmentIds: s.apartmentIds || [],
    isMultipleApartments: (s.apartmentIds || []).length > 1,
    authorizedUsers: [],
    phones: [],
    phoneType: 'smartphone',
    sharedCreditBalanceAgorot: s.unallocatedCreditAgorot || 0,
    archived: s.archived
  }));
}

export const AdminLayout: React.FC = () => {
  const [currentTab, setCurrentTab] = useState<NavigationTab>('dashboard');
  const [selectedOwnerId, setSelectedOwnerId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // PaymentDialog State
  const [paymentDialogState, setPaymentDialogState] = useState<{
    isOpen: boolean;
    ownerId?: string;
    apartmentId?: string;
    month?: string;
    amount?: number;
  }>({ isOpen: false });

  // Precomputed summaries + lightweight metadata (never loads full ledger!)
  const [buildingSummary, setBuildingSummary] = useState<BuildingSummaryDoc | null>(null);
  const [ownerSummaries, setOwnerSummaries] = useState<OwnerAccountSummary[]>([]);
  const [apartments, setApartments] = useState<Apartment[]>([]);
  const [owners, setOwners] = useState<OwnerAccount[]>([]);
  const [rates, setRates] = useState<RateRecord[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntry[]>([]);
  const [occupancyRecords, setOccupancyRecords] = useState<OccupancyHistoryRecord[]>([]);
  const [ownershipRecords, setOwnershipRecords] = useState<OwnershipHistoryRecord[]>([]);
  const [liveSummary, setLiveSummary] = useState<DashboardLiveSummary | null>(null);

  const secondaryLoadedRef = useRef(false);

  // Loading & Error states
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDemoData = useCallback(async () => {
    // Development only: /api/admin/demo-data does not exist in production (404).
    if (!import.meta.env.DEV) return;
    try {
      const res = await apiFetch<{
        success: boolean;
        apartments: Apartment[];
        owners: OwnerAccount[];
        rates: RateRecord[];
        ledgerEntries: LedgerEntry[];
        occupancyRecords: OccupancyHistoryRecord[];
        ownershipRecords: OwnershipHistoryRecord[];
      }>('/api/admin/demo-data');
      if (res && res.apartments && res.apartments.length > 0) {
        setApartments(res.apartments);
        setOwners(res.owners);
        setRates(res.rates);
        setLedgerEntries(res.ledgerEntries);
        setOccupancyRecords(res.occupancyRecords);
        setOwnershipRecords(res.ownershipRecords);
        setLoading(false);
      }
    } catch (e) {
      console.warn('loadDemoData note:', e);
    }
  }, []);

  // Low-read Admin Overview (< 100 Firestore reads total, 0 client listeners)
  const loadOverview = useCallback(async () => {
    setError(null);
    try {
      // Always fresh here; the result is shared with other screens (src/utils/adminDataCache.ts).
      const res = await fetchAdminOverview<AdminOverviewResponse>({ force: true });
      if (res?.success && Array.isArray(res.apartments) && res.apartments.length > 0) {
        setBuildingSummary(res.buildingSummary || null);
        setBuildingIdentity(res.building);
        setOwnerSummaries(res.ownerSummaries || []);
        setApartments(res.apartments);
        setRates(
          (res.rates || []).slice().sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth))
        );
        setLiveSummary(res.liveSummary || null);
        // Occupancy comes with the overview, so the calendar, dashboard and owner cards all read
        // the same records from the first render (src/domain/occupancy.ts).
        if (Array.isArray(res.occupancyRecords)) setOccupancyRecords(res.occupancyRecords);
        if (!secondaryLoadedRef.current) {
          setOwners(synthesizeOwnersFromSummaries(res.ownerSummaries || []));
        }
        setLoading(false);
        return;
      }
      await loadDemoData();
      setLoading(false);
    } catch (err: any) {
      console.warn('loadOverview note, falling back to demo data:', err?.message);
      if (!import.meta.env.DEV) setError('לא ניתן היה לטעון את נתוני הבניין. בדקו את החיבור לאינטרנט ורעננו את הדף.');
      await loadDemoData();
      setLoading(false);
    }
  }, [loadDemoData]);

  // Lazy one-time fetch of small secondary metadata collections via server API ONLY when needed
  const loadSecondaryCollections = useCallback(async (force = false) => {
    if (!force && secondaryLoadedRef.current) return;
    secondaryLoadedRef.current = true;
    try {
      // Once per session (shared with the owner preview and data entry), fresh when forced.
      const res = await fetchSecondaryMetadata({ force });

      if (res.owners && res.owners.length > 0) setOwners(res.owners);
      setOccupancyRecords(res.occupancyRecords || []);
      setOwnershipRecords(res.ownershipRecords || []);
    } catch (err) {
      secondaryLoadedRef.current = false;
      console.warn('loadSecondaryCollections note:', err);
    }
  }, []);

  // Initial mount: single low-read overview call
  useEffect(() => {
    setLoading(true);
    loadOverview();
  }, [loadOverview]);

  // Lazily load small secondary collections only when opening a tab or dialog that needs them
  useEffect(() => {
    if (SECONDARY_TABS.has(currentTab) || paymentDialogState.isOpen) {
      loadSecondaryCollections(false);
    }
  }, [currentTab, paymentDialogState.isOpen, loadSecondaryCollections]);

  const refreshAllData = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await loadOverview();
      if (secondaryLoadedRef.current) {
        await loadSecondaryCollections(true);
      }
    } finally {
      setIsRefreshing(false);
    }
  }, [loadOverview, loadSecondaryCollections]);

  useEffect(() => {
    const handleDataRefreshed = () => {
      refreshAllData();
    };
    window.addEventListener('app:data-refreshed', handleDataRefreshed);
    return () => window.removeEventListener('app:data-refreshed', handleDataRefreshed);
  }, [refreshAllData]);

  const handleOpenPayment = (ownerId?: string, aptId?: string, _month?: string, amount?: number) => {
    setPaymentDialogState({
      isOpen: true,
      ownerId,
      apartmentId: aptId,
      amount
    });
  };

  const handleSelectTab = (tab: NavigationTab) => {
    setCurrentTab(tab);
    if (tab !== 'owners') {
      setSelectedOwnerId(null);
    }
  };

  // Render Screen Content
  const renderScreen = () => {
    if (error) {
      return (
        <ErrorState
          message={error}
          onRetry={() => loadOverview()}
        />
      );
    }

    if (loading && apartments.length === 0) {
      return <LoadingSkeleton type="hero" />;
    }

    switch (currentTab) {
      case 'dashboard':
        return (
          <DashboardScreen
            apartments={apartments}
            owners={owners}
            rates={rates}
            ledgerEntries={ledgerEntries}
            occupancyRecords={occupancyRecords}
            ownershipRecords={ownershipRecords}
            liveSummary={liveSummary}
            buildingSummary={buildingSummary}
            ownerSummaries={ownerSummaries}
            onNavigateTab={handleSelectTab}
            onOpenPaymentDialog={handleOpenPayment}
            onSelectOwnerCard={(id) => {
              setSelectedOwnerId(id);
              setCurrentTab('owners');
            }}
            onRefresh={refreshAllData}
            isRefreshing={isRefreshing}
          />
        );

      case 'calendar-payments':
        return (
          <CalendarPaymentsScreen
            apartments={apartments}
            owners={owners}
            rates={rates}
            ledgerEntries={ledgerEntries}
            occupancyRecords={occupancyRecords}
            ownershipRecords={ownershipRecords}
            buildingSummary={buildingSummary}
            ownerSummaries={ownerSummaries}
            onOpenPaymentDialog={handleOpenPayment}
            onNavigateTab={handleSelectTab}
            onSelectOwnerCard={(id) => {
              setSelectedOwnerId(id);
              setCurrentTab('owners');
            }}
            onRefresh={refreshAllData}
            isRefreshing={isRefreshing}
          />
        );

      case 'expenses':
        return (
          <ExpensesBudgetScreen
            apartments={apartments}
            rates={rates}
            occupancyRecords={occupancyRecords}
            ledgerEntries={ledgerEntries}
            ownerSummaries={ownerSummaries}
            onDataChanged={loadOverview}
          />
        );

      case 'bank-import':
        return (
          <BankImportReviewScreen
            apartments={apartments}
            owners={owners}
            rates={rates}
            onRefreshAllData={() => {
              refreshAllData();
            }}
            onBackToDashboard={() => setCurrentTab('dashboard')}
          />
        );

      case 'owners':
        return (
          <OwnersSection
            selectedOwnerId={selectedOwnerId}
            onSelectOwnerId={setSelectedOwnerId}
            owners={owners}
            apartments={apartments}
            rates={rates}
            ledgerEntries={ledgerEntries}
            occupancyRecords={occupancyRecords}
            ownershipRecords={ownershipRecords}
            ownerSummaries={ownerSummaries}
            onOpenPaymentDialog={handleOpenPayment}
            onRefreshData={refreshAllData}
          />
        );

      case 'building-structure':
        return (
          <BuildingStructureScreen
            apartments={apartments}
            owners={owners}
            occupancyRecords={occupancyRecords}
            ownershipRecords={ownershipRecords}
            rates={rates}
          />
        );

      case 'service-calls':
        return <AdminServiceCallsScreen />;

      case 'send-messages':
        return <CommunicationsSendScreen ownerSummaries={ownerSummaries} />;

      case 'auto-alerts':
        return <NotificationRulesScreen ownerSummaries={ownerSummaries} />;

      case 'dispatch-log':
        return <SendLogScreen />;

      case 'reports':
        return <ReportsScreen apartments={apartments} />;

      case 'documents-receipts':
        return <DocumentsScreen />;

      case 'rates-settings':
        return <RatesSettingsScreen rates={rates} />;

      case 'payment-settings':
        return <PaymentSettingsScreen />;

      case 'excel-import':
        return (
          <DataEntryDashboard
            ownerSummaries={ownerSummaries}
            owners={owners}
            apartments={apartments}
            rates={rates}
            occupancyRecords={occupancyRecords}
            ownershipRecords={ownershipRecords}
          />
        );

      case 'system-status':
        return <SystemHealthStatus />;

      case 'audit-log':
        return <AuditLogViewer />;

      case 'seed-runner':
        return import.meta.env.DEV ? <DemoSeedRunner onDataRefreshed={refreshAllData} /> : null;

      default:
        return (
          <DashboardScreen
            apartments={apartments}
            owners={owners}
            rates={rates}
            ledgerEntries={ledgerEntries}
            occupancyRecords={occupancyRecords}
            ownershipRecords={ownershipRecords}
            liveSummary={liveSummary}
            buildingSummary={buildingSummary}
            ownerSummaries={ownerSummaries}
            onNavigateTab={handleSelectTab}
            onOpenPaymentDialog={handleOpenPayment}
            onRefresh={refreshAllData}
            isRefreshing={isRefreshing}
          />
        );
    }
  };

  const navBadges = {
    bankImportPending: liveSummary?.bankImport.draftUnmatchedCount || 0,
    newServiceCalls: liveSummary?.serviceCalls.newCount || 0,
    missingRecurringAlerts:
      liveSummary?.recurringAlerts.filter((a) => a.status === 'MISSING_ALERT').length || 0
  };

  return (
    <>
      <AppShell
        currentTab={currentTab}
        onSelectTab={handleSelectTab}
        onOpenPaymentDialog={() => handleOpenPayment()}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        navBadges={navBadges}
      >
        <PrepaymentWarningBanner />
        {renderScreen()}
      </AppShell>

      {/* Global PaymentDialog accessible from header, tables and owner card */}
      <PaymentDialog
        isOpen={paymentDialogState.isOpen}
        onClose={() => setPaymentDialogState({ isOpen: false })}
        owners={owners}
        apartments={apartments}
        rates={rates}
        ledgerEntries={ledgerEntries}
        occupancyRecords={occupancyRecords}
        ownershipRecords={ownershipRecords}
        ownerSummaries={ownerSummaries}
        initialOwnerId={paymentDialogState.ownerId}
        initialApartmentId={paymentDialogState.apartmentId}
        initialAmountShekels={paymentDialogState.amount}
        onPaymentSuccess={refreshAllData}
      />
    </>
  );
};
