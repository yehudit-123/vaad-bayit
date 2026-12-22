import React from 'react';
import { AlertCircle, CalendarPlus, Check, CheckCircle2, Clock, Lock, Minus, Percent } from 'lucide-react';
import type { MonthStatus, SplitUnitMonthBreakdown } from '../../types';
import { unitLetterOf } from '../../domain/apartmentLabel';
import { formatAgorot } from '../../utils/money';
import { STATUS_STYLES } from '../../theme/statusStyles';

export const DIAGONAL_STRIPE_BG =
  'bg-[repeating-linear-gradient(135deg,rgba(122,106,88,0.22)_0px,rgba(122,106,88,0.22)_4px,transparent_4px,transparent_8px)]';

/** One month of the owner's year, as OwnerPaymentsScreen resolves it (single apartment or combined). */
export interface OwnerMonthData {
  status: MonthStatus;
  requiredAgorot: number;
  allocatedAgorot: number;
  remainingDebtAgorot: number;
  isOutsideOwnership: boolean;
  unitBreakdown: SplitUnitMonthBreakdown[] | undefined;
}

/** Owner portal: one month card of the 12-month grid; a split apartment's card shows its two units (א | ב). */
export const OwnerMonthCard: React.FC<{ monthName: string; data: OwnerMonthData; onSelect: () => void }> = ({
  monthName,
  data,
  onSelect
}) => {
  const isSplitMonthCard =
    Array.isArray(data.unitBreakdown) &&
    data.unitBreakdown.length === 2 &&
    data.status !== 'NOT_RELEVANT';

  // Styling per spec A5 & design tokens
  let statusStyle = '';
  let statusIcon = null;
  let statusLabel = '';

  switch (data.status) {
    case 'PAID':
      statusStyle = `${STATUS_STYLES.PAID.cell} ${STATUS_STYLES.PAID.hover}`;
      statusIcon = <Check className={`w-5 h-5 stroke-[3] ${STATUS_STYLES.PAID.icon}`} />;
      statusLabel = 'שולם';
      break;
    case 'PREPAID':
      statusStyle = `${STATUS_STYLES.PREPAID.cell} ${STATUS_STYLES.PREPAID.hover}`;
      statusIcon = <CheckCircle2 className={`w-5 h-5 stroke-[2.5] ${STATUS_STYLES.PREPAID.icon}`} />;
      statusLabel = 'שולם מראש';
      break;
    case 'PARTIAL':
      statusStyle = `${STATUS_STYLES.PARTIAL.cell} ${STATUS_STYLES.PARTIAL.hover}`;
      statusIcon = <Percent className={`w-5 h-5 stroke-[2.5] ${STATUS_STYLES.PARTIAL.icon}`} />;
      statusLabel = 'חלקי';
      break;
    case 'DEBT':
      statusStyle = `${STATUS_STYLES.DEBT.cell} ${STATUS_STYLES.DEBT.hover}`;
      statusIcon = <AlertCircle className={`w-5 h-5 stroke-[2.5] ${STATUS_STYLES.DEBT.icon}`} />;
      statusLabel = 'חוב פתוח';
      break;
    case 'EXPECTED':
      statusStyle = `${STATUS_STYLES.EXPECTED.cell} ${STATUS_STYLES.EXPECTED.hover}`;
      statusIcon = <Clock className={`w-5 h-5 ${STATUS_STYLES.EXPECTED.icon}`} />;
      statusLabel = 'הוראת קבע';
      break;
    case 'OPEN': // 2-12 months ahead: may be paid in advance, not debt
      statusStyle = `${STATUS_STYLES.OPEN.cell} ${STATUS_STYLES.OPEN.hover}`;
      statusIcon = <CalendarPlus className={`w-5 h-5 ${STATUS_STYLES.OPEN.icon}`} />;
      statusLabel = 'פתוח לתשלום';
      break;
    case 'CLOSED': // 13+ months ahead: cannot be paid
      statusStyle = STATUS_STYLES.CLOSED.cell;
      statusIcon = <Lock className={`w-5 h-5 ${STATUS_STYLES.CLOSED.icon}`} />;
      statusLabel = 'סגור לתשלום';
      break;
    case 'NOT_RELEVANT':
    default:
      statusStyle = 'bg-sand-50 border-sand-200 text-sand-500 opacity-60';
      statusIcon = <Minus className="w-5 h-5 text-sand-500" />;
      statusLabel = 'טרם בעלות';
      break;
  }

  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={data.status === 'NOT_RELEVANT'}
      data-split-cell={isSplitMonthCard ? 'true' : 'false'}
      className={`p-3.5 rounded-2xl border-2 transition-all flex flex-col justify-between text-right min-h-[118px] cursor-pointer disabled:cursor-default gap-2 ${statusStyle}`}
    >
      <div className="flex items-center justify-between w-full">
        <span className="font-extrabold text-base text-sand-900">{monthName}</span>
        <div className="w-7 h-7 rounded-full bg-white/80 flex items-center justify-center shadow-xs">
          {statusIcon}
        </div>
      </div>

      {/* Joined two-half rectangle (א | ב) for split apartments */}
      {isSplitMonthCard && data.unitBreakdown && (
        <div className="flex flex-col sm:flex-row divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-current/25 border border-current/25 rounded-xl overflow-hidden bg-white/60 w-full">
          {data.unitBreakdown.map((u, unitIdx) => (
            <div
              key={u.unitId}
              data-unit-label={unitLetterOf({ id: u.unitId, letter: u.unitLabel }, unitIdx)}
              data-unit-striped={u.striped ? 'true' : 'false'}
              className={`flex-1 px-2 py-1 flex items-center justify-between sm:justify-center gap-1 text-xs ${
                u.striped ? DIAGONAL_STRIPE_BG : ''
              }`}
            >
              <span className="font-extrabold opacity-80">יח׳ {unitLetterOf({ id: u.unitId, letter: u.unitLabel }, unitIdx)}</span>
              <span className="tabular-nums font-bold text-sand-900">
                ₪{Math.round(u.chargeAgorot / 100)}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="pt-1.5 border-t border-black/5 flex items-end justify-between w-full">
        <span className="text-xs font-bold">{statusLabel}</span>

        {/* Under the halves: apartment total paid for the month */}
        {isSplitMonthCard ? (
          <span className="tabular-nums text-xs font-extrabold text-sand-900">
            שולם {formatAgorot(data.allocatedAgorot)}
          </span>
        ) : data.allocatedAgorot > 0 ? (
          <span className="tabular-nums text-xs font-bold text-sand-800">
            {formatAgorot(data.allocatedAgorot)}
          </span>
        ) : data.status === 'DEBT' ? (
          <span className="tabular-nums text-xs font-bold text-danger-700">
            {formatAgorot(data.remainingDebtAgorot || data.requiredAgorot)}
          </span>
        ) : null}
      </div>
    </button>
  );
};
