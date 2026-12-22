import React, { useState, useEffect, useMemo } from 'react';
import {
  Wrench,
  CheckCircle2,
  Clock,
  ThumbsUp,
  AlertCircle,
  Trash2,
  ImageOff,
  History,
  FileText,
  MessageSquare,
  RefreshCw,
  Bell,
  CircleDot
} from 'lucide-react';
import { apartmentLabel } from '../../domain/apartmentLabel';
import { ServiceCall, ServiceCallStatus } from '../../types';
import { getServiceCallStatusHebrew } from '../../domain/serviceCallEvents';
import { authApiFetch } from '../../utils/apiClient';
import { formatGregorianDateTime } from '../../utils/date';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import { ProtectedStorageImage } from '../common/ProtectedStorageImage';
import { plainHebrewError } from '../../utils/errorMessages';

function renderStatusBadge(status: ServiceCallStatus) {
  if (status === 'DONE') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-success-100 text-success-900 border border-success-200">
        <CheckCircle2 className="w-3.5 h-3.5 text-success-700" />
        <span>הושלם</span>
      </span>
    );
  }
  if (status === 'IN_PROGRESS') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-accent-100 text-accent-900 border border-accent-200">
        <Clock className="w-3.5 h-3.5 text-accent-700" />
        <span>בטיפול</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-brand-100 text-brand-900 border border-brand-200">
      <CircleDot className="w-3.5 h-3.5 text-brand-700" />
      <span>חדש</span>
    </span>
  );
}

export const AdminServiceCallsScreen: React.FC = () => {
  const [calls, setCalls] = useState<ServiceCall[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterEntrance, setFilterEntrance] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Status Change & Internal Notes Modal
  const [statusCall, setStatusCall] = useState<ServiceCall | null>(null);
  const [targetStatus, setTargetStatus] = useState<ServiceCallStatus>('IN_PROGRESS');
  const [internalNotesInput, setInternalNotesInput] = useState('');
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);

  // History Modal
  const [viewHistoryCall, setViewHistoryCall] = useState<ServiceCall | null>(null);

  // Moderation modals
  const [callToDelete, setCallToDelete] = useState<ServiceCall | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadCalls = async () => {
    setLoading(true);
    setActionError(null);
    try {
      const res = await authApiFetch<{ success: boolean; serviceCalls: ServiceCall[] }>(
        '/api/service-calls'
      );
      if (res?.serviceCalls) {
        setCalls(res.serviceCalls);
      }
    } catch (e: any) {
      setActionError(plainHebrewError(e, 'שגיאה בטעינת רשימת קריאות השירות'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCalls();
  }, []);

  const kpis = useMemo(() => {
    const newCount = calls.filter((c) => c.status === 'NEW').length;
    const inProgressCount = calls.filter((c) => c.status === 'IN_PROGRESS').length;
    const doneCount = calls.filter((c) => c.status === 'DONE').length;
    return {
      newCount,
      inProgressCount,
      doneCount,
      openTotal: newCount + inProgressCount
    };
  }, [calls]);

  const openStatusModal = (call: ServiceCall, nextStatus: ServiceCallStatus) => {
    setActionError(null);
    setStatusCall(call);
    setTargetStatus(nextStatus);
    setInternalNotesInput(call.internalNotes || '');
  };

  const handleConfirmStatusUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusCall) return;

    setIsUpdatingStatus(true);
    setActionError(null);
    try {
      const res = await authApiFetch<{
        success: boolean;
        serviceCall: ServiceCall;
        statusChanged?: boolean;
        notificationEventId?: string | null;
        notifiedRecipientsCount?: number;
      }>(`/api/admin/service-calls/${statusCall.id}/status`, {
        method: 'PUT',
        body: JSON.stringify({
          status: targetStatus,
          internalNotes: internalNotesInput.trim()
        })
      });

      if (res?.serviceCall) {
        setCalls((prev) => prev.map((c) => (c.id === statusCall.id ? res.serviceCall : c)));
      }

      const statusHebrew = getServiceCallStatusHebrew(targetStatus);
      const notifMsg =
        res?.statusChanged && res?.notificationEventId
          ? ` ונרשם אירוע התראה (לשלב 8) עבור ${res.notifiedRecipientsCount || 1} דיירים (פותח הקריאה ודיירי ״גם אצלי״)`
          : '';
      setActionSuccess(
        res?.statusChanged
          ? `סטטוס קריאת השירות עודכן ל-${statusHebrew}${notifMsg}.`
          : 'ההערה הפנימית נשמרה בהיסטוריית הקריאה.'
      );
      setTimeout(() => setActionSuccess(null), 5500);
      setStatusCall(null);
      window.dispatchEvent(new Event('app:data-refreshed'));
    } catch (err: any) {
      setActionError('שגיאה בעדכון סטטוס: ' + (plainHebrewError(err, 'נסו שוב')));
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleConfirmDeleteCall = async () => {
    if (!callToDelete) return;
    setIsDeleting(true);
    setActionError(null);
    try {
      await authApiFetch(`/api/admin/service-calls/${callToDelete.id}`, {
        method: 'DELETE'
      });
      setCalls((prev) => prev.filter((c) => c.id !== callToDelete.id));
      setCallToDelete(null);
      setActionSuccess('קריאת השירות והתמונה המצורפת נמחקו ונרשמו ביומן הביקורת.');
      setTimeout(() => setActionSuccess(null), 4000);
      window.dispatchEvent(new Event('app:data-refreshed'));
    } catch (err: any) {
      setActionError('שגיאה במחיקת קריאת שירות: ' + (plainHebrewError(err, 'נסו שוב')));
    } finally {
      setIsDeleting(false);
    }
  };

  const handleConfirmDeletePhoto = async (callId: string) => {
    setActionError(null);
    try {
      await authApiFetch(`/api/admin/service-calls/${callId}/photo`, {
        method: 'DELETE'
      });
      setCalls((prev) => prev.map((c) => (c.id === callId ? { ...c, photoUrl: '' } : c)));
      setActionSuccess('תמונת התקלה הוסרה מאחסון הענן וממסד הנתונים.');
      setTimeout(() => setActionSuccess(null), 3500);
      window.dispatchEvent(new Event('app:data-refreshed'));
    } catch (err: any) {
      setActionError('שגיאה בהסרת תמונה: ' + (plainHebrewError(err, 'נסו שוב')));
    }
  };

  const filteredCalls = calls.filter((c) => {
    if (filterEntrance !== 'all' && c.entrance !== filterEntrance) return false;
    if (filterStatus !== 'all' && c.status !== filterStatus) return false;
    return true;
  });

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12" dir="rtl">
      {/* Header */}
      <div className="bg-white rounded-3xl p-6 border border-sand-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-heading text-2xl font-black text-sand-900 flex items-center gap-2">
            <Wrench className="w-6 h-6 text-brand-700" />
            <span>ניהול קריאות שירות ותקלות</span>
          </h2>
          <p className="text-sm text-sand-500 mt-0.5">
            מעקב תקלות לפי כניסה וסטטוס (חדש ← בטיפול ← הושלם), הערות פנימיות, היסטוריית שינויים ותיעוד התראות לדיירים
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="סינון לפי כניסה"
            value={filterEntrance}
            onChange={(e) => setFilterEntrance(e.target.value)}
            className="desk:min-h-[40px] px-3 rounded-xl border border-sand-300 bg-white text-xs font-bold text-sand-800 focus:outline-none focus:ring-2 focus:ring-brand-600 cursor-pointer"
          >
            <option value="all">כל הכניסות</option>
            <option value="א">כניסה א׳</option>
            <option value="ב">כניסה ב׳</option>
            <option value="ג">כניסה ג׳</option>
          </select>

          <select
            aria-label="סינון לפי סטטוס"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="desk:min-h-[40px] px-3 rounded-xl border border-sand-300 bg-white text-xs font-bold text-sand-800 focus:outline-none focus:ring-2 focus:ring-brand-600 cursor-pointer"
          >
            <option value="all">כל הסטטוסים</option>
            <option value="NEW">חדשות ({kpis.newCount})</option>
            <option value="IN_PROGRESS">בטיפול ({kpis.inProgressCount})</option>
            <option value="DONE">הושלמו ({kpis.doneCount})</option>
          </select>

          <Button
            variant="outline"
            size="sm"
            onClick={loadCalls}
            icon={<RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />}
          >
            רענון
          </Button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'קריאות חדשות', value: kpis.newCount, color: 'text-brand-700' },
          { label: 'בטיפול פעיל', value: kpis.inProgressCount, color: 'text-accent-700' },
          { label: 'הושלמו', value: kpis.doneCount, color: 'text-success-700' },
          { label: 'סה״כ פתוחות', value: kpis.openTotal, color: 'text-brand-900' }
        ].map((card) => (
          <div key={card.label} className="bg-white rounded-2xl p-4 border border-sand-200 shadow-2xs">
            <span className="text-[12px] text-sand-500 font-semibold block">{card.label}</span>
            <span className={`font-heading text-2xl font-black mt-0.5 block ${card.color}`}>
              {card.value}
            </span>
          </div>
        ))}
      </div>

      {/* Inline Feedback Banners */}
      {actionSuccess && (
        <div className="p-4 bg-success-50 border border-success-300 rounded-2xl flex items-center gap-2 text-success-900 text-sm font-semibold shadow-xs">
          <CheckCircle2 className="w-5 h-5 text-success-600 shrink-0" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {actionError && (
        <div className="p-4 bg-danger-50 border border-danger-300 rounded-2xl flex items-center justify-between gap-2 text-danger-900 text-sm font-semibold shadow-xs">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-5 h-5 text-danger-600 shrink-0" />
            <span>{actionError}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-xs underline cursor-pointer"
          >
            סגור
          </button>
        </div>
      )}

      {/* Calls List */}
      {loading ? (
        <div className="bg-white rounded-3xl p-12 border border-sand-200 text-center">
          <RefreshCw className="w-8 h-8 text-brand-700 animate-spin mx-auto mb-2" />
          <p className="text-sand-600 font-medium">טוען קריאות שירות...</p>
        </div>
      ) : filteredCalls.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 border border-sand-200 text-center space-y-3">
          <Wrench className="w-12 h-12 text-sand-300 mx-auto" />
          <h3 className="text-lg font-bold text-sand-700">אין קריאות שירות להצגה</h3>
          <p className="text-sm text-sand-500">
            לא נמצאו קריאות שירות התואמות את הסינון שנבחר.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredCalls.map((call) => {
            const latestChange = call.statusHistory?.[0];
            return (
              <div
                key={call.id}
                className="bg-white rounded-3xl p-6 border border-sand-200/80 shadow-xs space-y-4 hover:border-sand-300 transition-all"
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-sand-100 pb-3">
                  <div className="flex items-center gap-3">
                    <span className="w-9 h-9 rounded-xl bg-brand-50 text-brand-800 font-extrabold text-sm flex items-center justify-center border border-brand-200 shrink-0">
                      {call.entrance}
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-extrabold text-sand-900 text-base">
                          כניסה {call.entrance} • {call.location}
                        </h4>
                        {renderStatusBadge(call.status)}
                      </div>
                      <p className="text-xs text-sand-500 mt-0.5">
                        נפתחה ב-{formatGregorianDateTime(call.createdAt)} ע״י {call.openedByName || 'דייר'}
                        {call.apartmentNumber ? ` (דירה ${call.apartmentLabel || apartmentLabel({ apartmentNumber: call.apartmentNumber })})` : ''}
                      </p>
                    </div>
                  </div>

                  {/* Status Flow & Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 self-start md:self-auto">
                    <button
                      type="button"
                      onClick={() => openStatusModal(call, 'NEW')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                        call.status === 'NEW'
                          ? 'bg-brand-700 text-white shadow-xs'
                          : 'bg-sand-100 text-sand-600 hover:bg-sand-200'
                      }`}
                    >
                      חדש
                    </button>
                    <button
                      type="button"
                      onClick={() => openStatusModal(call, 'IN_PROGRESS')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                        call.status === 'IN_PROGRESS'
                          ? 'bg-accent-600 text-white shadow-xs'
                          : 'bg-sand-100 text-sand-600 hover:bg-sand-200'
                      }`}
                    >
                      בטיפול
                    </button>
                    <button
                      type="button"
                      onClick={() => openStatusModal(call, 'DONE')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                        call.status === 'DONE'
                          ? 'bg-success-700 text-white shadow-xs'
                          : 'bg-sand-100 text-sand-600 hover:bg-sand-200'
                      }`}
                    >
                      הושלם
                    </button>

                    <button
                      type="button"
                      onClick={() => setViewHistoryCall(call)}
                      title="היסטוריית שינויי סטטוס (מי ומתי)"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold text-sand-600 hover:bg-sand-100 border border-sand-200 transition-all cursor-pointer mr-1"
                    >
                      <History className="w-3.5 h-3.5" />
                      <span>היסטוריה ({call.statusHistory?.length || 0})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCallToDelete(call)}
                      title="מחיקת קריאת שירות (מודרציה)"
                      className="p-1.5 rounded-xl text-danger-600 hover:bg-danger-50 border border-transparent hover:border-danger-200 transition-all cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <p className="text-base text-sand-800 leading-relaxed font-medium">
                  {call.description}
                </p>

                {call.photoUrl && (
                  <div className="relative inline-block">
                    <ProtectedStorageImage
                      src={call.photoUrl}
                      alt="תמונת תקלה"
                      className="max-h-48 rounded-2xl border border-sand-200 object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => handleConfirmDeletePhoto(call.id)}
                      title="הסרת תמונה זו בלבד"
                      className="absolute top-2 left-2 bg-white/90 hover:bg-danger-600 hover:text-white text-sand-700 p-1.5 rounded-xl text-xs font-bold flex items-center gap-1 shadow-md border border-sand-200 transition-all cursor-pointer"
                    >
                      <ImageOff className="w-3.5 h-3.5" />
                      <span>הסר תמונה</span>
                    </button>
                  </div>
                )}

                {call.internalNotes && (
                  <div className="p-3 bg-accent-50/70 border border-accent-200 rounded-2xl text-xs text-accent-950 space-y-1">
                    <span className="font-bold flex items-center gap-1 text-accent-900">
                      <FileText className="w-3.5 h-3.5" />
                      הערה פנימית של הוועד (אינה גלויה לדיירים):
                    </span>
                    <p className="leading-relaxed">{call.internalNotes}</p>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-sand-100 text-xs text-sand-500">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-sand-100 text-sand-700 font-bold">
                      <ThumbsUp className="w-3.5 h-3.5 text-sand-500" />
                      <span>{call.meTooCount || 0} דיירים סימנו ״גם אצלי״</span>
                    </span>
                    {latestChange && (
                      <span className="text-[12px] text-sand-500">
                        עדכון אחרון: {formatGregorianDateTime(latestChange.changedAt)} ע״י {latestChange.changedBy}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => openStatusModal(call, call.status)}
                    className="text-brand-700 hover:text-brand-900 font-bold hover:underline cursor-pointer flex items-center gap-1"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>{call.internalNotes ? 'ערוך הערה פנימית' : 'הוסף הערה פנימית'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* MODAL: UPDATE STATUS & INTERNAL NOTES */}
      <Modal
        isOpen={Boolean(statusCall)}
        onClose={() => setStatusCall(null)}
        title={statusCall ? `עדכון קריאת שירות (כניסה ${statusCall.entrance})` : ''}
        maxWidth="sm"
      >
        <form onSubmit={handleConfirmStatusUpdate} className="space-y-4 text-right" dir="rtl">
          <div>
            <label className="block text-xs font-bold text-sand-700 mb-1">סטטוס טיפול *</label>
            <select
              aria-label="סטטוס טיפול"
              value={targetStatus}
              onChange={(e) => setTargetStatus(e.target.value as ServiceCallStatus)}
              className="w-full px-3 py-2 rounded-xl border border-sand-300 text-xs font-bold text-sand-800 focus:ring-2 focus:ring-brand-700"
            >
              <option value="NEW">חדש</option>
              <option value="IN_PROGRESS">בטיפול (נציג הוועד או בעל מקצוע)</option>
              <option value="DONE">הושלם (התקלה תוקנה)</option>
            </select>
            {statusCall && targetStatus !== statusCall.status && (
              <p className="text-[12px] text-brand-800 bg-brand-50 border border-brand-200 rounded-xl p-2 mt-2 flex items-start gap-1.5">
                <Bell className="w-3.5 h-3.5 shrink-0 mt-0.5 text-brand-700" />
                <span>
                  שינוי סטטוס ירשום אוטומטית אירוע התראה (לשליחה בשלב 8) עבור פותח הקריאה ו-
                  {statusCall.meTooCount || 0} דיירים שסימנו ״גם אצלי״.
                </span>
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-sand-700 mb-1">
              הערה פנימית של הוועד (אינה מוצגת לדיירים)
            </label>
            <textarea
              aria-label="הערה פנימית של הוועד (אינה מוצגת לדיירים)"
              rows={3}
              placeholder="למשל: תואם אינסטלטור ליום שלישי בבוקר / נדרשת החלפת שסתום..."
              value={internalNotesInput}
              onChange={(e) => setInternalNotesInput(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-sand-300 text-xs focus:ring-2 focus:ring-brand-700"
            />
          </div>

          <div className="dialog-actions pt-2 flex justify-end gap-2 border-t border-sand-100">
            <Button type="button" variant="secondary" onClick={() => setStatusCall(null)}>
              ביטול
            </Button>
            <Button type="submit" variant="primary" isLoading={isUpdatingStatus}>
              שמור עדכון
            </Button>
          </div>
        </form>
      </Modal>

      {/* MODAL: STATUS HISTORY (Who & When) */}
      <Modal
        isOpen={Boolean(viewHistoryCall)}
        onClose={() => setViewHistoryCall(null)}
        title={viewHistoryCall ? `היסטוריית שינויים — ${viewHistoryCall.location}` : ''}
        maxWidth="md"
      >
        <div className="space-y-4 text-right" dir="rtl">
          <div className="p-3 bg-sand-50 rounded-2xl border border-sand-200 text-xs text-sand-600">
            קריאה נפתחה ב-{viewHistoryCall ? formatGregorianDateTime(viewHistoryCall.createdAt) : ''} ע״י{' '}
            <span className="font-bold text-sand-800">{viewHistoryCall?.openedByName || 'דייר'}</span>
          </div>

          {!viewHistoryCall?.statusHistory || viewHistoryCall.statusHistory.length === 0 ? (
            <div className="p-6 text-center text-sand-500 text-xs">
              טרם נרשמו שינויי סטטוס מאז פתיחת הקריאה.
            </div>
          ) : (
            <div className="space-y-3 max-h-80 overflow-y-auto">
              {viewHistoryCall.statusHistory.map((h, i) => (
                <div
                  key={i}
                  className="p-3.5 bg-white border border-sand-200 rounded-2xl shadow-2xs space-y-1.5"
                >
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-bold text-sand-900">
                      {h.previousStatus && h.previousStatus !== h.status ? (
                        <>
                          {getServiceCallStatusHebrew(h.previousStatus)} ←{' '}
                          <span className="text-brand-800">{getServiceCallStatusHebrew(h.status)}</span>
                        </>
                      ) : (
                        <>
                          סטטוס: <span className="text-brand-800">{getServiceCallStatusHebrew(h.status)}</span>
                        </>
                      )}
                    </span>
                    <span className="font-mono text-sand-500 text-[12px]">
                      {formatGregorianDateTime(h.changedAt)}
                    </span>
                  </div>

                  <p className="text-[12px] text-sand-500">
                    בוצע ע״י: <span className="font-semibold text-sand-700">{h.changedBy}</span>
                  </p>

                  {h.notes && (
                    <p className="text-xs text-sand-700 bg-sand-50 p-2 rounded-xl border border-sand-100">
                      {h.notes}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="pt-2 flex justify-end border-t border-sand-100">
            <Button type="button" variant="secondary" onClick={() => setViewHistoryCall(null)}>
              סגור
            </Button>
          </div>
        </div>
      </Modal>

      {/* MODAL: DELETE CALL CONFIRMATION */}
      <Modal
        isOpen={Boolean(callToDelete)}
        onClose={() => setCallToDelete(null)}
        title="אישור מחיקת קריאת שירות (מודרציה)"
        maxWidth="sm"
      >
        <div className="space-y-4 text-right" dir="rtl">
          <p className="text-sm text-sand-700">
            האם למחוק לצמיתות את קריאת השירות ״
            <span className="font-bold text-sand-900">{callToDelete?.description}</span>״?
          </p>
          <p className="text-xs text-danger-600 bg-danger-50 p-2.5 rounded-xl border border-danger-200">
            הקריאה והתמונה יימחקו עבור כל הדיירים והפעולה תירשם ביומן הביקורת.
          </p>

          <div className="dialog-actions pt-2 flex justify-end gap-2 border-t border-sand-100">
            <Button type="button" variant="secondary" onClick={() => setCallToDelete(null)}>
              ביטול
            </Button>
            <Button
              type="button"
              variant="danger"
              isLoading={isDeleting}
              onClick={handleConfirmDeleteCall}
            >
              מחק לצמיתות
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
