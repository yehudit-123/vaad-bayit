import React, { useState, useRef } from 'react';
import { Upload, FileText, AlertCircle, Eye, Lock, X } from 'lucide-react';
import { auth } from '../../../firebase';
import { authApiFetch } from '../../../utils/apiClient';
import { BuildingDocument, DocumentFolder } from '../../../types';
import { Modal } from '../../common/Modal';
import { Button } from '../../common/Button';
import { apiErrorMessage, plainHebrewError } from '../../../utils/errorMessages';

export interface DocumentUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultFolder?: DocumentFolder;
  onUploaded: (doc: BuildingDocument) => void;
}

const FOLDER_OPTIONS: { value: DocumentFolder; label: string }[] = [
  { value: 'invoices', label: 'חשבוניות' },
  { value: 'insurance', label: 'ביטוח' },
  { value: 'protocols', label: 'פרוטוקולים' },
  { value: 'other', label: 'אחר' }
];

export const DocumentUploadModal: React.FC<DocumentUploadModalProps> = ({
  isOpen,
  onClose,
  defaultFolder = 'protocols',
  onUploaded
}) => {
  const [title, setTitle] = useState('');
  const [folder, setFolder] = useState<DocumentFolder>(defaultFolder);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [sharedWithOwners, setSharedWithOwners] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const resetForm = () => {
    setTitle('');
    setFolder(defaultFolder);
    setDate(new Date().toISOString().slice(0, 10));
    setNotes('');
    setSharedWithOwners(false);
    setFile(null);
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClose = () => {
    if (submitting) return;
    resetForm();
    onClose();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0] || null;
    setFile(selected);
    setError(null);
    if (selected && !title.trim()) {
      const stripped = selected.name.replace(/\.[^.]+$/, '');
      setTitle(stripped);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!title.trim()) {
      setError('יש להזין כותרת למסמך.');
      return;
    }
    if (!file) {
      setError('יש לבחור קובץ להעלאה.');
      return;
    }

    setSubmitting(true);
    try {
      const user = auth.currentUser;
      if (!user) {
        throw new Error('נדרשת התחברות מנהל לצורך העלאת מסמכים.');
      }
      const token = await user.getIdToken();

      // Step 1: Upload file bytes to Firebase Cloud Storage
      const formData = new FormData();
      formData.append('document', file);

      const uploadResp = await fetch('/api/uploads/document', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData
      });
      const uploadJson = await uploadResp.json().catch(() => ({}));
      if (!uploadResp.ok || !uploadJson.success) {
        throw new Error(uploadResp.ok ? plainHebrewError(uploadJson?.error, 'העלאת הקובץ לא הושלמה. נסו שוב.') : apiErrorMessage(uploadResp.status, uploadJson));
      }

      // Step 2: Save document metadata in Firestore
      const createRes = await authApiFetch<{ success: boolean; document: BuildingDocument }>(
        '/api/documents',
        {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            folder,
            date,
            notes: notes.trim() || undefined,
            sharedWithOwners,
            fileUrl: uploadJson.fileUrl || uploadJson.documentUrl,
            fileStoragePath: uploadJson.fileStoragePath || uploadJson.storagePath,
            fileName: uploadJson.fileName || file.name,
            fileSize: uploadJson.fileSize || file.size,
            mimeType: uploadJson.mimeType || file.type
          })
        }
      );

      if (!createRes?.success || !createRes.document) {
        throw new Error('הקובץ הועלה אך שמירת הרשומה נכשלה.');
      }

      resetForm();
      onUploaded(createRes.document);
      onClose();
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בהעלאת המסמך.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="העלאת מסמך חדש לתיקיית הבניין"
      description="הקובץ נשמר באופן מאובטח באחסון הענן וזמין למנהל בלבד אלא אם בחרת לשתף אותו באזור השקיפות."
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-right" dir="rtl">
        {error && (
          <div className="p-3 rounded-xl bg-danger-50 border border-danger-200 text-danger-800 text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* File Picker */}
        <div>
          <label className="block text-xs font-bold text-sand-700 mb-1.5">קובץ להעלאה *</label>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.csv,.txt"
            onChange={handleFileChange}
            className="hidden"
          />
          {!file ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full p-5 rounded-2xl border-2 border-dashed border-sand-300 hover:border-brand-600 hover:bg-brand-50/40 transition flex flex-col items-center justify-center gap-2 text-sand-600 cursor-pointer"
            >
              <Upload className="w-6 h-6 text-brand-700" />
              <span className="text-xs font-bold text-sand-800">לחץ לבחירת קובץ מהמחשב</span>
              <span className="text-[12px] text-sand-500">
                PDF, תמונות, Word, Excel או CSV (עד 15MB)
              </span>
            </button>
          ) : (
            <div className="p-3 rounded-2xl bg-brand-50 border border-brand-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-5 h-5 text-brand-700 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-brand-950 truncate">{file.name}</div>
                  <div className="text-[12px] text-brand-700">
                    {(file.size / 1024).toFixed(0)} KB
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setFile(null);
                  if (fileInputRef.current) fileInputRef.current.value = '';
                }}
                className="p-1.5 rounded-lg text-sand-500 hover:text-danger-700 hover:bg-white cursor-pointer"
                title="החלף קובץ"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Title */}
        <div>
          <label className="block text-xs font-bold text-sand-700 mb-1">שם / כותרת המסמך *</label>
          <input
            aria-label="שם / כותרת המסמך"
            type="text"
            required
            placeholder="למשל: פוליסת ביטוח מבנה 2026 / פרוטוקול אסיפת דיירים"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-sand-300 text-sm focus:outline-none focus:ring-2 focus:ring-brand-700"
          />
        </div>

        {/* Folder & Date */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-sand-700 mb-1">תיקייה *</label>
            <select
              aria-label="תיקייה"
              value={folder}
              onChange={(e) => setFolder(e.target.value as DocumentFolder)}
              className="w-full px-3 py-2 rounded-xl border border-sand-300 bg-white text-sm font-semibold text-sand-800 focus:ring-2 focus:ring-brand-700 cursor-pointer"
            >
              {FOLDER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-sand-700 mb-1">תאריך המסמך *</label>
            <input
              aria-label="תאריך המסמך"
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-sand-300 text-sm font-mono focus:ring-2 focus:ring-brand-700"
            />
          </div>
        </div>

        {/* Notes */}
        <div>
          <label className="block text-xs font-bold text-sand-700 mb-1">הערות (אופציונלי)</label>
          <textarea
            aria-label="הערות (אופציונלי)"
            rows={2}
            placeholder="פירוט קצר או מספר פוליסה / ספק..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-sand-300 text-xs focus:ring-2 focus:ring-brand-700"
          />
        </div>

        {/* Transparency Sharing Toggle */}
        <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-sand-200 bg-sand-50 cursor-pointer hover:bg-sand-100/70 transition">
          <input
            type="checkbox"
            checked={sharedWithOwners}
            onChange={(e) => setSharedWithOwners(e.target.checked)}
            className="mt-0.5 w-4 h-4 accent-brand-700 cursor-pointer"
          />
          <div className="space-y-0.5 text-xs">
            <span className="font-bold text-sand-900 flex items-center gap-1.5">
              {sharedWithOwners ? (
                <Eye className="w-3.5 h-3.5 text-brand-700" />
              ) : (
                <Lock className="w-3.5 h-3.5 text-sand-500" />
              )}
              <span>שתף מסמך זה באזור השקיפות לבעלי הדירות</span>
            </span>
            <p className="text-[12px] text-sand-500">
              כברירת מחדל כל המסמכים זמינים למנהל הוועד בלבד. סימון תיבה זו יאפשר לדיירים לצפות ולהוריד את המסמך בלשונית השקיפות.
            </p>
          </div>
        </label>

        <div className="dialog-actions pt-2 flex justify-end gap-2 border-t border-sand-100">
          <Button type="button" variant="secondary" onClick={handleClose} disabled={submitting}>
            ביטול
          </Button>
          <Button type="submit" variant="primary" isLoading={submitting}>
            העלה ושמור מסמך
          </Button>
        </div>
      </form>
    </Modal>
  );
};
