import React, { useState } from 'react';
import { Tabs } from '../common/Tabs';
import { EntrancesAndApartments } from './EntrancesAndApartments';
import { SplitApartmentsManagement } from './SplitApartmentsManagement';
import { ApartmentXRayScreen } from './building/ApartmentXRayScreen';
import { Building2, GitFork, History } from 'lucide-react';

import { Apartment, OwnerAccount, OccupancyHistoryRecord, OwnershipHistoryRecord, RateRecord } from '../../types';

export interface BuildingStructureScreenProps {
  apartments?: Apartment[];
  owners?: OwnerAccount[];
  occupancyRecords?: OccupancyHistoryRecord[];
  ownershipRecords?: OwnershipHistoryRecord[];
  rates?: RateRecord[];
}

export const BuildingStructureScreen: React.FC<BuildingStructureScreenProps> = ({
  apartments,
  owners,
  occupancyRecords,
  rates
}) => {
  const [subTab, setSubTab] = useState<'apartments' | 'split' | 'xray'>('apartments');

  return (
    <div className="space-y-6" dir="rtl">
      {/* Sub tabs navigation */}
      <div className="flex items-center justify-between pb-2 border-b border-sand-200">
        <div>
          <h2 className="font-heading text-xl font-bold text-sand-900">
            מבנה הבניין ואכלוס
          </h2>
          <p className="text-xs text-sand-500 mt-0.5">
            3 כניסות (א׳, ב׳, ג׳) • {apartments?.length || 21} דירות • 25 יחידות דיור • ניהול פיצולים ורנטגן היסטורי מלא
          </p>
        </div>

        <Tabs
          tabs={[
            { id: 'apartments', label: 'מבנה דירות וכניסות', icon: <Building2 className="w-4 h-4" /> },
            { id: 'split', label: 'דירות מפוצלות ותפוסה', icon: <GitFork className="w-4 h-4" /> },
            { id: 'xray', label: 'רנטגן דירה מלא (X-Ray)', icon: <History className="w-4 h-4" /> }
          ]}
          activeTab={subTab}
          onChange={(id) => setSubTab(id as any)}
        />
      </div>

      {subTab === 'apartments' && (
        <EntrancesAndApartments
          initialApartments={apartments}
          initialOwners={owners}
          occupancyRecords={occupancyRecords}
          rates={rates}
        />
      )}
      {subTab === 'split' && (
        <SplitApartmentsManagement
          initialApartments={apartments}
          occupancyRecords={occupancyRecords}
          rates={rates}
        />
      )}
      {subTab === 'xray' && (
        <ApartmentXRayScreen
          apartments={apartments || []}
        />
      )}
    </div>
  );
};

