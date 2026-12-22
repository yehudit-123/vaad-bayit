import React, { useMemo, useState } from 'react';
import type { Apartment, OccupancyHistoryRecord, RateRecord } from '../../../types';
import { AptLabel } from '../../common/AptLabel';
import { getEffectiveRate, calculateBaseMonthlyCharge } from '../../../domain/allocation';
import {
  apartmentMultiplierForMonth,
  apartmentUnitsInMonth,
  isActiveOccupancyRecord,
  occupancyEffectiveMonth,
  occupancyStatusLabel,
  splitUnitsOf
} from '../../../domain/occupancy';
import { israelMonthOf } from '../../../domain/paymentWindow';
import { formatAgorot } from '../../../utils/money';
import { formatMonthYearHebrew } from '../../../utils/date';
import { unitLetterOf, type UnitLetter } from '../../../domain/apartmentLabel';
import { OccupancyChangeDialog } from './OccupancyChangeDialog';

export interface UnitOccupancyControlProps {
  apartment: Apartment;
  occupancyRecords: OccupancyHistoryRecord[];
  rates: RateRecord[];
  /** Defaults to the current month in Israel. */
  currentMonth?: string;
  /** Hide the change buttons (read-only display). */
  readOnly?: boolean;
}

/**
 * One clear occupancy control for a split apartment: each unit shows "מאוכלסת" or "ריקה" for this
 * month, with a button to change it from a chosen month. Used in the apartment window (מבנה
 * ואכלוס), the split-apartments list and the owner card. Reads only src/domain/occupancy.ts.
 */
export const UnitOccupancyControl: React.FC<UnitOccupancyControlProps> = ({
  apartment,
  occupancyRecords,
  rates,
  currentMonth,
  readOnly
}) => {
  const month = currentMonth || israelMonthOf();
  const [dialogUnit, setDialogUnit] = useState<{ id: string; letter: UnitLetter } | null>(null);

  // A split that starts in a later month is shown as it will be in its first month.
  const shownMonth =
    apartment.splitEffectiveMonth && apartment.splitEffectiveMonth > month ? apartment.splitEffectiveMonth : month;
  const units = useMemo(
    () => apartmentUnitsInMonth(apartment, shownMonth, occupancyRecords),
    [apartment, shownMonth, occupancyRecords]
  );
  const multiplier = apartmentMultiplierForMonth(apartment, shownMonth, occupancyRecords);
  const rate = getEffectiveRate(rates, shownMonth);

  // Changes already recorded for a later month.
  const upcoming = useMemo(
    () =>
      occupancyRecords
        .filter((r) => r.apartmentId === apartment.id && isActiveOccupancyRecord(r) && occupancyEffectiveMonth(r) > shownMonth)
        .sort((a, b) => occupancyEffectiveMonth(a).localeCompare(occupancyEffectiveMonth(b))),
    [occupancyRecords, apartment.id, shownMonth]
  );

  if (!apartment.isSplit) return null;

  return (
    <div className="space-y-2" data-unit-occupancy={apartment.id}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {(units.length ? units : splitUnitsOf(apartment).map((u) => ({ unitId: u.id, letter: u.letter, status: 'OCCUPIED' as const }))).map(
          (u) => (
            <div
              key={u.unitId}
              className="p-3 bg-white rounded-xl border border-brand-200 flex items-center justify-between gap-2"
              data-unit-row={u.unitId}
            >
              <span className="font-bold text-sand-900">
                <AptLabel apt={apartment} unit={u.letter} />
              </span>
              <span className="flex items-center gap-2">
                <span
                  data-unit-status={u.status}
                  className={`text-xs font-bold px-2 py-1 rounded-lg border ${
                    u.status === 'OCCUPIED'
                      ? 'bg-success-50 text-success-800 border-success-300'
                      : 'bg-sand-100 text-sand-700 border-sand-300 diagonal-stripes'
                  }`}
                >
                  {occupancyStatusLabel(u.status)}
                </span>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => setDialogUnit({ id: u.unitId, letter: unitLetterOf({ id: u.unitId, letter: u.letter }) })}
                    className="min-h-[44px] px-3 rounded-full text-xs font-semibold text-brand-800 border border-brand-300 hover:bg-brand-50 cursor-pointer"
                    data-unit-change={u.unitId}
                  >
                    שינוי
                  </button>
                )}
              </span>
            </div>
          )
        )}
      </div>
      <p className="text-xs text-sand-600" data-unit-multiplier={multiplier}>
        {shownMonth === month ? 'החודש' : `מ${formatMonthYearHebrew(shownMonth)}`}: מכפיל x{multiplier} · חיוב חודשי{' '}
        {formatAgorot(calculateBaseMonthlyCharge(rate, multiplier))}
      </p>
      {upcoming.length > 0 && (
        <ul className="text-xs text-accent-800 space-y-0.5">
          {upcoming.map((r) => (
            <li key={r.id}>
              מתוכנן: <AptLabel apt={apartment} unit={unitLetterOf({ id: r.unitId })} chip={false} />{' '}
              {occupancyStatusLabel(r.status)} מ{formatMonthYearHebrew(occupancyEffectiveMonth(r))}
            </li>
          ))}
        </ul>
      )}
      {dialogUnit && (
        <OccupancyChangeDialog
          isOpen={Boolean(dialogUnit)}
          onClose={() => setDialogUnit(null)}
          apartment={apartment}
          unit={dialogUnit}
          occupancyRecords={occupancyRecords}
          rates={rates}
          currentMonth={month}
        />
      )}
    </div>
  );
};
