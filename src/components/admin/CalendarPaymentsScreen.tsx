import React, { useState, useMemo } from 'react';
import {
  Apartment,
  OwnerAccount,
  OwnerAccountSummary,
  BuildingSummaryDoc,
  RateRecord,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord,
  ApartmentMonthStatus
} from '../../types';
import { compareApartments } from '../../domain/apartmentLabel';
import {
  computeAllocation,
  getEffectiveRate,
  getSplitApartmentUnitBreakdown,
  resolveApartmentsForOwner
} from '../../domain/allocation';
import { ownerSummaryToAllocationResult } from '../../domain/summaries';
import { clampViewableYear, gridMonthStatus, israelMonthOf, viewableYearRange } from '../../domain/paymentWindow';
import { useYearOutflows } from './useYearOutflows';
import { MonthMovementsPanel, useMonthMovements } from './calendar/MonthMovementsPanel';
import { CalendarMonthView } from './calendar/CalendarMonthView';
import { MonthDayGrid } from './calendar/MonthDayGrid';
import { PaymentsYearTable } from './calendar/PaymentsYearTable';
import { MonthCardsGrid } from './calendar/MonthCardsGrid';
import { buildMonthCalendarData } from './calendar/monthCalendarData';
import { useMediaQuery } from '../common/useMediaQuery';
import { Card } from '../common/Card';
import { Button } from '../common/Button';
import { ApartmentMonthDetailsModal } from '../common/ApartmentMonthDetailsModal';
import { Tabs } from '../common/Tabs';
import { StatTile } from '../common/StatTile';
import { EmptyState } from '../common/EmptyState';
import {
  ChevronLeft,
  ChevronRight,
  TrendingUp,
  Receipt,
  AlertCircle,
  Building,
  RefreshCw
} from 'lucide-react';

import { NavigationTab } from '../layout/SideNav';

export interface CalendarPaymentsScreenProps {
  apartments: Apartment[];
  owners: OwnerAccount[];
  rates: RateRecord[];
  ledgerEntries: LedgerEntry[];
  occupancyRecords: OccupancyHistoryRecord[];
  ownershipRecords: OwnershipHistoryRecord[];
  buildingSummary?: BuildingSummaryDoc | null;
  ownerSummaries?: OwnerAccountSummary[];
  onOpenPaymentDialog: (ownerId?: string, aptId?: string, month?: string, amount?: number) => void;
  onSelectOwnerCard: (ownerId: string) => void;
  onNavigateTab?: (tab: NavigationTab) => void;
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

const MONTH_NAMES = [
  'ינואר',
  'פברואר',
  'מרץ',
  'אפריל',
  'מאי',
  'יוני',
  'יולי',
  'אוגוסט',
  'ספטמבר',
  'אוקטובר',
  'נובמבר',
  'דצמבר'
];

import type { CalendarDayItem } from './calendar/MonthDayGrid';

export const CalendarPaymentsScreen: React.FC<CalendarPaymentsScreenProps> = ({
  apartments,
  owners,
  rates,
  ledgerEntries,
  occupancyRecords,
  ownershipRecords,
  buildingSummary,
  ownerSummaries,
  onOpenPaymentDialog,
  onSelectOwnerCard,
  onNavigateTab,
  onRefresh,
  isRefreshing = false
}) => {
  // Current month in Asia/Jerusalem (SPEC A1), fixed for the life of the screen.
  const currentMonth = useMemo(() => israelMonthOf(), []);
  const yearRange = viewableYearRange(currentMonth);
  const [selectedYear, setSelectedYear] = useState(() => Number(currentMonth.slice(0, 4)));
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  // Below 768px the year table becomes a one-month view; only one of the two is rendered.
  const isPhone = useMediaQuery('(max-width: 767px)');
  const [selectedMonth, setSelectedMonth] = useState<string | null>(() => currentMonth);
  const outflows = useYearOutflows(selectedYear);

  // Movements panel: the whole selected month (day = null) or one day of it.
  const [movementsPanel, setMovementsPanel] = useState<{ day: string | null } | null>(null);
  const selectedDayDate = movementsPanel?.day || null;
  const [selectedMonthDetail, setSelectedMonthDetail] = useState<{
    apt: Apartment;
    owner: OwnerAccount | null;
    month: string;
    status: ApartmentMonthStatus | null;
  } | null>(null);
  const [isBatchMode, setIsBatchMode] = useState(false);
  const [selectedCells, setSelectedCells] = useState<Set<string>>(new Set());
  const monthMovements = useMonthMovements(selectedMonth);


  const handleManualRefresh = () => {
    onRefresh?.();
  };

  // Generate 12 months for the selected year
  const yearMonths = useMemo(() => {
    return Array.from({ length: 12 }, (_, i) => {
      const mm = (i + 1).toString().padStart(2, '0');
      return `${selectedYear}-${mm}`;
    });
  }, [selectedYear]);

  // Build allocations from precomputed ownerSummaries (zero ledger reads!), falling back to computeAllocation if absent
  const ownerAllocations = useMemo(() => {
    if (ownerSummaries && ownerSummaries.length > 0) {
      const ownerById = new Map(owners.map((o) => [o.id, o]));
      return ownerSummaries.map((summary) => {
        const owner: OwnerAccount = ownerById.get(summary.ownerAccountId) || {
          id: summary.ownerAccountId,
          name: summary.ownerName,
          apartmentIds: summary.apartmentIds || [],
          isMultipleApartments: (summary.apartmentIds || []).length > 1,
          authorizedUsers: [],
          phones: [],
          phoneType: 'smartphone',
          sharedCreditBalanceAgorot: summary.unallocatedCreditAgorot || 0,
          archived: summary.archived
        };
        const ownerApts = resolveApartmentsForOwner(owner, apartments, ownershipRecords);
        const alloc = ownerSummaryToAllocationResult(summary);
        return { owner, alloc, apartments: ownerApts };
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

  const getActiveOwnerForApt = (apt: Apartment): OwnerAccount | undefined => {
    return (
      owners.find((o) => o.id === apt.currentOwnerAccountId) ||
      owners.find((o) => (o.apartmentIds || []).includes(apt.id))
    );
  };

  // Helper to get authoritative month status for an apartment from its active owner's summary
  const getCellStatusItem = (apt: Apartment, month: string): ApartmentMonthStatus | undefined => {
    const activeOwner = getActiveOwnerForApt(apt);
    if (activeOwner) {
      const ownerAlloc = ownerAllocById.get(activeOwner.id);
      const item = ownerAlloc?.apartmentStatuses[apt.id]?.find((m) => m.month === month);
      if (item) return item;
    }
    return undefined;
  };

  // Summary Tiles (Year to Date) — main debt is strictly "בפיגור", standing orders shown on second line
  const ytdMetrics = useMemo(() => {
    let incomeYtdAgorot = 0;
    let expectedYtdAgorot = 0;
    let arrearsDebtAgorot = 0;
    let pendingStandingOrderDebtAgorot = 0;

    if (buildingSummary) {
      arrearsDebtAgorot = buildingSummary.totalDebtAgorot || 0;
      pendingStandingOrderDebtAgorot = buildingSummary.pendingStandingOrderDebtAgorot || 0;
    } else {
      ownerAllocations.forEach(({ alloc }) => {
        arrearsDebtAgorot += alloc.totalDebtAgorot || 0;
        pendingStandingOrderDebtAgorot += alloc.pendingStandingOrderDebtAgorot || 0;
      });
    }

    apartments.forEach((apt) => {
      const activeOwner = getActiveOwnerForApt(apt);
      if (!activeOwner) return;
      const alloc = ownerAllocById.get(activeOwner.id);
      const statuses = alloc?.apartmentStatuses[apt.id] || [];
      statuses
        .filter((m) => m.month.startsWith(`${selectedYear}-`))
        .forEach((m) => {
          incomeYtdAgorot += m.allocatedAmountAgorot;
          expectedYtdAgorot += m.requiredAmountAgorot;
        });
    });

    return {
      incomeYtdAgorot,
      expectedYtdAgorot,
      arrearsDebtAgorot,
      pendingStandingOrderDebtAgorot
    };
  }, [buildingSummary, ownerAllocations, ownerAllocById, apartments, owners, selectedYear]);

  // Monthly paid count across building (paid x/21) using active owner's summary per apartment
  const monthStats = useMemo(() => {
    const stats: { [month: string]: { paidCount: number; incomeAgorot: number; expensesAgorot: number } } = {};
    yearMonths.forEach((m) => {
      let paid = 0;
      let inc = 0;
      apartments.forEach((apt) => {
        const item = getCellStatusItem(apt, m);
        if (item) {
          inc += item.allocatedAmountAgorot;
          if (item.status === 'PAID' || item.status === 'PREPAID') {
            paid++;
          }
        }
      });
      stats[m] = { paidCount: paid, incomeAgorot: inc, expensesAgorot: outflows.byMonth[m] || 0 };
    });
    return stats;
  }, [yearMonths, apartments, owners, ownerAllocById, outflows]);

  // Group apartments by entrance
  const entranceBlocks = useMemo(() => {
    const blocks: { entranceId: string; apartments: Apartment[] }[] = [
      { entranceId: 'א', apartments: [] },
      { entranceId: 'ב', apartments: [] },
      { entranceId: 'ג', apartments: [] }
    ];
    apartments.forEach((apt) => {
      const b = blocks.find((item) => item.entranceId === apt.entrance);
      if (b) b.apartments.push(apt);
    });
    blocks.forEach((b) => b.apartments.sort(compareApartments));
    return blocks;
  }, [apartments]);

  // Helper to get status + split unit breakdown for apt and month from its active owner's summary
  const getCellData = (apt: Apartment, month: string) => {
    const item = getCellStatusItem(apt, month);
    if (item) {
      const unitBreakdown =
        item.unitBreakdown && item.unitBreakdown.length === 2
          ? item.unitBreakdown
          : apt.isSplit && item.status !== 'NOT_RELEVANT'
          ? getSplitApartmentUnitBreakdown(
              apt,
              month,
              item.baseRateAgorot || getEffectiveRate(rates, month),
              occupancyRecords
            ).unitBreakdown
          : undefined;

      return {
        item,
        status: item.status,
        amountAgorot: item.allocatedAmountAgorot,
        remainingDebtAgorot: item.remainingDebtAgorot,
        requiredAmountAgorot: item.requiredAmountAgorot,
        unitBreakdown
      };
    }
    // No stored row (e.g. a month after the end of the stored summary): the payment window decides,
    // so a month beyond 12 months ahead is "סגור", never "—". No owner: nothing is charged.
    return {
      item: null,
      status: getActiveOwnerForApt(apt) ? gridMonthStatus(null, month, currentMonth) : ('NOT_RELEVANT' as const),
      amountAgorot: 0,
      remainingDebtAgorot: 0,
      requiredAmountAgorot: 0,
      unitBreakdown: undefined
    };
  };

  // Cell click handler: opens Month Details modal (with per-unit breakdown + Record Payment button)
  const handleCellClick = (apt: Apartment, owner: OwnerAccount | undefined, month: string) => {
    const cellKey = `${apt.id}__${month}`;

    if (isBatchMode) {
      const next = new Set(selectedCells);
      if (next.has(cellKey)) next.delete(cellKey);
      else next.add(cellKey);
      setSelectedCells(next);
      return;
    }

    const cellData = getCellData(apt, month);
    setSelectedMonthDetail({
      apt,
      owner: owner || null,
      month,
      status: cellData.item
    });
  };

  // Day View data calculation for selectedMonth
  const monthCalendarData: { startWeekday: number; days: CalendarDayItem[] } | null = useMemo(
    () => (selectedMonth ? buildMonthCalendarData(selectedMonth, monthMovements.movements) : null),
    [selectedMonth, monthMovements.movements]
  );

  // The month shown on a phone: the selected month, or this month of the selected year.
  const phoneMonth = selectedMonth && yearMonths.includes(selectedMonth) ? selectedMonth : `${selectedYear}-${currentMonth.slice(5, 7)}`;
  // The phone switcher steps one month and crosses into the next / previous viewable year.
  const stepMonth = (delta: number): string | null => {
    const index = Number(phoneMonth.slice(0, 4)) * 12 + Number(phoneMonth.slice(5, 7)) - 1 + delta;
    const year = Math.floor(index / 12);
    if (year < yearRange.minYear || year > yearRange.maxYear) return null;
    return `${year}-${String((index % 12) + 1).padStart(2, '0')}`;
  };
  const showPhoneMonth = (month: string) => {
    setSelectedYear(Number(month.slice(0, 4)));
    setSelectedMonth(month);
  };

  if (apartments.length === 0) {
    return (
      <div className="space-y-6" dir="rtl">
        <Card className="p-8 sm:p-12 text-center">
          <EmptyState
            icon={<Building className="w-8 h-8 text-brand-700" />}
            title="טרם נטענו דירות ומבנה הבניין"
            description="מסד הנתונים ריק מדירות ומתשלומי ועד. לטעינת 21 הדירות, 25 היחידות והיסטוריית התשלומים המלאה, עברו למסך אתחול ודמו."
            action={
              onNavigateTab ? (
                <Button
                  variant="primary"
                  onClick={() => onNavigateTab('seed-runner')}
                  icon={<Building className="w-4 h-4" />}
                >
                  מעבר לאתחול נתוני דמו
                </Button>
              ) : undefined
            }
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-8" dir="rtl">
      {/* 1. Header Controls: Year Switcher, Summary Tiles, Mode Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center bg-white border border-sand-200 rounded-full p-1 shadow-xs">
            <button
              type="button"
              onClick={() => setSelectedYear((prev) => clampViewableYear(prev - 1, currentMonth))}
              disabled={selectedYear <= yearRange.minYear}
              className="p-2 rounded-full hover:bg-sand-100 text-sand-700 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent"
              title="שנה קודמת"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
            <span className="font-heading font-extrabold text-lg text-sand-900 px-4 min-w-[70px] text-center" data-testid="calendar-year">
              {selectedYear}
            </span>
            <button
              type="button"
              onClick={() => setSelectedYear((prev) => clampViewableYear(prev + 1, currentMonth))}
              disabled={selectedYear >= yearRange.maxYear}
              className="p-2 rounded-full hover:bg-sand-100 text-sand-700 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent"
              title="שנה הבאה"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          </div>

          <Tabs
            tabs={[
              { id: 'table', label: 'טבלת תשלומים' },
              { id: 'cards', label: 'כרטיסי חודשים' }
            ]}
            activeTab={viewMode}
            onChange={(id) => setViewMode(id as 'table' | 'cards')}
          />
        </div>

        <div className="flex items-center gap-2">
          {onRefresh && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleManualRefresh}
              disabled={isRefreshing}
              icon={<RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />}
            >
              רענון
            </Button>
          )}
          <Button
            variant={isBatchMode ? 'accent' : 'outline'}
            size="sm"
            onClick={() => {
              setIsBatchMode(!isBatchMode);
              setSelectedCells(new Set());
            }}
          >
            {isBatchMode ? `סיום עריכה מרובה (${selectedCells.size})` : 'הזנה מרובה'}
          </Button>
        </div>
      </div>

      {/* 2. Summary Tiles (Year To Date) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
        <StatTile
          title={`גבייה שנתית מצטברת (${selectedYear})`}
          value={formatILS(ytdMetrics.incomeYtdAgorot)}
          subtitle={`מתוך צפי של ${formatILS(ytdMetrics.expectedYtdAgorot)}`}
          icon={<TrendingUp className="w-6 h-6" />}
          variant="brand"
        />
        <StatTile
          title={`הוצאות שנתיות מצטברות (${selectedYear})`}
          value={formatILS(outflows.totalAgorot)}
          subtitle="הוצאות והחזרים, כמו בדוח הכנסות והוצאות"
          icon={<Receipt className="w-6 h-6" />}
          variant="accent"
        />
        <StatTile
          title="חוב פתוח (בפיגור)"
          value={formatILS(ytdMetrics.arrearsDebtAgorot)}
          subtitle={
            <div className="space-y-0.5 leading-snug" data-testid="payments-debt-breakdown">
              <div className="flex items-center justify-between gap-2 text-danger-800 font-bold">
                <span>בפיגור:</span>
                <span className="tabular-nums">{formatILS(ytdMetrics.arrearsDebtAgorot)}</span>
              </div>
              <div className="flex items-center justify-between gap-2 text-brand-800 font-semibold">
                <span>ממתין להוראת קבע:</span>
                <span className="tabular-nums">{formatILS(ytdMetrics.pendingStandingOrderDebtAgorot)}</span>
              </div>
            </div>
          }
          icon={<AlertCircle className="w-6 h-6" />}
          variant="danger"
        />
      </div>

      {/* 3a. Phones: one month at a time with a month switcher (same data as the year table). */}
      {viewMode === 'table' && isPhone && (
        <div className="md:hidden">
          <CalendarMonthView
            month={phoneMonth}
            monthNames={MONTH_NAMES}
            prevMonth={stepMonth(-1)}
            nextMonth={stepMonth(1)}
            onChangeMonth={showPhoneMonth}
            paidCount={monthStats[phoneMonth].paidCount}
            totalApartments={apartments.length}
            incomeText={formatILS(monthStats[phoneMonth].incomeAgorot)}
            expensesText={formatILS(monthStats[phoneMonth].expensesAgorot)}
            entranceBlocks={entranceBlocks}
            ownerOf={getActiveOwnerForApt}
            balanceOf={(owner) => (owner ? ownerAllocById.get(owner.id)?.totalBalanceAgorot || 0 : 0)}
            formatMoney={formatILS}
            cellOf={getCellData}
            isSelected={(apt, m) => selectedCells.has(`${apt.id}__${m}`)}
            onCellClick={handleCellClick}
            onSelectOwnerCard={onSelectOwnerCard}
          />
        </div>
      )}

      {/* 3. PAYMENTS TABLE VIEW (Default — strictly ONE row per apartment); from 768px, scrolls
          inside its box with the apartment and owner columns in place. */}
      {viewMode === 'table' && !isPhone && (
        <Card padding="none" className="overflow-hidden hidden md:block">
          <PaymentsYearTable
            yearMonths={yearMonths}
            monthNames={MONTH_NAMES}
            monthStats={monthStats}
            selectedMonth={selectedMonth}
            onSelectMonth={setSelectedMonth}
            totalApartments={apartments.length}
            entranceBlocks={entranceBlocks}
            ownerOf={getActiveOwnerForApt}
            balanceOf={(owner) => (owner ? ownerAllocById.get(owner.id)?.totalBalanceAgorot || 0 : 0)}
            formatMoney={formatILS}
            cellOf={getCellData}
            isSelected={(apt, m) => selectedCells.has(`${apt.id}__${m}`)}
            onCellClick={handleCellClick}
            onSelectOwnerCard={onSelectOwnerCard}
            incomeTotalAgorot={ytdMetrics.incomeYtdAgorot}
            expensesTotalAgorot={outflows.totalAgorot}
          />
        </Card>
      )}

      {/* 4. MONTH CARDS VIEW */}
      {viewMode === 'cards' && (
        <MonthCardsGrid
          yearMonths={yearMonths}
          monthNames={MONTH_NAMES}
          monthStats={monthStats}
          selectedMonth={selectedMonth}
          onSelectMonth={setSelectedMonth}
          totalApartments={apartments.length}
          formatMoney={formatILS}
        />
      )}

      {/* 5. MONTH DAY-VIEW (7-column Hebrew Calendar) */}
      {selectedMonth && monthCalendarData && (
        <MonthDayGrid
          month={selectedMonth}
          data={monthCalendarData}
          selectedDay={selectedDayDate}
          onOpenMonth={() => setMovementsPanel({ day: null })}
          onOpenDay={(day) => setMovementsPanel({ day })}
          formatMoney={formatILS}
        />
      )}

      {/* 6. MONTH / DAY MOVEMENTS SIDE PANEL */}
      {selectedMonth && movementsPanel && (
        <MonthMovementsPanel
          month={selectedMonth}
          day={movementsPanel.day}
          movements={monthMovements.movements}
          loaded={monthMovements.loaded}
          error={monthMovements.error}
          owners={owners}
          onClose={() => setMovementsPanel(null)}
          onRecordPayment={() => onOpenPaymentDialog(undefined, undefined, selectedMonth)}
          onAddExpense={() => {
            setMovementsPanel(null);
            onNavigateTab?.('expenses');
          }}
          onOpenOwner={(ownerId) => {
            onSelectOwnerCard(ownerId);
            setMovementsPanel(null);
          }}
        />
      )}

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
