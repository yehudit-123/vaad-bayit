import React from 'react';
import { formatAgorot } from '../../../utils/money';
import { StatusCell } from '../../common/StatusCell';
import { SHORT_HEB_MONTHS, type XRayApiResponse } from './xrayTypes';

/** The apartment's monthly allocation status (from owner_summaries) on the X-Ray screen. */

interface XRayMonthStatusPanelProps {
  timelineData: XRayApiResponse | null
  statusYear: string
  setStatusYear: (year: string) => void
}

export const XRayMonthStatusPanel: React.FC<XRayMonthStatusPanelProps> = ({ timelineData, statusYear, setStatusYear }) => (
  <>
    {/* Authoritative Monthly Allocation Status (single source of truth from owner_summaries) */}
    {timelineData?.summaryStatus && (
      <div className="bg-white rounded-2xl p-4 border border-brand-200/80 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-heading text-sm font-extrabold text-sand-900">
              סטטוס תשלומים חודשי מאומת — {timelineData.summaryStatus.ownerName}
            </h3>
            <p className="text-[11px] text-sand-500">
              יתרת חשבון:{' '}
              <span
                dir="ltr"
                className={`font-mono font-bold ${
                  timelineData.summaryStatus.ownerBalanceAgorot < 0
                    ? 'text-danger-700'
                    : 'text-brand-800'
                }`}
              >
                {formatAgorot(timelineData.summaryStatus.ownerBalanceAgorot)}
              </span>
              {' · '}
              חוב לדירה:{' '}
              <span className="font-mono font-bold text-sand-800">
                {formatAgorot(timelineData.summaryStatus.apartmentDebtAgorot)}
              </span>
              {' · '}
              כיסוי מלא עד: {timelineData.summaryStatus.apartmentCoveredUntilMonth || 'ללא כיסוי מלא'}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {Object.keys(timelineData.summaryStatus.monthStatusesByYear || {})
              .sort()
              .reverse()
              .map((yr) => (
                <button
                  key={yr}
                  type="button"
                  onClick={() => setStatusYear(yr)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer transition ${
                    statusYear === yr
                      ? 'bg-brand-800 text-white'
                      : 'bg-sand-100 text-sand-600 hover:bg-sand-200'
                  }`}
                >
                  {yr}
                </button>
              ))}
          </div>
        </div>

        <div className="grid grid-cols-6 sm:grid-cols-12 gap-1.5">
          {SHORT_HEB_MONTHS.map((label, idx) => {
            const mm = String(idx + 1).padStart(2, '0');
            const monthKey = `${statusYear}-${mm}`;
            const items = timelineData.summaryStatus?.monthStatusesByYear?.[statusYear] || [];
            const mItem = items.find((it) => it.month === monthKey);
            return (
              <div key={monthKey} className="flex flex-col items-center gap-1">
                <span className="text-[11px] font-bold text-sand-500">{label}</span>
                <StatusCell
                  status={mItem?.status || 'NOT_RELEVANT'}
                  amountAgorot={mItem?.allocatedAmountAgorot}
                  remainingDebtAgorot={mItem?.remainingDebtAgorot}
                  size="sm"
                />
              </div>
            );
          })}
        </div>
      </div>
    )}
  </>
);
