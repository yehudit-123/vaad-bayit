import React from 'react';
import { Sparkles } from 'lucide-react';
import type { AllocationResult } from '../../types';
import { formatShekels } from '../../utils/formatShekels';
import { Chip } from './Chip';

/** The payment dialog's live preview of the allocation result before saving. */

interface PaymentAllocationPreviewProps {
  candidateAllocation: AllocationResult | null
  currentAllocation: AllocationResult | null
  newlyCoveredMonths: string[]
}

export const PaymentAllocationPreview: React.FC<PaymentAllocationPreviewProps> = ({ candidateAllocation, currentAllocation, newlyCoveredMonths }) => (
  <>
    {/* 6. Live Allocation Preview */}
    {candidateAllocation && currentAllocation && (
      <div className="p-4 bg-brand-50/70 border border-brand-200 rounded-2xl space-y-3">
        <div className="flex items-center gap-2 text-brand-900 font-bold text-xs sm:text-sm">
          <Sparkles className="w-4 h-4 text-brand-700" />
          <span>תצוגה מקדימה של תוצאת ההקצאה (לפני שמירה):</span>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs sm:text-sm">
          <div className="p-2.5 bg-white rounded-xl border border-brand-100">
            <span className="text-sand-500 block text-[12px]">יתרת חשבון כוללת:</span>
            <span className="line-through text-sand-500 font-heading">
              {formatShekels(currentAllocation.totalBalanceAgorot)}
            </span>{' '}
            <span
              className={`font-heading font-extrabold ${
                candidateAllocation.totalBalanceAgorot < 0
                  ? 'text-danger-700'
                  : 'text-brand-900'
              }`}
            >
              {formatShekels(candidateAllocation.totalBalanceAgorot)}
            </span>
          </div>

          <div className="p-2.5 bg-white rounded-xl border border-brand-100">
            <span className="text-sand-500 block text-[12px]">מכוסה עד חודש:</span>
            <span className="font-heading font-bold text-brand-900">
              {candidateAllocation.coveredUntilMonth || 'ללא כיסוי מלא'}
            </span>
          </div>
        </div>

        {newlyCoveredMonths.length > 0 && (
          <div className="text-xs">
            <span className="font-bold text-brand-950 block mb-1">
              חודשים חדשים שיכוסו בעקבות התשלום:
            </span>
            <div className="flex flex-wrap gap-1.5">
              {newlyCoveredMonths.map((m) => (
                <Chip key={m} variant="success" size="sm">
                  {m}
                </Chip>
              ))}
            </div>
          </div>
        )}
      </div>
    )}
  </>
);
