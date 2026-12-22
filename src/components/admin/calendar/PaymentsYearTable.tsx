import React, { useLayoutEffect, useRef, useState } from 'react';
import type { Apartment, OwnerAccount } from '../../../types';
import { entranceLabel } from '../../../domain/apartmentLabel';
import { entranceStyle } from '../../../theme/entranceColors';
import { AptLabel } from '../../common/AptLabel';
import { StatusCell } from '../../common/StatusCell';
import type { MonthViewCell } from './CalendarMonthView';

export interface MonthStat {
  paidCount: number;
  incomeAgorot: number;
  expensesAgorot: number;
}

/**
 * Payments calendar from 768px: the year table, strictly one row per apartment, grouped by entrance,
 * with monthly income / expense totals. Same data and click handling as the phone month view
 * (CalendarMonthView); the parent CalendarPaymentsScreen owns all state.
 */
export const PaymentsYearTable: React.FC<{
  yearMonths: string[];
  monthNames: string[];
  monthStats: { [month: string]: MonthStat };
  selectedMonth: string | null;
  onSelectMonth: (month: string) => void;
  totalApartments: number;
  entranceBlocks: { entranceId: string; apartments: Apartment[] }[];
  ownerOf: (apt: Apartment) => OwnerAccount | undefined;
  balanceOf: (owner: OwnerAccount | undefined) => number;
  formatMoney: (agorot: number) => string;
  cellOf: (apt: Apartment, month: string) => MonthViewCell;
  isSelected: (apt: Apartment, month: string) => boolean;
  onCellClick: (apt: Apartment, owner: OwnerAccount | undefined, month: string) => void;
  onSelectOwnerCard: (ownerId: string) => void;
  incomeTotalAgorot: number;
  expensesTotalAgorot: number;
}> = ({
  yearMonths,
  monthNames,
  monthStats,
  selectedMonth,
  onSelectMonth,
  totalApartments,
  entranceBlocks,
  ownerOf,
  balanceOf,
  formatMoney,
  cellOf,
  isSelected,
  onCellClick,
  onSelectOwnerCard,
  incomeTotalAgorot,
  expensesTotalAgorot
}) => {
  // The owner-name column sticks right next to the apartment column: its offset is the apartment
  // column's real width, measured, so the two sticky columns never cover the first month (QA feedback #4).
  const aptHeaderRef = useRef<HTMLTableCellElement | null>(null);
  const [aptColWidth, setAptColWidth] = useState(96);
  useLayoutEffect(() => {
    const el = aptHeaderRef.current;
    if (!el) return;
    const measure = () => setAptColWidth(Math.round(el.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const ownerColStyle = { right: aptColWidth };

  return (
    <div className="overflow-x-auto scrollbar-thin">
      {/* QA #3: fixed layout, compact name columns and 12 equal month columns, so the whole year
          fits at 1366px without sideways scrolling; narrower screens still scroll. */}
      <table className="w-full table-fixed text-right border-collapse min-w-[960px]" data-testid="payments-matrix-table">
        <thead>
          <tr className="bg-sand-100/90 text-sand-700 text-xs font-heading border-b border-sand-200">
            <th ref={aptHeaderRef} data-testid="sticky-apartment-header" className="sticky right-0 bg-sand-100 px-1 py-3 z-20 w-[68px] text-center font-bold">
              דירה
            </th>
            <th style={ownerColStyle} data-testid="sticky-owner-header" className="sticky bg-sand-100 px-2 py-3 z-20 w-[112px] font-bold border-l border-sand-200">
              בעל דירה
            </th>
            {yearMonths.map((m, idx) => {
              const stat = monthStats[m];
              const isSelected = selectedMonth === m;
              return (
                <th
                  key={m}
                  data-month-header={m}
                  onClick={() => onSelectMonth(m)}
                  className={`px-0.5 py-2 text-center transition cursor-pointer hover:bg-brand-100/60 ${
                    isSelected ? 'bg-brand-100 font-extrabold text-brand-950 ring-1 ring-brand-500' : ''
                  }`}
                >
                  <div className="font-bold text-sand-900 text-xs">
                    {monthNames[idx]}
                  </div>
                  <div className="text-[11px] text-brand-800 font-semibold mt-0.5 tabular-nums" title={`${stat.paidCount} מתוך ${totalApartments} דירות שילמו`}>
                    {stat.paidCount} מתוך {totalApartments}
                  </div>
                </th>
              );
            })}
            <th className="px-1 py-3 text-center font-bold w-[76px]">
              יתרה
            </th>
          </tr>
        </thead>

        <tbody>
          {entranceBlocks.map((block) => (
            <React.Fragment key={block.entranceId}>
              <tr className="bg-sand-100 font-heading font-extrabold text-sm border-t-4 border-white" data-entrance-divider={block.entranceId}>
                <td colSpan={15} className={`py-2 px-4 tracking-wide ${entranceStyle(block.entranceId)?.stripe ?? ''} ${entranceStyle(block.entranceId)?.text ?? 'text-brand-900'}`}>
                  כניסה {entranceLabel(block.entranceId)} ({block.apartments.length} דירות)
                </td>
              </tr>

              {block.apartments.map((apt) => {
                const owner = ownerOf(apt);
                const ownerBalance = balanceOf(owner);

                return (
                  <tr
                    key={apt.id}
                    data-apartment-row={apt.id}
                    data-split-apartment={apt.isSplit ? 'true' : 'false'}
                    className="border-b border-sand-200 hover:bg-brand-50/30 transition-colors"
                  >
                    <td className="sticky right-0 bg-white px-1 py-2 text-center font-heading font-bold text-sand-900 border-l border-sand-200 z-10">
                      <div className="text-sm whitespace-nowrap"><AptLabel apt={apt} /></div>
                      {apt.isSplit && (
                        <span className="block text-[11px] font-semibold text-accent-700 whitespace-nowrap">
                          מפוצלת (a | b)
                        </span>
                      )}
                    </td>

                    <td style={ownerColStyle} className="sticky bg-white px-2 py-2 border-l border-sand-200 z-10">
                      {owner ? (
                        <button
                          type="button"
                          onClick={() => onSelectOwnerCard(owner.id)}
                          title={owner.name}
                          className="text-brand-800 hover:text-brand-950 font-bold text-xs hover:underline text-right block truncate max-w-full cursor-pointer"
                        >
                          {owner.name}
                        </button>
                      ) : (
                        <span className="text-xs text-sand-500">לא שויך</span>
                      )}
                    </td>

                    {yearMonths.map((m) => {
                      const cellData = cellOf(apt, m);
                      const isSelectedCol = selectedMonth === m;
                      const isSelectedCell = isSelected(apt, m);

                      return (
                        <td
                          key={m}
                          data-month-cell={m}
                          className={`px-0.5 py-1 text-center border-l border-sand-100/70 align-middle ${
                            isSelectedCol ? 'bg-brand-50/50' : ''
                          }`}
                        >
                          <StatusCell
                            status={cellData.status}
                            amountAgorot={cellData.amountAgorot}
                            remainingDebtAgorot={cellData.remainingDebtAgorot}
                            requiredAmountAgorot={cellData.requiredAmountAgorot}
                            unitBreakdown={cellData.unitBreakdown}
                            size="xs"
                            interactive
                            selected={isSelectedCell}
                            onClick={() => onCellClick(apt, owner, m)}
                          />
                        </td>
                      );
                    })}

                    <td className="px-1 py-2 text-center font-heading font-bold text-[11px] tabular-nums whitespace-nowrap" dir="ltr">
                      <span
                        className={
                          ownerBalance < 0
                            ? 'text-danger-700'
                            : ownerBalance > 0
                            ? 'text-brand-900'
                            : 'text-sand-600'
                        }
                      >
                        {formatMoney(ownerBalance)}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </React.Fragment>
          ))}
        </tbody>

        <tfoot>
          <tr className="bg-sand-100/90 font-heading font-bold text-xs border-t-2 border-sand-300">
            <td colSpan={2} className="sticky right-0 bg-sand-100 p-3 text-right text-sand-900 z-10">
              סה״כ הכנסות
            </td>
            {yearMonths.map((m) => (
              <td key={m} className="px-0.5 py-2.5 text-center text-success-800 text-[11px] tabular-nums whitespace-nowrap">
                {formatMoney(monthStats[m].incomeAgorot)}
              </td>
            ))}
            <td className="px-1 py-2.5 text-center text-sand-900 text-[11px] tabular-nums whitespace-nowrap">
              {formatMoney(incomeTotalAgorot)}
            </td>
          </tr>
          <tr className="bg-sand-100/70 font-heading font-bold text-xs border-t border-sand-200">
            <td colSpan={2} className="sticky right-0 bg-sand-100 p-3 text-right text-sand-700 z-10">
              סה״כ הוצאות
            </td>
            {yearMonths.map((m) => (
              <td key={m} className="px-0.5 py-2.5 text-center text-sand-500 text-[11px] tabular-nums whitespace-nowrap" data-expenses-month={m}>
                {formatMoney(monthStats[m].expensesAgorot)}
              </td>
            ))}
            <td className="px-1 py-2.5 text-center text-sand-700 text-[11px] tabular-nums whitespace-nowrap" data-testid="calendar-expenses-total">
              {formatMoney(expensesTotalAgorot)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
};
