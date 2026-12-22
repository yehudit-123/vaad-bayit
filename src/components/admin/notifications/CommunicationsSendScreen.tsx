import React, { useMemo, useState } from 'react';
import {
  Send,
  MessageSquareShare,
  ShieldAlert,
  Megaphone,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Copy,
  Check,
  Users
} from 'lucide-react';
import { apartmentLabelsText } from '../../../domain/apartmentLabel';
import { entranceHeading, groupOwnersByEntrance, labelSourcesOf, otherEntrancesNote } from '../../../domain/entranceGroups';
import type { EntranceId, OwnerAccountSummary } from '../../../types';
import {
  BUILDING_WHATSAPP_GROUP_PRESETS,
  TEMPLATE_VARIABLE_TOKENS,
  buildTemplateVarsForOwner,
  buildWhatsAppShareUrl,
  countUnpaidApartments,
  renderRuleTemplate,
  selectManualAudience
} from '../../../domain/notificationRules';
import { authApiFetch } from '../../../utils/apiClient';
import { AdminAnnouncementsScreen } from '../AdminAnnouncementsScreen';
import { DebtorPublishPanel } from './DebtorPublishPanel';
import { ChannelPreview } from './ChannelPreview';
import { ContactGapsPanel } from './ContactGapsPanel';
import { plainHebrewError } from '../../../utils/errorMessages';
import { buildingDisplayName } from '../../../domain/buildingIdentity';
import { getBuildingIdentitySnapshot } from '../../../context/buildingIdentityStore';

interface CommunicationsSendScreenProps {
  ownerSummaries: OwnerAccountSummary[];
  buildingName?: string;
}

type SendSubTab = 'manual-send' | 'whatsapp-group' | 'debtor-publish' | 'portal-board';

export const CommunicationsSendScreen: React.FC<CommunicationsSendScreenProps> = ({
  ownerSummaries,
  buildingName = buildingDisplayName(getBuildingIdentitySnapshot())
}) => {
  const [activeTab, setActiveTab] = useState<SendSubTab>('manual-send');

  // Tab 1: Manual One-Off Send state
  const [scope, setScope] = useState<'all' | 'entrance' | 'selected'>('all');
  const [entrance, setEntrance] = useState<EntranceId>('א');
  const [selectedOwnerIds, setSelectedOwnerIds] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [isPersonalWarning, setIsPersonalWarning] = useState(false);
  const [excludeExpectedOnlyDebt, setExcludeExpectedOnlyDebt] = useState(true);
  const [sending, setSending] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Tab 2: Building WhatsApp Group share state
  const unpaidCount = useMemo(() => countUnpaidApartments(ownerSummaries), [ownerSummaries]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    BUILDING_WHATSAPP_GROUP_PRESETS[0].id
  );
  const [groupMessage, setGroupMessage] = useState<string>(() =>
    renderRuleTemplate(BUILDING_WHATSAPP_GROUP_PRESETS[0].template, {
      name: '',
      debtAgorot: 0,
      monthsInArrears: 0,
      unpaidCount: countUnpaidApartments(ownerSummaries),
      buildingName
    })
  );
  const [copiedGroup, setCopiedGroup] = useState(false);

  const activeSummaries = useMemo(
    () => ownerSummaries.filter((s) => !s.archived),
    [ownerSummaries]
  );

  const manualTargets = useMemo(
    () =>
      selectManualAudience(
        {
          scope,
          entrance,
          selectedOwnerIds,
          excludeExpectedOnlyDebt
        },
        ownerSummaries
      ),
    [scope, entrance, selectedOwnerIds, excludeExpectedOnlyDebt, ownerSummaries]
  );

  const manualPreview = useMemo(() => {
    const sample = manualTargets[0] || activeSummaries[0];
    if (!sample) return { title: title || 'כותרת ההודעה', message: message || 'תוכן ההודעה יוצג כאן...', name: '' };
    const vars = buildTemplateVarsForOwner(sample, ownerSummaries, buildingName);
    return {
      title: renderRuleTemplate(title || 'כותרת ההודעה', vars),
      message: renderRuleTemplate(message || 'תוכן ההודעה יוצג כאן...', vars),
      name: String(vars.name || '')
    };
  }, [manualTargets, activeSummaries, ownerSummaries, buildingName, title, message]);

  const toggleOwnerSelection = (ownerId: string) => {
    setSelectedOwnerIds((prev) =>
      prev.includes(ownerId) ? prev.filter((id) => id !== ownerId) : [...prev, ownerId]
    );
  };

  const handleManualSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendFeedback(null);

    if (!title.trim() || !message.trim()) {
      setSendFeedback({ type: 'error', text: 'יש למלא כותרת ותוכן הודעה לפני השליחה.' });
      return;
    }
    if (manualTargets.length === 0) {
      setSendFeedback({ type: 'error', text: 'לא נבחרו נמענים תואמים.' });
      return;
    }

    setSending(true);
    try {
      const res = await authApiFetch<{
        success: boolean;
        recipientCount: number;
        dispatchSummary: {
          sentCount: number;
          mockCount: number;
          postponedCount: number;
          sendWindowAllowed: boolean;
          reasonHebrew?: string;
        };
      }>('/api/admin/notifications/manual-send', {
        method: 'POST',
        body: JSON.stringify({
          scope,
          entrance: scope === 'entrance' ? entrance : undefined,
          selectedOwnerIds: scope === 'selected' ? selectedOwnerIds : undefined,
          title: title.trim(),
          message: message.trim(),
          isPersonalWarning,
          excludeExpectedOnlyDebt
        })
      });

      const ds = res.dispatchSummary;
      if (!ds.sendWindowAllowed && ds.postponedCount > 0) {
        setSendFeedback({
          type: 'success',
          text: `ההודעה נרשמה ל-${res.recipientCount} חשבונות ונדחתה אוטומטית בגלל ${ds.reasonHebrew || 'כללי השליחה'}. תישלח מיד במועד המותר הבא.`
        });
      } else {
        setSendFeedback({
          type: 'success',
          text: `השליחה הושלמה ל-${res.recipientCount} חשבונות (נשלחו: ${ds.sentCount}, מצב סימולציה: ${ds.mockCount}, נדחו: ${ds.postponedCount}).`
        });
      }
    } catch (err: any) {
      setSendFeedback({ type: 'error', text: plainHebrewError(err, 'שגיאה בשליחת ההודעה') });
    } finally {
      setSending(false);
    }
  };

  const applyGroupPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    const preset = BUILDING_WHATSAPP_GROUP_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setGroupMessage(
      renderRuleTemplate(preset.template, {
        name: '',
        debtAgorot: 0,
        monthsInArrears: 0,
        unpaidCount,
        buildingName
      })
    );
  };

  const whatsappGroupUrl = useMemo(() => buildWhatsAppShareUrl(groupMessage), [groupMessage]);

  const handleCopyGroupMessage = async () => {
    try {
      await navigator.clipboard.writeText(groupMessage);
      setCopiedGroup(true);
      setTimeout(() => setCopiedGroup(false), 2000);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  };

  const tabs: Array<{ id: SendSubTab; label: string; icon: React.ReactNode }> = [
    { id: 'manual-send', label: 'שליחה יזומה לדיירים', icon: <Send className="w-4 h-4" /> },
    { id: 'whatsapp-group', label: 'קבוצת וואטסאפ של הבניין', icon: <MessageSquareShare className="w-4 h-4" /> },
    { id: 'debtor-publish', label: 'פרסום שם חייב', icon: <ShieldAlert className="w-4 h-4" /> },
    { id: 'portal-board', label: 'לוח מודעות (פורטל)', icon: <Megaphone className="w-4 h-4" /> }
  ];

  return (
    <div className="space-y-6" data-testid="communications-send-screen">
      <div>
        <h1 className="text-2xl font-bold text-sand-900">שליחת הודעות ותקשורת עם דיירים</h1>
        <p className="text-sm text-sand-600 mt-1">
          שליחה אישית יזומה דרך מנגנון השליחה וכללי שבת/שקט, הכנת הודעות לקבוצת ה-WhatsApp וניהול מודעות הפורטל.
        </p>
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap gap-2 border-b border-sand-200 pb-3">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              data-testid={`send-tab-${tab.id}`}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-semibold inline-flex items-center gap-2 transition-colors ${
                isActive
                  ? 'bg-brand-700 text-white shadow-sm'
                  : 'bg-white border border-sand-200 text-sand-700 hover:bg-sand-50'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab 1: Manual One-Off Send */}
      {activeTab === 'manual-send' && <ContactGapsPanel />}

      {activeTab === 'manual-send' && (
        <form
          onSubmit={handleManualSend}
          className="grid grid-cols-1 lg:grid-cols-3 gap-6"
          data-testid="manual-send-panel"
        >
          <div className="lg:col-span-2 bg-white border border-sand-200 rounded-2xl p-6 space-y-5">
            {sendFeedback && (
              <div
                className={`p-4 rounded-xl border text-sm font-medium flex items-start gap-2.5 ${
                  sendFeedback.type === 'success'
                    ? 'bg-success-50 border-success-200 text-success-900'
                    : 'bg-danger-50 border-danger-200 text-danger-800'
                }`}
              >
                {sendFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-5 h-5 text-success-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-danger-600 shrink-0 mt-0.5" />
                )}
                <span>{sendFeedback.text}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-sand-700 mb-1.5">קהל יעד</label>
                <select
                  aria-label="קהל יעד"
                  value={scope}
                  onChange={(e) => setScope(e.target.value as 'all' | 'entrance' | 'selected')}
                  className="w-full min-h-[44px] px-3.5 py-2 border border-sand-300 rounded-xl bg-white text-sm"
                >
                  <option value="all">כל בעלי הדירות</option>
                  <option value="entrance">לפי כניסה (א׳ / ב׳ / ג׳)</option>
                  <option value="selected">בחירת חשבונות ספציפיים</option>
                </select>
              </div>

            </div>

            {scope === 'entrance' && (
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-sand-700 ml-2">בחר כניסה:</span>
                {(['א', 'ב', 'ג'] as EntranceId[]).map((ent) => (
                  <button
                    key={ent}
                    type="button"
                    onClick={() => setEntrance(ent)}
                    className={`min-h-[44px] px-5 py-2 rounded-xl text-sm font-bold border ${
                      entrance === ent
                        ? 'bg-brand-700 text-white border-brand-700'
                        : 'bg-white text-sand-700 border-sand-300 hover:bg-sand-50'
                    }`}
                  >
                    כניסה {ent}׳
                  </button>
                ))}
              </div>
            )}

            {scope === 'selected' && (
              <div className="border border-sand-200 rounded-xl p-3 max-h-52 overflow-y-auto space-y-1.5 bg-sand-50">
                <div className="text-xs font-semibold text-sand-600 mb-1">
                  בחר חשבונות ({selectedOwnerIds.length} נבחרו):
                </div>
                {groupOwnersByEntrance(activeSummaries, labelSourcesOf).groups.map((group) => (
                <div key={group.entrance} className="space-y-1.5" data-entrance-group={group.entrance}>
                <div className="sticky top-0 z-[1] bg-brand-50 border border-brand-200 text-brand-900 text-xs font-bold px-2.5 py-1 rounded-lg" role="heading" aria-level={4}>
                  {entranceHeading(group.entrance)}
                </div>
                {group.items.map(({ owner: s, otherEntrances }) => (
                  <label
                    key={`${group.entrance}-${s.ownerAccountId}`}
                    className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-white border border-sand-200 cursor-pointer hover:border-brand-300 text-sm"
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={selectedOwnerIds.includes(s.ownerAccountId)}
                        onChange={() => toggleOwnerSelection(s.ownerAccountId)}
                        className="w-4 h-4 rounded border-sand-300 text-brand-700"
                      />
                      <span className="font-medium text-sand-800">{s.ownerName}</span>
                      <span className="text-xs text-sand-500">
                        (דירות {apartmentLabelsText(s)})
                      </span>
                      {otherEntrances.length > 0 && (
                        <span className="text-[12px] font-semibold text-accent-800">{otherEntrancesNote(otherEntrances)}</span>
                      )}
                    </div>
                    {s.totalDebtAgorot > 0 && (
                      <span className="text-xs font-semibold text-danger-700 tabular-nums">
                        פיגור ₪{(s.totalDebtAgorot / 100).toFixed(0)}
                      </span>
                    )}
                  </label>
                ))}
                </div>
                ))}
              </div>
            )}

            <div>
              <label className="block text-sm font-semibold text-sand-700 mb-1.5">כותרת ההודעה</label>
              <input
                aria-label="כותרת ההודעה"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                placeholder="לדוגמה: הודעה חשובה מוועד הבית"
                className="w-full min-h-[44px] px-3.5 py-2 border border-sand-300 rounded-xl text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600"
              />
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label className="text-sm font-semibold text-sand-700">תוכן ההודעה</label>
                <div className="flex flex-wrap gap-1.5">
                  {TEMPLATE_VARIABLE_TOKENS.map((t) => (
                    <button
                      key={t.token}
                      type="button"
                      onClick={() =>
                        setMessage((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${t.token}`)
                      }
                      className="px-2 py-1 text-xs bg-sand-100 hover:bg-brand-50 border border-sand-200 rounded-lg text-sand-700"
                    >
                      {t.token}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                rows={4}
                aria-label="תוכן ההודעה"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                required
                placeholder="שלום {name}, ..."
                className="w-full p-3.5 border border-sand-300 rounded-xl text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600"
              />
            </div>

            <div className="space-y-2 pt-1">
              <label className="flex items-center gap-2.5 text-sm text-sand-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={excludeExpectedOnlyDebt}
                  onChange={(e) => setExcludeExpectedOnlyDebt(e.target.checked)}
                  className="w-4 h-4 rounded border-sand-300 text-brand-700"
                />
                <span>החרג חשבונות שהחודש הפתוח היחיד שלהם ממתין להוראת קבע (EXPECTED)</span>
              </label>

              <label className="flex items-center gap-2.5 text-sm text-sand-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isPersonalWarning}
                  onChange={(e) => setIsPersonalWarning(e.target.checked)}
                  className="w-4 h-4 rounded border-sand-300 text-accent-600"
                />
                <span>סמן כהתראה אישית מתועדת ביומן (לצורך זכאות פרסום חייב)</span>
              </label>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-sand-200">
              <div className="text-sm text-sand-600 flex items-center gap-1.5">
                <Users className="w-4 h-4 text-brand-700" />
                <span>
                  יישלח ל-<strong className="tabular-nums text-sand-900">{manualTargets.length}</strong>{' '}
                  חשבונות (הודעה מאוחדת לבעלי מספר דירות)
                </span>
              </div>
              <button
                type="submit"
                disabled={sending || manualTargets.length === 0}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60"
              >
                <Send className="w-4 h-4" />
                <span>{sending ? 'שולח דרך המנגנון...' : 'שלח הודעה'}</span>
              </button>
            </div>
          </div>

          {/* Live Preview Sidebar */}
          <div className="bg-white border border-sand-200 rounded-2xl p-5 space-y-3 h-fit">
            <h2 className="text-sm font-bold text-sand-900">תצוגה מקדימה</h2>
            {/* Same template name and variables the server puts in the queue (manual-message). */}
            <ChannelPreview
              title={manualPreview.title}
              body={manualPreview.message}
              templateName="vaad_manual_notice"
              templateVariables={[manualPreview.name, manualPreview.message]}
              buildingName={buildingName}
            />
          </div>
        </form>
      )}

      {/* Tab 2: Building WhatsApp Group Share */}
      {activeTab === 'whatsapp-group' && (
        <div
          className="bg-white border border-sand-200 rounded-2xl p-6 space-y-5 max-w-3xl"
          data-testid="whatsapp-group-panel"
        >
          <div>
            <h2 className="text-lg font-bold text-sand-900">
              הכנת הודעה לקבוצת ה-WhatsApp של הבניין
            </h2>
            <p className="text-sm text-sand-600 mt-1">
              בחר תבנית כללית או אנונימית (המערכת מעדכנת אוטומטית ש-{unpaidCount} דירות נמצאות בפיגור אמיתי ללא הוראות קבע ממתינות), ערוך במידת הצורך, ופתח לשליחה ידנית לקבוצה.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {BUILDING_WHATSAPP_GROUP_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyGroupPreset(preset.id)}
                className={`text-right p-3.5 rounded-xl border transition-colors min-h-[72px] ${
                  selectedPresetId === preset.id
                    ? 'border-brand-600 bg-brand-50/70 text-brand-950'
                    : 'border-sand-200 bg-white hover:bg-sand-50 text-sand-800'
                }`}
              >
                <div className="text-sm font-bold">{preset.title}</div>
                <div className="text-xs text-sand-500 mt-1">{preset.description}</div>
              </button>
            ))}
          </div>

          <div>
            <label className="block text-sm font-semibold text-sand-700 mb-1.5">
              נוסח ההודעה לקבוצה (ניתן לעריכה חופשית)
            </label>
            <textarea
              aria-label="נוסח ההודעה לקבוצה (ניתן לעריכה חופשית)"
              rows={5}
              value={groupMessage}
              onChange={(e) => setGroupMessage(e.target.value)}
              className="w-full p-3.5 border border-sand-300 rounded-xl text-sm text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <a
              href={whatsappGroupUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="whatsapp-group-share-link"
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-sm font-semibold inline-flex items-center gap-2 shadow-sm"
            >
              <ExternalLink className="w-4 h-4" />
              <span>פתח לשיתוף ב-WhatsApp (wa.me)</span>
            </a>

            <button
              type="button"
              onClick={handleCopyGroupMessage}
              className="min-h-[44px] px-4 py-2.5 rounded-xl border border-sand-300 bg-white hover:bg-sand-50 text-sand-800 text-sm font-semibold inline-flex items-center gap-2"
            >
              {copiedGroup ? (
                <Check className="w-4 h-4 text-success-600" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
              <span>{copiedGroup ? 'הטקסט הועתק' : 'העתק טקסט'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Tab 3: Debtor-Name Publishing Flow */}
      {activeTab === 'debtor-publish' && <DebtorPublishPanel />}

      {/* Tab 4: Existing Portal Announcements Board */}
      {activeTab === 'portal-board' && <AdminAnnouncementsScreen />}
    </div>
  );
};
