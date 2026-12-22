import React from 'react';
import { Check, CheckCircle2, AlertCircle, Clock, Circle, Minus, Lock, CalendarPlus } from 'lucide-react';
import { MonthStatus, SplitUnitMonthBreakdown } from '../../types';
import { unitLetterOf } from '../../domain/apartmentLabel';
import { STATUS_STYLES } from '../../theme/statusStyles';

export type PaymentStatusType =
  | 'PAID'
  | 'PREPAID'
  | 'PARTIAL'
  | 'DEBT'
  | 'EXPECTED'
  | 'UNPAID'
  | 'VACANT_UNIT'
  | 'NOT_RELEVANT'
  | 'OPEN'
  | 'CLOSED';

export interface StatusCellProps {
  status: PaymentStatusType | MonthStatus;
  amountAgorot?: number;
  remainingDebtAgorot?: number;
  requiredAmountAgorot?: number;
  unitBreakdown?: SplitUnitMonthBreakdown[];
  /** xs: compact cell for the 12-month year table (QA #3); split units stack vertically. */
  size?: 'xs' | 'sm' | 'md' | 'lg';
  interactive?: boolean;
  selected?: boolean;
  onClick?: () => void;
  title?: string;
  className?: string;
}

const DIAGONAL_STRIPE_BG =
  'bg-[repeating-linear-gradient(135deg,rgba(122,106,88,0.22)_0px,rgba(122,106,88,0.22)_4px,transparent_4px,transparent_8px)]';

export const StatusCell: React.FC<StatusCellProps> = ({
  status,
  amountAgorot,
  remainingDebtAgorot,
  requiredAmountAgorot,
  unitBreakdown,
  size = 'md',
  interactive = false,
  selected = false,
  onClick,
  title,
  className = ''
}) => {
  // Normalize MonthStatus to PaymentStatusType
  const normStatus = ((): PaymentStatusType => {
    switch (status) {
      case 'PAID':
        return 'PAID';
      case 'PREPAID':
        return 'PREPAID';
      case 'PARTIAL':
        return 'PARTIAL';
      case 'DEBT':
        return 'DEBT';
      case 'EXPECTED':
        return 'EXPECTED';
      case 'UNPAID':
        return 'UNPAID';
      case 'VACANT_UNIT':
        return 'VACANT_UNIT';
      case 'NOT_RELEVANT':
        return 'NOT_RELEVANT';
      case 'OPEN':
        return 'OPEN';
      case 'CLOSED':
        return 'CLOSED';
      default:
        return 'UNPAID';
    }
  })();

  // QA #4: a standing-order month shows the amount expected to arrive, not the ₪0 allocated so far.
  const expectedAgorot = remainingDebtAgorot && remainingDebtAgorot > 0 ? remainingDebtAgorot : requiredAmountAgorot ?? amountAgorot;
  const shekels = (agorot: number) => `₪${Math.round(agorot / 100)}`;

  // Config mapping combining color + icon + text + arched motif
  const config = {
    PAID: {
      label: 'שולם',
      icon: <Check className="w-3.5 h-3.5 stroke-[2.5]" />,
      bg: STATUS_STYLES.PAID.cell,
      textAccent: STATUS_STYLES.PAID.strong,
      subText: amountAgorot !== undefined ? `₪${Math.round(amountAgorot / 100)}` : undefined,
    },
    PREPAID: {
      label: 'מראש',
      icon: <CheckCircle2 className="w-3.5 h-3.5 stroke-[2.5]" />,
      bg: STATUS_STYLES.PREPAID.cell,
      textAccent: STATUS_STYLES.PREPAID.strong,
      subText: amountAgorot !== undefined ? `₪${Math.round(amountAgorot / 100)}` : undefined,
    },
    PARTIAL: {
      label: 'חלקי',
      icon: <span className="font-heading font-extrabold text-xs">½</span>,
      bg: STATUS_STYLES.PARTIAL.cell,
      textAccent: STATUS_STYLES.PARTIAL.strong,
      subText: amountAgorot !== undefined ? `₪${Math.round(amountAgorot / 100)}` : undefined,
    },
    DEBT: {
      label: 'חוב',
      icon: <AlertCircle className="w-3.5 h-3.5 stroke-[2.5]" />,
      bg: STATUS_STYLES.DEBT.cell,
      textAccent: STATUS_STYLES.DEBT.strong,
      subText: remainingDebtAgorot ? `₪${Math.round(remainingDebtAgorot / 100)}-` : undefined,
    },
    EXPECTED: {
      label: 'ה. קבע',
      icon: <Clock className="w-3.5 h-3.5 stroke-[2]" />,
      bg: STATUS_STYLES.EXPECTED.cell,
      textAccent: STATUS_STYLES.EXPECTED.strong,
      subText: expectedAgorot !== undefined ? shekels(expectedAgorot) : undefined,
    },
    UNPAID: {
      label: 'טרם',
      icon: <Circle className="w-3 h-3 stroke-[2]" />,
      bg: STATUS_STYLES.UNPAID.cell,
      textAccent: STATUS_STYLES.UNPAID.strong,
      subText: undefined,
    },
    VACANT_UNIT: {
      label: 'ריקה',
      icon: <Minus className="w-3 h-3" />,
      bg: `${DIAGONAL_STRIPE_BG} ${STATUS_STYLES.VACANT_UNIT.cell}`,
      textAccent: STATUS_STYLES.VACANT_UNIT.strong,
      subText: undefined,
    },
    NOT_RELEVANT: {
      label: '—',
      icon: <Minus className="w-3 h-3 text-sand-300" />,
      bg: STATUS_STYLES.NOT_RELEVANT.cell,
      textAccent: STATUS_STYLES.NOT_RELEVANT.strong,
      subText: undefined,
    },
    // SPEC A5 payment window: 2-12 months ahead, unpaid = open for payment (not debt)
    OPEN: {
      label: 'פתוח',
      icon: <CalendarPlus className="w-3.5 h-3.5 stroke-[2]" />,
      bg: STATUS_STYLES.OPEN.cell,
      textAccent: STATUS_STYLES.OPEN.strong,
      subText: remainingDebtAgorot ? `₪${Math.round(remainingDebtAgorot / 100)}` : undefined,
    },
    // 13+ months ahead: closed for payment, greyed out and faded
    CLOSED: {
      label: 'סגור',
      icon: <Lock className="w-3 h-3" />,
      bg: STATUS_STYLES.CLOSED.cell,
      textAccent: STATUS_STYLES.CLOSED.strong,
      subText: undefined,
    }
  }[normStatus];

  const isSplitCell =
    Array.isArray(unitBreakdown) &&
    unitBreakdown.length === 2 &&
    normStatus !== 'NOT_RELEVANT' &&
    normStatus !== 'CLOSED'; // closed months: no split-apartment divider lines

  if (isSplitCell) {
    const paidLabel = normStatus === 'EXPECTED' && expectedAgorot !== undefined ? shekels(expectedAgorot) : shekels(amountAgorot ?? 0);
    const isXs = size === 'xs';
    const splitSummaryTitle =
      title ||
      `${config.label} · ${unitBreakdown
        .map(
          (u, i) =>
            `יחידה ${unitLetterOf({ id: u.unitId, letter: u.unitLabel }, i)}: ₪${Math.round(u.chargeAgorot / 100)}${
              u.striped ? ' (ריקה)' : u.isTransitionHalf ? ' (מעבר)' : ''
            }`
        )
        .join(' | ')} · ${normStatus === 'EXPECTED' ? 'צפוי' : 'שולם'}: ${paidLabel}`;

    const splitSizeClasses = {
      xs: 'p-0.5 w-full desk:min-w-0 text-[11px]',
      sm: 'p-1 min-w-[74px] text-[11px]',
      md: 'p-1.5 min-w-[92px] text-xs',
      lg: 'p-2 min-w-[112px] text-xs'
    }[size];

    return (
      <div
        role={interactive ? 'button' : undefined}
        tabIndex={interactive ? 0 : undefined}
        onClick={interactive ? onClick : undefined}
        onKeyDown={
          interactive && onClick
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onClick();
                }
              }
            : undefined
        }
        title={splitSummaryTitle}
        data-split-cell="true"
        className={`
          motif-arched-sm border flex flex-col items-stretch justify-between text-center transition-all duration-150 select-none gap-0.5
          ${config.bg}
          ${splitSizeClasses}
          ${interactive ? 'cursor-pointer hover:shadow-md hover:scale-[1.02] active:scale-[0.98]' : ''}
          ${selected ? 'ring-2 ring-brand-700 ring-offset-1 shadow-sm' : ''}
          ${className}
        `}
      >
        {/* Top row: apartment status icon + label */}
        <div className="flex items-center justify-center gap-1 leading-none">
          <span className="shrink-0">{config.icon}</span>
          <span className={config.textAccent}>{config.label}</span>
        </div>

        {/* Middle joined rectangle divided into two halves (א | ב), stacking on narrow phones */}
        <div className={`flex flex-col divide-y divide-current/25 border border-current/25 rounded-md overflow-hidden bg-white/45 w-full ${
          isXs ? '' : 'sm:flex-row sm:divide-y-0 sm:divide-x sm:divide-x-reverse'
        }`}>
          {unitBreakdown.map((u, i) => (
            <div
              key={u.unitId}
              data-unit-label={unitLetterOf({ id: u.unitId, letter: u.unitLabel }, i)}
              data-unit-striped={u.striped ? 'true' : 'false'}
              className={`flex-1 ${isXs ? 'px-0.5 py-0' : 'px-1 py-0.5'} flex items-center justify-center gap-0.5 leading-tight whitespace-nowrap ${
                u.striped ? DIAGONAL_STRIPE_BG : ''
              }`}
            >
              <span className="font-extrabold opacity-80 text-[11px]">{unitLetterOf({ id: u.unitId, letter: u.unitLabel }, i)}</span>
              <span className="font-heading font-bold tabular-nums text-[11px]">
                ₪{Math.round(u.chargeAgorot / 100)}
              </span>
            </div>
          ))}
        </div>

        {/* Bottom row: apartment total paid for the month */}
        <div className="font-heading text-[11px] font-extrabold leading-tight tabular-nums opacity-95">
          {size === 'sm' || isXs ? paidLabel : `${normStatus === 'EXPECTED' ? 'צפוי' : 'שולם'} ${paidLabel}`}
        </div>
      </div>
    );
  }

  const sizeClasses = {
    xs: 'px-0.5 py-1 desk:min-h-[34px] w-full desk:min-w-0 text-[11px]',
    sm: 'p-1 desk:min-h-[34px] min-w-[50px] text-[11px]',
    md: 'p-1.5 min-h-[46px] min-w-[62px] text-xs',
    lg: 'p-2 min-h-[58px] min-w-[76px] text-xs'
  }[size];

  return (
    <div
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      onClick={interactive ? onClick : undefined}
      onKeyDown={
        interactive && onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      title={title || `${config.label}${config.subText ? ` (${config.subText})` : ''}`}
      className={`
        motif-arched-sm border flex flex-col items-center justify-center text-center transition-all duration-150 select-none
        ${config.bg}
        ${sizeClasses}
        ${interactive ? 'cursor-pointer hover:shadow-md hover:scale-[1.03] active:scale-[0.98]' : ''}
        ${selected ? 'ring-2 ring-brand-700 ring-offset-1 shadow-sm' : ''}
        ${className}
      `}
    >
      <div className="flex items-center justify-center gap-1 leading-none">
        <span className="shrink-0">{config.icon}</span>
        <span className={config.textAccent}>{config.label}</span>
      </div>
      {config.subText && (
        <span className="font-heading text-[11px] mt-0.5 leading-tight opacity-90 tabular-nums">
          {config.subText}
        </span>
      )}
    </div>
  );
};
