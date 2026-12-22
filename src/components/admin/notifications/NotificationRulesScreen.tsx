import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Plus,
  RefreshCw,
  Edit3,
  Trash2,
  Send,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Calendar,
  Zap,
  Users,
  ShieldCheck,
  RotateCcw
} from 'lucide-react';
import type { OwnerAccountSummary } from '../../../types';
import type { NotificationRule } from '../../../types/notifications';
import {
  buildTemplateVarsForOwner,
  countUnpaidApartments,
  renderRuleTemplate,
  selectRuleAudience
} from '../../../domain/notificationRules';
import { authApiFetch } from '../../../utils/apiClient';
import { RuleEditorModal } from './RuleEditorModal';
import { CHANNEL_META, STATUS_META } from './sendLogMeta';
import { plainHebrewError } from '../../../utils/errorMessages';
import { buildingDisplayName } from '../../../domain/buildingIdentity';
import { getBuildingIdentitySnapshot } from '../../../context/buildingIdentityStore';

interface NotificationRulesScreenProps {
  ownerSummaries: OwnerAccountSummary[];
}

function getAudienceLabel(rule: NotificationRule): string {
  switch (rule.audience) {
    case 'all':
      return 'כל הדיירים';
    case 'in_arrears':
      return 'בפיגור בלבד (ללא הו״ק ממתינה)';
    case 'arrears_months_gte':
      return `פיגור של ${rule.minArrearsMonths || 1}+ חודשים`;
    case 'specific_account':
      return 'חשבון ספציפי';
    default:
      return rule.audience;
  }
}

function getTimingLabel(rule: NotificationRule): string {
  if (rule.timingType === 'day_of_month') {
    return `ב-${rule.dayOfMonth || 1} לכל חודש`;
  }
  if (rule.timingType === 'days_before_month_end') {
    return `${rule.daysBeforeMonthEnd ?? 3} ימים לפני סוף החודש`;
  }
  const eventLabels: Record<string, string> = {
    'receipt-issued': 'אירוע: הפקת קבלה',
    'rate-changed': 'אירוע: שינוי תעריף',
    'special-charge-added': 'אירוע: חיוב מיוחד',
    'coverage-shortened': 'אירוע: קיצור כיסוי',
    'service-call-updated': 'אירוע: עדכון קריאת שירות'
  };
  return eventLabels[String(rule.eventType || '')] || `אירוע: ${rule.eventType || 'כללי'}`;
}


function getRuleTypeLabel(type: NotificationRule['ruleType']): string {
  switch (type) {
    case 'personal':
      return 'אישי';
    case 'general':
      return 'כללי';
    case 'anonymous_general':
      return 'כללי אנונימי';
  }
}

export const NotificationRulesScreen: React.FC<NotificationRulesScreenProps> = ({
  ownerSummaries
}) => {
  const [rules, setRules] = useState<NotificationRule[]>([]);
  const [buildingName, setBuildingName] = useState(() => buildingDisplayName(getBuildingIdentitySnapshot()));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [editingRule, setEditingRule] = useState<NotificationRule | null | undefined>(undefined);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyRuleId, setBusyRuleId] = useState<string | null>(null);

  const loadRules = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authApiFetch<{
        success: boolean;
        rules: NotificationRule[];
        buildingName: string;
      }>('/api/admin/notification-rules');
      setRules(res.rules || []);
      if (res.buildingName) setBuildingName(res.buildingName);
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בטעינת כללי ההתראות'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRules();
  }, [loadRules]);

  const unpaidApartmentsCount = useMemo(
    () => countUnpaidApartments(ownerSummaries),
    [ownerSummaries]
  );

  const sampleArrearsOwner = useMemo(
    () =>
      ownerSummaries.find((s) => !s.archived && s.totalDebtAgorot > 0) ||
      ownerSummaries.find((s) => !s.archived) ||
      null,
    [ownerSummaries]
  );

  const handleSaveRule = async (payload: Partial<NotificationRule>) => {
    setFeedback(null);
    if (editingRule && editingRule.id) {
      await authApiFetch(`/api/admin/notification-rules/${encodeURIComponent(editingRule.id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      setFeedback({ type: 'success', text: `כלל ההתראה "${payload.name}" עודכן בהצלחה.` });
    } else {
      await authApiFetch('/api/admin/notification-rules', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      setFeedback({ type: 'success', text: `נוצר כלל התראה חדש: "${payload.name}".` });
    }
    await loadRules();
  };

  const handleToggleRule = async (rule: NotificationRule) => {
    setBusyRuleId(rule.id);
    setFeedback(null);
    try {
      await authApiFetch(`/api/admin/notification-rules/${encodeURIComponent(rule.id)}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: !rule.enabled })
      });
      setRules((prev) =>
        prev.map((r) => (r.id === rule.id ? { ...r, enabled: !r.enabled } : r))
      );
    } catch (err: any) {
      setFeedback({ type: 'error', text: plainHebrewError(err, 'שגיאה בעדכון סטטוס הכלל') });
    } finally {
      setBusyRuleId(null);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    setBusyRuleId(ruleId);
    setFeedback(null);
    try {
      await authApiFetch(`/api/admin/notification-rules/${encodeURIComponent(ruleId)}`, {
        method: 'DELETE'
      });
      setConfirmDeleteId(null);
      setFeedback({ type: 'success', text: 'כלל ההתראה נמחק.' });
      await loadRules();
    } catch (err: any) {
      setFeedback({ type: 'error', text: plainHebrewError(err, 'שגיאה במחיקת הכלל') });
    } finally {
      setBusyRuleId(null);
    }
  };

  const handleTestSendToAdmin = async (rule: NotificationRule) => {
    setBusyRuleId(rule.id);
    setFeedback(null);
    try {
      const res = await authApiFetch<{
        success: boolean;
        renderedTitle: string;
        renderedBody: string;
        channels: Array<{ channel: string; status: string }>;
      }>(`/api/admin/notification-rules/${encodeURIComponent(rule.id)}/test-send`, {
        method: 'POST',
        body: JSON.stringify({
          sampleOwnerAccountId: sampleArrearsOwner?.ownerAccountId || ''
        })
      });
      setFeedback({
        type: 'success',
        text: `נשלחה הודעת ניסיון למנהל בלבד (${(res.channels || [])
          .map((c) => `${CHANNEL_META[c.channel as keyof typeof CHANNEL_META]?.label || c.channel}: ${STATUS_META[c.status as keyof typeof STATUS_META]?.label || c.status}`)
          .join(', ')}): "${res.renderedTitle}" — אף דייר לא קיבל הודעה.`
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: plainHebrewError(err, 'שגיאה בשליחת הודעת ניסיון') });
    } finally {
      setBusyRuleId(null);
    }
  };

  const handleRestoreStarters = async () => {
    setFeedback(null);
    try {
      const res = await authApiFetch<{ success: boolean; added: number }>(
        '/api/admin/notification-rules/reset-starters',
        { method: 'POST' }
      );
      setFeedback({
        type: 'success',
        text:
          res.added > 0
            ? `שוחזרו ${res.added} תבניות ברירת מחדל חסרות.`
            : 'כל תבניות ברירת המחדל כבר קיימות.'
      });
      await loadRules();
    } catch (err: any) {
      setFeedback({ type: 'error', text: plainHebrewError(err, 'שגיאה בשחזור תבניות') });
    }
  };

  const activeCount = rules.filter((r) => r.enabled).length;

  return (
    <div className="space-y-6" data-testid="notification-rules-screen">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-sand-900 flex items-center gap-2.5">
            <BellRing className="w-6 h-6 text-brand-700" />
            <span>התראות אוטומטיות</span>
          </h1>
          <p className="text-sm text-sand-600 mt-1">
            ניהול כללי תזכורות, תבניות עם משתנים חיים ותזמון חודשי. פועל תחת כללי שבת, חג ושעות שקט.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleRestoreStarters}
            className="min-h-[44px] px-3.5 py-2 rounded-xl border border-sand-300 bg-white hover:bg-sand-50 text-sand-700 text-sm font-semibold inline-flex items-center gap-2"
          >
            <RotateCcw className="w-4 h-4" />
            <span>שחזר תבניות בסיס</span>
          </button>
          <button
            type="button"
            onClick={loadRules}
            disabled={loading}
            className="min-h-[44px] px-3.5 py-2 rounded-xl border border-sand-300 bg-white hover:bg-sand-50 text-sand-700 text-sm font-semibold inline-flex items-center gap-2"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>רענון</span>
          </button>
          <button
            type="button"
            onClick={() => setEditingRule(null)}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-sm font-semibold inline-flex items-center gap-2 shadow-sm"
            data-testid="create-rule-button"
          >
            <Plus className="w-4 h-4" />
            <span>כלל חדש</span>
          </button>
        </div>
      </div>

      {/* Compact summary strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-sand-200 rounded-2xl p-4">
          <div className="text-xs font-medium text-sand-500">כללים פעילים</div>
          <div className="text-2xl font-bold text-sand-900 mt-1 tabular-nums">
            {/* QA #17: "6 מתוך 7" reads correctly right to left (no "7 / 6"). */}
            <span>{activeCount}</span>{' '}
            <span className="text-base font-semibold text-sand-600">מתוך {rules.length}</span>
          </div>
          <div className="text-xs text-sand-500 mt-1">רצים אוטומטית במשימה המתוזמנת</div>
        </div>
        <div className="bg-white border border-sand-200 rounded-2xl p-4">
          <div className="text-xs font-medium text-sand-500">דירות בפיגור אמיתי (ללא הו״ק ממתינה)</div>
          <div className="text-2xl font-bold text-accent-700 mt-1 tabular-nums">
            {unpaidApartmentsCount}
          </div>
          <div className="text-xs text-sand-500 mt-1">ערך חי עבור המשתנה {'{unpaid_count}'}</div>
        </div>
        <div className="bg-white border border-sand-200 rounded-2xl p-4">
          <div className="text-xs font-medium text-sand-500">הגנת הוראת קבע</div>
          <div className="text-sm font-bold text-brand-800 mt-2 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-brand-700 shrink-0" />
            <span>חשבונות EXPECTED מוחרגים אוטומטית</span>
          </div>
          <div className="text-xs text-sand-500 mt-1">בחירת קהל מתבצעת מתקצירי החשבון בלבד</div>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-xl border text-sm font-medium flex items-start gap-2.5 ${
            feedback.type === 'success'
              ? 'bg-success-50 border-success-200 text-success-900'
              : 'bg-danger-50 border-danger-200 text-danger-800'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 text-success-600 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-danger-600 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {error && (
        <div className="p-4 rounded-xl bg-danger-50 border border-danger-200 text-danger-700 text-sm">
          {error}
        </div>
      )}

      {/* Rules list */}
      {loading && rules.length === 0 ? (
        <div className="bg-white border border-sand-200 rounded-2xl p-8 text-center text-sand-500 text-sm">
          טוען כללי התראות אוטומטיות...
        </div>
      ) : (
        <div className="space-y-4">
          {rules.map((rule) => {
            const matched = selectRuleAudience(rule, ownerSummaries);
            const sample = matched[0] || sampleArrearsOwner;
            const previewText = sample
              ? renderRuleTemplate(
                  rule.templateBody,
                  buildTemplateVarsForOwner(sample, ownerSummaries, buildingName)
                )
              : rule.templateBody;

            return (
              <div
                key={rule.id}
                className={`bg-white border rounded-2xl p-5 transition-colors ${
                  rule.enabled ? 'border-sand-200' : 'border-sand-200 opacity-75 bg-sand-50/60'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-base font-bold text-sand-900">{rule.name}</h2>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-0.5 rounded-md ${
                          rule.enabled
                            ? 'bg-success-50 text-success-800 border border-success-200'
                            : 'bg-sand-100 text-sand-600 border border-sand-200'
                        }`}
                      >
                        {rule.enabled ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <Clock className="w-3.5 h-3.5" />
                        )}
                        <span>{rule.enabled ? 'פעיל' : 'מושבת'}</span>
                      </span>
                      {rule.isPersonalWarning && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-0.5 rounded-md bg-accent-50 text-accent-800 border border-accent-200">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>התראה אישית מתועדת</span>
                        </span>
                      )}
                    </div>

                    {rule.description && (
                      <p className="text-sm text-sand-600">{rule.description}</p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-sand-600 pt-1">
                      <span className="inline-flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-brand-700" />
                        <strong>קהל:</strong> {getAudienceLabel(rule)} (
                        <span className="tabular-nums font-semibold text-sand-800">
                          {matched.length} חשבונות
                        </span>
                        )
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        {rule.timingType === 'event' ? (
                          <Zap className="w-3.5 h-3.5 text-accent-600" />
                        ) : (
                          <Calendar className="w-3.5 h-3.5 text-brand-700" />
                        )}
                        <strong>תזמון:</strong> {getTimingLabel(rule)}
                      </span>
                      <span>
                        <strong>סוג:</strong> {getRuleTypeLabel(rule.ruleType)}
                      </span>
                      <span>
                        <strong>ערוצים:</strong> מייל + וואטסאפ או הודעה קולית
                      </span>
                    </div>

                    {/* Live rendered snippet */}
                    <div className="mt-2 bg-sand-50 border border-sand-200/80 rounded-xl px-3.5 py-2.5 text-xs text-sand-700">
                      <span className="font-semibold text-sand-500 ml-1.5">
                        תצוגה חיה{sample ? ` (${sample.ownerName})` : ''}:
                      </span>
                      <span>{previewText}</span>
                    </div>
                  </div>

                  {/* Action buttons */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleRule(rule)}
                      disabled={busyRuleId === rule.id}
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                        rule.enabled
                          ? 'border-sand-300 text-sand-700 hover:bg-sand-100'
                          : 'border-brand-600 text-brand-800 bg-brand-50 hover:bg-brand-100'
                      }`}
                    >
                      {rule.enabled ? 'השבת' : 'הפעל'}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleTestSendToAdmin(rule)}
                      disabled={busyRuleId === rule.id}
                      className="min-h-[44px] px-3 py-2 rounded-xl border border-brand-200 bg-brand-50/70 hover:bg-brand-100 text-brand-900 text-xs font-semibold inline-flex items-center gap-1.5"
                      title="שולח את התצוגה המקדימה אך ורק למנהל המחובר"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>ניסיון למנהל בלבד</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setEditingRule(rule)}
                      className="min-h-[44px] px-3 py-2 rounded-xl border border-sand-300 bg-white hover:bg-sand-50 text-sand-700 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>עריכה</span>
                    </button>

                    {confirmDeleteId === rule.id ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleDeleteRule(rule.id)}
                          disabled={busyRuleId === rule.id}
                          className="min-h-[44px] px-3 py-2 rounded-xl bg-danger-600 hover:bg-danger-700 text-white text-xs font-semibold"
                        >
                          אשר מחיקה
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[44px] px-2.5 py-2 rounded-xl border border-sand-300 text-sand-600 text-xs"
                        >
                          ביטול
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(rule.id)}
                        className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-sand-200 text-sand-500 hover:text-danger-600 hover:border-danger-200 hover:bg-danger-50"
                        aria-label={`מחק כלל ${rule.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editingRule !== undefined && (
        <RuleEditorModal
          rule={editingRule}
          ownerSummaries={ownerSummaries}
          buildingName={buildingName}
          onClose={() => setEditingRule(undefined)}
          onSave={handleSaveRule}
        />
      )}
    </div>
  );
};
