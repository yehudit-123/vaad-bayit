import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Apartment, OwnerAccount, SplitUnitMonthBreakdown } from '../../../types';
import { entranceLabel } from '../../../domain/apartmentLabel';
import { entranceStyle } from '../../../theme/entranceColors';
import { AptLabel } from '../../common/AptLabel';
import { StatusCell } from '../../common/StatusCell';

export interface MonthViewCell {
  status: React.ComponentProps<typeof StatusCell>['status'];
  amountAgorot: number;
  remainingDebtAgorot: number;
  requiredAmountAgorot: number;
  unitBreakdown?: SplitUnitMonthBreakdown[];
}

/**
 * Payments calendar on a phone: one month at a time with a month switcher, every apartment in one
 * row (apartment, owner, the month's cell, balance), grouped by entrance. The year table needs
 * sideways scrolling on a phone; here the whole building fits the width and each cell is a large
 * tap target. Same data and click handling as the year table (CalendarPaymentsScreen).
 */
export const CalendarMonthView: React.FC<{
  month: string;
  monthNames: string[];
  /** The neighbouring months (null at the ends of the viewable years); may be in another year. */
  prevMonth: string | null;
  nextMonth: string | null;
  onChangeMonth: (month: string) => void;
  paidCount: number;
  totalApartments: number;
  incomeText: string;
  expensesText: string;
  entranceBlocks: { entranceId: string; apartments: Apartment[] }[];
  ownerOf: (apt: Apartment) => OwnerAccount | undefined;
  balanceOf: (owner: OwnerAccount | undefined) => number;
  formatMoney: (agorot: number) => string;
  cellOf: (apt: Apartment, month: string) => MonthViewCell;
  isSelected: (apt: Apartment, month: string) => boolean;
  onCellClick: (apt: Apartment, owner: OwnerAccount | undefined, month: string) => void;
  onSelectOwnerCard: (ownerId: string) => void;
}> = ({
  month,
  monthNames,
  prevMonth,
  nextMonth,
  onChangeMonth,
  paidCount,
  totalApartments,
  incomeText,
  expensesText,
  entranceBlocks,
  ownerOf,
  balanceOf,
  formatMoney,
  cellOf,
  isSelected,
  onCellClick,
  onSelectOwnerCard
}) => {
  const monthName = `${monthNames[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

  return (
    <div className="bg-white rounded-3xl border border-sand-200/90 shadow-soft overflow-hidden" data-testid="calendar-month-view" data-month={month}>
      {/* Month switcher */}
      <div className="flex items-center justify-between gap-2 p-2 border-b border-sand-200 bg-sand-50">
        <button
          type="button"
          onClick={() => prevMonth && onChangeMonth(prevMonth)}
          disabled={!prevMonth}
          aria-label="החודש הקודם"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-sand-700 hover:bg-sand-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
        <div className="text-center min-w-0">
          <div className="font-heading font-extrabold text-lg text-sand-900" aria-live="polite">{monthName}</div>
          <div className="text-xs font-semibold text-brand-800 tabular-nums">
            {paidCount} מתוך {totalApartments} דירות שילמו
          </div>
        </div>
        <button
          type="button"
          onClick={() => nextMonth && onChangeMonth(nextMonth)}
          disabled={!nextMonth}
          aria-label="החודש הבא"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-sand-700 hover:bg-sand-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 p-3 text-xs border-b border-sand-200">
        <div className="rounded-xl bg-success-50 border border-success-200 px-3 py-2">
          <div className="font-bold text-success-800">הכנסות החודש</div>
          <div className="font-heading font-extrabold text-sm text-success-900 tabular-nums">{incomeText}</div>
        </div>
        <div className="rounded-xl bg-sand-50 border border-sand-200 px-3 py-2">
          <div className="font-bold text-sand-600">הוצאות החודש</div>
          <div className="font-heading font-extrabold text-sm text-sand-800 tabular-nums">{expensesText}</div>
        </div>
      </div>

      {entranceBlocks.map((block) => {
        const style = entranceStyle(block.entranceId);
        return (
          <section key={block.entranceId}>
            <div
              className={`bg-sand-100 px-4 py-2 font-heading font-extrabold text-sm ${style?.stripe ?? ''} ${style?.text ?? 'text-brand-900'}`}
              data-entrance-divider={block.entranceId}
              role="heading"
              aria-level={3}
            >
              כניסה {entranceLabel(block.entranceId)} ({block.apartments.length} דירות)
            </div>
            <ul className="divide-y divide-sand-100">
              {block.apartments.map((apt) => {
                const owner = ownerOf(apt);
                const balance = balanceOf(owner);
                const cell = cellOf(apt, month);
                return (
                  <li key={apt.id} data-apartment-row={apt.id} className="flex items-center gap-3 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-heading font-bold text-sm text-sand-900">
                        <AptLabel apt={apt} />
                        {apt.isSplit && <span className="mr-1.5 text-[11px] font-semibold text-accent-700">מפוצלת (a | b)</span>}
                      </div>
                      {owner ? (
                        <button
                          type="button"
                          onClick={() => onSelectOwnerCard(owner.id)}
                          className="block max-w-full truncate text-right text-xs font-bold text-brand-800 hover:underline cursor-pointer min-h-[44px] py-1"
                        >
                          {owner.name}
                        </button>
                      ) : (
                        <span className="text-xs text-sand-500">לא שויך</span>
                      )}
                      <div className="text-[11px] tabular-nums" dir="ltr" style={{ textAlign: 'right' }}>
                        <span className={balance < 0 ? 'text-danger-700 font-bold' : balance > 0 ? 'text-brand-900 font-bold' : 'text-sand-600'}>
                          {formatMoney(balance)}
                        </span>
                      </div>
                    </div>
                    <div className="shrink-0" data-month-cell={month}>
                      <StatusCell
                        status={cell.status}
                        amountAgorot={cell.amountAgorot}
                        remainingDebtAgorot={cell.remainingDebtAgorot}
                        requiredAmountAgorot={cell.requiredAmountAgorot}
                        unitBreakdown={cell.unitBreakdown}
                        size="md"
                        interactive
                        selected={isSelected(apt, month)}
                        onClick={() => onCellClick(apt, owner, month)}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
};
