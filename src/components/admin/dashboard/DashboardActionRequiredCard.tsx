import React from 'react';
import { Card } from '../../common/Card';
import { NavigationTab } from '../../layout/SideNav';
import { DashboardLiveSummary, RecurringExpenseAlert } from '../../../types';
import {
  AlertCircle,
  Upload,
  ChevronLeft,
  Wrench,
  Clock,
  CheckCircle2,
  Repeat
} from 'lucide-react';

export interface DashboardActionRequiredCardProps {
  currentMonth: string;
  missingRecurringAlerts: RecurringExpenseAlert[];
  liveSummary?: DashboardLiveSummary | null;
  apartmentsWithDebtCount: number;
  totalDebtAgorot: number;
  pendingStandingOrderDebtAgorot?: number;
  onNavigateTab: (tab: NavigationTab) => void;
}

function formatILS(agorot: number): string {
  return new Intl.NumberFormat('he-IL', {
    style: 'currency',
    currency: 'ILS',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(agorot / 100);
}

export const DashboardActionRequiredCard: React.FC<DashboardActionRequiredCardProps> = ({
  currentMonth,
  missingRecurringAlerts,
  liveSummary,
  apartmentsWithDebtCount,
  totalDebtAgorot,
  pendingStandingOrderDebtAgorot = 0,
  onNavigateTab
}) => {
  const bankInfo = liveSummary?.bankImport;
  const callsInfo = liveSummary?.serviceCalls;
  const standingOrdersInfo = liveSummary?.unconfirmedStandingOrders;

  const hasAnyPendingTask =
    missingRecurringAlerts.length > 0 ||
    Boolean(bankInfo?.hasDraft) ||
    Boolean(bankInfo && !bankInfo.importedThisMonth) ||
    (callsInfo?.totalOpen || 0) > 0 ||
    (standingOrdersInfo?.count || 0) > 0 ||
    pendingStandingOrderDebtAgorot > 0 ||
    apartmentsWithDebtCount > 0;

  return (
    <Card
      title="דורש טיפול"
      subtitle="התראות אמת מהבנק, הוצאות קבועות, קריאות שירות וחובות"
    >
      <div className="space-y-3">
        {/* Recurring expense missing alerts */}
        {missingRecurringAlerts.length > 0 && (
          <button
            type="button"
            onClick={() => onNavigateTab('expenses')}
            className="w-full text-right flex items-start gap-3 p-3 bg-danger-50/90 hover:bg-danger-100/70 border border-danger-200 rounded-2xl cursor-pointer transition"
          >
            <div className="w-10 h-10 motif-arched bg-danger-600 text-white flex items-center justify-center shrink-0">
              <Repeat className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-heading font-bold text-sm text-danger-950">
                {missingRecurringAlerts.length} הוצאות קבועות חסרות בדף הבנק
              </p>
              <p className="text-xs text-danger-800 mt-0.5 truncate">
                {missingRecurringAlerts.map((a) => a.recurring.title).join(', ')}
              </p>
            </div>
            <ChevronLeft className="w-4 h-4 text-danger-700 self-center shrink-0" />
          </button>
        )}

        {/* Bank import tasks (unfinished draft OR no import this month) */}
        {bankInfo?.hasDraft ? (
          <button
            type="button"
            onClick={() => onNavigateTab('bank-import')}
            className="w-full text-right flex items-start gap-3 p-3 bg-accent-50/90 hover:bg-accent-100/70 border border-accent-200 rounded-2xl cursor-pointer transition"
          >
            <div className="w-10 h-10 motif-arched bg-accent-600 text-white flex items-center justify-center shrink-0">
              <Upload className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-heading font-bold text-sm text-accent-950">
                טיוטת ייבוא בנק ממתינה לאישור
              </p>
              <p className="text-xs text-accent-800 mt-0.5">
                {bankInfo.draftUnmatchedCount} שורות דורשות שיוך מתוך {bankInfo.draftTotalRows} תנועות
              </p>
            </div>
            <ChevronLeft className="w-4 h-4 text-accent-700 self-center shrink-0" />
          </button>
        ) : bankInfo && !bankInfo.importedThisMonth ? (
          <button
            type="button"
            onClick={() => onNavigateTab('bank-import')}
            className="w-full text-right flex items-start gap-3 p-3 bg-brand-50/80 hover:bg-brand-100/70 border border-brand-200 rounded-2xl cursor-pointer transition"
          >
            <div className="w-10 h-10 motif-arched bg-brand-700 text-white flex items-center justify-center shrink-0">
              <Upload className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-heading font-bold text-sm text-brand-950">
                ייבוא דף בנק חודשי ({currentMonth})
              </p>
              <p className="text-xs text-brand-800 mt-0.5">
                טרם בוצע ייבוא תנועות בנק לחודש הנוכחי
              </p>
            </div>
            <ChevronLeft className="w-4 h-4 text-brand-700 self-center shrink-0" />
          </button>
        ) : null}

        {/* Open service calls */}
        {callsInfo && callsInfo.totalOpen > 0 && (
          <button
            type="button"
            onClick={() => onNavigateTab('service-calls')}
            className="w-full text-right flex items-start gap-3 p-3 bg-brand-50/80 hover:bg-brand-100/70 border border-brand-200 rounded-2xl cursor-pointer transition"
          >
            <div className="w-10 h-10 motif-arched bg-brand-700 text-white flex items-center justify-center shrink-0">
              <Wrench className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-heading font-bold text-sm text-brand-950">
                {callsInfo.newCount > 0
                  ? `${callsInfo.newCount} קריאות שירות חדשות`
                  : `${callsInfo.inProgressCount} קריאות שירות בטיפול`}
              </p>
              <p className="text-xs text-brand-800 mt-0.5 truncate">
                {callsInfo.latestOpen[0]?.description || `סה״כ ${callsInfo.totalOpen} קריאות פתוחות`}
              </p>
            </div>
            <ChevronLeft className="w-4 h-4 text-brand-700 self-center shrink-0" />
          </button>
        )}

        {/* Unconfirmed standing orders */}
        {((standingOrdersInfo && standingOrdersInfo.count > 0) || pendingStandingOrderDebtAgorot > 0) && (
          <button
            type="button"
            onClick={() => onNavigateTab('calendar-payments')}
            className="w-full text-right flex items-start gap-3 p-3 bg-brand-50/70 hover:bg-brand-100/70 border border-brand-200 rounded-2xl cursor-pointer transition"
          >
            <div className="w-10 h-10 motif-arched bg-brand-700 text-white flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-heading font-bold text-sm text-brand-950">
                ממתין להוראת קבע
                {standingOrdersInfo && standingOrdersInfo.count > 0 ? ` (${standingOrdersInfo.count})` : ''}
              </p>
              <p className="text-xs text-brand-800 mt-0.5 tabular-nums">
                סה״כ {formatILS(pendingStandingOrderDebtAgorot || standingOrdersInfo?.totalAgorot || 0)}
                {standingOrdersInfo && standingOrdersInfo.overdueCount > 0
                  ? ` · ${standingOrdersInfo.overdueCount} מעל ${standingOrdersInfo.alertDays} ימים`
                  : ''}
              </p>
            </div>
            <ChevronLeft className="w-4 h-4 text-brand-700 self-center shrink-0" />
          </button>
        )}

        {/* Apartments in arrears */}
        {apartmentsWithDebtCount > 0 && (
          <button
            type="button"
            onClick={() => onNavigateTab('calendar-payments')}
            className="w-full text-right flex items-start gap-3 p-3 bg-danger-50/80 hover:bg-danger-100/70 border border-danger-200/80 rounded-2xl cursor-pointer transition"
          >
            <div className="w-10 h-10 motif-arched bg-danger-600 text-white flex items-center justify-center shrink-0">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-heading font-bold text-sm text-danger-950">
                {apartmentsWithDebtCount} דירות בפיגור
              </p>
              <p className="text-xs text-danger-800 mt-0.5 tabular-nums">
                בפיגור: {formatILS(totalDebtAgorot)}
              </p>
            </div>
            <ChevronLeft className="w-4 h-4 text-danger-700 self-center shrink-0" />
          </button>
        )}

        {!hasAnyPendingTask && (
          <div className="flex items-center gap-3 p-4 bg-success-50 border border-success-200 rounded-2xl text-success-900">
            <CheckCircle2 className="w-6 h-6 text-success-600 shrink-0" />
            <div>
              <p className="font-heading font-bold text-sm">הכל מעודכן ותקין</p>
              <p className="text-xs text-success-800">אין משימות פתוחות או התראות חסרות כרגע.</p>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
};
