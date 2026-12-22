import React from 'react';
import { Card } from '../../common/Card';
import { Button } from '../../common/Button';

/** One day of the month day-view (Gregorian day with its Hebrew date and totals). */
export interface CalendarDayItem {
  dayNumber: number;
  dateStr: string;
  weekday: number;
  hebrewDay: string;
  isShabbat: boolean;
  incomeAgorot: number;
  expensesAgorot: number;
  entriesCount: number;
}

interface MonthDayGridProps {
  month: string;
  data: { startWeekday: number; days: CalendarDayItem[] };
  selectedDay: string | null;
  onOpenMonth: () => void;
  onOpenDay: (dateStr: string) => void;
  formatMoney: (agorot: number) => string;
}

/** 7-column month calendar (Sunday-Saturday) with daily income and expenses. Display only. */
export const MonthDayGrid: React.FC<MonthDayGridProps> = ({
  month,
  data,
  selectedDay,
  onOpenMonth,
  onOpenDay,
  formatMoney,
}) => (
    <Card
      title={`יומן יומי מפורט - חודש ${month}`}
      subtitle="לוח חודשי 7 עמודות (ראשון-שבת), שבתות וחגים מודגשים, רישום הכנסות והוצאות לכל יום"
      action={
        <Button
          variant="outline"
          size="sm"
          onClick={onOpenMonth}
          data-testid="month-movements-button"
          className="text-xs"
        >
          פירוט תנועות החודש
        </Button>
      }
    >
      <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center text-[11px] sm:text-xs font-heading font-bold text-sand-600 mb-2">
        <div>ראשון</div>
        <div>שני</div>
        <div>שלישי</div>
        <div>רביעי</div>
        <div>חמישי</div>
        <div>שישי</div>
        <div className="text-accent-800">שבת</div>
      </div>

      {/* Phones: seven narrow columns; the amounts shrink and never spill out of their day. */}
      <div className="grid grid-cols-7 gap-1 sm:gap-2">
        {Array.from({ length: data.startWeekday || 0 }).map((_, i) => (
          <div key={`empty-${i}`} className="min-h-[85px] bg-sand-50/50 rounded-2xl border border-transparent" />
        ))}

        {data.days.map((day) => {
          const isSelected = selectedDay === day.dateStr;

          return (
            <div
              key={day.dateStr}
              onClick={() => onOpenDay(day.dateStr)}
              className={`
                min-h-[90px] min-w-0 overflow-hidden p-1 sm:p-2 motif-arched-sm border transition-all duration-150 cursor-pointer flex flex-col justify-between text-right select-none
                ${
                  day.isShabbat
                    ? 'bg-accent-50/60 border-accent-200/80 text-accent-950'
                    : 'bg-white border-sand-200 hover:border-brand-400'
                }
                ${isSelected ? 'ring-2 ring-brand-700 shadow-md border-brand-600' : ''}
              `}
            >
              <div className="flex flex-wrap items-center justify-between gap-x-1 text-xs">
                <span className="font-heading font-extrabold text-sand-900">
                  {day.dayNumber}
                </span>
                <span className="text-[11px] text-brand-800 font-semibold opacity-80">
                  {day.hebrewDay}
                </span>
              </div>

              <div className="space-y-1 text-[11px] sm:text-[11px] font-heading mt-1 min-w-0">
                {/* Phones: a small marker for income / expenses (the amounts are in the day panel);
                    from 640px the amounts themselves. */}
                {(day.incomeAgorot > 0 || day.expensesAgorot > 0) && (
                  <div className="flex gap-1 sm:hidden text-xs font-black leading-none" aria-label={`${day.incomeAgorot > 0 ? `הכנסות ${formatMoney(day.incomeAgorot)}` : ''} ${day.expensesAgorot > 0 ? `הוצאות ${formatMoney(day.expensesAgorot)}` : ''}`}>
                    {day.incomeAgorot > 0 && <span className="px-1 rounded bg-success-50 text-success-700" aria-hidden="true">+</span>}
                    {day.expensesAgorot > 0 && <span className="px-1 rounded bg-danger-50 text-danger-700" aria-hidden="true">−</span>}
                  </div>
                )}
                {day.incomeAgorot > 0 && (
                  <div className="hidden sm:block text-success-700 font-bold bg-success-50 px-1 rounded-md truncate">
                    +{formatMoney(day.incomeAgorot)}
                  </div>
                )}
                {day.expensesAgorot > 0 && (
                  <div className="hidden sm:block text-danger-700 font-bold bg-danger-50 px-1 rounded-md truncate">
                    -{formatMoney(day.expensesAgorot)}
                  </div>
                )}
                {day.entriesCount > 0 && (
                  <span className="hidden sm:block text-[11px] text-sand-500">
                    {day.entriesCount} פעולות
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
);
