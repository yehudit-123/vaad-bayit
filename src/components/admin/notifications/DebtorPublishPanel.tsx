import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  ExternalLink,
  Copy,
  Check,
  Lock
} from 'lucide-react';
import { apartmentLabelsText } from '../../../domain/apartmentLabel';
import { groupOwnersByEntrance, labelSourcesOf, otherEntrancesNote } from '../../../domain/entranceGroups';
import { EntranceDivider } from '../../common/AptLabel';
import type { DebtorPublishCandidate } from '../../../types/notifications';
import { buildDebtorPublishMessage } from '../../../domain/notificationRules';
import { formatAgorotILS } from '../../../domain/sendRules';
import { authApiFetch } from '../../../utils/apiClient';
import { useAuth } from '../../../context/AuthContext';
import { plainHebrewError } from '../../../utils/errorMessages';
import { buildingDisplayName } from '../../../domain/buildingIdentity';
import { getBuildingIdentitySnapshot } from '../../../context/buildingIdentityStore';

export const DebtorPublishPanel: React.FC = () => {
  const { adminProfile } = useAuth();
  const [minMonths, setMinMonths] = useState<number>(2);
  const [candidates, setCandidates] = useState<DebtorPublishCandidate[]>([]);
  const [buildingName, setBuildingName] = useState(() => buildingDisplayName(getBuildingIdentitySnapshot()));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Per-case approval dialog state
  const [activeCandidate, setActiveCandidate] = useState<DebtorPublishCandidate | null>(null);
  const [draftMessage, setDraftMessage] = useState('');
  const [confirmedCase, setConfirmedCase] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [approvalError, setApprovalError] = useState<string | null>(null);

  // Approved share result
  const [approvedShare, setApprovedShare] = useState<{
    candidateName: string;
    message: string;
    whatsappShareUrl: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const requiresTotp = Boolean(adminProfile?.totpEnabled);

  const loadCandidates = useCallback(async (monthsThreshold: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await authApiFetch<{
        success: boolean;
        buildingName: string;
        candidates: DebtorPublishCandidate[];
      }>(`/api/admin/notifications/debtor-publish/candidates?minMonths=${monthsThreshold}`);
      setCandidates(res.candidates || []);
      if (res.buildingName) setBuildingName(res.buildingName);
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בטעינת מועמדים לפרסום שם חייב'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCandidates(minMonths);
  }, [minMonths, loadCandidates]);

  const openApprovalModal = (candidate: DebtorPublishCandidate) => {
    setActiveCandidate(candidate);
    setDraftMessage(buildDebtorPublishMessage(candidate, buildingName));
    setConfirmedCase(false);
    setTotpCode('');
    setApprovalError(null);
    setApprovedShare(null);
  };

  const handleApproveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCandidate) return;
    setApprovalError(null);

    if (!confirmedCase) {
      setApprovalError('יש לסמן אישור מפורש למקרה זה');
      return;
    }
    if (requiresTotp && totpCode.trim().length < 6) {
      setApprovalError('יש להזין קוד אימות דו-שלבי (6 ספרות) מאפליקציית האימות');
      return;
    }

    setSubmitting(true);
    try {
      const res = await authApiFetch<{
        success: boolean;
        message: string;
        whatsappShareUrl: string;
        candidate: DebtorPublishCandidate;
      }>('/api/admin/notifications/debtor-publish/approve', {
        method: 'POST',
        body: JSON.stringify({
          ownerAccountId: activeCandidate.ownerAccountId,
          minArrearsMonths: minMonths,
          customMessage: draftMessage.trim(),
          confirmed: true,
          totpCode: totpCode.trim() || undefined
        })
      });

      setApprovedShare({
        candidateName: activeCandidate.ownerName,
        message: res.message,
        whatsappShareUrl: res.whatsappShareUrl
      });
      setActiveCandidate(null);
    } catch (err: any) {
      setApprovalError(plainHebrewError(err, 'שגיאה באישור פרסום שם החייב'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  };

  return (
    <div className="space-y-5" data-testid="debtor-publish-panel">
      {/* Governance notice */}
      <div className="bg-warning-50 border border-warning-200 rounded-2xl p-4 flex items-start gap-3">
        <ShieldAlert className="w-5 h-5 text-warning-700 shrink-0 mt-0.5" />
        <div className="text-sm text-warning-950 space-y-1">
          <div className="font-bold">תהליך מבוקר וידני בלבד — לעולם אינו אוטומטי</div>
          <p className="text-xs text-warning-900 leading-relaxed">
            פרסום שם חייב בקבוצת הבניין מותר אך ורק לאחר שנצברו לפחות Y חודשי פיגור אמיתיים
            (ללא הוראות קבע ממתינות) ונמצאה ביומן השליחה התראה אישית מתועדת קודמת. כל מקרה
            דורש אישור פרטני עם אימות מנהל ונרשם במלואו ביומן הביקורת.
          </p>
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-sand-200 rounded-2xl p-4">
        <div className="flex items-center gap-3">
          <label className="text-sm font-semibold text-sand-700">
            סף מינימלי למועמדות (חודשי פיגור):
          </label>
          <select
            aria-label="סף מינימלי למועמדות (חודשי פיגור)"
            value={minMonths}
            onChange={(e) => setMinMonths(Number(e.target.value))}
            className="min-h-[44px] px-3.5 py-2 border border-sand-300 rounded-xl bg-white text-sm font-semibold text-sand-900"
          >
            {[1, 2, 3, 4, 6].map((n) => (
              <option key={n} value={n}>
                {n} חודשים ומעלה
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => loadCandidates(minMonths)}
          disabled={loading}
          className="min-h-[44px] px-4 py-2 rounded-xl border border-sand-300 bg-white hover:bg-sand-50 text-sand-700 text-sm font-semibold inline-flex items-center gap-2"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>בדיקה מחדש</span>
        </button>
      </div>

      {/* Approved manual WhatsApp share card */}
      {approvedShare && (
        <div className="bg-success-50 border border-success-200 rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2 text-success-900 font-bold text-sm">
            <CheckCircle2 className="w-5 h-5 text-success-700" />
            <span>האישור נרשם ביומן הביקורת — מוכן לשיתוף ידני עבור {approvedShare.candidateName}</span>
          </div>
          <div className="bg-white border border-success-200 rounded-xl p-3.5 text-sm text-sand-800 whitespace-pre-wrap">
            {approvedShare.message}
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <a
              href={approvedShare.whatsappShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-4 py-2 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-sm font-semibold inline-flex items-center gap-2"
            >
              <ExternalLink className="w-4 h-4" />
              <span>פתח שיתוף ב-WhatsApp</span>
            </a>
            <button
              type="button"
              onClick={() => handleCopyText(approvedShare.message)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-sand-300 bg-white hover:bg-sand-50 text-sand-800 text-sm font-semibold inline-flex items-center gap-2"
            >
              {copied ? <Check className="w-4 h-4 text-success-600" /> : <Copy className="w-4 h-4" />}
              <span>{copied ? 'הטקסט הועתק' : 'העתק טקסט'}</span>
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="p-4 rounded-xl bg-danger-50 border border-danger-200 text-danger-700 text-sm">
          {error}
        </div>
      )}

      {/* Candidates list */}
      {loading ? (
        <div className="bg-white border border-sand-200 rounded-2xl p-8 text-center text-sand-500 text-sm">
          בודק מועמדים והתראות אישיות קודמות...
        </div>
      ) : candidates.length === 0 ? (
        <div className="bg-white border border-sand-200 rounded-2xl p-8 text-center space-y-2">
          <CheckCircle2 className="w-8 h-8 text-success-600 mx-auto" />
          <div className="font-bold text-sand-800">אין כרגע חשבונות עם {minMonths} חודשי פיגור ומעלה</div>
          <p className="text-sm text-sand-500">
            חשבונות הממתינים להוראת קבע אינם נכללים ברשימה זו.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {groupOwnersByEntrance(candidates, labelSourcesOf).groups.map((group) => (
          <section key={group.entrance} className="space-y-3" data-entrance-group={group.entrance}>
          <EntranceDivider entrance={group.entrance} count={group.items.length} unit="חשבונות" />
          {group.items.map(({ owner: c, otherEntrances }) => (
            <div
              key={`${group.entrance}-${c.ownerAccountId}`}
              className="bg-white border border-sand-200 rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-base font-bold text-sand-900">{c.ownerName}</span>
                  <span className="text-xs font-semibold text-sand-600">
                    דירות {apartmentLabelsText(c)}
                  </span>
                  {otherEntrances.length > 0 && (
                    <span className="text-xs font-semibold text-accent-800">({otherEntrancesNote(otherEntrances)})</span>
                  )}
                  <span className="text-sm font-bold text-danger-700 tabular-nums">
                    {formatAgorotILS(c.totalDebtAgorot)} ({c.monthsInArrears} חודשי פיגור)
                  </span>
                </div>

                {c.eligible ? (
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-success-800 bg-success-50 border border-success-200 rounded-lg px-2.5 py-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      תועדו {c.priorWarningsCount} התראות אישיות קודמות (אחרונה:{' '}
                      {c.lastPersonalWarningAt
                        ? new Date(c.lastPersonalWarningAt).toLocaleDateString('he-IL')
                        : 'תועדה'}
                      )
                    </span>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-warning-900 bg-warning-50 border border-warning-200 rounded-lg px-2.5 py-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      חסרה התראה אישית קודמת ביומן השליחה — יש לשלוח קודם התראה אישית בלשונית "שליחה יזומה"
                    </span>
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={!c.eligible}
                onClick={() => openApprovalModal(c)}
                className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-semibold inline-flex items-center gap-2 shrink-0 ${
                  c.eligible
                    ? 'bg-danger-600 hover:bg-danger-700 text-white'
                    : 'bg-sand-100 text-sand-500 cursor-not-allowed border border-sand-200'
                }`}
              >
                <Lock className="w-4 h-4" />
                <span>אשר פרסום (דורש אימות)</span>
              </button>
            </div>
          ))}
          </section>
          ))}
        </div>
      )}

      {/* Per-case approval + re-authentication modal */}
      {activeCandidate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-brand-900/50 p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleApproveSubmit}
            className="bg-white border border-sand-200 rounded-2xl shadow-xl w-full max-w-lg p-4 sm:p-6 space-y-4 max-h-[calc(100dvh-1rem)] overflow-y-auto overscroll-contain"
          >
            <div className="flex items-center gap-2.5 text-danger-700 font-bold text-lg">
              <ShieldAlert className="w-6 h-6" />
              <span>אישור פרטני לפרסום שם חייב</span>
            </div>

            <div className="text-sm text-sand-700 bg-sand-50 border border-sand-200 rounded-xl p-3.5 space-y-1">
              <div>
                <strong>חשבון:</strong> {activeCandidate.ownerName} (דירות{' '}
                {apartmentLabelsText(activeCandidate)})
              </div>
              <div>
                <strong>פיגור אמיתי:</strong> {formatAgorotILS(activeCandidate.totalDebtAgorot)} (
                {activeCandidate.monthsInArrears} חודשים)
              </div>
              <div>
                <strong>התראות אישיות קודמות מתועדות:</strong> {activeCandidate.priorWarningsCount}
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-sand-700 mb-1.5">
                נוסח ההודעה לשיתוף הידני ב-WhatsApp
              </label>
              <textarea
                aria-label="נוסח ההודעה לשיתוף הידני ב-WhatsApp"
                rows={4}
                value={draftMessage}
                onChange={(e) => setDraftMessage(e.target.value)}
                required
                className="w-full p-3 border border-sand-300 rounded-xl text-sm text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600"
              />
            </div>

            {requiresTotp && (
              <div>
                <label className="block text-sm font-semibold text-sand-700 mb-1.5">
                  קוד אימות דו-שלבי (TOTP) לאישור הפעולה
                </label>
                <input
                  aria-label="קוד אימות דו-שלבי (TOTP) לאישור הפעולה"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  required
                  className="w-full min-h-[44px] px-3.5 py-2 border border-sand-300 rounded-xl text-center tracking-widest font-mono text-lg"
                />
              </div>
            )}

            <label className="flex items-start gap-2.5 text-sm text-sand-800 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmedCase}
                onChange={(e) => setConfirmedCase(e.target.checked)}
                className="w-4 h-4 mt-1 rounded border-sand-300 text-danger-600 focus:ring-danger-600"
              />
              <span>
                אני מאשר/ת פרטנית מקרה זה לאחר שנשלחה התראה אישית קודמת, ומבין/ה שהאישור נרשם
                ביומן הביקורת והשיתוף לקבוצת ה-WhatsApp מתבצע ידנית על ידי.
              </span>
            </label>

            {approvalError && (
              <div className="p-3 rounded-xl bg-danger-50 border border-danger-200 text-danger-700 text-sm">
                {approvalError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-sand-200">
              <button
                type="button"
                onClick={() => setActiveCandidate(null)}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-sand-300 text-sand-700 text-sm font-semibold"
              >
                ביטול
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-danger-600 hover:bg-danger-700 text-white text-sm font-semibold disabled:opacity-60"
              >
                {submitting ? 'מאמת ורושם בביקורת...' : 'אשר וצור קישור שיתוף'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
