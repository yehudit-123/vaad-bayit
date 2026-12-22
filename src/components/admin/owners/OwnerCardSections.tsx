import React, { useState } from 'react';
import type { Apartment, LedgerEntry, OwnerAccount } from '../../../types';
import { AptLabel } from '../../common/AptLabel';
import { Button } from '../../common/Button';
import { Card } from '../../common/Card';
import { Chip } from '../../common/Chip';
import { ReceiptActionButton, type IssuedReceiptSummary } from '../../common/ReceiptActionButton';
import { Ban, CheckCircle2, FileCheck2, Mail, Plus, Send } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { HISTORY_START_LABEL } from '../../../domain/historyStart';

/**
 * Owner card (OwnerCardScreen) sections other than the overview tiles and grid: the message draft
 * composer, the payments-and-receipts list, and the messages / permissions / history tabs.
 * Form state lives in hooks the parent calls, so drafts survive switching tabs.
 */

/** Message composer draft state (kept by the owner card across tab switches). */
export function useMessageDraft() {
  const [msgChannel, setMsgChannel] = useState<'whatsapp' | 'sms' | 'email'>('whatsapp');
  const [msgTemplate, setMsgTemplate] = useState('debt_reminder');
  const [msgText, setMsgText] = useState('שלום, ברצוננו להזכירך על תשלום דמי ועד הבית לחודש הנוכחי.');
  const [draftSavedMessage, setDraftSavedMessage] = useState<string | null>(null);

  // Save Message as Draft
  const handleSaveDraft = (e: React.FormEvent) => {
    e.preventDefault();
    setDraftSavedMessage(`הודעה נשמרה כטיוטה בהצלחה (${msgChannel.toUpperCase()}). שליחה בפועל תתאפשר בשלב 8.`);
    setTimeout(() => setDraftSavedMessage(null), 5000);
  };

  return { msgChannel, setMsgChannel, msgTemplate, setMsgTemplate, msgText, setMsgText, draftSavedMessage, handleSaveDraft };
}

export const OwnerMessageComposer: React.FC<{ draft: ReturnType<typeof useMessageDraft> }> = ({ draft }) => {
  const { msgChannel, setMsgChannel, msgTemplate, setMsgTemplate, msgText, setMsgText, draftSavedMessage, handleSaveDraft } = draft;
  return (
    <Card
      title="מלחין הודעות וטיוטות לדייר"
      subtitle="שליחה אוטומטית מלאה מתוכננת לשלב 8. כעת ניתן להכין ולשמור טיוטה."
    >
      <form onSubmit={handleSaveDraft} className="space-y-4">
        {draftSavedMessage && (
          <div className="p-3 bg-success-50 border border-success-200 text-success-800 rounded-xl text-xs font-bold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-success-600" />
            <span>{draftSavedMessage}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-sand-700 mb-1">
              ערוץ תקשורת
            </label>
            <select
              aria-label="ערוץ תקשורת"
              value={msgChannel}
              onChange={(e) => setMsgChannel(e.target.value as any)}
              className="w-full px-3 py-2 bg-white border border-sand-300 rounded-xl text-sm"
            >
              <option value="whatsapp">וואטסאפ (WhatsApp)</option>
              <option value="sms">הודעת SMS</option>
              <option value="email">דוא״ל (Email)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-sand-700 mb-1">
              תבנית הודעה
            </label>
            <select
              aria-label="תבנית הודעה"
              value={msgTemplate}
              onChange={(e) => {
                setMsgTemplate(e.target.value);
                if (e.target.value === 'debt_reminder') {
                  setMsgText('שלום, ברצוננו להזכירך על תשלום דמי ועד הבית לחודש הנוכחי.');
                } else if (e.target.value === 'receipt') {
                  setMsgText('שלום, תשלומך נקלט בהצלחה. תודה, ועד הבית.');
                } else {
                  setMsgText('שלום רב, הודעה מוועד הבית לגבי...');
                }
              }}
              className="w-full px-3 py-2 bg-white border border-sand-300 rounded-xl text-sm"
            >
              <option value="debt_reminder">תזכורת תשלום דמי ועד</option>
              <option value="receipt">אישור קבלת תשלום</option>
              <option value="general">הודעה כללית</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-sand-700 mb-1">
            תוכן ההודעה
          </label>
          <textarea
            aria-label="תוכן ההודעה"
            rows={3}
            value={msgText}
            onChange={(e) => setMsgText(e.target.value)}
            className="w-full p-3 bg-white border border-sand-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-brand-700"
          />
        </div>

        <div className="flex justify-end">
          <Button type="submit" variant="primary" size="sm" icon={<Send className="w-4 h-4" />}>
            שמירת טיוטה
          </Button>
        </div>
      </form>
    </Card>
  );
};

export const OwnerPaymentsTab: React.FC<{
  ownerLedgerEntries: LedgerEntry[];
  certificateDisabled: boolean;
  onOpenCertificate: () => void;
  formatMoney: (agorot: number) => string;
  onReceiptIssued: (paymentId: string, receipt: IssuedReceiptSummary) => void;
  onOpenPdf: (url: string, fileName: string, title: string) => void;
  onCancelPayment: (entry: LedgerEntry) => void;
}> = ({ ownerLedgerEntries, certificateDisabled, onOpenCertificate, formatMoney, onReceiptIssued, onOpenPdf, onCancelPayment }) => (
  <Card
    title="היסטוריית תשלומים וקבלות"
    subtitle="רישום מלא של כל הפעולות הכספיות, הפקה וצפייה בקבלות מאומתות (PDF + QR)"
    action={
      <Button
        variant="outline"
        size="sm"
        onClick={onOpenCertificate}
        disabled={certificateDisabled}
        icon={<FileCheck2 className="w-4 h-4" />}
      >
        אישור / מצב חובות
      </Button>
    }
  >
    <div className="space-y-3">
      {ownerLedgerEntries.length === 0 ? (
        <p className="text-xs text-sand-500 text-center py-8">
          אין עדיין תשלומים רשומים לחשבון זה
        </p>
      ) : (
        ownerLedgerEntries.map((e) => {
          const isPayment = e.type === 'PAYMENT';
          const isCancelled = e.paymentStatus === 'CANCELLED';
          return (
            <div
              key={e.id}
              className="p-3.5 bg-white border border-sand-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs"
            >
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-heading font-bold text-sm text-sand-900">
                    {e.description || 'תשלום דמי ועד'}
                  </span>
                  <Chip variant="brand" size="sm">
                    חודש {e.effectiveMonth}
                  </Chip>
                  {isCancelled && (
                    <Chip variant="danger" size="sm">
                      מבוטל
                    </Chip>
                  )}
                </div>
                <p className="text-xs text-sand-500 mt-1">
                  {String(e.date || e.createdAt)?.slice(0, 10)} • שיטה:{' '}
                  {e.paymentMethod === 'BANK_TRANSFER'
                    ? 'העברה בנקאית'
                    : e.paymentMethod === 'STANDING_ORDER'
                    ? 'הוראת קבע'
                    : e.paymentMethod === 'CREDIT_CARD'
                    ? 'כרטיס אשראי'
                    : e.type}
                  {e.paymentReference ? ` • אסמכתא: ${e.paymentReference}` : ''}
                </p>
                {isCancelled && e.cancellationReason && (
                  <p className="text-xs text-danger-700 font-semibold mt-0.5">
                    סיבת ביטול: {e.cancellationReason}
                  </p>
                )}
              </div>
              <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                <span
                  className={`font-heading font-extrabold text-base ${
                    isCancelled
                      ? 'text-danger-600 line-through'
                      : e.amountAgorot < 0
                      ? 'text-danger-700'
                      : 'text-success-800'
                  }`}
                >
                  {e.amountAgorot >= 0 ? `+${formatMoney(e.amountAgorot)}` : formatMoney(e.amountAgorot)}
                </span>
                {isPayment && (
                  <ReceiptActionButton
                    paymentId={e.id}
                    paymentStatus={e.paymentStatus}
                    receiptId={e.receiptId}
                    receiptNumber={e.receiptNumber}
                    receiptStatus={e.receiptStatus}
                    onReceiptIssued={onReceiptIssued}
                    onOpenPdf={onOpenPdf}
                    compact
                  />
                )}
                {isPayment && !isCancelled && e.paymentStatus === 'CONFIRMED' && (
                  <button
                    type="button"
                    onClick={() => onCancelPayment(e)}
                    title="ביטול תשלום"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[12px] font-bold border border-danger-200 bg-danger-50/70 text-danger-700 hover:bg-danger-100 transition cursor-pointer"
                  >
                    <Ban className="w-3 h-3" />
                    <span>ביטול</span>
                  </button>
                )}
              </div>
            </div>
          );
        })
      )}
    </div>
  </Card>
);

export const OwnerMessagesTab: React.FC = () => (
  <Card title="יומן הודעות ותקשורת" subtitle="הודעות שנשלחו וטיוטות שמורות">
    <div className="text-center py-12 bg-sand-50/50 rounded-2xl border border-dashed border-sand-200">
      <Send className="w-8 h-8 text-sand-500 mx-auto mb-2" />
      <p className="text-sm font-semibold text-sand-700">אין הודעות בהיסטוריית החשבון</p>
      <p className="text-xs text-sand-500 mt-1">
        שליחת הודעות מרוכזות ותזכורות אוטומטיות מתוכננת לשלב 8
      </p>
    </div>
  </Card>
);

/** "Add authorized e-mail" form state and submit handler (kept by the owner card across tab switches). */
export function useAuthorizedEmailForm(owner: OwnerAccount | null, onRefreshData?: () => void) {
  const { currentUser } = useAuth();
  const [newAuthEmail, setNewAuthEmail] = useState('');
  const [newAuthName, setNewAuthName] = useState('');
  const [isAddingEmail, setIsAddingEmail] = useState(false);
  const [addEmailError, setAddEmailError] = useState('');

  const handleAddEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAuthEmail || !owner) return;
    setIsAddingEmail(true);

    try {
      const resp = await fetch('/api/admin/manage-authorized-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ADD',
          email: newAuthEmail.trim().toLowerCase(),
          ownerAccountId: owner.id,
          fullName: newAuthName.trim() || owner.name
        })
      });
      if (resp.ok) {
        setNewAuthEmail('');
        setNewAuthName('');
        setAddEmailError('');
        if (onRefreshData) onRefreshData();
      } else {
        const body = await resp.json().catch(() => null);
        setAddEmailError(body?.error || 'לא ניתן היה להוסיף את כתובת הדוא״ל. נסו שוב.');
      }
    } catch (err) {
      console.error(err);
      setAddEmailError('לא ניתן היה להוסיף את כתובת הדוא״ל. בדקו את החיבור ונסו שוב.');
    } finally {
      setIsAddingEmail(false);
    }
  };

  return { newAuthEmail, setNewAuthEmail, newAuthName, setNewAuthName, isAddingEmail, handleAddEmail, addEmailError };
}

export const OwnerPermissionsTab: React.FC<{
  ownerEmails: string[];
  form: ReturnType<typeof useAuthorizedEmailForm>;
}> = ({ ownerEmails, form }) => {
  const { newAuthEmail, setNewAuthEmail, newAuthName, setNewAuthName, isAddingEmail, handleAddEmail, addEmailError } = form;
  return (
    <Card
    title="הרשאות כניסה ומשתמשים מורשים"
    subtitle="כתובות דוא״ל המורשות לצפות בחשבון בעלים זה בפורטל הדיירים"
    >
    <div className="space-y-6">
      <div className="space-y-2">
        <h4 className="font-bold text-xs text-sand-700">מורשים פעילים:</h4>
        <div className="space-y-2">
          {ownerEmails.map((em) => (
            <div
              key={em}
              className="p-3 bg-white border border-sand-200 rounded-xl flex items-center justify-between"
            >
              <div className="flex items-center gap-2.5">
                <Mail className="w-4 h-4 text-brand-700" />
                <span className="font-heading font-bold text-sm text-sand-900">{em}</span>
              </div>
              <Chip variant="success" size="sm">
                מורשה צפייה
              </Chip>
            </div>
          ))}
        </div>
      </div>

      <form onSubmit={handleAddEmail} className="p-4 bg-sand-50 rounded-2xl border border-sand-200 space-y-3">
        <h4 className="font-bold text-xs text-sand-800">הוספת דוא״ל מורשה חדש:</h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input
            type="email"
            placeholder="כתובת דוא״ל..."
            aria-label="כתובת דוא״ל של משתמש מורשה"
            value={newAuthEmail}
            onChange={(e) => setNewAuthEmail(e.target.value)}
            className="w-full px-3 py-2 bg-white border border-sand-300 rounded-xl text-sm"
            required
          />
          <input
            type="text"
            placeholder="שם מלא (רשות)..."
            aria-label="שם המשתמש המורשה"
            value={newAuthName}
            onChange={(e) => setNewAuthName(e.target.value)}
            className="w-full px-3 py-2 bg-white border border-sand-300 rounded-xl text-sm"
          />
        </div>
        <div className="flex justify-end">
          <Button type="submit" variant="primary" size="sm" isLoading={isAddingEmail} icon={<Plus className="w-4 h-4" />}>
            הוסף מורשה
          </Button>
        </div>
        {addEmailError && (
          <p role="alert" className="text-sm text-danger-700">
            {addEmailError}
          </p>
        )}
      </form>
    </div>
    </Card>
  );
};

export const OwnerHistoryTab: React.FC<{ ownerApts: Apartment[] }> = ({ ownerApts }) => (
  <Card title="היסטוריית בעלות ושינויים" subtitle="רשומות שינויי תפוסה ואירועי מערכת">
    <div className="space-y-3 text-xs">
      <div className="p-3 bg-white border border-sand-200 rounded-xl flex justify-between items-center">
        <div>
          <span className="font-bold text-sand-900 block">תחילת בעלות רשומה</span>
          <span className="text-sand-500">{HISTORY_START_LABEL} (תחילת היסטוריית המערכת)</span>
        </div>
        <Chip variant="brand" size="sm">
          היסטוריה מאומתת
        </Chip>
      </div>
      {ownerApts.map((apt) => (
        <div
          key={apt.id}
          className="p-3 bg-white border border-sand-200 rounded-xl flex justify-between items-center"
        >
          <div>
            <span className="font-bold text-sand-900 block">
              דירה <AptLabel apt={apt} />
            </span>
            <span className="text-sand-500">
              סטטוס נוכחי: {apt.isSplit ? 'מפוצלת לשתי יחידות' : 'דירה רגילה'}
            </span>
          </div>
          <span className="font-heading font-semibold text-sand-600">
            קומה {apt.floor}
          </span>
        </div>
      ))}
    </div>
  </Card>
);
