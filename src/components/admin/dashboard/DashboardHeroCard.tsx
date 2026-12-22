import React from 'react';
import { Button } from '../../common/Button';
import { NavigationTab } from '../../layout/SideNav';
import { DashboardLiveSummary } from '../../../types';
import { computeBankReconciliationDiff } from '../../../domain/ownershipSettlement';
import { formatAgorot } from '../../../utils/money';
import { Upload, AlertTriangle, CheckCircle2, Landmark, Calculator } from 'lucide-react';
import { BuildingNameText } from '../../common/BuildingNameText';

export interface DashboardHeroCardProps {
  currentMonth: string;
  systemBalanceAgorot: number;
  liveSummary?: DashboardLiveSummary | null;
  progressPct: number;
  collectedAgorot: number;
  expectedTotalAgorot: number;
  thisMonthExpensesAgorot: number;
  expectedRecurringMonthlyAgorot: number;
  missingRecurringCount: number;
  totalDebtAgorot: number;
  apartmentsWithDebtCount: number;
  pendingStandingOrderDebtAgorot?: number;
  pendingStandingOrderApartmentsCount?: number;
  onNavigateTab: (tab: NavigationTab) => void;
}

export const DashboardHeroCard: React.FC<DashboardHeroCardProps> = ({
  currentMonth,
  systemBalanceAgorot,
  liveSummary,
  progressPct,
  collectedAgorot,
  expectedTotalAgorot,
  thisMonthExpensesAgorot,
  expectedRecurringMonthlyAgorot,
  missingRecurringCount,
  totalDebtAgorot,
  apartmentsWithDebtCount,
  pendingStandingOrderDebtAgorot = 0,
  pendingStandingOrderApartmentsCount = 0,
  onNavigateTab
}) => {
  const latestImport = liveSummary?.bankImport?.latestImport || null;
  const bankDateLabel = latestImport
    ? latestImport.dateRangeEnd || latestImport.createdAt.slice(0, 10)
    : null;

  const reconciliation = computeBankReconciliationDiff(
    systemBalanceAgorot,
    latestImport ? latestImport.closingBalanceAgorot : null
  );

  return (
    <div className="lg:col-span-2 bg-gradient-to-br from-brand-900 via-brand-800 to-brand-950 text-white rounded-3xl p-6 sm:p-8 shadow-card flex flex-col justify-between border border-brand-700/60 relative overflow-hidden">
      <div className="absolute -top-24 -left-24 w-80 h-80 bg-brand-500/10 rounded-full blur-3xl pointer-events-none" />

      <div className="space-y-4">
        {/* Top Row: Heading & Quick Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-brand-200 text-xs sm:text-sm font-semibold tracking-wide">
              מצב קופת <BuildingNameText committee /> · מזרחי-טפחות
            </p>
          </div>
          <div className="flex items-center gap-2">
            {/* QA #12: light text and border on the dark hero card (the outline variant is dark blue). */}
            <button
              type="button"
              onClick={() => onNavigateTab('bank-import')}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-full border-2 border-brand-200/80 bg-white/10 text-white text-xs font-semibold hover:bg-white/20 transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <Upload className="w-4 h-4" />
              העלאת קובץ בנק
            </button>
            <Button
              variant="accent"
              size="sm"
              onClick={() => onNavigateTab('expenses')}
              className="text-xs"
            >
              הוצאות ותקציב
            </Button>
          </div>
        </div>

        {/* Dual Balance Comparison Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* 1. Last Bank Closing Balance */}
          <div className="bg-brand-950/55 rounded-2xl p-4 border border-brand-700/50">
            <div className="flex items-center justify-between gap-2 text-xs text-brand-200 font-semibold">
              <span className="flex items-center gap-1.5">
                <Landmark className="w-4 h-4 text-brand-300 shrink-0" />
                <span>יתרת סגירה אחרונה בבנק</span>
              </span>
              {bankDateLabel && (
                <span className="font-mono text-[12px] text-brand-300">
                  נכון ל-{bankDateLabel}
                </span>
              )}
            </div>
            {reconciliation.hasBankBalance && reconciliation.bankClosingBalanceAgorot !== null ? (
              <p className="font-heading text-2xl sm:text-3xl font-extrabold text-white mt-1.5 tabular-nums">
                {formatAgorot(reconciliation.bankClosingBalanceAgorot)}
              </p>
            ) : (
              <div className="mt-2">
                <p className="font-heading text-lg font-bold text-brand-200">
                  טרם בוצע ייבוא דף בנק
                </p>
                <button
                  type="button"
                  onClick={() => onNavigateTab('bank-import')}
                  className="text-xs text-accent-300 hover:text-accent-200 underline mt-0.5 cursor-pointer"
                >
                  לחצו להעלאת דף בנק ראשון
                </button>
              </div>
            )}
          </div>

          {/* 2. System Computed Balance */}
          <div className="bg-brand-950/55 rounded-2xl p-4 border border-brand-700/50">
            <div className="flex items-center justify-between gap-2 text-xs text-brand-200 font-semibold">
              <span className="flex items-center gap-1.5">
                <Calculator className="w-4 h-4 text-brand-300 shrink-0" />
                <span>יתרה מחושבת במערכת</span>
              </span>
              <span className="text-[12px] text-brand-300">כרטסת בניכוי הוצאות</span>
            </div>
            <p className="font-heading text-2xl sm:text-3xl font-extrabold text-white mt-1.5 tabular-nums">
              {formatAgorot(reconciliation.systemBalanceAgorot)}
            </p>
          </div>
        </div>

        {/* Reconciliation Difference Highlight Banner (Color + Icon + Text) */}
        {reconciliation.hasBankBalance && (
          reconciliation.isMatched ? (
            <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-2xl bg-success-500/20 border border-success-400/40 text-success-100 text-xs font-semibold">
              <CheckCircle2 className="w-4 h-4 text-success-300 shrink-0" />
              <span>התאמת בנק מלאה: יתרת הסגירה בבנק תואמת במדויק ליתרה המחושבת במערכת (פער ₪0.00).</span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-warning-500/20 border border-warning-300/60 text-warning-50 text-xs">
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="w-5 h-5 text-warning-300 shrink-0 mt-0.5" />
                <div>
                  <p className="font-heading font-bold text-sm text-warning-100 tabular-nums">
                    זוהה פער בהתאמה בין הבנק למערכת: {reconciliation.differenceAgorot > 0 ? '+' : ''}
                    {formatAgorot(reconciliation.differenceAgorot)}
                  </p>
                  <p className="text-[12px] text-warning-100/90 mt-0.5">
                    {reconciliation.differenceAgorot > 0
                      ? 'יתרת המערכת גבוהה מיתרת הבנק — בדקו הוצאות שטרם נרשמו או תנועות שלא יובאו.'
                      : 'יתרת הבנק גבוהה מיתרת המערכת — בדקו תקבולים שטרם שויכו לדיירים או תאריך ייבוא.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('bank-import')}
                className="px-3 py-1.5 rounded-xl bg-warning-400/25 hover:bg-warning-400/35 border border-warning-200/50 text-warning-50 font-bold text-xs whitespace-nowrap shrink-0 cursor-pointer transition"
              >
                בדיקת תנועות בנק
              </button>
            </div>
          )
        )}
      </div>

      {/* Bottom 3 Operational Metric Tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 mt-6 pt-5 border-t border-brand-700/60">
        <div className="bg-brand-950/60 rounded-2xl p-4 border border-brand-700/40 space-y-2">
          <div className="flex justify-between items-center text-xs">
            <span className="text-brand-200 font-medium">גביית החודש</span>
            <span className="font-heading font-bold text-brand-100 tabular-nums">
              {progressPct}%
            </span>
          </div>
          <p className="font-heading text-lg font-bold text-white tabular-nums">
            {formatAgorot(collectedAgorot)}
            <span className="text-xs font-normal text-brand-300 mr-1.5">
              מתוך {formatAgorot(expectedTotalAgorot)}
            </span>
          </p>
          <div className="w-full bg-brand-900 rounded-full h-2 overflow-hidden">
            <div
              className="bg-success-400 h-2 rounded-full transition-all duration-500"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigateTab('expenses')}
          className="text-right bg-brand-950/60 hover:bg-brand-950/80 rounded-2xl p-4 border border-brand-700/40 space-y-1 transition cursor-pointer"
        >
          <span className="text-brand-200 font-medium text-xs">הוצאות החודש ({currentMonth})</span>
          <p className="font-heading text-lg font-bold text-white tabular-nums">
            {formatAgorot(thisMonthExpensesAgorot)}
          </p>
          <p className="text-[12px] text-brand-300 tabular-nums">
            צפי קבועות: {formatAgorot(expectedRecurringMonthlyAgorot)}
            {missingRecurringCount > 0 ? ` · ${missingRecurringCount} חסרות` : ''}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('calendar-payments')}
          data-testid="dashboard-hero-debt-tile"
          className="text-right bg-brand-950/60 hover:bg-brand-950/80 rounded-2xl p-4 border border-brand-700/40 space-y-1 transition cursor-pointer"
        >
          <span className="text-brand-200 font-medium text-xs">חוב פתוח (בפיגור)</span>
          <p className="font-heading text-lg font-bold text-danger-300 tabular-nums">
            {formatAgorot(totalDebtAgorot)}
          </p>
          <div className="text-[12px] space-y-0.5 pt-0.5 border-t border-brand-800/70">
            <p className="text-danger-200 font-semibold tabular-nums">
              בפיגור: {formatAgorot(totalDebtAgorot)} ({apartmentsWithDebtCount} דירות)
            </p>
            <p className="text-brand-200 tabular-nums">
              ממתין להוראת קבע: {formatAgorot(pendingStandingOrderDebtAgorot)}
              {pendingStandingOrderApartmentsCount > 0 ? ` (${pendingStandingOrderApartmentsCount} דירות)` : ''}
            </p>
          </div>
        </button>
      </div>
    </div>
  );
};
