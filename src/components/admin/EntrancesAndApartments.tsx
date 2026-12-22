import React, { useState, useEffect, useCallback } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { fetchAdminOverview, fetchSecondaryMetadata } from '../../utils/adminDataCache';
import { db } from '../../firebase';
import { Apartment, EntranceId, OwnershipHistoryRecord, OccupancyHistoryRecord, OwnerAccount, RateRecord } from '../../types';
import { UnitOccupancyControl } from './occupancy/UnitOccupancyControl';
import { apartmentMultiplierForMonth, isActiveOccupancyRecord, occupancyEffectiveMonth, occupancyStatusLabel } from '../../domain/occupancy';
import { israelMonthOf } from '../../domain/paymentWindow';
import { formatMonthYearHebrew } from '../../utils/date';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import { Input } from '../common/Input';
import { ApartmentEditModal } from './building/ApartmentEditModal';
import { StatusBadge } from '../common/StatusBadge';
import { Building, Calendar, History, Edit3, GitFork, RefreshCw, AlertCircle } from 'lucide-react';
import { formatGregorianDate } from '../../utils/date';
import { recordClientReads } from '../../utils/devReadCounter';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../utils/apiClient';
import { DEFAULT_CITY_PRESET, DEFAULT_QUIET_HOURS_END, DEFAULT_QUIET_HOURS_START } from '../../domain/sendRules';
import { BuildingDetailsModal, useBuildingDetailsForm } from './building/BuildingDetailsModal';
import { apartmentLabel, sortApartments, unitLetterOf, groupByEntrance, resolveEntrance, entranceLabel } from '../../domain/apartmentLabel';
import { AptLabel, EntranceDivider } from '../common/AptLabel';
import { HISTORY_START_LABEL, HISTORY_START_YEAR } from '../../domain/historyStart';
import { plainHebrewError } from '../../utils/errorMessages';
import { entranceStyle } from '../../theme/entranceColors';
import { setBuildingIdentity } from '../../context/buildingIdentityStore';

export interface EntrancesAndApartmentsProps {
  initialApartments?: Apartment[];
  initialOwners?: OwnerAccount[];
  /** Occupancy records from the admin overview (the one source, src/domain/occupancy.ts). */
  occupancyRecords?: OccupancyHistoryRecord[];
  rates?: RateRecord[];
}

export const EntrancesAndApartments: React.FC<EntrancesAndApartmentsProps> = ({
  initialApartments,
  initialOwners,
  occupancyRecords: allOccupancyRecords = [],
  rates = []
}) => {
  const { currentUser } = useAuth();
  const [apartments, setApartments] = useState<Apartment[]>(initialApartments || []);
  const [ownerAccounts, setOwnerAccounts] = useState<Record<string, OwnerAccount>>(() => {
    if (initialOwners) {
      const map: Record<string, OwnerAccount> = {};
      initialOwners.forEach((o) => { map[o.id] = o; });
      return map;
    }
    return {};
  });
  const [selectedEntrance, setSelectedEntrance] = useState<EntranceId | 'ALL'>('ALL');
  const [selectedApartment, setSelectedApartment] = useState<Apartment | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);

  useEffect(() => {
    if (initialApartments && initialApartments.length > 0) {
      setApartments(initialApartments);
      setLoading(false);
    }
  }, [initialApartments]);

  useEffect(() => {
    if (initialOwners && initialOwners.length > 0) {
      const map: Record<string, OwnerAccount> = {};
      initialOwners.forEach((o) => { map[o.id] = o; });
      setOwnerAccounts(map);
    }
  }, [initialOwners]);

  // Loading and Error states
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  // Subcollections for selected apartment
  const [historyRecords, setHistoryRecords] = useState<OwnershipHistoryRecord[]>([]);
  const [isLoadingSubdata, setIsLoadingSubdata] = useState(false);

  // Edit form state

  // Building details state (editable by admin)
  const [buildingConfig, setBuildingConfig] = useState<{
    name: string;
    address: string;
    city: string;
    bankName: string;
    quietHoursStart?: string;
    quietHoursEnd?: string;
  }>({
    name: '',
    address: '',
    city: DEFAULT_CITY_PRESET.hebrewName,
    bankName: 'מזרחי-טפחות',
    quietHoursStart: DEFAULT_QUIET_HOURS_START,
    quietHoursEnd: DEFAULT_QUIET_HOURS_END
  });
  const buildingForm = useBuildingDetailsForm({
    currentUser,
    onSaved: (saved) => {
      setBuildingConfig(saved);
      setBuildingIdentity(saved);
    },
    onError: setLoadError
  });

  useEffect(() => {
    apiFetch('/api/building/config')
      .then((data) => {
        if (data) {
          setBuildingConfig(data);
          setBuildingIdentity(data);
          buildingForm.loadFrom(data);
        }
      })
      .catch((err) => console.warn('Building config fetch note:', err));
  }, []);

  const fetchApartmentsOnce = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      // Without data from the layout: the same server data, shared for the session
      // (src/utils/adminDataCache.ts), never whole collections read from the browser.
      const [overview, secondary] = await Promise.all([fetchAdminOverview(), fetchSecondaryMetadata()]);
      setApartments(sortApartments([...(overview.apartments || [])]));

      const map: Record<string, OwnerAccount> = {};
      for (const owner of secondary.owners || []) map[owner.id] = owner;
      setOwnerAccounts(map);
    } catch (err: any) {
      console.warn('EntrancesAndApartments fetch error:', err);
      setLoadError(plainHebrewError(err, 'שגיאה בטעינת נתוני הדירות'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const hasParentData =
      Array.isArray(initialApartments) &&
      initialApartments.length > 0 &&
      Array.isArray(initialOwners) &&
      initialOwners.length > 0;
    if (hasParentData && retryKey === 0) {
      setLoading(false);
      return;
    }
    fetchApartmentsOnce();
  }, [retryKey, fetchApartmentsOnce, initialApartments?.length, initialOwners?.length]);

  const openApartmentDetail = async (apt: Apartment) => {
    setSelectedApartment(apt);
    setIsDetailModalOpen(true);
    setIsLoadingSubdata(true);

    try {
      // Load ownership history
      const histSnap = await getDocs(
        collection(db, 'apartments', apt.id, 'ownership_history')
      );
      recordClientReads('getDocs', 'apartments/ownership_history', histSnap.size);
      const hList: OwnershipHistoryRecord[] = [];
      histSnap.forEach((d) => hList.push({ id: d.id, ...d.data() } as OwnershipHistoryRecord));
      setHistoryRecords(hList);
    } catch (err) {
      console.error('Error loading subcollections:', err);
    } finally {
      setIsLoadingSubdata(false);
    }
  };

  // The selected apartment's occupancy records (same source as every screen), newest change first.
  const occupancyRecords = selectedApartment
    ? allOccupancyRecords
        .filter((r) => r.apartmentId === selectedApartment.id)
        .sort((a, b) =>
          occupancyEffectiveMonth(b).localeCompare(occupancyEffectiveMonth(a)) ||
          String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
        )
    : [];
  const currentMonth = israelMonthOf();

  const openEditModal = (apt: Apartment) => {
    setSelectedApartment(apt);
    setIsEditModalOpen(true);
  };

  const filteredApartments = apartments.filter((apt) => {
    if (selectedEntrance === 'ALL') return true;
    return resolveEntrance(apt) === selectedEntrance;
  });
  const entranceGroups = groupByEntrance(filteredApartments);

  return (
    <div className="space-y-6" dir="rtl">
      {/* Top Bar with Entrance Selector & Building Config */}
      <div className="bg-white p-5 rounded-2xl border border-sand-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-bold text-sand-900 flex items-center gap-2">
              <Building className="w-6 h-6 text-brand-700" />
              <span>מבנה הבניין והדירות</span>
            </h2>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={<Edit3 className="w-3.5 h-3.5" />}
              onClick={() => buildingForm.setIsOpen(true)}
              className="text-xs py-1 px-2.5"
            >
              עריכת פרטי בניין
            </Button>
          </div>
          <p className="text-sm text-sand-500 mt-1">
            {buildingConfig.name} • 3 כניסות (א׳, ב׳, ג׳), 21 דירות, 25 יחידות דיור • חשבון ועד ב{buildingConfig.bankName}.
          </p>
        </div>

        {/* Entrance Tabs */}
        <div className="flex items-center gap-2 bg-sand-100 p-1.5 rounded-xl border border-sand-200">
          <button
            type="button"
            onClick={() => setSelectedEntrance('ALL')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all cursor-pointer ${
              selectedEntrance === 'ALL'
                ? 'bg-brand-700 text-white shadow-xs'
                : 'text-sand-600 hover:text-sand-900'
            }`}
          >
            כל הכניסות ({apartments.length})
          </button>
          {(['א', 'ב', 'ג'] as EntranceId[]).map((ent) => (
            <button
              key={ent}
              type="button"
              onClick={() => setSelectedEntrance(ent)}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all cursor-pointer ${
                selectedEntrance === ent
                  ? 'bg-brand-700 text-white shadow-xs'
                  : 'text-sand-600 hover:text-sand-900'
              }`}
            >
              כניסה {entranceLabel(ent)} ({apartments.filter((a) => resolveEntrance(a) === ent).length} דירות)
            </button>
          ))}
        </div>
      </div>

      {/* Error state */}
      {loadError && (
        <div className="p-5 bg-warning-50 border border-warning-300 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-6 h-6 text-warning-700 shrink-0 mt-0.5" />
            <div>
              <h4 className="font-bold text-warning-950">שגיאה בטעינת מבנה הבניין והדירות</h4>
              <p className="text-sm text-warning-900 mt-0.5">{loadError}</p>
              <p className="text-xs text-warning-800 mt-1">
                אם זו הפעלה ראשונה, ניתן לאתחל את 21 הדירות (25 יחידות) באמצעות לשונית ״אתחול ודמו״.
              </p>
            </div>
          </div>
          <Button
            type="button"
            onClick={() => setRetryKey((k) => k + 1)}
            variant="secondary"
            className="flex items-center gap-2 shrink-0 self-start sm:self-auto"
          >
            <RefreshCw className="w-4 h-4" />
            <span>נסה שוב</span>
          </Button>
        </div>
      )}

      {/* Loading state */}
      {loading && apartments.length === 0 && (
        <div className="p-12 text-center bg-white rounded-2xl border border-sand-200">
          <RefreshCw className="w-8 h-8 text-brand-600 animate-spin mx-auto mb-3" />
          <p className="text-sand-700 font-medium">טוען את מבנה הבניין, הכניסות והדירות...</p>
        </div>
      )}

      {/* Empty state */}
      {!loading && !loadError && apartments.length === 0 && (
        <div className="p-12 text-center bg-white rounded-2xl border border-dashed border-sand-300">
          <Building className="w-12 h-12 text-sand-300 mx-auto mb-3" />
          <h4 className="text-base font-bold text-sand-800">טרם אותחלו נתוני דירות בבניין</h4>
          <p className="text-sm text-sand-500 max-w-md mx-auto mt-1 mb-4">
            מסד הנתונים ריק מדירות. ניתן לעבור ללשונית ״אתחול ודמו״ להזנת 21 הדירות, 25 היחידות וההיסטוריה המלאה.
          </p>
          <Button
            type="button"
            onClick={() => setRetryKey((k) => k + 1)}
            variant="secondary"
            className="inline-flex items-center gap-2"
          >
            <RefreshCw className="w-4 h-4" />
            <span>רענן נתונים</span>
          </Button>
        </div>
      )}

      {/* Apartments grid, one block per entrance with a visible heading */}
      {entranceGroups.map((group) => (
      <section key={group.entrance} className={`space-y-3 rounded-3xl border-2 ${entranceStyle(group.entrance)?.frame ?? 'border-brand-100'} ${entranceStyle(group.entrance)?.stripe ?? ''} bg-white/60 p-4`} data-entrance-group={group.entrance}>
      <EntranceDivider entrance={group.entrance} count={group.apartments.length} />
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
        {group.apartments.map((apt) => {
          const owner = ownerAccounts[apt.currentOwnerAccountId];
          const isSplit = apt.isSplit;

          return (
            <div
              key={apt.id}
              className={`rounded-2xl border p-4 hover:shadow-md transition-all flex flex-col justify-between cursor-pointer group ${entranceStyle(group.entrance)?.stripe ?? ''} ${
                isSplit ? 'bg-accent-50/30 border-accent-200 hover:border-accent-400' : 'bg-white border-sand-200 hover:border-brand-400'
              }`}
              onClick={() => openApartmentDetail(apt)}
            >
              <div>
                <div className="flex items-center justify-between mb-3">
                  <div data-apartment-card={apt.id} className={`min-w-10 h-10 px-2 rounded-xl font-extrabold text-base flex items-center justify-center border transition-colors ${
                    isSplit
                      ? 'bg-accent-100 text-accent-900 border-accent-300 group-hover:bg-accent-700 group-hover:text-white'
                      : 'bg-brand-50 text-brand-800 border-brand-200 group-hover:bg-brand-700 group-hover:text-white'
                  }`}>
                    <AptLabel apt={apt} />
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {isSplit && (
                      <span className="text-[12px] font-black px-2 py-0.5 rounded-md bg-accent-100 text-accent-900 border border-accent-300 whitespace-nowrap">
                        מפוצלת (x{apartmentMultiplierForMonth(apt, currentMonth, allOccupancyRecords)})
                      </span>
                    )}
                    <span className="text-xs font-semibold px-2 py-0.5 bg-sand-100 text-sand-700 rounded-md border border-sand-200 whitespace-nowrap">
                      קומה {apt.floor}
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5 mt-2">
                  <div className="text-xs text-sand-500 font-medium">בעל דירה נוכחי:</div>
                  <div className="text-sm font-bold text-sand-900 truncate">
                    {owner ? owner.name : <span className="text-sand-500 italic">לא משויך</span>}
                  </div>
                  {owner?.isMultipleApartments && (
                    <span className="inline-block text-[12px] font-semibold text-accent-700 bg-accent-50 px-2 py-0.5 rounded-md border border-accent-200">
                      בעלים של {owner.apartmentIds?.length || 2} דירות
                    </span>
                  )}
                  {isSplit && apt.units && (
                    <div className="text-xs text-accent-800 tabular-nums mt-1">
                      יחידות: {apt.units.map((u, i) => <React.Fragment key={u.id}>{i > 0 ? ' | ' : ''}<AptLabel apt={apt} unit={unitLetterOf(u, i)} /></React.Fragment>)}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-sand-100 flex items-center justify-between text-xs text-sand-500">
                <span>פרטים והיסטוריה (מ-{HISTORY_START_YEAR})</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openEditModal(apt);
                  }}
                  className="p-1.5 hover:bg-sand-100 rounded-lg text-sand-500 hover:text-brand-700 transition-colors"
                  title="ערוך דירה"
                >
                  <Edit3 className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      </section>
      ))}

      {/* Apartment Detail & X-ray Modal */}
      <Modal
        isOpen={isDetailModalOpen}
        onClose={() => setIsDetailModalOpen(false)}
        title={selectedApartment ? `דירה ${apartmentLabel(selectedApartment)}` : ''}
        description={selectedApartment ? `קומה ${selectedApartment.floor} ${selectedApartment.isSplit ? '• דירה מפוצלת' : ''}` : ''}
        maxWidth="lg"
      >
        {selectedApartment && (
          <div className="space-y-6">
            {/* Owner Info Box */}
            <div className="p-4 bg-brand-50/70 border border-brand-200 rounded-2xl flex items-center justify-between">
              <div>
                <div className="text-xs text-brand-900 font-semibold mb-1">בעל הדירה הפעיל:</div>
                <div className="text-lg font-bold text-sand-900">
                  {ownerAccounts[selectedApartment.currentOwnerAccountId]?.name || 'לא משויך בעלים'}
                </div>
                {ownerAccounts[selectedApartment.currentOwnerAccountId]?.phones?.length ? (
                  <div className="text-sm text-sand-600 mt-1">
                    טלפון: <span className="font-mono dir-ltr">{ownerAccounts[selectedApartment.currentOwnerAccountId].phones.join(', ')}</span>
                  </div>
                ) : null}
              </div>

              <div className="text-left font-mono">
                <div className="text-xs text-sand-500 font-sans">מכפיל חודשי:</div>
                <div className="text-2xl font-black text-accent-700">x{apartmentMultiplierForMonth(selectedApartment, currentMonth, allOccupancyRecords)}</div>
              </div>
            </div>

            {/* Split Units Status if Split */}
            {selectedApartment.isSplit && (
              <div className="space-y-3">
                <h4 className="text-base font-bold text-sand-900 flex items-center gap-2">
                  <GitFork className="w-5 h-5 text-accent-700" />
                  <span>יחידות הדיור ותפוסה</span>
                </h4>
                <UnitOccupancyControl
                  apartment={selectedApartment}
                  occupancyRecords={allOccupancyRecords}
                  rates={rates}
                  currentMonth={currentMonth}
                />
              </div>
            )}

            {/* Ownership History */}
            <div className="space-y-3">
              <h4 className="text-base font-bold text-sand-900 flex items-center gap-2">
                <History className="w-5 h-5 text-accent-700" />
                <span>היסטוריית בעלויות בדירה זו (מאז {HISTORY_START_LABEL})</span>
              </h4>

              {isLoadingSubdata ? (
                <p className="text-sm text-sand-500">בטעינת היסטוריה...</p>
              ) : historyRecords.length === 0 ? (
                <div className="p-3 bg-sand-50 rounded-xl text-sm text-sand-500 text-center border border-sand-200">
                  הבעלות הראשונה נרשמה בהקמת המערכת ב{HISTORY_START_LABEL}.
                </div>
              ) : (
                <div className="space-y-2">
                  {historyRecords.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-3 bg-white border border-sand-200 rounded-xl text-sm flex items-center justify-between"
                    >
                      <div>
                        <div className="font-bold text-sand-900">{rec.ownerName}</div>
                        <div className="text-xs text-sand-500">
                          מתאריך: {formatGregorianDate(rec.startDate)}
                          {rec.endDate ? ` עד ${formatGregorianDate(rec.endDate)}` : ' (פעיל)'}
                        </div>
                        {rec.transitionReason && (
                          <div className="text-xs text-sand-500 mt-0.5">
                            סיבה: {rec.transitionReason}
                          </div>
                        )}
                      </div>
                      <StatusBadge status={rec.endDate ? 'ARCHIVED' : 'ACTIVE'} size="sm" />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Occupancy History if Split */}
            {selectedApartment.isSplit && occupancyRecords.length > 0 && (
              <div className="space-y-3">
                <h4 className="text-base font-bold text-sand-900 flex items-center gap-2">
                  <Calendar className="w-5 h-5 text-brand-700" />
                  <span>היסטוריית תפוסה ביחידות הדיור המפוצלות</span>
                </h4>
                <div className="space-y-2">
                  {occupancyRecords.map((occ) => (
                    <div key={occ.id} className="p-3 bg-sand-50 rounded-xl border border-sand-200 text-sm flex items-center justify-between">
                      <div>
                        <div className="font-bold text-sand-800"><AptLabel apt={selectedApartment} unit={unitLetterOf({ id: occ.unitId })} />: {occupancyStatusLabel(occ.status)}</div>
                        <div className="text-xs text-sand-500">
                          מ{formatMonthYearHebrew(occupancyEffectiveMonth(occ))}
                          {occ.transitionMonthRule === 'HALF' ? ' · חודש המעבר בחצי תעריף' : ''}
                          {isActiveOccupancyRecord(occ) ? '' : ' · הוחלף בשינוי מאוחר יותר'}
                        </div>
                      </div>
                      <span className={`text-xs font-bold px-2 py-0.5 rounded ${
                        occ.status === 'OCCUPIED' ? 'bg-success-100 text-success-800' : 'bg-sand-200 text-sand-700'
                      } ${isActiveOccupancyRecord(occ) ? '' : 'line-through opacity-60'}`}>
                        {occupancyStatusLabel(occ.status)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="dialog-actions pt-2 flex justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => setIsDetailModalOpen(false)}
              >
                סגור
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Edit apartment: entrance, number within the entrance, floor, notes */}
      <ApartmentEditModal
        isOpen={isEditModalOpen}
        apartment={selectedApartment}
        apartments={apartments}
        onClose={() => setIsEditModalOpen(false)}
        onSaved={(saved) => {
          setApartments((prev) => sortApartments(prev.map((a) => (a.id === saved.id ? { ...a, ...saved } : a))));
          window.dispatchEvent(new Event('app:data-refreshed'));
          setIsEditModalOpen(false);
        }}
      />

      {/* Building Details Edit Modal */}
      <BuildingDetailsModal form={buildingForm} />
    </div>
  );
};
