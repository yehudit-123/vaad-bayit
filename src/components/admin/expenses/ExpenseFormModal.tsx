import React, { useState, useEffect, useRef } from 'react';
import { Upload, FileText, Trash2, Plus, AlertCircle, CheckCircle2 } from 'lucide-react';
import { auth } from '../../../firebase';
import { BuildingExpense } from '../../../types';
import { authApiFetch } from '../../../utils/apiClient';
import { Modal } from '../../common/Modal';
import { Button } from '../../common/Button';
import { apiErrorMessage, plainHebrewError } from '../../../utils/errorMessages';

export interface ExpenseFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  editingExpense: BuildingExpense | null;
  expenseCategories: string[];
  onCategoryAdded: (updatedCategories: string[]) => void;
  onSaved: (expense: BuildingExpense) => void;
}

export const ExpenseFormModal: React.FC<ExpenseFormModalProps> = ({
  isOpen,
  onClose,
  editingExpense,
  expenseCategories,
  onCategoryAdded,
  onSaved
}) => {
  const todayIso = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(todayIso);
  const [amountShekels, setAmountShekels] = useState('');
  const [category, setCategory] = useState(expenseCategories[0] || 'תיקונים ואחזקה');
  const [description, setDescription] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('BANK_TRANSFER');
  const [paymentReference, setPaymentReference] = useState('');

  // Shared Stage 5 inline category addition
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);

  // Invoice attachment (stored in Cloud Storage under invoices/)
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [invoiceUrl, setInvoiceUrl] = useState<string | undefined>(undefined);
  const [invoiceStoragePath, setInvoiceStoragePath] = useState<string | undefined>(undefined);
  const [invoiceFileName, setInvoiceFileName] = useState<string | undefined>(undefined);
  const [removeInvoice, setRemoveInvoice] = useState(false);
  const [uploadingInvoice, setUploadingInvoice] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setAddingCategory(false);
    setNewCategoryName('');
    setRemoveInvoice(false);

    if (editingExpense) {
      setDate(editingExpense.date || `${editingExpense.month}-01` || todayIso);
      setAmountShekels((editingExpense.amountAgorot / 100).toFixed(2));
      setCategory(editingExpense.category || expenseCategories[0] || 'אחר');
      setDescription(editingExpense.description || '');
      setSupplierName(editingExpense.supplierName || '');
      setPaymentMethod(editingExpense.paymentMethod || 'BANK_TRANSFER');
      setPaymentReference(editingExpense.paymentReference || '');
      setInvoiceUrl(editingExpense.invoiceUrl);
      setInvoiceStoragePath(editingExpense.invoiceStoragePath);
      setInvoiceFileName(editingExpense.invoiceFileName);
    } else {
      setDate(todayIso);
      setAmountShekels('');
      setCategory(expenseCategories[0] || 'תיקונים ואחזקה');
      setDescription('');
      setSupplierName('');
      setPaymentMethod('BANK_TRANSFER');
      setPaymentReference('');
      setInvoiceUrl(undefined);
      setInvoiceStoragePath(undefined);
      setInvoiceFileName(undefined);
    }
  }, [isOpen, editingExpense, expenseCategories, todayIso]);

  const handleAddSharedCategory = async () => {
    const clean = newCategoryName.trim();
    if (!clean) return;
    setSavingCategory(true);
    setError(null);
    try {
      const res = await authApiFetch<{
        success: boolean;
        expenseCategories: string[];
        categories: string[];
      }>('/api/bank/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: clean, kind: 'expense' })
      });
      const list = res.expenseCategories || res.categories || [];
      if (list.length > 0) {
        onCategoryAdded(list);
      }
      setCategory(clean);
      setNewCategoryName('');
      setAddingCategory(false);
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בהוספת סוג הוצאה חדש'));
    } finally {
      setSavingCategory(false);
    }
  };

  const handleInvoiceFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploadingInvoice(true);
    try {
      const user = auth.currentUser;
      if (!user) {
        throw new Error('יש להתחבר למערכת כדי להעלות חשבונית');
      }
      const token = await user.getIdToken();
      const formData = new FormData();
      formData.append('invoice', file);

      const resp = await fetch('/api/uploads/expense-invoice', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData
      });
      const json = await resp.json();
      if (!resp.ok || !json.success) {
        throw new Error(resp.ok ? plainHebrewError(json?.error, 'העלאת החשבונית לא הושלמה. נסו שוב.') : apiErrorMessage(resp.status, json));
      }

      setInvoiceUrl(json.invoiceUrl);
      setInvoiceStoragePath(json.invoiceStoragePath);
      setInvoiceFileName(json.invoiceFileName || file.name);
      setRemoveInvoice(false);
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בהעלאת קובץ החשבונית'));
    } finally {
      setUploadingInvoice(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedShekels = Number(amountShekels);
    if (!Number.isFinite(parsedShekels) || parsedShekels <= 0) {
      setError('יש להזין סכום תקין וחיובי בשקלים');
      return;
    }
    const amountAgorot = Math.round(parsedShekels * 100);
    if (!description.trim()) {
      setError('יש להזין תיאור להוצאה');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        date,
        amountAgorot,
        category,
        description: description.trim(),
        supplierName: supplierName.trim() || undefined,
        paymentMethod,
        paymentReference: paymentReference.trim() || undefined,
        invoiceUrl: removeInvoice ? undefined : invoiceUrl,
        invoiceStoragePath: removeInvoice ? undefined : invoiceStoragePath,
        invoiceFileName: removeInvoice ? undefined : invoiceFileName,
        removeInvoice
      };

      const endpoint = editingExpense ? `/api/expenses/${editingExpense.id}` : '/api/expenses';
      const method = editingExpense ? 'PUT' : 'POST';
      const res = await authApiFetch<{ success: boolean; expense: BuildingExpense }>(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      onSaved(res.expense);
      onClose();
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בשמירת ההוצאה'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={editingExpense ? 'עריכת הוצאה' : 'הוספת הוצאה ידנית'}
      description="סוגי ההוצאה משותפים עם מודול ייבוא קובץ הבנק; חשבונית מצורפת נשמרת באחסון הענן."
      maxWidth="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-danger-50 border border-danger-200 text-danger-800 text-sm">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-semibold text-sand-700 mb-1.5">
              תאריך הוצאה *
            </label>
            <input
              aria-label="תאריך הוצאה"
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-sand-300 text-base focus:outline-none focus:ring-2 focus:ring-brand-600"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-sand-700 mb-1.5">
              סכום (₪) *
            </label>
            <input
              aria-label="סכום (₪)"
              type="number"
              step="0.01"
              min="0.01"
              required
              placeholder="למשל 450.00"
              value={amountShekels}
              onChange={(e) => setAmountShekels(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-sand-300 text-base tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-600"
            />
          </div>
        </div>

        {/* Shared Expense Type Picker (Stage 5 unified list) */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-sm font-semibold text-sand-700">
              סוג הוצאה (רשימה משותפת עם הבנק) *
            </label>
            <button
              type="button"
              onClick={() => setAddingCategory((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-bold text-brand-700 hover:text-brand-800 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>סוג חדש</span>
            </button>
          </div>

          <select
            aria-label="סוג הוצאה (רשימה משותפת עם הבנק)"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl border border-sand-300 text-base bg-white focus:outline-none focus:ring-2 focus:ring-brand-600"
          >
            {expenseCategories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          {addingCategory && (
            <div className="mt-2 flex items-center gap-2 p-2.5 rounded-xl bg-brand-50/70 border border-brand-200">
              <input
                type="text"
                aria-label="שם סוג הוצאה חדש"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="שם סוג הוצאה חדש (יתווסף גם לייבוא הבנק)..."
                className="flex-1 px-3 py-2 rounded-lg border border-brand-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-600"
              />
              <Button
                type="button"
                variant="primary"
                size="sm"
                isLoading={savingCategory}
                onClick={handleAddSharedCategory}
              >
                הוסף
              </Button>
            </div>
          )}
        </div>

        <div>
          <label className="block text-sm font-semibold text-sand-700 mb-1.5">
            תיאור ההוצאה *
          </label>
          <input
            aria-label="תיאור ההוצאה"
            type="text"
            required
            placeholder="למשל: טיפול גינון חודשי, החלפת נורות בחדר מדרגות..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl border border-sand-300 text-base focus:outline-none focus:ring-2 focus:ring-brand-600"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-semibold text-sand-700 mb-1.5">
              אמצעי תשלום
            </label>
            <select
              aria-label="אמצעי תשלום"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-sand-300 text-base bg-white focus:outline-none focus:ring-2 focus:ring-brand-600"
            >
              <option value="BANK_TRANSFER">העברה בנקאית</option>
              <option value="STANDING_ORDER">הוראת קבע</option>
              <option value="CREDIT_CARD">כרטיס אשראי</option>
            </select>
          </div>

          <div>
            <label className="block text-sm font-semibold text-sand-700 mb-1.5">
              אסמכתא / מספר חשבונית (אופציונלי)
            </label>
            <input
              aria-label="אסמכתא / מספר חשבונית (אופציונלי)"
              type="text"
              placeholder="מס׳ אסמכתא או חשבונית"
              value={paymentReference}
              onChange={(e) => setPaymentReference(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-sand-300 text-base focus:outline-none focus:ring-2 focus:ring-brand-600"
            />
          </div>
        </div>

        {/* Cloud Storage Invoice Upload (Image or PDF) */}
        <div className="p-4 rounded-2xl border border-sand-200 bg-sand-50/70 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-bold text-sand-800">חשבונית מצורפת (תמונה או PDF)</p>
              <p className="text-xs text-sand-500">נשמרת ב-Firebase Cloud Storage ומשויכת אוטומטית למסמכים</p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.pdf,application/pdf"
              onChange={handleInvoiceFileSelected}
              className="hidden"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              isLoading={uploadingInvoice}
              icon={<Upload className="w-4 h-4" />}
              onClick={() => fileInputRef.current?.click()}
            >
              {invoiceUrl && !removeInvoice ? 'החלפת קובץ' : 'העלאת חשבונית'}
            </Button>
          </div>

          {invoiceUrl && !removeInvoice && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-success-50 border border-success-200 text-success-900 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-success-600 shrink-0" />
                <FileText className="w-4 h-4 text-success-700 shrink-0" />
                <span className="font-semibold truncate">{invoiceFileName || 'קובץ חשבונית מצורף'}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setRemoveInvoice(true);
                  setInvoiceUrl(undefined);
                  setInvoiceStoragePath(undefined);
                  setInvoiceFileName(undefined);
                }}
                className="p-1 text-danger-600 hover:bg-danger-100 rounded-lg cursor-pointer"
                title="הסרת קובץ"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        <div className="dialog-actions flex items-center justify-end gap-3 pt-3 border-t border-sand-100">
          <Button type="button" variant="outline" onClick={onClose}>
            ביטול
          </Button>
          <Button type="submit" variant="primary" isLoading={saving} disabled={uploadingInvoice}>
            {editingExpense ? 'שמירת שינויים' : 'שמירת הוצאה'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
