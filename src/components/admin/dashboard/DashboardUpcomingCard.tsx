import React, { useMemo } from 'react';
import { Repeat, Landmark, Calendar, CheckCircle2 } from 'lucide-react';
import { BuildingExpense, OwnerAccount, RecurringExpense } from '../../../types';
import { getUpcomingRecurringItems } from '../../../domain/expensesAndBudget';
import { formatAgorot } from '../../../utils/money';
import { Card } from '../../common/Card';
import { DateChip } from '../../common/DateChip';
import { NavigationTab } from '../../layout/SideNav';

export interface DashboardUpcomingCardProps {
  currentMonth: string;
  nextMonth: string;
  nextMonthExpectedIncomeAgorot: number;
  apartmentsCount: number;
  owners: OwnerAccount[];
  recurringExpenses: RecurringExpense[];
  expenses: BuildingExpense[];
  onNavigateTab: (tab: NavigationTab) => void;
}

interface UpcomingCardItem {
  id: string;
  date: string;
  title: string;
  description: string;
  kind: 'recurring' | 'standing_order' | 'billing';
  badge?: string;
  tab: NavigationTab;
}

export const DashboardUpcomingCard: React.FC<DashboardUpcomingCardProps> = ({
  currentMonth,
  nextMonth,
  nextMonthExpectedIncomeAgorot,
  apartmentsCount,
  owners,
  recurringExpenses,
  expenses,
  onNavigateTab
}) => {
  const items = useMemo<UpcomingCardItem[]>(() => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const todayDay = parseInt(todayIso.slice(8, 10), 10) || 1;
    const list: UpcomingCardItem[] = [];

    // 1. Real upcoming recurring expenses (gardening, cleaning, etc.)
    const upcomingRecurring = getUpcomingRecurringItems(recurringExpenses, expenses, todayIso);
    for (const item of upcomingRecurring.slice(0, 4)) {
      list.push({
        id: `rec-${item.recurring.id}`,
        date: item.dueDate,
        title: `הוצאה קבועה: ${item.recurring.title}`,
        description: `${item.recurring.category} · צפי ${formatAgorot(item.recurring.expectedAmountAgorot)}`,
        kind: 'recurring',
        badge: item.alreadyPaid ? 'שולם' : 'צפוי',
        tab: 'expenses'
      });
    }

    // 2. Real active standing orders grouped by dayOfMonth
    const soGroups = new Map<number, { count: number; totalAgorot: number }>();
    for (const owner of owners) {
      if (owner.standingOrder?.active) {
        const day = Math.min(28, Math.max(1, owner.standingOrder.dayOfMonth || 10));
        const curr = soGroups.get(day) || { count: 0, totalAgorot: 0 };
        curr.count += 1;
        curr.totalAgorot += Math.round(owner.standingOrder.amountAgorot || 0);
        soGroups.set(day, curr);
      }
    }

    Array.from(soGroups.entries())
      .sort((a, b) => a[0] - b[0])
      .slice(0, 2)
      .forEach(([day, info]) => {
        const month = day >= todayDay ? currentMonth : nextMonth;
        const dateStr = `${month}-${String(day).padStart(2, '0')}`;
        list.push({
          id: `so-${dateStr}`,
          date: dateStr,
          title: `חיוב הוראות קבע (${info.count} חשבונות)`,
          description: `צפי גבייה אוטומטית בסך ${formatAgorot(info.totalAgorot)}`,
          kind: 'standing_order',
          tab: 'calendar-payments'
        });
      });

    // 3. Next month billing generation with real computed total
    list.push({
      id: `billing-${nextMonth}`,
      date: `${nextMonth}-01`,
      title: `הפקת חיובי חודש ${nextMonth}`,
      description: `${apartmentsCount} דירות · צפי חיוב כולל ${formatAgorot(nextMonthExpectedIncomeAgorot)}`,
      kind: 'billing',
      tab: 'rates-settings'
    });

    return list.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6);
  }, [
    currentMonth,
    nextMonth,
    nextMonthExpectedIncomeAgorot,
    apartmentsCount,
    owners,
    recurringExpenses,
    expenses
  ]);

  return (
    <Card
      title="בשבועות הקרובים"
      subtitle="הוצאות קבועות צפויות, הוראות קבע פעילות והפקת חיובי החודש הבא"
    >
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onNavigateTab(item.tab)}
            className="text-right p-4 bg-white hover:bg-brand-50/40 border border-sand-200 hover:border-brand-300 rounded-2xl space-y-2 shadow-2xs transition cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2">
              <DateChip date={item.date} size="sm" />
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-sand-500">
                {item.kind === 'recurring' && <Repeat className="w-3.5 h-3.5 text-accent-600" />}
                {item.kind === 'standing_order' && <Landmark className="w-3.5 h-3.5 text-brand-700" />}
                {item.kind === 'billing' && <Calendar className="w-3.5 h-3.5 text-sand-600" />}
                {item.badge === 'שולם' ? (
                  <span className="inline-flex items-center gap-1 text-success-700">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    שולם
                  </span>
                ) : (
                  <span>
                    {item.kind === 'recurring'
                      ? 'הוצאה קבועה'
                      : item.kind === 'standing_order'
                        ? 'הוראת קבע'
                        : 'חיוב חודשי'}
                  </span>
                )}
              </span>
            </div>
            <h5 className="font-heading font-bold text-sm text-sand-900">{item.title}</h5>
            <p className="text-xs text-sand-600 tabular-nums">{item.description}</p>
          </button>
        ))}
      </div>
    </Card>
  );
};
