import React, { useState, useEffect } from 'react';
import { Bell, Plus, Pin, AlertCircle, Calendar, CheckCircle2, Trash2 } from 'lucide-react';
import { Announcement } from '../../types';
import { apiFetch } from '../../utils/apiClient';
import { formatGregorianDateTime, formatHebrewDate } from '../../utils/date';
import { AdminAnnouncementsModal } from './AdminAnnouncementsModal';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import { useAuth } from '../../context/AuthContext';
import { plainHebrewError } from '../../utils/errorMessages';

export const AdminAnnouncementsScreen: React.FC = () => {
  const { currentUser } = useAuth();
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [annToDelete, setAnnToDelete] = useState<Announcement | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const loadAnnouncements = async () => {
    try {
      const res = await apiFetch<{ success: boolean; announcements: Announcement[] }>('/api/announcements');
      if (res && res.announcements) {
        setAnnouncements(res.announcements);
      }
    } catch (e) {
      console.warn('Error loading announcements:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnnouncements();
  }, []);

  const handleConfirmDelete = async () => {
    if (!annToDelete) return;
    setIsDeleting(true);
    try {
      const adminEmail = currentUser?.email || '';
      await apiFetch(`/api/admin/announcements/${annToDelete.id}?adminEmail=${encodeURIComponent(adminEmail)}`, {
        method: 'DELETE'
      });
      setAnnouncements((prev) => prev.filter((a) => a.id !== annToDelete.id));
      setAnnToDelete(null);
      setActionSuccess('ההודעה נמחקה בהצלחה מלוח המודעות ונרשמה ביומן הביקורת.');
      setTimeout(() => setActionSuccess(null), 4000);
    } catch (err: any) {
      alert('שגיאה במחיקת הודעה: ' + (plainHebrewError(err, 'נסו שוב')));
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12" dir="rtl">
      {/* Header */}
      <div className="bg-white rounded-3xl p-6 border border-sand-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black text-sand-900 flex items-center gap-2">
            <Bell className="w-6 h-6 text-brand-700" />
            <span>הודעות ועד הבית לדיירים (ניהול ומודרציה)</span>
          </h2>
          <p className="text-sm text-sand-500">
            פרסום עדכונים שוטפים, עבודות תחזוקה ומחיקת הודעות ישנות או לא הולמות
          </p>
        </div>

        <button
          type="button"
          onClick={() => setIsModalOpen(true)}
          className="min-h-[46px] px-6 rounded-full bg-brand-700 hover:bg-brand-800 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-md shadow-brand-700/20 cursor-pointer transition-all self-start sm:self-auto"
        >
          <Plus className="w-5 h-5" />
          <span>פרסום הודעה חדשה</span>
        </button>
      </div>

      {actionSuccess && (
        <div className="p-4 bg-success-50 border border-success-300 rounded-2xl flex items-center gap-2 text-success-900 text-sm font-semibold shadow-xs">
          <CheckCircle2 className="w-5 h-5 text-success-600 shrink-0" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {/* Announcements List */}
      {announcements.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 border border-sand-200 text-center space-y-3">
          <Bell className="w-12 h-12 text-sand-300 mx-auto" />
          <h3 className="text-lg font-bold text-sand-700">אין הודעות ועד שפורסמו עדיין</h3>
          <p className="text-sm text-sand-500">
            הקש על כפתור "פרסום הודעה חדשה" כדי לפרסם הודעה שתוצג בפורטל של כלל הדיירים.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {announcements.map((ann) => (
            <div
              key={ann.id}
              className={`bg-white rounded-3xl p-6 border-2 transition-all shadow-xs space-y-3 ${
                ann.priority === 'URGENT'
                  ? 'border-danger-300 bg-danger-50/15'
                  : ann.pinned
                  ? 'border-accent-300 bg-accent-50/15'
                  : 'border-sand-200 hover:border-sand-300'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sand-100 pb-3">
                <div className="flex items-center gap-2">
                  {ann.pinned && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-accent-100 text-accent-900 border border-accent-300">
                      <Pin className="w-3 h-3 text-accent-700" />
                      <span>הודעה נעוצה</span>
                    </span>
                  )}
                  {ann.priority === 'URGENT' && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-danger-100 text-danger-900 border border-danger-300">
                      <AlertCircle className="w-3 h-3 text-danger-700" />
                      <span>דחוף</span>
                    </span>
                  )}
                  <span className="text-xs text-sand-500 flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>{formatGregorianDateTime(ann.publishedAt || ann.createdAt)}</span>
                    <span>•</span>
                    <span className="text-brand-900 font-bold">
                      {formatHebrewDate(ann.publishedAt || ann.createdAt)}
                    </span>
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <span className="text-xs font-bold text-sand-500">
                    פורסם ע״י {ann.authorName}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAnnToDelete(ann)}
                    title="מחיקת הודעה (מודרציה)"
                    className="p-1.5 text-danger-600 hover:bg-danger-50 rounded-xl border border-transparent hover:border-danger-200 transition-all cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <h3 className="text-xl font-bold text-sand-900">{ann.title}</h3>
              <p className="text-base text-sand-700 leading-relaxed whitespace-pre-line font-medium">
                {ann.content}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Confirmation Modal for Announcement Deletion */}
      <Modal
        isOpen={Boolean(annToDelete)}
        onClose={() => setAnnToDelete(null)}
        title="אישור מחיקת הודעת ועד"
      >
        <div className="space-y-4" dir="rtl">
          <div className="p-4 bg-danger-50 border border-danger-200 rounded-2xl text-danger-900 text-sm">
            <p className="font-bold">פעולה זו תסיר את ההודעה מלוח המודעות של כלל הדיירים.</p>
            <p className="text-xs text-danger-800 mt-1">
              הפעולה תירשם ביומן הביקורת של מנהלי המערכת.
            </p>
          </div>

          {annToDelete && (
            <div className="bg-sand-50 p-4 rounded-xl text-sm border border-sand-200">
              <span className="font-bold text-sand-900 block">{annToDelete.title}</span>
              <span className="text-xs text-sand-600 line-clamp-2 mt-1">{annToDelete.content}</span>
            </div>
          )}

          <div className="dialog-actions flex items-center justify-end gap-3 pt-4 border-t border-sand-200">
            <Button
              type="button"
              variant="outline"
              onClick={() => setAnnToDelete(null)}
              disabled={isDeleting}
            >
              ביטול
            </Button>
            <Button
              type="button"
              variant="danger"
              isLoading={isDeleting}
              onClick={handleConfirmDelete}
            >
              אישור מחיקה
            </Button>
          </div>
        </div>
      </Modal>

      {/* Admin Publish Modal */}
      <AdminAnnouncementsModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onPublished={loadAnnouncements}
        adminEmail={currentUser?.email || ''}
      />
    </div>
  );
};
