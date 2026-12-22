import React, { useState, useEffect, useCallback } from 'react';
import { fetchAdminOverview } from '../../utils/adminDataCache';
import { Apartment, OccupancyHistoryRecord, RateRecord } from '../../types';
import { Button } from '../common/Button';
import { Input } from '../common/Input';
import { Modal } from '../common/Modal';
import { GitFork, History, AlertCircle, Undo2, RefreshCw } from 'lucide-react';
import { authApiFetch } from '../../utils/apiClient';
import { useAuth } from '../../context/AuthContext';
import { formatMonthYearHebrew } from '../../utils/date';
import { HISTORY_START_LABEL } from '../../domain/historyStart';
import { plainHebrewError } from '../../utils/errorMessages';
import { apartmentLabel, compareApartments, unitLabel, unitLetterOf, groupByEntrance } from '../../domain/apartmentLabel';
import { occupancyEffectiveMonth, occupancyStatusLabel, isActiveOccupancyRecord } from '../../domain/occupancy';
import { UnitOccupancyControl } from './occupancy/UnitOccupancyControl';
import { AptLabel, EntranceDivider } from '../common/AptLabel';
import { entranceStyle } from '../../theme/entranceColors';

export interface SplitApartmentsManagementProps {
  initialApartments?: Apartment[];
  /** Occupancy records from the admin overview (the one source, src/domain/occupancy.ts). */
  occupancyRecords?: OccupancyHistoryRecord[];
  rates?: RateRecord[];
}

export const SplitApartmentsManagement: React.FC<SplitApartmentsManagementProps> = ({
  initialApartments,
  occupancyRecords = [],
  rates = []
}) => {
  const { triggerReAuth } = useAuth();
  const [apartments, setApartments] = useState<Apartment[]>(initialApartments || []);
  const [selectedApartment, setSelectedApartment] = useState<Apartment | null>(null);

  useEffect(() => {
    if (initialApartments && initialApartments.length > 0) {
      setApartments(initialApartments);
      setLoading(false);
    }
  }, [initialApartments]);

  // Split Modal State
  const [isSplitModalOpen, setIsSplitModalOpen] = useState(false);
  const [splitMonth, setSplitMonth] = useState(new Date().toISOString().slice(0, 7));
  const [unitAOccupied, setUnitAOccupied] = useState(true);
  const [unitBOccupied, setUnitBOccupied] = useState(true);

  // History Drawer/Modal
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  // Loading and Error states
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  const fetchApartmentsOnce = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      // The apartments of the admin overview, shared for the session (src/utils/adminDataCache.ts),
      // never the whole collection read from the browser.
      const list: Apartment[] = [...((await fetchAdminOverview()).apartments || [])];
      list.sort(compareApartments);
      setApartments(list);
    } catch (err: any) {
      console.error('Error fetching apartments for split management:', err);
      setLoadError(`שגיאה בטעינת דירות: ${plainHebrewError(err, 'שגיאת הרשאות או חיבור')}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (Array.isArray(initialApartments) && initialApartments.length > 0 && retryKey === 0) {
      setLoading(false);
      return;
    }
    fetchApartmentsOnce();
  }, [retryKey, fetchApartmentsOnce, initialApartments?.length]);

  // Open Split Modal
  const openSplitModal = (apt: Apartment) => {
    setSelectedApartment(apt);
    setSplitMonth(new Date().toISOString().slice(0, 7));
    setUnitAOccupied(true);
    setUnitBOccupied(true);
    setError('');
    setIsSplitModalOpen(true);
  };

  // Open History: the same records every screen reads, newest change first
  const openHistoryModal = (apt: Apartment) => {
    setSelectedApartment(apt);
    setIsHistoryModalOpen(true);
  };
  const occupancyHistory = selectedApartment
    ? occupancyRecords
        .filter((r) => r.apartmentId === selectedApartment.id)
        .sort((a, b) =>
          occupancyEffectiveMonth(b).localeCompare(occupancyEffectiveMonth(a)) ||
          String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
        )
    : [];

  // Execute Split (server-side transaction recomputing owner_summaries & building_summary)
  const handleExecuteSplit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedApartment) return;
    setError('');
    setIsSaving(true);

    try {
      const u1Name = unitLabel(selectedApartment, { letter: 'a' });
      const u2Name = unitLabel(selectedApartment, { letter: 'b' });

      await authApiFetch<{ success: boolean }>(
        `/api/admin/apartments/${encodeURIComponent(selectedApartment.id)}/split`,
        {
          method: 'POST',
          body: JSON.stringify({
            splitEffectiveMonth: splitMonth,
            unit1Occupied: unitAOccupied,
            unit2Occupied: unitBOccupied,
            reason: `הגדרת פיצול דירה ${apartmentLabel(selectedApartment)} (${u1Name}, ${u2Name})`
          })
        }
      );

      setIsSplitModalOpen(false);
      await fetchApartmentsOnce();
      window.dispatchEvent(new Event('app:data-refreshed'));
    } catch (err: any) {
      console.error('Error executing split:', err);
      setError('שגיאה בפיצול דירה: ' + (plainHebrewError(err, 'נסה שוב')));
    } finally {
      setIsSaving(false);
    }
  };

  // Cancel Split (server-side transaction recomputing owner_summaries & building_summary)
  const handleCancelSplit = (apt: Apartment) => {
    triggerReAuth(`ביטול פיצול דירה ${apartmentLabel(apt)}`, async () => {
      try {
        await authApiFetch<{ success: boolean }>(
          `/api/admin/apartments/${encodeURIComponent(apt.id)}/cancel-split`,
          {
            method: 'POST',
            body: JSON.stringify({
              reason: `ביטול פיצול דירה ${apartmentLabel(apt)} וחזרה ליחידה רגילה`
            })
          }
        );

        await fetchApartmentsOnce();
        window.dispatchEvent(new Event('app:data-refreshed'));
      } catch (err: any) {
        console.error('Error cancelling split:', err);
        setLoadError(plainHebrewError(err, 'שגיאה בביטול פיצול דירה'));
      }
    });
  };

  const splitApartments = apartments.filter((a) => a.isSplit);

  return (
    <div className="space-y-6" dir="rtl">
      {/* Header */}
      <div className="bg-white p-5 rounded-2xl border border-sand-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-sand-900 flex items-center gap-2">
            <GitFork className="w-6 h-6 text-brand-700" />
            <span>דירות מפוצלות ומעקב תפוסה (Split Apartments)</span>
          </h2>
          <p className="text-sm text-sand-500 mt-1">
            דירה מפוצלת מחולקת לשתי יחידות (a ו-b) תחת בעלות אחת. התעריף מוכפל ב-x2 כששתי היחידות מאוכלסות, או x1 כשיש יחידה ריקה. לכל יחידה כפתור ״שינוי״ לעדכון התפוסה מחודש נבחר.
          </p>
        </div>

        <div className="flex items-center gap-2 bg-brand-50 text-brand-900 border border-brand-200 px-4 py-2 rounded-xl text-sm font-bold">
          <span>סה״כ דירות מפוצלות: {splitApartments.length}</span>
          <span className="text-brand-400">|</span>
          <span>סה״כ יחידות דיור: {apartments.length + splitApartments.length}</span>
        </div>
      </div>

      {/* Error state */}
      {loadError && (
        <div className="p-5 bg-warning-50 border border-warning-300 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-6 h-6 text-warning-700 shrink-0 mt-0.5" />
            <div>
              <h4 className="font-bold text-warning-950">שגיאה בטעינת נתוני דירות מפוצלות</h4>
              <p className="text-sm text-warning-900 mt-0.5">{loadError}</p>
              <p className="text-xs text-warning-800 mt-1">
                ניתן לבדוק את הרשאות מסד הנתונים בלשונית ״סטטוס מערכת״ או לאתחל נתוני דמו בלשונית ״אתחול ודמו״.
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
          <p className="text-sand-700 font-medium">טוען את נתוני הדירות והיחידות המפוצלות...</p>
        </div>
      )}

      {/* Empty state */}
      {!loading && !loadError && apartments.length === 0 && (
        <div className="p-12 text-center bg-white rounded-2xl border border-dashed border-sand-300">
          <GitFork className="w-12 h-12 text-sand-300 mx-auto mb-3" />
          <h4 className="text-base font-bold text-sand-800">לא נמצאו דירות בבניין</h4>
          <p className="text-sm text-sand-500 max-w-md mx-auto mt-1 mb-4">
            מסד הנתונים ריק מדירות. ניתן לעבור ללשונית ״אתחול ודמו״ לאכלוס הדירות המפוצלות.
          </p>
        </div>
      )}

      {/* Apartments Table / Grid */}
      {apartments.length > 0 && (
      <div className="space-y-4">
      {groupByEntrance(apartments).map((group) => (
      <section key={group.entrance} className="space-y-3" data-entrance-group={group.entrance}>
      <EntranceDivider entrance={group.entrance} count={group.apartments.length} />
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {group.apartments.map((apt) => {
          const isSplit = apt.isSplit;

          return (
            <div
              key={apt.id}
              className={`rounded-2xl border p-5 shadow-xs transition-all flex flex-col justify-between ${entranceStyle(group.entrance)?.stripe ?? ''} ${
                isSplit
                  ? 'bg-brand-50/40 border-brand-200 hover:border-brand-400'
                  : 'bg-white border-sand-200 hover:border-sand-300'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className={`min-w-12 h-12 px-2 rounded-xl flex items-center justify-center font-extrabold text-base shadow-xs ${
                      isSplit ? 'bg-brand-700 text-white' : 'bg-sand-100 text-sand-800'
                    }`}>
                      <AptLabel apt={apt} />
                    </div>
                    <div>
                      <h3 className="font-bold text-base text-sand-900">
                        דירה <AptLabel apt={apt} /> (קומה {apt.floor})
                      </h3>
                      <p className="text-xs text-sand-500">
                        {isSplit ? 'דירה מפוצלת לשתי יחידות' : 'דירה רגילה (יחידה אחת)'}
                      </p>
                    </div>
                  </div>
                </div>

                {isSplit ? (
                  <div className="space-y-2 pt-2 border-t border-brand-100 text-xs">
                    <div className="font-semibold text-sand-700">יחידות דיור ותפוסה:</div>
                    <UnitOccupancyControl apartment={apt} occupancyRecords={occupancyRecords} rates={rates} />
                  </div>
                ) : (
                  <div className="text-xs text-sand-500 py-1">
                    הדירה אינה מפוצלת. תעריף חודשי קבוע מכפיל x1 (תפוסה אינה משפיעה).
                  </div>
                )}
              </div>

              {/* Actions Footer */}
              <div className="mt-4 pt-3 border-t border-sand-100 flex items-center gap-2">
                {isSplit ? (
                  <>
                    <Button
                      variant="ghost"
                      size="md"
                      onClick={() => openHistoryModal(apt)}
                      icon={<History className="w-3.5 h-3.5" />}
                      className="text-xs py-1.5"
                      title="היסטוריית תפוסה"
                    >
                      היסטוריה
                    </Button>
                    <button
                      type="button"
                      onClick={() => handleCancelSplit(apt)}
                      className="p-2 text-danger-600 hover:bg-danger-50 rounded-lg text-xs font-semibold cursor-pointer"
                      title="ביטול פיצול דירה"
                    >
                      <Undo2 className="w-4 h-4" />
                    </button>
                  </>
                ) : (
                  <Button
                    variant="primary"
                    size="md"
                    onClick={() => openSplitModal(apt)}
                    icon={<GitFork className="w-3.5 h-3.5" />}
                    className="w-full text-xs py-1.5 bg-brand-700 hover:bg-brand-800 border-brand-800"
                  >
                    הגדר כדירה מפוצלת (2 יחידות)
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      </section>
      ))}
      </div>
      )}

      {/* Split Apartment Modal */}
      <Modal
        isOpen={isSplitModalOpen}
        onClose={() => setIsSplitModalOpen(false)}
        title={selectedApartment ? `פיצול דירה ${apartmentLabel(selectedApartment)} לשתי יחידות` : ''}
        description="הגדרת שמות היחידות ומצב תפוסה התחלתי"
        maxWidth="md"
      >
        <form onSubmit={handleExecuteSplit} className="space-y-4">
          {error && (
            <div className="p-3.5 bg-danger-50 border border-danger-200 text-danger-800 text-sm rounded-xl">
              {error}
            </div>
          )}

          <Input
            label="תוקף הפיצול מחודש (YYYY-MM)"
            type="month"
            value={splitMonth}
            onChange={(e) => setSplitMonth(e.target.value)}
            required
          />

          <div className="grid grid-cols-2 gap-3 pt-2">
            <div className="p-3 bg-sand-50 rounded-xl border border-sand-200 space-y-2">
              <div className="text-base font-semibold text-sand-800">
                יחידה {selectedApartment ? <AptLabel apt={selectedApartment} unit="a" /> : 'a'}
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-sand-800 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={unitAOccupied}
                  onChange={(e) => setUnitAOccupied(e.target.checked)}
                  className="rounded text-brand-600"
                />
                <span>מאוכלסת כעת</span>
              </label>
            </div>

            <div className="p-3 bg-sand-50 rounded-xl border border-sand-200 space-y-2">
              <div className="text-base font-semibold text-sand-800">
                יחידה {selectedApartment ? <AptLabel apt={selectedApartment} unit="b" /> : 'b'}
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-sand-800 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={unitBOccupied}
                  onChange={(e) => setUnitBOccupied(e.target.checked)}
                  className="rounded text-brand-600"
                />
                <span>מאוכלסת כעת</span>
              </label>
            </div>
          </div>

          <div className="p-3.5 bg-brand-50 border border-brand-200 rounded-xl text-xs text-brand-900 space-y-1">
            <div className="font-bold">כלל חישוב התעריף לדירה מפוצלת:</div>
            <div>• שתי היחידות מאוכלסות: מכפיל <strong>x2</strong> מהתעריף.</div>
            <div>• אחת מהיחידות או שתיהן ריקות: מכפיל <strong>x1</strong> מהתעריף.</div>
          </div>

          <div className="pt-2 flex gap-3">
            <Button
              type="submit"
              variant="primary"
              size="lg"
              isLoading={isSaving}
              className="flex-1 bg-brand-700 hover:bg-brand-800 border-brand-800"
            >
              אישור והפעלת פיצול
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              onClick={() => setIsSplitModalOpen(false)}
            >
              ביטול
            </Button>
          </div>
        </form>
      </Modal>

      {/* History Modal */}
      <Modal
        isOpen={isHistoryModalOpen}
        onClose={() => setIsHistoryModalOpen(false)}
        title={selectedApartment ? `היסטוריית תפוסה - דירה ${apartmentLabel(selectedApartment)}` : ''}
        description={`מעקב כניסות ויציאות של יחידות הדיור המפוצלות מאז ${HISTORY_START_LABEL}`}
        maxWidth="lg"
      >
        <div className="space-y-4">
          {occupancyHistory.length === 0 ? (
            <p className="text-center text-sm text-sand-500 p-6">אין היסטוריית תפוסה רשומה לדירה זו.</p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {occupancyHistory.map((rec) => (
                <div
                  key={rec.id}
                  className="p-3 bg-white border border-sand-200 rounded-xl flex items-center justify-between text-sm"
                >
                  <div>
                    <div className="font-bold text-sand-900">
                      {selectedApartment ? <AptLabel apt={selectedApartment} unit={unitLetterOf({ id: rec.unitId })} /> : rec.unitName}: {occupancyStatusLabel(rec.status)}
                    </div>
                    <div className="text-xs text-sand-500">
                      מ{formatMonthYearHebrew(occupancyEffectiveMonth(rec))}
                      {rec.transitionMonthRule === 'HALF' ? ' · חודש המעבר בחצי תעריף' : ''}
                      {isActiveOccupancyRecord(rec) ? '' : ' · הוחלף בשינוי מאוחר יותר'}
                    </div>
                    {(rec.reason || rec.notes) && <div className="text-xs text-sand-500 mt-0.5">{rec.reason || rec.notes}</div>}
                  </div>
                  <span className={`text-xs font-bold px-2 py-0.5 rounded ${
                    rec.status === 'OCCUPIED'
                      ? 'bg-success-100 text-success-800'
                      : 'bg-sand-100 text-sand-600'
                  } ${isActiveOccupancyRecord(rec) ? '' : 'line-through opacity-60'}`}>
                    {occupancyStatusLabel(rec.status)}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="pt-2 flex justify-end">
            <Button variant="secondary" onClick={() => setIsHistoryModalOpen(false)}>
              סגור
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
