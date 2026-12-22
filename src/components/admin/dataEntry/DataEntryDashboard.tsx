import React, { useState, useEffect, useRef } from 'react';
import {
  OwnerAccount,
  OwnerAccountSummary,
  Apartment,
  RateRecord,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord
} from '../../../types';
import { compareApartments } from '../../../domain/apartmentLabel';
import { fetchAdminOverview, fetchSecondaryMetadata } from '../../../utils/adminDataCache';
import { FileSpreadsheet, CreditCard, Zap } from 'lucide-react';
import { ExcelImportExport } from './ExcelImportExport';
import { SinglePaymentForm } from './SinglePaymentForm';
import { QuickPaymentGrid } from './QuickPaymentGrid';

type DataEntrySubTab = 'excel' | 'single' | 'quick_grid';

export interface DataEntryDashboardProps {
  ownerSummaries?: OwnerAccountSummary[];
  owners?: OwnerAccount[];
  apartments?: Apartment[];
  rates?: RateRecord[];
  occupancyRecords?: OccupancyHistoryRecord[];
  ownershipRecords?: OwnershipHistoryRecord[];
}

export const DataEntryDashboard: React.FC<DataEntryDashboardProps> = ({
  ownerSummaries,
  owners: ownersProp,
  apartments: apartmentsProp,
  rates: ratesProp,
  occupancyRecords: occupancyProp,
  ownershipRecords: ownershipProp
}) => {
  const [activeSubTab, setActiveSubTab] = useState<DataEntrySubTab>('excel');

  // Lightweight metadata state (populated from parent props or server API, never direct client Firestore scans!)
  const [localOwners, setLocalOwners] = useState<OwnerAccount[]>(ownersProp || []);
  const [localApartments, setLocalApartments] = useState<Apartment[]>(apartmentsProp || []);
  const [localRates, setLocalRates] = useState<RateRecord[]>(ratesProp || []);
  const [ledgerEntries] = useState<LedgerEntry[]>([]);
  const [localOccupancy, setLocalOccupancy] = useState<OccupancyHistoryRecord[]>(occupancyProp || []);
  const [localOwnership, setLocalOwnership] = useState<OwnershipHistoryRecord[]>(ownershipProp || []);
  const metadataLoadedRef = useRef(false);

  const owners = ownersProp && ownersProp.length > 0 ? ownersProp : localOwners;
  const apartments = apartmentsProp && apartmentsProp.length > 0 ? apartmentsProp : localApartments;
  const rates = ratesProp && ratesProp.length > 0 ? ratesProp : localRates;
  const occupancyRecords = occupancyProp && occupancyProp.length > 0 ? occupancyProp : localOccupancy;
  const ownershipRecords = ownershipProp && ownershipProp.length > 0 ? ownershipProp : localOwnership;

  // Fallback server fetch ONLY when mounted standalone without parent props
  useEffect(() => {
    if (
      activeSubTab === 'excel' ||
      metadataLoadedRef.current ||
      (owners.length > 0 && apartments.length > 0 && rates.length > 0)
    ) {
      return;
    }
    metadataLoadedRef.current = true;
    let cancelled = false;

    // Shared with the admin layout for the session (src/utils/adminDataCache.ts).
    Promise.all([fetchSecondaryMetadata(), fetchAdminOverview<{ apartments: Apartment[]; rates: RateRecord[] }>()])
      .then(([sec, ov]) => {
        if (cancelled) return;
        setLocalOwners((sec.owners || []).slice().sort((a, b) => a.name.localeCompare(b.name, 'he')));
        setLocalApartments((ov.apartments || []).slice().sort(compareApartments));
        setLocalRates((ov.rates || []).slice().sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth)));
        setLocalOccupancy(sec.occupancyRecords || []);
        setLocalOwnership(sec.ownershipRecords || []);
      })
      .catch((err) => {
        metadataLoadedRef.current = false;
        console.warn('DataEntryDashboard metadata load note:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [activeSubTab, owners.length, apartments.length, rates.length]);

  const tabs: { id: DataEntrySubTab; label: string; icon: React.ReactNode }[] = [
    {
      id: 'excel',
      label: 'ייבוא וייצוא אקסל',
      icon: <FileSpreadsheet className="w-4 h-4" />
    },
    {
      id: 'single',
      label: 'קליטת תשלום בודד (עם תצוגת הקצאה)',
      icon: <CreditCard className="w-4 h-4" />
    },
    {
      id: 'quick_grid',
      label: 'לוח הזנה מהיר',
      icon: <Zap className="w-4 h-4" />
    }
  ];

  return (
    <div className="space-y-6" dir="rtl">
      {/* Sub Tabs Bar */}
      <div className="bg-white p-2 rounded-2xl border border-sand-200 shadow-xs flex items-center justify-between overflow-x-auto">
        <nav className="flex space-x-2 space-x-reverse min-w-max">
          {tabs.map((tab) => {
            const isActive = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSubTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm transition-all cursor-pointer ${
                  isActive
                    ? 'bg-brand-700 text-white shadow-xs'
                    : 'text-sand-600 hover:text-sand-900 hover:bg-sand-50'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Tab Content */}
      <main>
        {activeSubTab === 'excel' && <ExcelImportExport apartments={localApartments} />}
        {activeSubTab === 'single' && (
          <SinglePaymentForm
            owners={owners}
            apartments={apartments}
            rates={rates}
            ledgerEntries={ledgerEntries}
            occupancyRecords={occupancyRecords}
            ownershipRecords={ownershipRecords}
            ownerSummaries={ownerSummaries}
          />
        )}
        {activeSubTab === 'quick_grid' && (
          <QuickPaymentGrid
            owners={owners}
            apartments={apartments}
            rates={rates}
            ledgerEntries={ledgerEntries}
            occupancyRecords={occupancyRecords}
            ownershipRecords={ownershipRecords}
            ownerSummaries={ownerSummaries}
          />
        )}
      </main>
    </div>
  );
};
