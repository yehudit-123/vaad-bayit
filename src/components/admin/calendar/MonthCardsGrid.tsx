import React from 'react';
import { Card } from '../../common/Card';
import type { MonthStat } from './PaymentsYearTable';

/** Payments calendar, "month cards" mode: one card per month of the selected year with its collection progress. */
export const MonthCardsGrid: React.FC<{
  yearMonths: string[];
  monthNames: string[];
  monthStats: { [month: string]: MonthStat };
  selectedMonth: string | null;
  onSelectMonth: (month: string) => void;
  totalApartments: number;
  formatMoney: (agorot: number) => string;
}> = ({ yearMonths, monthNames, monthStats, selectedMonth, onSelectMonth, totalApartments, formatMoney }) => (
  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
    {yearMonths.map((m, idx) => {
      const stat = monthStats[m];
      const isSelected = selectedMonth === m;
      const totalApts = totalApartments || 21;
      const progress = (stat.paidCount / totalApts) * 100;
      const statusTag =
        stat.paidCount === totalApts ? 'הושלם' : stat.paidCount > 0 ? 'בתהליך' : 'עתידי';

      return (
        <Card
          key={m}
          onClick={() => onSelectMonth(m)}
          className={`cursor-pointer transition-all duration-200 hover:shadow-md ${
            isSelected ? 'ring-2 ring-brand-700 border-brand-300' : ''
          }`}
          title={monthNames[idx]}
          subtitle={`${m}`}
          badge={
            <span
              className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                statusTag === 'הושלם'
                  ? 'bg-success-100 text-success-800'
                  : statusTag === 'בתהליך'
                  ? 'bg-accent-100 text-accent-800'
                  : 'bg-sand-100 text-sand-600'
              }`}
            >
              {statusTag}
            </span>
          }
        >
          <div className="space-y-4">
            <div>
              <div className="flex justify-between items-center text-xs text-sand-500 mb-1">
                <span>גבייה ({stat.paidCount}/{totalApartments} דירות)</span>
                <span className="font-heading font-bold">{Math.round(progress)}%</span>
              </div>
              <div className="w-full bg-sand-100 rounded-full h-2 overflow-hidden">
                <div
                  className="bg-brand-700 h-2 rounded-full transition-all duration-300"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-sand-100">
              <div>
                <span className="text-sand-500 block">הכנסות:</span>
                <span className="font-heading font-bold text-success-800">
                  {formatMoney(stat.incomeAgorot)}
                </span>
              </div>
              <div>
                <span className="text-sand-500 block">הוצאות:</span>
                <span className="font-heading font-bold text-sand-700">₪0</span>
              </div>
            </div>
          </div>
        </Card>
      );
    })}
  </div>
);
