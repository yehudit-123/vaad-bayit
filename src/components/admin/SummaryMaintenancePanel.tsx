import React, { useState } from 'react';
import {
  Calculator,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  ShieldCheck
} from 'lucide-react';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import { authApiFetch } from '../../utils/apiClient';
import { formatAgorot } from '../../utils/money';
import { plainHebrewError } from '../../utils/errorMessages';

interface SummaryDiffItem {
  field: string;
  label: string;
  storedValue: string | number | null;
  computedValue: string | number | null;
}

interface OwnerSummaryConsistencyDiff {
  ownerAccountId: string;
  ownerName: string;
  status: 'MISSING' | 'MISMATCH' | 'ORPHAN';
  diffs: SummaryDiffItem[];
}

interface SummaryConsistencyReport {
  consistent: boolean;
  checkedAt: string;
  checkedOwnersCount: number;
  storedBuildingSummaryMissing: boolean;
  buildingDiffs: SummaryDiffItem[];
  ownerDiffs: OwnerSummaryConsistencyDiff[];
}

interface SummaryMaintenancePanelProps {
  onRebuilt?: () => void;
}

function formatDiffVal(field: string, val: string | number | null): string {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof val === 'number' && field.endsWith('Agorot')) {
    return formatAgorot(val);
  }
  return String(val);
}

export const SummaryMaintenancePanel: React.FC<SummaryMaintenancePanelProps> = ({ onRebuilt }) => {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isRebuilding, setIsRebuilding] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rebuildSuccess, setRebuildSuccess] = useState<string | null>(null);
  const [report, setReport] = useState<SummaryConsistencyReport | null>(null);

  const handleConsistencyCheck = async () => {
    setIsChecking(true);
    setError(null);
    setRebuildSuccess(null);
    try {
      const res = await authApiFetch<{ success: boolean; report: SummaryConsistencyReport }>(
        '/api/admin/summaries/consistency-check'
      );
      if (res?.report) {
        setReport(res.report);
      }
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בבדיקת עקביות הסיכומים'));
    } finally {
      setIsChecking(false);
    }
  };

  const handleConfirmRebuild = async () => {
    setIsRebuilding(true);
    setError(null);
    setRebuildSuccess(null);
    try {
      const res = await authApiFetch<{
        success: boolean;
        rebuiltAt: string;
        ownersCount: number;
        committeeBalanceAgorot: number;
        totalDebtAgorot: number;
        pendingStandingOrderDebtAgorot?: number;
      }>('/api/admin/summaries/rebuild', { method: 'POST' });

      setConfirmOpen(false);
      setReport(null);
      setRebuildSuccess(
        `הסיכומים חושבו מחדש בהצלחה עבור ${res.ownersCount} חשבונות בעלים · יתרת קופה: ${formatAgorot(res.committeeBalanceAgorot)} · בפיגור: ${formatAgorot(res.totalDebtAgorot)} · ממתין להוראת קבע: ${formatAgorot(res.pendingStandingOrderDebtAgorot || 0)}.`
      );
      window.dispatchEvent(new CustomEvent('app:data-refreshed'));
      onRebuilt?.();
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בחישוב מחדש של הסיכומים'));
      setConfirmOpen(false);
    } finally {
      setIsRebuilding(false);
    }
  };

  return (
    <div className="bg-white p-6 rounded-2xl border border-sand-200 shadow-xs space-y-4" dir="rtl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="p-2.5 bg-brand-50 text-brand-800 rounded-xl border border-brand-200 shrink-0">
            <Calculator className="w-5 h-5" />
          </span>
          <div>
            <h3 className="font-bold text-sand-900 text-base">
              סיכומים מחושבים מראש ועקביות כרטסת
            </h3>
            <p className="text-xs text-sand-500 mt-0.5 leading-relaxed">
              לוח הבקרה, טבלת התשלומים ופורטל הדיירים קוראים סיכומים שמורים המתעדכנים בכל תנועה.
              ניתן להריץ בדיקת עקביות מול הכרטסת המלאה או לבצע חישוב מחדש מלא.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleConsistencyCheck}
            disabled={isChecking || isRebuilding}
            icon={<ShieldCheck className={`w-4 h-4 ${isChecking ? 'animate-pulse' : ''}`} />}
          >
            {isChecking ? 'בודק עקביות...' : 'בדיקת עקביות'}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => setConfirmOpen(true)}
            disabled={isRebuilding || isChecking}
            icon={<RefreshCw className={`w-4 h-4 ${isRebuilding ? 'animate-spin' : ''}`} />}
          >
            חישוב מחדש של סיכומים
          </Button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 bg-danger-50 border border-danger-200 rounded-xl text-danger-800 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-danger-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {rebuildSuccess && (
        <div className="p-3.5 bg-success-50 border border-success-200 rounded-xl text-success-900 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-success-600 shrink-0" />
          <span>{rebuildSuccess}</span>
        </div>
      )}

      {report && (
        <div
          className={`p-4 rounded-2xl border space-y-3 ${
            report.consistent
              ? 'bg-success-50/70 border-success-200'
              : 'bg-warning-50/80 border-warning-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-sm">
              {report.consistent ? (
                <>
                  <CheckCircle2 className="w-5 h-5 text-success-700 shrink-0" />
                  <span className="text-success-950">
                    הסיכומים תואמים ב-100% לחישוב מלא מהכרטסת ({report.checkedOwnersCount} חשבונות בעלים נבדקו)
                  </span>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-5 h-5 text-warning-700 shrink-0" />
                  <span className="text-warning-950">
                    נמצאו פערים בין הסיכומים השמורים לכרטסת — מומלץ להריץ ״חישוב מחדש של סיכומים״
                  </span>
                </>
              )}
            </div>
            <span className="text-[12px] font-mono text-sand-500">
              {new Date(report.checkedAt).toLocaleTimeString('he-IL')}
            </span>
          </div>

          {!report.consistent && (
            <div className="space-y-3 text-xs">
              {report.storedBuildingSummaryMissing && (
                <div className="p-2.5 bg-white rounded-xl border border-warning-200 text-warning-900 font-semibold">
                  מסמך סיכום הבניין הראשי (building_summary/main) חסר.
                </div>
              )}

              {report.buildingDiffs.length > 0 && (
                <div className="bg-white rounded-xl border border-warning-200 overflow-hidden">
                  <div className="px-3 py-2 bg-warning-100/60 font-bold text-warning-950">
                    פערים בסיכום הבניין ({report.buildingDiffs.length})
                  </div>
                  <div className="divide-y divide-sand-100">
                    {report.buildingDiffs.map((d) => (
                      <div key={d.field} className="px-3 py-2 flex flex-wrap justify-between gap-2">
                        <span className="font-semibold text-sand-800">{d.label}</span>
                        <span className="font-mono text-sand-600">
                          שמור: <strong>{formatDiffVal(d.field, d.storedValue)}</strong> · מחושב:{' '}
                          <strong className="text-brand-800">{formatDiffVal(d.field, d.computedValue)}</strong>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {report.ownerDiffs.length > 0 && (
                <div className="bg-white rounded-xl border border-warning-200 overflow-hidden">
                  <div className="px-3 py-2 bg-warning-100/60 font-bold text-warning-950">
                    פערים בחשבונות בעלים ({report.ownerDiffs.length})
                  </div>
                  <div className="divide-y divide-sand-100 max-h-60 overflow-y-auto">
                    {report.ownerDiffs.map((od) => (
                      <div key={od.ownerAccountId} className="px-3 py-2.5 space-y-1">
                        <div className="font-bold text-sand-900">
                          {od.ownerName}{' '}
                          <span className="text-[12px] font-mono text-sand-500">({od.ownerAccountId})</span>
                        </div>
                        {od.diffs.map((d) => (
                          <div key={d.field} className="text-[12px] text-sand-600 flex justify-between gap-2">
                            <span>{d.label}</span>
                            <span className="font-mono">
                              שמור: {formatDiffVal(d.field, d.storedValue)} → מחושב:{' '}
                              <strong className="text-brand-800">{formatDiffVal(d.field, d.computedValue)}</strong>
                            </span>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <Modal
        isOpen={confirmOpen}
        onClose={() => !isRebuilding && setConfirmOpen(false)}
        title="אישור חישוב מחדש של סיכומים"
      >
        <div className="space-y-4 text-sm text-sand-700" dir="rtl">
          <p className="leading-relaxed">
            פעולה זו תסרוק את מלוא הכרטסת הפיננסית (<code className="font-mono text-xs bg-sand-100 px-1.5 py-0.5 rounded">ledger</code>)
            ותבנה מחדש את כל מסמכי הסיכום של חשבונות הבעלים ואת סיכום הבניין הראשי.
          </p>
          <p className="text-xs text-sand-500">
            הפעולה אינה משנה אף תנועה כספית קיימת ונרשמת ביומן הביקורת. להמשיך?
          </p>
          <div className="dialog-actions flex justify-end gap-2 pt-3 border-t border-sand-100">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setConfirmOpen(false)}
              disabled={isRebuilding}
            >
              ביטול
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleConfirmRebuild}
              isLoading={isRebuilding}
            >
              אשר וחשב מחדש
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
