import React, { useState } from 'react';
import { OwnerAccount, OwnerAccountSummary, Apartment, RateRecord, LedgerEntry, OccupancyHistoryRecord, OwnershipHistoryRecord } from '../../types';
import { OwnerAccountsManagement } from './OwnerAccountsManagement';
import { OwnershipChangeWizard } from './OwnershipChangeWizard';
import { OwnerCardScreen } from './OwnerCardScreen';
import { Tabs } from '../common/Tabs';
import { Users, ArrowLeftRight } from 'lucide-react';

export interface OwnersSectionProps {
  selectedOwnerId: string | null;
  onSelectOwnerId: (id: string | null) => void;
  owners: OwnerAccount[];
  apartments: Apartment[];
  rates: RateRecord[];
  ledgerEntries: LedgerEntry[];
  occupancyRecords: OccupancyHistoryRecord[];
  ownershipRecords: OwnershipHistoryRecord[];
  ownerSummaries?: OwnerAccountSummary[];
  onOpenPaymentDialog: (ownerId?: string, aptId?: string, month?: string) => void;
  onRefreshData?: () => void;
}

export const OwnersSection: React.FC<OwnersSectionProps> = ({
  selectedOwnerId,
  onSelectOwnerId,
  owners,
  apartments,
  rates,
  ledgerEntries,
  occupancyRecords,
  ownershipRecords,
  ownerSummaries,
  onOpenPaymentDialog,
  onRefreshData
}) => {
  const [subTab, setSubTab] = useState<'list' | 'ownership_change'>('list');

  // If a specific owner is selected, show their full Owner Card
  if (selectedOwnerId) {
    return (
      <OwnerCardScreen
        ownerId={selectedOwnerId}
        owners={owners}
        apartments={apartments}
        rates={rates}
        ledgerEntries={ledgerEntries}
        occupancyRecords={occupancyRecords}
        ownershipRecords={ownershipRecords}
        ownerSummaries={ownerSummaries}
        onBack={() => onSelectOwnerId(null)}
        onOpenPaymentDialog={onOpenPaymentDialog}
        onRefreshData={onRefreshData}
      />
    );
  }

  return (
    <div className="space-y-6" dir="rtl">
      {/* Sub tabs navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-2 border-b border-sand-200 gap-4">
        <div>
          <h2 className="font-heading text-xl font-bold text-sand-900">
            ניהול בעלי דירות
          </h2>
          <p className="text-xs text-sand-500 mt-0.5">
            רשימת חשבונות בעלים, אנשי קשר מורשים, כרטיס דייר והעברות בעלות
          </p>
        </div>

        <Tabs
          tabs={[
            { id: 'list', label: 'רשימת בעלים', icon: <Users className="w-4 h-4" /> },
            { id: 'ownership_change', label: 'העברת בעלות', icon: <ArrowLeftRight className="w-4 h-4" /> }
          ]}
          activeTab={subTab}
          onChange={(id) => setSubTab(id as any)}
        />
      </div>

      {subTab === 'list' && (
        <OwnerAccountsManagement
          onSelectOwnerCard={(ownerId) => onSelectOwnerId(ownerId)}
          owners={owners}
          apartments={apartments}
          onRefreshData={onRefreshData}
        />
      )}

      {subTab === 'ownership_change' && (
        <OwnershipChangeWizard
          apartments={apartments}
          owners={owners}
          rates={rates}
          ledgerEntries={ledgerEntries}
          occupancyRecords={occupancyRecords}
          ownershipRecords={ownershipRecords}
          onRefreshData={onRefreshData}
        />
      )}
    </div>
  );
};
