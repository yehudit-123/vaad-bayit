import React from 'react';
import { Building, Calendar } from 'lucide-react';
import { Apartment, ApartmentMonthStatus, OwnerAccount, SplitUnitMonthBreakdown } from '../../../types';
import { Card } from '../../common/Card';
import { Button } from '../../common/Button';
import { StatusCell } from '../../common/StatusCell';
import { Chip } from '../../common/Chip';
import { NavigationTab } from '../../layout/SideNav';
import { apartmentLabel, entranceLabel } from '../../../domain/apartmentLabel';
import { AptLabel } from '../../common/AptLabel';
import { entranceStyle } from '../../../theme/entranceColors';

export interface DashboardEntranceStatusProps {
  entranceGroups: Record<string, Apartment[]>;
  owners: OwnerAccount[];
  currentMonth: string;
  nextMonth: string;
  getApartmentMonthStatus: (
    aptId: string,
    month: string
  ) => {
    status: any;
    amountAgorot: number;
    remainingDebtAgorot: number;
    requiredAmountAgorot?: number;
    unitBreakdown?: SplitUnitMonthBreakdown[];
    fullStatus?: ApartmentMonthStatus | null;
  };
  onNavigateTab: (tab: NavigationTab) => void;
  onOpenPaymentDialog: (ownerId?: string, aptId?: string, month?: string) => void;
  onSelectMonthCell?: (
    apt: Apartment,
    owner: OwnerAccount | undefined,
    month: string,
    monthStatus: ApartmentMonthStatus | null
  ) => void;
}

export const DashboardEntranceStatus: React.FC<DashboardEntranceStatusProps> = ({
  entranceGroups,
  owners,
  currentMonth,
  nextMonth,
  getApartmentMonthStatus,
  onNavigateTab,
  onOpenPaymentDialog,
  onSelectMonthCell
}) => {
  return (
    <Card
      title="מצב לפי דירה וכניסה"
      subtitle="סטטוס חודש נוכחי וחודש הבא (לחיצה על תא מציגה פירוט חודש ויחידות)"
      action={
        <Button
          variant="outline"
          size="sm"
          onClick={() => onNavigateTab('calendar-payments')}
          icon={<Calendar className="w-4 h-4" />}
          className="text-xs"
        >
          לוח שנה ותשלומים מלא
        </Button>
      }
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {(['א', 'ב', 'ג'] as const).map((entId) => {
          const apts = entranceGroups[entId] || [];

          return (
            <section
              key={entId}
              data-entrance-divider={entId}
              aria-label={`כניסה ${entranceLabel(entId)}`}
              className={`bg-sand-50/70 border-2 ${entranceStyle(entId)?.frame ?? 'border-brand-200'} ${entranceStyle(entId)?.stripe ?? ''} rounded-2xl p-4 space-y-3`}
            >
              <div className={`flex items-center justify-between pb-2 border-b-2 ${entranceStyle(entId)?.frame ?? 'border-brand-200'}`}>
                <h4 className={`font-heading font-bold text-base flex items-center gap-2 ${entranceStyle(entId)?.text ?? 'text-brand-900'}`}>
                  <Building className="w-4 h-4" />
                  <span>כניסה {entranceLabel(entId)}</span>
                </h4>
                <span className="text-xs text-sand-500 font-semibold">
                  {apts.length} דירות
                </span>
              </div>

              <div className="space-y-2">
                {apts.map((apt) => {
                  const owner =
                    owners.find((o) => apt.currentOwnerAccountId === o.id) ||
                    owners.find((o) => (o.apartmentIds || []).includes(apt.id));
                  const curr = getApartmentMonthStatus(apt.id, currentMonth);
                  const nxt = getApartmentMonthStatus(apt.id, nextMonth);

                  return (
                    <div
                      key={apt.id}
                      data-dashboard-apt-row={apt.id}
                      className="p-2 bg-white rounded-xl border border-sand-200/80 shadow-2xs flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-heading font-bold text-sm text-sand-900">
                            דירה <AptLabel apt={apt} />
                          </span>
                          {apt.isSplit && (
                            <Chip variant="accent" size="sm">
                              מפוצלת
                            </Chip>
                          )}
                        </div>
                        <p className="text-[12px] text-sand-500 truncate mt-0.5">
                          {owner?.name || 'בעלים לא שויך'}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <StatusCell
                          status={curr.status}
                          amountAgorot={curr.amountAgorot}
                          remainingDebtAgorot={curr.remainingDebtAgorot}
                          requiredAmountAgorot={curr.requiredAmountAgorot}
                          unitBreakdown={curr.unitBreakdown}
                          size="sm"
                          interactive
                          onClick={() =>
                            onSelectMonthCell
                              ? onSelectMonthCell(apt, owner, currentMonth, curr.fullStatus || null)
                              : onOpenPaymentDialog(owner?.id, apt.id)
                          }
                          title={`חודש ${currentMonth} - דירה ${apartmentLabel(apt)}`}
                        />
                        <StatusCell
                          status={nxt.status}
                          amountAgorot={nxt.amountAgorot}
                          remainingDebtAgorot={nxt.remainingDebtAgorot}
                          requiredAmountAgorot={nxt.requiredAmountAgorot}
                          unitBreakdown={nxt.unitBreakdown}
                          size="sm"
                          interactive
                          onClick={() =>
                            onSelectMonthCell
                              ? onSelectMonthCell(apt, owner, nextMonth, nxt.fullStatus || null)
                              : onOpenPaymentDialog(owner?.id, apt.id)
                          }
                          title={`חודש ${nextMonth} - דירה ${apartmentLabel(apt)}`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </Card>
  );
};
