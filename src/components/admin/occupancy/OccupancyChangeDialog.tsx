import React, { useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { Apartment, OccupancyHistoryRecord, OccupancyStatus, RateRecord } from '../../../types';
import { Modal } from '../../common/Modal';
import { Button } from '../../common/Button';
import { AptLabel } from '../../common/AptLabel';
import { apartmentLabel, unitLabel, type UnitLetter } from '../../../domain/apartmentLabel';
import { getEffectiveRate } from '../../../domain/allocation';
import { HISTORY_START_MONTH } from '../../../domain/historyStart';
import {
  apartmentUnitsInMonth,
  occupancyStatusLabel,
  previewOccupancyChange,
  type TransitionRule
} from '../../../domain/occupancy';
import { formatAgorot } from '../../../utils/money';
import { formatMonthYearHebrew } from '../../../utils/date';
import { authApiFetch } from '../../../utils/apiClient';
import { plainHebrewError } from '../../../utils/errorMessages';
import { useAuth } from '../../../context/AuthContext';

export interface OccupancyChangeDialogProps {
  isOpen: boolean;
  onClose: () => void;
  apartment: Apartment;
  unit: { id: string; letter: UnitLetter };
  occupancyRecords: OccupancyHistoryRecord[];
  rates: RateRecord[];
  currentMonth: string;
  onSaved?: () => void;
}

const multLabel = (m: number) => `x${m}`;

/**
 * Change one unit of a split apartment to occupied / empty from a chosen month (SPEC A3, A8).
 * The confirmation shows how the apartment's monthly charge changes, computed by the same shared
 * function the charges use (src/domain/occupancy.ts). The server recalculates from that month on.
 */
export const OccupancyChangeDialog: React.FC<OccupancyChangeDialogProps> = ({
  isOpen,
  onClose,
  apartment,
  unit,
  occupancyRecords,
  rates,
  currentMonth,
  onSaved
}) => {
  const { triggerReAuth } = useAuth();
  const minMonth = [HISTORY_START_MONTH, apartment.splitEffectiveMonth || ''].sort().pop() as string;
  // The dialog is mounted fresh for each unit: start at this month, with the opposite state chosen.
  const startMonth = currentMonth < minMonth ? minMonth : currentMonth;
  const [month, setMonth] = useState(startMonth);
  const [newStatus, setNewStatus] = useState<OccupancyStatus>(() => {
    const now = apartmentUnitsInMonth(apartment, startMonth, occupancyRecords).find((u) => u.unitId === unit.id)?.status;
    return now === 'OCCUPIED' ? 'EMPTY' : 'OCCUPIED';
  });
  const [halfMonth, setHalfMonth] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // The status the unit has in the chosen month; the default choice is the opposite.
  const statusInMonth = useMemo(() => {
    const units = apartmentUnitsInMonth(apartment, month, occupancyRecords);
    return units.find((u) => u.unitId === unit.id)?.status;
  }, [apartment, month, occupancyRecords, unit.id]);


  const validMonth = /^\d{4}-\d{2}$/.test(month) && month >= minMonth;
  const rule: TransitionRule | null = halfMonth ? 'HALF' : null;

  const preview = useMemo(() => {
    if (!validMonth) return null;
    return previewOccupancyChange(
      apartment,
      occupancyRecords,
      { apartmentId: apartment.id, unitId: unit.id, newStatus, effectiveMonth: month, transitionMonthRule: rule },
      (m) => getEffectiveRate(rates, m),
      currentMonth
    );
  }, [apartment, occupancyRecords, unit.id, newStatus, month, rule, rates, currentMonth, validMonth]);

  const unitText = unitLabel(apartment, unit);
  const monthText = validMonth ? formatMonthYearHebrew(month) : '';

  const submit = async () => {
    setSaving(true);
    setError('');
    try {
      await authApiFetch<{ success: boolean }>(
        `/api/admin/apartments/${encodeURIComponent(apartment.id)}/occupancy`,
        {
          method: 'POST',
          body: JSON.stringify({
            unitId: unit.id,
            newStatus,
            effectiveMonth: month,
            transitionMonthRule: rule,
            reason: reason.trim() || `יחידה ${unitText} ${occupancyStatusLabel(newStatus)} מ${monthText}`
          })
        }
      );
      window.dispatchEvent(new Event('app:data-refreshed'));
      onSaved?.();
      onClose();
    } catch (err) {
      setError(plainHebrewError(err, 'שגיאה בעדכון התפוסה. נסו שוב.'));
    } finally {
      setSaving(false);
    }
  };

  const onConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validMonth || !preview) return;
    if (preview.isRetroactive) {
      triggerReAuth(`שינוי תפוסה רטרואקטיבי ביחידה ${unitText}`, submit);
    } else {
      void submit();
    }
  };

  const noChange =
    preview &&
    statusInMonth === newStatus &&
    !halfMonth &&
    preview.supersededCount === 0;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`שינוי תפוסה: יחידה ${unitText}`}
      description={`דירה ${apartmentLabel(apartment)} · דירה מפוצלת`}
      maxWidth="md"
    >
      <form onSubmit={onConfirm} className="space-y-4" data-occupancy-dialog={unit.id}>
        {error && (
          <div className="p-3 bg-danger-50 border border-danger-200 text-danger-800 text-sm rounded-xl">{error}</div>
        )}

        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold text-sand-800 mb-1">
            מצב היחידה <AptLabel apt={apartment} unit={unit.letter} />
          </legend>
          <div className="grid grid-cols-2 gap-2">
            {(['OCCUPIED', 'EMPTY'] as OccupancyStatus[]).map((s) => (
              <label
                key={s}
                className={`min-h-[44px] flex items-center justify-center gap-2 rounded-xl border px-3 text-sm font-bold cursor-pointer ${
                  newStatus === s
                    ? s === 'OCCUPIED'
                      ? 'bg-success-50 border-success-400 text-success-900'
                      : 'bg-sand-100 border-sand-400 text-sand-900'
                    : 'bg-white border-sand-200 text-sand-600'
                }`}
              >
                <input
                  type="radio"
                  name="occupancy-status"
                  value={s}
                  checked={newStatus === s}
                  onChange={() => setNewStatus(s)}
                  className="sr-only"
                />
                {occupancyStatusLabel(s)}
              </label>
            ))}
          </div>
        </fieldset>

        <label className="block space-y-1">
          <span className="text-sm font-semibold text-sand-800">החל מחודש</span>
          <input
            type="month"
            value={month}
            min={minMonth}
            onChange={(e) => setMonth(e.target.value)}
            className="w-full min-h-[44px] rounded-xl border border-sand-300 px-3 text-base"
            data-occupancy-month=""
            required
          />
          {statusInMonth && validMonth && (
            <span className="text-xs text-sand-500">
              היום, ב{monthText} היחידה רשומה כ{occupancyStatusLabel(statusInMonth)}.
            </span>
          )}
        </label>

        <label className="flex items-start gap-2 text-sm text-sand-800">
          <input
            type="checkbox"
            checked={halfMonth}
            onChange={(e) => setHalfMonth(e.target.checked)}
            className="mt-1 w-4 h-4"
          />
          <span>
            השינוי קרה באמצע החודש: חצי תעריף ליחידה בחודש המעבר.
            <span className="block text-xs text-sand-500">
              {newStatus === 'OCCUPIED'
                ? 'נכנסו דיירים עד יום החתך (15 בחודש כברירת מחדל): בחרו את החודש הזה בלי חצי. אחרי יום החתך: סמנו חצי תעריף.'
                : 'התפנתה עד יום החתך (15 בחודש כברירת מחדל): סמנו חצי תעריף. אחרי יום החתך: בחרו את החודש הבא, והחודש הזה נספר מלא.'}
            </span>
          </span>
        </label>

        <label className="block space-y-1">
          <span className="text-sm font-semibold text-sand-800">סיבה (לא חובה)</span>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full min-h-[44px] rounded-xl border border-sand-300 px-3 text-base"
            placeholder="למשל: הדייר עזב"
          />
        </label>

        {preview && (
          <div className="p-4 rounded-xl bg-brand-50 border border-brand-200 text-sm text-sand-900 space-y-1" data-occupancy-preview="">
            {noChange ? (
              <p>אין שינוי בחיוב: היחידה כבר {occupancyStatusLabel(newStatus)} ב{monthText}.</p>
            ) : (
              <>
                <p className="font-semibold">החיוב החודשי של הדירה:</p>
                <p>
                  ב{monthText}: {multLabel(preview.beforeMultiplier)} ({formatAgorot(preview.beforeChargeAgorot)}) ←{' '}
                  <strong>
                    {multLabel(preview.afterMultiplier)} ({formatAgorot(preview.afterChargeAgorot)})
                  </strong>
                </p>
                {preview.followingAfterMultiplier !== preview.afterMultiplier && (
                  <p>
                    מהחודש שאחריו: <strong>{multLabel(preview.followingAfterMultiplier)} ({formatAgorot(preview.followingAfterChargeAgorot)})</strong>
                  </p>
                )}
                <p className="text-xs text-sand-600">
                  דירה מפוצלת: שתי יחידות מאוכלסות x2; יחידה ריקה (אחת או שתיהן) x1; חודש מעבר בחצי x1.5.
                </p>
              </>
            )}
            {preview.supersededCount > 0 && (
              <p className="text-xs text-accent-800">
                רישומי תפוסה של יחידה זו מ{monthText} ואילך ({preview.supersededCount}) יוחלפו בשינוי הזה. הם יישארו בהיסטוריה.
              </p>
            )}
          </div>
        )}

        {preview?.isRetroactive && (
          <div className="p-3 rounded-xl bg-warning-50 border border-warning-300 text-sm text-warning-950 flex gap-2" role="alert" data-occupancy-past-warning="">
            <AlertTriangle className="w-5 h-5 shrink-0 text-warning-700" />
            <span>
              {monthText} כבר עבר. החיובים מ{monthText} ואילך יחושבו מחדש, והתשלומים שכבר התקבלו יוקצו מחדש לפי הסדר
              (החוב הישן קודם). החודשים שלפני {monthText} לא ישתנו. השינוי נרשם ביומן הפעולות ונדרש אימות נוסף.
            </span>
          </div>
        )}

        <div className="dialog-actions flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
            ביטול
          </Button>
          <Button type="submit" variant="primary" disabled={saving || !validMonth || Boolean(noChange)}>
            {saving ? 'שומר...' : 'אישור השינוי'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
