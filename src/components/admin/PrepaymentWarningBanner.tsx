import React, { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { PREPAYMENT_WARNING_EVENT } from '../../utils/prepaymentNotice';

/** Admin-wide warning when a recorded payment pushed an owner's credit past 12 months (SPEC A5). */
export const PrepaymentWarningBanner: React.FC = () => {
  const [warnings, setWarnings] = useState<string[]>([]);

  useEffect(() => {
    const onWarnings = (e: Event) => {
      const detail = (e as CustomEvent<string[]>).detail || [];
      setWarnings((prev) => [...new Set([...prev, ...detail])]);
    };
    window.addEventListener(PREPAYMENT_WARNING_EVENT, onWarnings);
    return () => window.removeEventListener(PREPAYMENT_WARNING_EVENT, onWarnings);
  }, []);

  if (warnings.length === 0) return null;
  return (
    <div role="alert" className="mb-4 rounded-2xl border border-warning-300 bg-warning-50 p-4 text-warning-950" dir="rtl">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <AlertTriangle className="w-5 h-5 mt-0.5 shrink-0 text-warning-700" />
          <div className="space-y-1">
            <p className="font-bold">תשלום מראש של יותר מ-12 חודשים</p>
            <ul className="space-y-1 text-sm">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          </div>
        </div>
        <button type="button" onClick={() => setWarnings([])} className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-warning-100" aria-label="סגירת ההתראה">
          <X className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
};
