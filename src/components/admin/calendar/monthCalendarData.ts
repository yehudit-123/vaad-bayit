import { HDate } from '@hebcal/core';
import { movementTotalsByDay } from '../../../domain/monthMovements';
import type { CalendarDayItem } from './MonthDayGrid';

/** Day-view data for one month (YYYY-MM): weekday of the 1st, each day's Hebrew date and movement totals. */
export function buildMonthCalendarData(
  month: string,
  movements: Parameters<typeof movementTotalsByDay>[0]
): { startWeekday: number; days: CalendarDayItem[] } {
  const [y, m] = month.split('-').map(Number);
  const firstDay = new Date(y, m - 1, 1);
  const daysInMonth = new Date(y, m, 0).getDate();
  const startWeekday = firstDay.getDay();

  const days: CalendarDayItem[] = [];
  const totalsByDay = movementTotalsByDay(movements);

  for (let d = 1; d <= daysInMonth; d++) {
    const dateObj = new Date(y, m - 1, d);
    const dateStr = `${month}-${d.toString().padStart(2, '0')}`;
    const weekday = dateObj.getDay();
    const isShabbat = weekday === 6;

    let hebrewDay = '';
    try {
      const hd = new HDate(dateObj);
      hebrewDay = hd.renderGematriya(true).split(' ')[0] || d.toString();
    } catch {
      hebrewDay = d.toString();
    }

    const dayTotals = totalsByDay[dateStr];
    const inc = dayTotals?.incomeAgorot || 0;
    const exp = dayTotals?.expensesAgorot || 0;

    days.push({
      dayNumber: d,
      dateStr,
      weekday,
      hebrewDay,
      isShabbat,
      incomeAgorot: inc,
      expensesAgorot: exp,
      entriesCount: dayTotals?.count || 0
    });
  }

  return { startWeekday, days };
}
