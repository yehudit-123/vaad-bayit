import React, { useState } from 'react';
import { Bell, Plus, Pin, AlertCircle, X, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '../../utils/apiClient';
import { plainHebrewError } from '../../utils/errorMessages';

interface AdminAnnouncementsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPublished: () => void;
  adminEmail: string;
}

export const AdminAnnouncementsModal: React.FC<AdminAnnouncementsModalProps> = ({
  isOpen,
  onClose,
  onPublished,
  adminEmail
}) => {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [priority, setPriority] = useState<'NORMAL' | 'URGENT'>('NORMAL');
  const [pinned, setPinned] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('כותרת ההודעה הינה שדה חובה');
      return;
    }
    if (!content.trim()) {
      setError('תוכן ההודעה הינו שדה חובה');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await apiFetch('/api/admin/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          content: content.trim(),
          priority,
          pinned,
          authorName: 'ניהול ועד הבית',
          adminEmail
        })
      });

      setSuccess(true);
      setTimeout(() => {
        setSuccess(false);
        setTitle('');
        setContent('');
        setPinned(false);
        setPriority('NORMAL');
        onPublished();
        onClose();
      }, 1500);
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בפרסום ההודעה'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-brand-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4" dir="rtl" role="dialog" aria-modal="true">
      <div className="bg-white rounded-3xl max-w-lg w-full p-4 sm:p-7 shadow-2xl space-y-5 animate-in fade-in duration-200 max-h-[calc(100dvh-1rem)] sm:max-h-[90vh] overflow-y-auto overscroll-contain">
        <div className="flex items-center justify-between border-b border-sand-100 pb-3">
          <div className="flex items-center gap-2">
            <Bell className="w-5 h-5 text-brand-700" />
            <h3 className="text-xl font-black text-sand-900">פרסום הודעת ועד חדשה</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגירה"
            className="w-9 h-9 rounded-full bg-sand-100 hover:bg-sand-200 text-sand-700 flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {success && (
          <div className="p-3 bg-success-50 border border-success-300 rounded-xl text-xs font-bold text-success-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-success-600" />
            <span>ההודעה פורסמה בהצלחה לכלל הדיירים בבניין!</span>
          </div>
        )}

        {error && (
          <div className="p-3 bg-danger-50 border border-danger-300 rounded-xl text-xs font-bold text-danger-900">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-bold text-sand-800">כותרת ההודעה</label>
            <input
              aria-label="כותרת ההודעה"
              type="text"
              placeholder="למשל: בדיקת מערכת כיבוי אש שנתית"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="min-h-[46px] px-3.5 rounded-xl border border-sand-300 bg-white text-base text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600"
              required
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-bold text-sand-800">תוכן ההודעה</label>
            <textarea
              aria-label="תוכן ההודעה"
              rows={4}
              placeholder="פרטו את ההודעה לדיירי הבניין..."
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="p-3.5 rounded-xl border border-sand-300 bg-white text-base text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600 resize-none"
              required
            />
          </div>

          <div className="flex items-center gap-6 pt-1">
            <label className="flex items-center gap-2 text-sm font-bold text-sand-800 cursor-pointer">
              <input
                type="checkbox"
                checked={pinned}
                onChange={(e) => setPinned(e.target.checked)}
                className="w-4 h-4 rounded text-brand-600 focus:ring-brand-500"
              />
              <span className="flex items-center gap-1">
                <Pin className="w-3.5 h-3.5 text-accent-600" />
                <span>הודעה נעוצה (בראש הלוח)</span>
              </span>
            </label>

            <label className="flex items-center gap-2 text-sm font-bold text-sand-800 cursor-pointer">
              <input
                type="checkbox"
                checked={priority === 'URGENT'}
                onChange={(e) => setPriority(e.target.checked ? 'URGENT' : 'NORMAL')}
                className="w-4 h-4 rounded text-danger-600 focus:ring-danger-500"
              />
              <span className="flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5 text-danger-600" />
                <span>הודעה דחופה</span>
              </span>
            </label>
          </div>

          <div className="pt-3 border-t border-sand-100 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-sand-200 text-sand-700 font-bold text-sm hover:bg-sand-50 cursor-pointer"
            >
              ביטול
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-6 py-2.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white font-bold text-sm disabled:opacity-60 cursor-pointer shadow-xs transition-all"
            >
              {isSubmitting ? 'מפרסם...' : 'פרסם הודעה'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
