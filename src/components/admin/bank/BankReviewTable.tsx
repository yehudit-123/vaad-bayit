import React from 'react';
import { Split } from 'lucide-react';
import { apartmentLabel } from '../../../domain/apartmentLabel';
import type { ClassifiedBankRow } from '../../../domain/bankClassification';
import type { Apartment, OwnerAccount } from '../../../types';
import { ApartmentOptions } from '../../common/EntranceOptions';

/**
 * Bank import (BankImportReviewScreen): the row-by-row review table. Each statement row is approved,
 * given an expense category, assigned to an apartment or split; nothing is written until the admin commits.
 */
export const BankReviewTable: React.FC<{
  rows: ClassifiedBankRow[];
  apartments: Apartment[];
  owners: OwnerAccount[];
  expenseCategories: string[];
  labelOfNumber: (n: number) => string;
  onToggleApprove: (index: number) => void;
  onCategoryChange: (index: number, category: string) => void;
  onApartmentChange: (index: number, aptNumberStr: string) => void;
  onOpenSplit: (index: number) => void;
}> = ({ rows, apartments, owners, expenseCategories, labelOfNumber, onToggleApprove, onCategoryChange, onApartmentChange, onOpenSplit }) => (
  <div className="bg-white rounded-3xl border border-sand-200/80 shadow-xs overflow-hidden">
    <div className="p-4 sm:p-5 border-b border-sand-100 flex items-center justify-between">
      <h3 className="text-lg font-bold text-sand-900 flex items-center gap-2">
        <span>סקירת שורות והתאמה פרטנית</span>
        <span className="text-xs font-normal text-sand-500">(שום נתון אינו נרשם עד לאישורך)</span>
      </h3>
    </div>

    <div className="overflow-x-auto">
      <table className="sticky-first w-full text-right text-sm">
        <thead className="bg-sand-50/80 text-xs text-sand-500 font-bold border-b border-sand-200">
          <tr>
            <th className="p-4 w-12 text-center">אישור</th>
            <th className="p-4 w-28">תאריך</th>
            <th className="p-4">תיאור תנועה בבנק</th>
            <th className="p-4 w-24">אסמכתה</th>
            <th className="p-4 w-32">סכום בש"ח</th>
            <th className="p-4 w-28">יתרה</th>
            <th className="p-4 w-44">סיווג וסטטוס</th>
            <th className="p-4 w-72">פעולת שיוך / הקצאה</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-sand-100 font-medium">
          {rows.map((rowItem, idx) => {
            const { row, classification, isDuplicate, approved, isExpectedStandingOrderMatch } = rowItem;
            const isExpense = row.amountAgorot < 0;

            return (
              <tr
                key={row.fingerprint || idx}
                className={`transition-colors ${
                  isDuplicate
                    ? 'bg-danger-50/30 text-sand-500'
                    : approved
                    ? 'bg-brand-50/20 hover:bg-brand-50/40'
                    : 'hover:bg-sand-50/60'
                }`}
              >
                {/* Checkbox */}
                <td className="p-4 text-center">
                  <input
                    type="checkbox"
                    checked={approved}
                    disabled={isDuplicate}
                    aria-label="אישור השורה לקליטה"
                    onChange={() => onToggleApprove(idx)}
                    className="w-4 h-4 rounded text-brand-700 focus:ring-brand-600 cursor-pointer disabled:opacity-40"
                  />
                </td>

                {/* Date */}
                <td className="p-4 whitespace-nowrap font-mono text-xs text-sand-700">
                  {row.date}
                  <span className="text-[12px] text-sand-500 block">{row.rawDate}</span>
                </td>

                {/* Description */}
                <td className="p-4 text-sand-900 font-bold">
                  {row.description}
                  {isExpectedStandingOrderMatch && (
                    <span className="text-xs text-brand-700 block font-normal">
                      ✓ זיהוי אוטומטי: הוראת קבע ממתינה ({rowItem.selectedOwnerName})
                    </span>
                  )}
                </td>

                {/* Reference */}
                <td className="p-4 font-mono text-xs text-sand-500">
                  {row.reference || '—'}
                </td>

                {/* Amount */}
                <td className="p-4 whitespace-nowrap font-mono font-bold">
                  <span className={isExpense ? 'text-danger-700' : 'text-success-700'}>
                    {isExpense ? '-' : '+'}₪{Math.abs(row.amountShekels).toFixed(2)}
                  </span>
                </td>

                {/* Running Balance */}
                <td className="p-4 whitespace-nowrap font-mono text-xs text-sand-500">
                  {row.runningBalanceShekels !== undefined
                    ? `₪${row.runningBalanceShekels.toFixed(2)}`
                    : '—'}
                </td>

                {/* Classification Badge */}
                <td className="p-4">
                  {isDuplicate ? (
                    <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-danger-100 text-danger-800 border border-danger-200">
                      כבר נרשם
                    </span>
                  ) : isExpense ? (
                    <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-accent-50 text-accent-800 border border-accent-200">
                      הוצאה
                    </span>
                  ) : isExpectedStandingOrderMatch ? (
                    <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-brand-50 text-brand-800 border border-brand-200">
                      אימות הו״ק
                    </span>
                  ) : rowItem.splits?.length ? (
                    <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-brand-50 text-brand-800 border border-brand-200">
                      מפוצל ({rowItem.splits.length})
                    </span>
                  ) : rowItem.selectedApartmentNumber ? (
                    <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-success-50 text-success-800 border border-success-200">
                      דירה {rowItem.selectedApartmentNumber ? labelOfNumber(rowItem.selectedApartmentNumber) : ""}
                    </span>
                  ) : (
                    <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-sand-100 text-sand-700">
                      דרוש שיוך
                    </span>
                  )}
                </td>

                {/* Action / Selector */}
                <td className="p-4">
                  {isDuplicate ? (
                    <span className="text-xs text-danger-700 block leading-tight">
                      {rowItem.duplicateReason || 'נמצאה כפילות'}
                    </span>
                  ) : isExpense ? (
                    /* Category selector for expense */
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label="סוג ההוצאה"
                        value={rowItem.selectedCategory || ''}
                        onChange={(e) => onCategoryChange(idx, e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-xl border border-sand-300 bg-white text-xs font-bold text-sand-800 focus:outline-none focus:ring-2 focus:ring-brand-600"
                      >
                        {expenseCategories.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                        <option value="__NEW__">+ סוג חדש...</option>
                      </select>
                    </div>
                  ) : isExpectedStandingOrderMatch ? (
                    /* Standing order match note */
                    <div className="text-xs text-brand-900 font-bold">
                      תקבול תואם להוראת קבע • לחיצה על אישור תאמת את התשלום
                    </div>
                  ) : (
                    /* Income: Apartment assignment or Split */
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="שיוך התקבול לדירה"
                          value={rowItem.selectedApartmentNumber || ''}
                          onChange={(e) => onApartmentChange(idx, e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-xl border border-sand-300 bg-white text-xs font-bold text-sand-800 focus:outline-none focus:ring-2 focus:ring-brand-600"
                        >
                          <option value="">בחר דירה לתקבול...</option>
                          <ApartmentOptions
                            apartments={apartments}
                            valueFor={(apt) => apt.apartmentNumber}
                            textOf={(apt) => {
                              const ownerId = apt.currentOwnerAccountId || apt.ownerAccountId;
                              const owner = ownerId ? owners.find((o) => o.id === ownerId) : undefined;
                              return `דירה ${apartmentLabel(apt)} – ${owner?.name || 'ללא בעלים'}`;
                            }}
                          />
                        </select>

                        <button
                          type="button"
                          onClick={() => onOpenSplit(idx)}
                          title="פיצול תשלום זה למספר דירות"
                          className="p-1.5 rounded-xl border border-sand-300 hover:bg-sand-100 text-sand-700 shrink-0"
                        >
                          <Split className="w-4 h-4 text-brand-700" />
                        </button>
                      </div>

                      {rowItem.splits && (
                        <div className="text-[12px] text-brand-700">
                          פוצל: {rowItem.splits.map((s) => `דירה ${labelOfNumber(s.apartmentNumber)} (₪${s.amountShekels})`).join(', ')}
                        </div>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  </div>
);
