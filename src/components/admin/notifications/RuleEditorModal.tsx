import React, { useMemo, useState } from 'react';
import { X, Eye, Save, Users, Info } from 'lucide-react';
import type { OwnerAccountSummary } from '../../../types';
import type {
  NotificationRule,
  NotificationRuleAudience,
  NotificationRuleTimingType,
  NotificationRuleType
} from '../../../types/notifications';
import { apartmentLabelsText } from '../../../domain/apartmentLabel';
import {
  TEMPLATE_VARIABLE_TOKENS,
  buildTemplateVarsForOwner,
  renderRuleTemplate,
  selectRuleAudience
} from '../../../domain/notificationRules';
import { plainHebrewError } from '../../../utils/errorMessages';
import { ChannelPreview } from './ChannelPreview';

interface RuleEditorModalProps {
  rule: NotificationRule | null;
  ownerSummaries: OwnerAccountSummary[];
  buildingName: string;
  onClose: () => void;
  onSave: (payload: Partial<NotificationRule>) => Promise<void>;
}

const EVENT_TYPE_OPTIONS = [
  { value: 'receipt-issued', label: 'הפקת קבלה על תשלום' },
  { value: 'rate-changed', label: 'עדכון תעריף ועד הבית' },
  { value: 'special-charge-added', label: 'הוספת חיוב מיוחד' },
  { value: 'coverage-shortened', label: 'קיצור תקופת כיסוי מראש' },
  { value: 'service-call-updated', label: 'עדכון סטטוס קריאת שירות' }
];

export const RuleEditorModal: React.FC<RuleEditorModalProps> = ({
  rule,
  ownerSummaries,
  buildingName,
  onClose,
  onSave
}) => {
  const [name, setName] = useState(rule?.name || '');
  const [description, setDescription] = useState(rule?.description || '');
  const [enabled, setEnabled] = useState<boolean>(rule?.enabled ?? true);
  const [ruleType, setRuleType] = useState<NotificationRuleType>(rule?.ruleType || 'personal');
  const [audience, setAudience] = useState<NotificationRuleAudience>(rule?.audience || 'in_arrears');
  const [minArrearsMonths, setMinArrearsMonths] = useState<number>(rule?.minArrearsMonths || 2);
  const [specificOwnerAccountId, setSpecificOwnerAccountId] = useState<string>(
    rule?.specificOwnerAccountId || ownerSummaries[0]?.ownerAccountId || ''
  );
  const [timingType, setTimingType] = useState<NotificationRuleTimingType>(
    rule?.timingType || 'day_of_month'
  );
  const [dayOfMonth, setDayOfMonth] = useState<number>(rule?.dayOfMonth || 5);
  const [daysBeforeMonthEnd, setDaysBeforeMonthEnd] = useState<number>(
    rule?.daysBeforeMonthEnd ?? 3
  );
  const [eventType, setEventType] = useState<string>(rule?.eventType || 'rate-changed');
  const [templateTitle, setTemplateTitle] = useState(
    rule?.templateTitle || 'תזכורת מוועד הבית — {building_name}'
  );
  const [templateBody, setTemplateBody] = useState(
    rule?.templateBody ||
      'שלום {name}, תזכורת מוועד הבית: יתרת הפיגור בחשבונך היא {debt_amount} ({months_in_arrears} חודשי פיגור, מכוסה עד {covered_until}).'
  );
  const [isPersonalWarning, setIsPersonalWarning] = useState<boolean>(
    Boolean(rule?.isPersonalWarning)
  );
  const [previewOwnerId, setPreviewOwnerId] = useState<string>(() => {
    const firstArrears = ownerSummaries.find((s) => !s.archived && s.totalDebtAgorot > 0);
    return firstArrears?.ownerAccountId || ownerSummaries[0]?.ownerAccountId || '';
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const matchedAudience = useMemo(
    () =>
      selectRuleAudience(
        {
          audience,
          minArrearsMonths,
          specificOwnerAccountId
        },
        ownerSummaries
      ),
    [audience, minArrearsMonths, specificOwnerAccountId, ownerSummaries]
  );

  const previewOwner = useMemo(() => {
    if (previewOwnerId) {
      const exact = ownerSummaries.find((s) => s.ownerAccountId === previewOwnerId);
      if (exact) return exact;
    }
    return matchedAudience[0] || ownerSummaries[0] || null;
  }, [previewOwnerId, matchedAudience, ownerSummaries]);

  const renderedPreview = useMemo(() => {
    if (!previewOwner) {
      return { title: templateTitle, body: templateBody, name: '' };
    }
    const vars = buildTemplateVarsForOwner(previewOwner, ownerSummaries, buildingName);
    return {
      title: renderRuleTemplate(templateTitle, vars),
      body: renderRuleTemplate(templateBody, vars),
      name: String(vars.name || '')
    };
  }, [previewOwner, ownerSummaries, buildingName, templateTitle, templateBody]);

  const insertToken = (token: string) => {
    setTemplateBody((prev) => `${prev}${prev.endsWith(' ') || prev.length === 0 ? '' : ' '}${token}`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (name.trim().length < 2) {
      setFormError('יש להזין שם לכלל (לפחות 2 תווים)');
      return;
    }
    if (!templateTitle.trim() || !templateBody.trim()) {
      setFormError('יש להזין כותרת ותוכן לתבנית ההודעה');
      return;
    }
    setSaving(true);
    try {
      await onSave({
        name: name.trim(),
        description: description.trim(),
        enabled,
        ruleType,
        audience,
        minArrearsMonths: audience === 'arrears_months_gte' ? minArrearsMonths : undefined,
        specificOwnerAccountId: audience === 'specific_account' ? specificOwnerAccountId : undefined,
        timingType,
        dayOfMonth: timingType === 'day_of_month' ? dayOfMonth : undefined,
        daysBeforeMonthEnd: timingType === 'days_before_month_end' ? daysBeforeMonthEnd : undefined,
        eventType: timingType === 'event' ? eventType : undefined,
        templateTitle: templateTitle.trim(),
        templateBody: templateBody.trim(),
        isPersonalWarning
      });
      onClose();
    } catch (err: any) {
      setFormError(plainHebrewError(err, 'שגיאה בשמירת הכלל'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-brand-900/50 p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rule-editor-title"
    >
      <div className="bg-white border border-sand-200 rounded-2xl shadow-xl w-full max-w-3xl max-h-[calc(100dvh-1rem)] sm:max-h-[92vh] overflow-y-auto overscroll-contain">
        <div className="flex items-center justify-between px-6 py-4 border-b border-sand-200 sticky top-0 bg-white z-10">
          <h2 id="rule-editor-title" className="text-lg font-bold text-sand-900">
            {rule ? 'עריכת כלל התראה אוטומטית' : 'יצירת כלל התראה אוטומטית חדש'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-sand-500 hover:bg-sand-100"
            aria-label="סגור חלון"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {formError && (
            <div className="p-3 rounded-xl bg-danger-50 border border-danger-200 text-danger-700 text-sm font-medium">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-semibold text-sand-700 mb-1.5">שם הכלל</label>
              <input
                aria-label="שם הכלל"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="לדוגמה: תזכורת פיגור חודשיים"
                className="w-full min-h-[44px] px-3.5 py-2 border border-sand-300 rounded-xl text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-sand-700 mb-1.5">סוג ההודעה</label>
              <select
                aria-label="סוג ההודעה"
                value={ruleType}
                onChange={(e) => setRuleType(e.target.value as NotificationRuleType)}
                className="w-full min-h-[44px] px-3.5 py-2 border border-sand-300 rounded-xl text-sand-900 bg-white focus:outline-none focus:ring-2 focus:ring-brand-600"
              >
                <option value="personal">אישי (לבעל הדירה)</option>
                <option value="general">כללי (עדכון בניין)</option>
                <option value="anonymous_general">כללי אנונימי (ללא שמות חייבים)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-semibold text-sand-700 mb-1.5">
              תיאור קצר (אופציונלי)
            </label>
            <input
              aria-label="תיאור קצר (אופציונלי)"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="הסבר קצר למנהלי הוועד על מטרת הכלל"
              className="w-full min-h-[44px] px-3.5 py-2 border border-sand-300 rounded-xl text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600"
            />
          </div>

          {/* Audience + Timing + Channel */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-sand-50 border border-sand-200 rounded-xl p-4">
            <div className="space-y-2">
              <label className="block text-sm font-semibold text-sand-700">קהל יעד</label>
              <select
                aria-label="קהל יעד"
                value={audience}
                onChange={(e) => setAudience(e.target.value as NotificationRuleAudience)}
                className="w-full min-h-[44px] px-3 py-2 border border-sand-300 rounded-xl bg-white text-sm"
              >
                <option value="all">כל בעלי הדירות</option>
                <option value="in_arrears">בפיגור בלבד</option>
                <option value="arrears_months_gte">פיגור של לפחות Y חודשים</option>
                <option value="specific_account">חשבון ספציפי</option>
              </select>

              {audience === 'arrears_months_gte' && (
                <div className="flex items-center gap-2 pt-1">
                  <label className="text-xs text-sand-600 whitespace-nowrap">מינימום חודשים:</label>
                  <input
                    aria-label="מינימום חודשים"
                    type="number"
                    min={1}
                    max={24}
                    value={minArrearsMonths}
                    onChange={(e) => setMinArrearsMonths(Math.max(1, Number(e.target.value || 1)))}
                    className="w-20 desk:min-h-[40px] px-2.5 border border-sand-300 rounded-lg bg-white text-sm tabular-nums"
                  />
                </div>
              )}

              {audience === 'specific_account' && (
                <select
                  aria-label="חשבון דייר מסוים"
                  value={specificOwnerAccountId}
                  onChange={(e) => setSpecificOwnerAccountId(e.target.value)}
                  className="w-full desk:min-h-[40px] px-2.5 border border-sand-300 rounded-lg bg-white text-sm"
                >
                  {ownerSummaries.map((s) => (
                    <option key={s.ownerAccountId} value={s.ownerAccountId}>
                      {s.ownerName} (דירות {apartmentLabelsText(s)})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="space-y-2">
              <label className="block text-sm font-semibold text-sand-700">תזמון שליחה</label>
              <select
                aria-label="תזמון שליחה"
                value={timingType}
                onChange={(e) => setTimingType(e.target.value as NotificationRuleTimingType)}
                className="w-full min-h-[44px] px-3 py-2 border border-sand-300 rounded-xl bg-white text-sm"
              >
                <option value="day_of_month">יום קבוע בחודש</option>
                <option value="days_before_month_end">N ימים לפני סוף החודש</option>
                <option value="event">מופעל לפי אירוע</option>
              </select>

              {timingType === 'day_of_month' && (
                <div className="flex items-center gap-2 pt-1">
                  <label className="text-xs text-sand-600 whitespace-nowrap">יום בחודש (1–28):</label>
                  <input
                    aria-label="יום בחודש (1–28)"
                    type="number"
                    min={1}
                    max={28}
                    value={dayOfMonth}
                    onChange={(e) => setDayOfMonth(Math.min(28, Math.max(1, Number(e.target.value || 1))))}
                    className="w-20 desk:min-h-[40px] px-2.5 border border-sand-300 rounded-lg bg-white text-sm tabular-nums"
                  />
                </div>
              )}

              {timingType === 'days_before_month_end' && (
                <div className="flex items-center gap-2 pt-1">
                  <label className="text-xs text-sand-600 whitespace-nowrap">ימים לפני סוף חודש:</label>
                  <input
                    aria-label="ימים לפני סוף חודש"
                    type="number"
                    min={0}
                    max={20}
                    value={daysBeforeMonthEnd}
                    onChange={(e) => setDaysBeforeMonthEnd(Math.min(20, Math.max(0, Number(e.target.value || 0))))}
                    className="w-20 desk:min-h-[40px] px-2.5 border border-sand-300 rounded-lg bg-white text-sm tabular-nums"
                  />
                </div>
              )}

              {timingType === 'event' && (
                <select
                  aria-label="סוג האירוע"
                  value={eventType}
                  onChange={(e) => setEventType(e.target.value)}
                  className="w-full desk:min-h-[40px] px-2.5 border border-sand-300 rounded-lg bg-white text-sm"
                >
                  {EVENT_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="space-y-2">
              <span className="block text-sm font-semibold text-sand-700">ערוצי שליחה</span>
              <p className="text-sm text-sand-700 bg-sand-50 border border-sand-200 rounded-xl p-3">
                מייל לכל בעל דירה, ובנוסף וואטסאפ (סמארטפון) או הודעה קולית (טלפון כשר או קווי), לפי סוג הטלפון בכרטיס הבעלים.
              </p>
            </div>
          </div>

          {(audience === 'in_arrears' || audience === 'arrears_months_gte') && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-brand-50/70 border border-brand-200 text-xs text-brand-900">
              <Info className="w-4 h-4 text-brand-700 shrink-0 mt-0.5" />
              <span>
                הגנת הוראת קבע: חשבונות שהחודש הפתוח היחיד שלהם מכוסה על ידי הוראת קבע צפויה
                (EXPECTED) לא יקבלו תזכורת פיגור אוטומטית.
              </span>
            </div>
          )}

          {/* Template editor */}
          <div className="space-y-3">
            <div>
              <label className="block text-sm font-semibold text-sand-700 mb-1.5">כותרת ההודעה</label>
              <input
                aria-label="כותרת ההודעה"
                type="text"
                value={templateTitle}
                onChange={(e) => setTemplateTitle(e.target.value)}
                required
                className="w-full min-h-[44px] px-3.5 py-2 border border-sand-300 rounded-xl text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600"
              />
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label className="text-sm font-semibold text-sand-700">תוכן התבנית</label>
                <div className="flex flex-wrap gap-1.5">
                  {TEMPLATE_VARIABLE_TOKENS.map((item) => (
                    <button
                      key={item.token}
                      type="button"
                      onClick={() => insertToken(item.token)}
                      className="px-2.5 py-1 text-xs font-medium bg-sand-100 hover:bg-brand-50 hover:text-brand-800 border border-sand-200 rounded-lg transition-colors"
                      title={`הוסף משתנה: ${item.label}`}
                    >
                      {item.token}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                rows={4}
                aria-label="נוסח התבנית"
                value={templateBody}
                onChange={(e) => setTemplateBody(e.target.value)}
                required
                className="w-full p-3.5 border border-sand-300 rounded-xl text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600"
              />
            </div>

            <div className="flex flex-wrap items-center gap-6 pt-1">
              <label className="inline-flex items-center gap-2.5 text-sm text-sand-700 cursor-pointer min-h-[44px]">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="w-4 h-4 rounded border-sand-300 text-brand-700 focus:ring-brand-600"
                />
                <span>כלל פעיל</span>
              </label>

              <label className="inline-flex items-center gap-2.5 text-sm text-sand-700 cursor-pointer min-h-[44px]">
                <input
                  type="checkbox"
                  checked={isPersonalWarning}
                  onChange={(e) => setIsPersonalWarning(e.target.checked)}
                  className="w-4 h-4 rounded border-sand-300 text-accent-600 focus:ring-accent-600"
                />
                <span>סמן כהתראה אישית מתועדת (תנאי סף לפני פרסום שם חייב)</span>
              </label>
            </div>
          </div>

          {/* Live Preview with real data */}
          <div className="bg-sand-50 border border-sand-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-bold text-sand-800">
                <Eye className="w-4 h-4 text-brand-700" />
                <span>תצוגה מקדימה חיה מנתוני הבניין</span>
              </div>
              <div className="flex items-center gap-2 text-xs text-sand-600">
                <Users className="w-4 h-4 text-brand-700" />
                <span className="font-semibold tabular-nums">
                  תואם כרגע ל-{matchedAudience.length} חשבונות
                </span>
              </div>
            </div>

            {ownerSummaries.length > 0 && (
              <div className="flex items-center gap-2">
                <label className="text-xs text-sand-600 whitespace-nowrap">דוגמה לפי חשבון:</label>
                <select
                  aria-label="דוגמה לפי חשבון"
                  value={previewOwner?.ownerAccountId || ''}
                  onChange={(e) => setPreviewOwnerId(e.target.value)}
                  className="desk:min-h-[38px] px-3 py-1 border border-sand-300 rounded-lg bg-white text-xs text-sand-800"
                >
                  {ownerSummaries.map((s) => (
                    <option key={s.ownerAccountId} value={s.ownerAccountId}>
                      {s.ownerName} — דירות {apartmentLabelsText(s)}
                      {s.totalDebtAgorot > 0
                        ? ` (בפיגור ₪${(s.totalDebtAgorot / 100).toFixed(0)})`
                        : s.pendingStandingOrderDebtAgorot > 0
                          ? ' (ממתין להוראת קבע)'
                          : ' (תקין)'}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Same template name and variables the rules runner puts in the queue. */}
            <ChannelPreview
              title={renderedPreview.title}
              body={renderedPreview.body}
              templateName={ruleType === 'anonymous_general' ? 'vaad_anonymous_reminder' : 'vaad_scheduled_rule'}
              templateVariables={[renderedPreview.name, renderedPreview.body]}
              buildingName={buildingName}
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-sand-200">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-sand-300 text-sand-700 font-semibold text-sm hover:bg-sand-50"
            >
              ביטול
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-brand-700 hover:bg-brand-800 text-white font-semibold text-sm inline-flex items-center gap-2 disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'שומר...' : 'שמור כלל'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
