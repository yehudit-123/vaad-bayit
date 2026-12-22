import React from 'react';
import type { Apartment, ApartmentMonthStatus, SplitUnitMonthBreakdown } from '../../../types';
import { combineOwnerMonthStatuses } from '../../../domain/summaries';
import { gridMonthStatus } from '../../../domain/paymentWindow';
import { AptLabel } from '../../common/AptLabel';
import { Card } from '../../common/Card';
import { Tabs } from '../../common/Tabs';
import { StatusCell } from '../../common/StatusCell';

/** Owner card overview: the year x month grid, one row per apartment or one combined row (OwnerCardScreen). */
export const OwnerMonthGrid: React.FC<{
  selectedYear: number;
  yearMonths: string[];
  monthNames: string[];
  currentMonth: string;
  ownerName: string;
  ownerApts: Apartment[];
  allOwnerMonthStatuses: ApartmentMonthStatus[];
  gridMode: 'combined' | 'by-apartment';
  setGridMode: (mode: 'combined' | 'by-apartment') => void;
  resolveUnitBreakdown: (apt: Apartment, month: string, item?: ApartmentMonthStatus) => SplitUnitMonthBreakdown[] | undefined;
  onSelectMonth: (detail: { apt: Apartment; month: string; status: ApartmentMonthStatus | null }) => void;
  onRecordPayment: () => void;
}> = ({
  selectedYear,
  yearMonths,
  monthNames,
  currentMonth,
  ownerName,
  ownerApts,
  allOwnerMonthStatuses,
  gridMode,
  setGridMode,
  resolveUnitBreakdown,
  onSelectMonth,
  onRecordPayment
}) => (
    <Card
      title={`לוח חודשי לשנת ${selectedYear}`}
      subtitle="מעקב חודשי אחר כיסוי וסטטוס תשלום (לחיצה על תא פותחת פירוט חודש ויחידות)"
      action={
        <div className="flex items-center gap-2">
          {ownerApts.length > 1 && (
            <Tabs
              tabs={[
                { id: 'by-apartment', label: 'לפי דירה' },
                { id: 'combined', label: 'משולב' }
              ]}
              activeTab={gridMode}
              onChange={(id) => setGridMode(id as any)}
              size="sm"
            />
          )}
        </div>
      }
    >
      <div className="overflow-x-auto">
        <table className="sticky-first w-full text-center border-collapse">
          <thead>
            <tr className="bg-sand-100 text-xs text-sand-700 font-heading">
              <th className="p-2.5 text-right font-bold w-28">
                {gridMode === 'combined' && ownerApts.length > 1 ? 'חשבון' : 'דירה'}
              </th>
              {yearMonths.map((m, idx) => (
                <th key={m} className="p-2 text-xs font-bold text-sand-800">
                  {monthNames[idx]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {gridMode === 'combined' && ownerApts.length > 1 ? (
              <tr className="border-b border-sand-200">
                <td className="p-2.5 text-right font-heading font-bold text-xs text-sand-900">
                  {ownerName}
                </td>
                {yearMonths.map((m) => {
                  const items = allOwnerMonthStatuses.filter((item) => item.month === m);
                  const st = items.length ? combineOwnerMonthStatuses(items, m, currentMonth) : gridMonthStatus(null, m, currentMonth);
                  const totalAlloc = items.reduce((sum, i) => sum + (i.allocatedAmountAgorot || 0), 0);
                  const totalRem = items.reduce((sum, i) => sum + (i.remainingDebtAgorot || 0), 0);
                  const firstApt = ownerApts[0];
                  return (
                    <td key={m} className="p-1">
                      <StatusCell
                        status={st}
                        amountAgorot={totalAlloc}
                        remainingDebtAgorot={totalRem}
                        size="sm"
                        interactive
                        onClick={() =>
                          firstApt
                            ? onSelectMonth({
                                apt: firstApt,
                                month: m,
                                status: items.find((i) => i.apartmentId === firstApt.id) || null
                              })
                            : onRecordPayment()
                        }
                      />
                    </td>
                  );
                })}
              </tr>
            ) : (
              ownerApts.map((apt) => (
                <tr key={apt.id} className="border-b border-sand-200">
                  <td className="p-2.5 text-right font-heading font-bold text-xs text-sand-900">
                    <div>דירה <AptLabel apt={apt} /></div>
                    {apt.isSplit && (
                      <span className="block text-[11px] font-semibold text-accent-700">
                        מפוצלת (א | ב)
                      </span>
                    )}
                  </td>
                  {yearMonths.map((m) => {
                    const item = allOwnerMonthStatuses.find(
                      (i) => i.apartmentId === apt.id && i.month === m
                    );
                    const unitBreakdown = resolveUnitBreakdown(apt, m, item);
                    return (
                      <td key={m} className="p-1 align-middle">
                        <StatusCell
                          status={gridMonthStatus(item, m, currentMonth)}
                          amountAgorot={item?.allocatedAmountAgorot}
                          remainingDebtAgorot={item?.remainingDebtAgorot}
                          requiredAmountAgorot={item?.requiredAmountAgorot}
                          unitBreakdown={unitBreakdown}
                          size="sm"
                          interactive
                          onClick={() =>
                            onSelectMonth({
                              apt,
                              month: m,
                              status: item || null
                            })
                          }
                        />
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Card>
);
