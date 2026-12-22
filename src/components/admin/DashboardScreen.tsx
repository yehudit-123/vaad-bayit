import React, { useMemo, useState } from 'react';
import {
  Apartment,
  OwnerAccount,
  OwnerAccountSummary,
  BuildingSummaryDoc,
  RateRecord,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord,
  ApartmentMonthStatus,
  DashboardLiveSummary
} from '../../types';
import { compareApartments, resolveEntrance } from '../../domain/apartmentLabel';
import {
  computeAllocation,
  calculateBaseMonthlyCharge,
  getApartmentMultiplier,
  getEffectiveRate,
  getSplitApartmentUnitBreakdown,
  addMonths,
  resolveApartmentsForOwner
} from '../../domain/allocation';
import { ownerSummaryToAllocationResult } from '../../domain/summaries';
import { resolveExpenseMonth } from '../../domain/expensesAndBudget';
import { Card } from '../common/Card';
import { Button } from '../common/Button';
import { EmptyState } from '../common/EmptyState';
import { ApartmentMonthDetailsModal } from '../common/ApartmentMonthDetailsModal';
import { NavigationTab } from '../layout/SideNav';
import { DashboardEntranceStatus } from './dashboard/DashboardEntranceStatus';
import { DashboardUpcomingCard } from './dashboard/DashboardUpcomingCard';
import { DashboardActionRequiredCard } from './dashboard/DashboardActionRequiredCard';
import { DashboardHeroCard } from './dashboard/DashboardHeroCard';
import { Building, RefreshCw } from 'lucide-react';
import { STATUS_STYLES } from '../../theme/statusStyles';

export interface DashboardScreenProps {
  apartments: Apartment[];
  owners: OwnerAccount[];
  rates: RateRecord[];
  ledgerEntries: LedgerEntry[];
  occupancyRecords: OccupancyHistoryRecord[];
  ownershipRecords: OwnershipHistoryRecord[];
  liveSummary?: DashboardLiveSummary | null;
  buildingSummary?: BuildingSummaryDoc | null;
  ownerSummaries?: OwnerAccountSummary[];
  onNavigateTab: (tab: NavigationTab) => void;
  onOpenPaymentDialog: (ownerId?: string, aptId?: string, month?: string, amount?: number) => void;
  onSelectOwnerCard?: (ownerId: string) => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
}

function formatILS(agorot: number): string {
  return new Intl.NumberFormat('he-IL', {
    style: 'currency',
    currency: 'ILS',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(agorot / 100);
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  apartments,
  owners,
  rates,
  ledgerEntries,
  occupancyRecords,
  ownershipRecords,
  liveSummary,
  buildingSummary,
  ownerSummaries,
  onNavigateTab,
  onOpenPaymentDialog,
  onRefresh,
  isRefreshing = false
}) => {
  const [selectedMonthDetail, setSelectedMonthDetail] = useState<{
    apt: Apartment;
    owner: OwnerAccount | null;
    month: string;
    status: ApartmentMonthStatus | null;
  } | null>(null);

  const currentMonth = useMemo(
    () => buildingSummary?.currentMonth || liveSummary?.currentMonth || new Date().toISOString().slice(0, 7),
    [buildingSummary?.currentMonth, liveSummary?.currentMonth]
  );
  const nextMonth = useMemo(() => addMonths(currentMonth, 1), [currentMonth]);

  const expenses = liveSummary?.expenses || [];
  const recurringExpenses = liveSummary?.recurringExpenses || [];
  const recurringAlerts = liveSummary?.recurringAlerts || [];
  const missingRecurringAlerts = useMemo(
    () => recurringAlerts.filter((a) => a.status === 'MISSING_ALERT'),
    [recurringAlerts]
  );

  // Build allocations from precomputed ownerSummaries (zero ledger reads), falling back to computeAllocation if absent
  const ownerAllocations = useMemo(() => {
    if (ownerSummaries && ownerSummaries.length > 0) {
      const ownerById = new Map(owners.map((o) => [o.id, o]));
      return ownerSummaries.map((summary) => {
        const owner: OwnerAccount = ownerById.get(summary.ownerAccountId) || {
          id: summary.ownerAccountId,
          name: summary.ownerName,
          apartmentIds: summary.apartmentIds || [],
          isMultipleApartments: summary.isMultipleApartments,
          authorizedUsers: [],
          phones: [],
          phoneType: 'smartphone',
          sharedCreditBalanceAgorot: summary.totalBalanceAgorot
        };
        const ownerApts = resolveApartmentsForOwner(owner, apartments, ownershipRecords);
        return {
          owner,
          alloc: ownerSummaryToAllocationResult(summary),
          apartments: ownerApts
        };
      });
    }

    return owners.map((owner) => {
      const ownerApts = resolveApartmentsForOwner(owner, apartments, ownershipRecords);
      const ownerEntries = ledgerEntries.filter((e) => e.ownerAccountId === owner.id);
      const alloc = computeAllocation(
        owner,
        ownerApts,
        rates,
        ownerEntries,
        occupancyRecords,
        ownershipRecords,
        { targetMonth: currentMonth }
      );
      return { owner, alloc, apartments: ownerApts };
    });
  }, [ownerSummaries, owners, apartments, rates, ledgerEntries, occupancyRecords, ownershipRecords, currentMonth]);

  const ownerAllocById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeAllocation>>();
    ownerAllocations.forEach(({ owner, alloc }) => map.set(owner.id, alloc));
    return map;
  }, [ownerAllocations]);

  const getActiveAptMonthStatus = (apt: Apartment, month: string): ApartmentMonthStatus | undefined => {
    const activeOwner =
      owners.find((o) => o.id === apt.currentOwnerAccountId) ||
      owners.find((o) => (o.apartmentIds || []).includes(apt.id));
    if (!activeOwner) return undefined;
    return ownerAllocById.get(activeOwner.id)?.apartmentStatuses[apt.id]?.find((m) => m.month === month);
  };

  // Committee balance: read directly from precomputed building_summary/main when available
  const totalBalanceAgorot = useMemo(() => {
    if (buildingSummary) {
      return buildingSummary.committeeBalanceAgorot;
    }
    const ledgerNet = ledgerEntries.reduce((sum, e) => {
      const st = e.paymentStatus || e.status;
      if (st === 'CANCELLED' || st === 'EXPECTED') return sum;
      if (e.type === 'PAYMENT') return sum + e.amountAgorot;
      if (e.type === 'REFUND') return sum - Math.abs(e.amountAgorot);
      return sum;
    }, 0);
    const nonRefundExpenses = expenses.reduce(
      (sum, exp) => (exp.relatedRefundEntryId ? sum : sum + exp.amountAgorot),
      0
    );
    return ledgerNet - nonRefundExpenses;
  }, [buildingSummary, ledgerEntries, expenses]);

  // Current month metrics (income, expenses, recurring expected, open debt separated into arrears vs standing orders)
  const currentMonthMetrics = useMemo(() => {
    const thisMonthExpensesAgorot = expenses
      .filter((e) => resolveExpenseMonth(e) === currentMonth)
      .reduce((sum, e) => sum + e.amountAgorot, 0);

    const expectedRecurringMonthlyAgorot = recurringExpenses
      .filter((r) => r.active !== false)
      .reduce((sum, r) => sum + r.expectedAmountAgorot, 0);

    if (buildingSummary) {
      return {
        expectedTotalAgorot: buildingSummary.currentMonthExpectedAgorot,
        nextMonthExpectedAgorot: buildingSummary.nextMonthExpectedAgorot,
        collectedAgorot: buildingSummary.currentMonthCollectedAgorot,
        progressPct: buildingSummary.currentMonthProgressPct,
        totalDebtAgorot: buildingSummary.totalDebtAgorot || 0,
        apartmentsWithDebtCount: buildingSummary.apartmentsWithDebtCount || 0,
        pendingStandingOrderDebtAgorot: buildingSummary.pendingStandingOrderDebtAgorot || 0,
        pendingStandingOrderApartmentsCount: buildingSummary.pendingStandingOrderApartmentsCount || 0,
        thisMonthExpensesAgorot,
        expectedRecurringMonthlyAgorot
      };
    }

    let expectedTotalAgorot = 0;
    let nextMonthExpectedAgorot = 0;
    apartments.forEach((apt) => {
      const currMult = getApartmentMultiplier(apt, currentMonth, occupancyRecords);
      expectedTotalAgorot += calculateBaseMonthlyCharge(getEffectiveRate(rates, currentMonth), currMult);

      const nextMult = getApartmentMultiplier(apt, nextMonth, occupancyRecords);
      nextMonthExpectedAgorot += calculateBaseMonthlyCharge(getEffectiveRate(rates, nextMonth), nextMult);
    });

    let collectedAgorot = 0;
    apartments.forEach((apt) => {
      const m = getActiveAptMonthStatus(apt, currentMonth);
      if (m) collectedAgorot += m.allocatedAmountAgorot;
    });

    const progressPct =
      expectedTotalAgorot > 0
        ? Math.min(100, Math.round((collectedAgorot / expectedTotalAgorot) * 100))
        : 0;

    let totalDebtAgorot = 0;
    let apartmentsWithDebtCount = 0;
    let pendingStandingOrderDebtAgorot = 0;
    let pendingStandingOrderApartmentsCount = 0;
    ownerAllocations.forEach(({ alloc, apartments: ownerApts }) => {
      if (alloc.totalDebtAgorot > 0) {
        totalDebtAgorot += alloc.totalDebtAgorot;
        apartmentsWithDebtCount += ownerApts.length;
      }
      if ((alloc.pendingStandingOrderDebtAgorot || 0) > 0) {
        pendingStandingOrderDebtAgorot += alloc.pendingStandingOrderDebtAgorot || 0;
        pendingStandingOrderApartmentsCount += ownerApts.length;
      }
    });

    return {
      expectedTotalAgorot,
      nextMonthExpectedAgorot,
      collectedAgorot,
      progressPct,
      totalDebtAgorot,
      apartmentsWithDebtCount,
      pendingStandingOrderDebtAgorot,
      pendingStandingOrderApartmentsCount,
      thisMonthExpensesAgorot,
      expectedRecurringMonthlyAgorot
    };
  }, [
    buildingSummary,
    apartments,
    owners,
    occupancyRecords,
    currentMonth,
    nextMonth,
    rates,
    ownerAllocById,
    ownerAllocations,
    expenses,
    recurringExpenses
  ]);

  // Next Month Donut Stats
  const nextMonthDonut = useMemo(() => {
    if (buildingSummary?.nextMonthCounts) {
      const c = buildingSummary.nextMonthCounts;
      return {
        paidCount: c.paid,
        expectedCount: c.expected,
        unpaidCount: c.partial,
        debtCount: c.unpaid,
        totalUnits: buildingSummary.totalApartments || apartments.length || 21
      };
    }

    let paidCount = 0;
    let expectedCount = 0;
    let unpaidCount = 0;
    let debtCount = 0;

    apartments.forEach((apt) => {
      const monthItem = getActiveAptMonthStatus(apt, nextMonth);
      if (monthItem) {
        if (monthItem.status === 'PAID' || monthItem.status === 'PREPAID') paidCount++;
        else if (monthItem.status === 'EXPECTED') expectedCount++;
        else if (monthItem.status === 'DEBT') debtCount++;
        else unpaidCount++;
      } else {
        unpaidCount++;
      }
    });

    return {
      paidCount,
      expectedCount,
      unpaidCount,
      debtCount,
      totalUnits: apartments.length || 21
    };
  }, [buildingSummary, apartments, owners, nextMonth, ownerAllocById]);

  // Last 6 months bar chart data (collected vs expected)
  const last6Months = useMemo(() => {
    const list: { month: string; monthName: string; expectedAgorot: number; collectedAgorot: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const m = addMonths(currentMonth, -i);
      const d = new Date(`${m}-01`);
      const monthName = d.toLocaleDateString('he-IL', { month: 'short' });

      let expectedAgorot = 0;
      let collectedAgorot = 0;
      apartments.forEach((apt) => {
        const multiplier = getApartmentMultiplier(apt, m, occupancyRecords);
        expectedAgorot += calculateBaseMonthlyCharge(getEffectiveRate(rates, m), multiplier);
        const item = getActiveAptMonthStatus(apt, m);
        if (item) collectedAgorot += item.allocatedAmountAgorot;
      });

      list.push({ month: m, monthName, expectedAgorot, collectedAgorot });
    }
    return list;
  }, [currentMonth, apartments, owners, occupancyRecords, rates, ownerAllocById]);

  const entranceGroups = useMemo(() => {
    const groups: Record<string, Apartment[]> = { 'א': [], 'ב': [], 'ג': [] };
    apartments.forEach((apt) => {
      const ent = resolveEntrance(apt);
      if (groups[ent]) groups[ent].push(apt);
    });
    Object.keys(groups).forEach((k) => {
      groups[k].sort(compareApartments);
    });
    return groups;
  }, [apartments]);

  const getApartmentMonthStatus = (aptId: string, month: string) => {
    const apt = apartments.find((a) => a.id === aptId);
    const found = apt ? getActiveAptMonthStatus(apt, month) : undefined;
    if (found) {
      const unitBreakdown =
        found.unitBreakdown && found.unitBreakdown.length === 2
          ? found.unitBreakdown
          : apt?.isSplit && found.status !== 'NOT_RELEVANT'
          ? getSplitApartmentUnitBreakdown(
              apt,
              month,
              found.baseRateAgorot || getEffectiveRate(rates, month),
              occupancyRecords
            ).unitBreakdown
          : undefined;

      return {
        status: found.status,
        amountAgorot: found.allocatedAmountAgorot,
        remainingDebtAgorot: found.remainingDebtAgorot,
        requiredAmountAgorot: found.requiredAmountAgorot,
        unitBreakdown,
        fullStatus: found
      };
    }
    return {
      status: 'NOT_RELEVANT' as const,
      amountAgorot: 0,
      remainingDebtAgorot: 0,
      requiredAmountAgorot: 0,
      unitBreakdown: undefined,
      fullStatus: null
    };
  };

  if (apartments.length === 0) {
    return (
      <div className="space-y-6" dir="rtl">
        <Card className="p-8 sm:p-12 text-center">
          <EmptyState
            icon={<Building className="w-8 h-8 text-brand-700" />}
            title="מערכת ועד הבית טרם אותחלה"
            description="לא נמצאו דירות או חשבונות דיירים במסד הנתונים. לחצו על הכפתור כדי לטעון את מבנה הדמו האמיתי (21 דירות, 25 יחידות דיור והיסטוריית תשלומים מלאה)."
            action={
              <Button
                variant="primary"
                onClick={() => onNavigateTab('seed-runner')}
                icon={<Building className="w-4 h-4" />}
              >
                אתחול וטעינת מבנה הבניין (דמו)
              </Button>
            }
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6" dir="rtl">
      {onRefresh && (
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-heading text-xl font-extrabold text-sand-900">לוח בקרה</h2>
            <p className="text-xs text-sand-500">תמונת מצב עדכנית של קופת הוועד, הגבייה והמשימות הפתוחות</p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={onRefresh}
            disabled={isRefreshing}
            icon={<RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />}
          >
            רענון
          </Button>
        </div>
      )}

      {/* 1. HERO CARD (DUAL BANK vs SYSTEM BALANCE) & NEXT MONTH DONUT */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <DashboardHeroCard
          currentMonth={currentMonth}
          systemBalanceAgorot={totalBalanceAgorot}
          liveSummary={liveSummary}
          progressPct={currentMonthMetrics.progressPct}
          collectedAgorot={currentMonthMetrics.collectedAgorot}
          expectedTotalAgorot={currentMonthMetrics.expectedTotalAgorot}
          thisMonthExpensesAgorot={currentMonthMetrics.thisMonthExpensesAgorot}
          expectedRecurringMonthlyAgorot={currentMonthMetrics.expectedRecurringMonthlyAgorot}
          missingRecurringCount={missingRecurringAlerts.length}
          totalDebtAgorot={currentMonthMetrics.totalDebtAgorot}
          apartmentsWithDebtCount={currentMonthMetrics.apartmentsWithDebtCount}
          pendingStandingOrderDebtAgorot={currentMonthMetrics.pendingStandingOrderDebtAgorot}
          pendingStandingOrderApartmentsCount={currentMonthMetrics.pendingStandingOrderApartmentsCount}
          onNavigateTab={onNavigateTab}
        />

        {/* Next Month Payments Donut Card */}
        <Card className="flex flex-col justify-between" title="תשלומי חודש הבא" subtitle={nextMonth}>
          <div className="flex items-center justify-center py-4">
            <div className="relative w-40 h-40 flex items-center justify-center">
              <svg className="w-full h-full -rotate-90" viewBox="0 0 36 36">
                <circle cx="18" cy="18" r="15" fill="none" className="stroke-sand-100" strokeWidth="3.5" />
                <circle
                  cx="18"
                  cy="18"
                  r="15"
                  fill="none"
                  className="stroke-success-600"
                  strokeWidth="3.5"
                  strokeDasharray={`${Math.max(0, (nextMonthDonut.paidCount / nextMonthDonut.totalUnits) * 94.2 - (nextMonthDonut.expectedCount > 0 ? 0.6 : 0))} 94.2`}
                  strokeDashoffset="0"
                />
                <circle
                  cx="18"
                  cy="18"
                  r="15"
                  fill="none"
                  className="stroke-standing-800"
                  strokeWidth="3.5"
                  strokeDasharray={`${(nextMonthDonut.expectedCount / nextMonthDonut.totalUnits) * 94.2} 94.2`}
                  strokeDashoffset={`-${(nextMonthDonut.paidCount / nextMonthDonut.totalUnits) * 94.2}`}
                  strokeLinecap="round"
                />
              </svg>

              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="font-heading text-2xl font-extrabold text-sand-900 tabular-nums">
                  {nextMonthDonut.paidCount}
                  <span className="block text-xs font-bold text-sand-600">מתוך {nextMonthDonut.totalUnits}</span>
                </span>
                <span className="text-[12px] text-sand-500 font-semibold">דירות שולמו</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs pt-4 border-t border-sand-100">
            <div className="flex items-center gap-2">
              <span className={`w-3 h-3 rounded-full shrink-0 ${STATUS_STYLES.PAID.dot}`} />
              <span className="text-sand-600">שולם ({nextMonthDonut.paidCount})</span>
            </div>
            <div className="flex items-center gap-2">
              <span className={`w-3 h-3 rounded-full shrink-0 ${STATUS_STYLES.EXPECTED.dot}`} />
              <span className="text-sand-600">ה. קבע ({nextMonthDonut.expectedCount})</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-sand-300 shrink-0" />
              <span className="text-sand-600">טרם שולם ({nextMonthDonut.unpaidCount})</span>
            </div>
            <div className="flex items-center gap-2">
              <span className={`w-3 h-3 rounded-full shrink-0 ${STATUS_STYLES.DEBT.dot}`} />
              <span className="text-sand-600">בפיגור ({nextMonthDonut.debtCount})</span>
            </div>
          </div>
        </Card>
      </div>

      {/* 2. דורש טיפול (LIVE DATA) & גבייה מול צפי */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <DashboardActionRequiredCard
          currentMonth={currentMonth}
          missingRecurringAlerts={missingRecurringAlerts}
          liveSummary={liveSummary}
          apartmentsWithDebtCount={currentMonthMetrics.apartmentsWithDebtCount}
          totalDebtAgorot={currentMonthMetrics.totalDebtAgorot}
          pendingStandingOrderDebtAgorot={currentMonthMetrics.pendingStandingOrderDebtAgorot}
          onNavigateTab={onNavigateTab}
        />

        {/* גבייה מול צפי (6 חודשים אחרונים) */}
        <Card
          className="lg:col-span-2"
          title="גבייה מול צפי (6 חודשים אחרונים)"
          subtitle="עמודות מקושתות: כחול = נגבה בפועל, חול = צפי חודשי"
        >
          <div className="h-60 flex items-end justify-between gap-4 pt-6 pb-2 px-2">
            {last6Months.map((item) => {
              const maxVal = Math.max(item.expectedAgorot, item.collectedAgorot, 1);
              const collectedHeightPct = Math.min(100, Math.round((item.collectedAgorot / maxVal) * 85));
              const expectedHeightPct = Math.min(100, Math.round((item.expectedAgorot / maxVal) * 85));

              return (
                <div key={item.month} className="flex-1 flex flex-col items-center gap-2 h-full justify-end">
                  <div className="w-full flex items-end justify-center gap-1.5 h-44">
                    <div
                      className="w-4 sm:w-6 bg-sand-200 motif-arched-sm transition-all duration-300"
                      style={{ height: `${expectedHeightPct}%` }}
                      title={`צפי: ${formatILS(item.expectedAgorot)}`}
                    />
                    <div
                      className="w-4 sm:w-6 bg-brand-700 motif-arched-sm transition-all duration-300 shadow-soft"
                      style={{ height: `${collectedHeightPct}%` }}
                      title={`נגבה: ${formatILS(item.collectedAgorot)}`}
                    />
                  </div>
                  <span className="font-heading font-bold text-xs text-sand-700">
                    {item.monthName}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-center gap-6 pt-3 border-t border-sand-100 text-xs">
            <div className="flex items-center gap-2">
              <span className="w-3.5 h-3.5 motif-arched-sm bg-brand-700" />
              <span className="text-sand-700 font-semibold">נגבה בפועל</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3.5 h-3.5 motif-arched-sm bg-sand-200" />
              <span className="text-sand-500 font-medium">צפי תקציבי</span>
            </div>
          </div>
        </Card>
      </div>

      {/* 3. מצב לפי דירה וכניסה */}
      <DashboardEntranceStatus
        entranceGroups={entranceGroups}
        owners={owners}
        currentMonth={currentMonth}
        nextMonth={nextMonth}
        getApartmentMonthStatus={getApartmentMonthStatus}
        onNavigateTab={onNavigateTab}
        onOpenPaymentDialog={onOpenPaymentDialog}
        onSelectMonthCell={(apt, owner, month, status) =>
          setSelectedMonthDetail({ apt, owner: owner || null, month, status })
        }
      />

      {/* 4. בשבועות הקרובים (LIVE) */}
      <DashboardUpcomingCard
        currentMonth={currentMonth}
        nextMonth={nextMonth}
        nextMonthExpectedIncomeAgorot={currentMonthMetrics.nextMonthExpectedAgorot}
        apartmentsCount={apartments.length}
        owners={owners}
        recurringExpenses={recurringExpenses}
        expenses={expenses}
        onNavigateTab={onNavigateTab}
      />

      {/* 5. Month Details Modal (with per-unit breakdown for split apartments) */}
      <ApartmentMonthDetailsModal
        isOpen={Boolean(selectedMonthDetail)}
        onClose={() => setSelectedMonthDetail(null)}
        apartment={selectedMonthDetail?.apt || null}
        owner={selectedMonthDetail?.owner || null}
        month={selectedMonthDetail?.month || null}
        monthStatus={selectedMonthDetail?.status || null}
        occupancyRecords={occupancyRecords}
        onRecordPayment={(ownerId, aptId, suggestedAmountILS) =>
          onOpenPaymentDialog(ownerId, aptId, undefined, suggestedAmountILS)
        }
      />
    </div>
  );
};
