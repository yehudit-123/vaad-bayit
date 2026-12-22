import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { BANK_PRESETS } from '../../../domain/bankParser';
import type { ApartmentSplitAllocation } from '../../../domain/bankClassification';
import type { Apartment } from '../../../types';
import { Modal } from '../../common/Modal';
import { Button } from '../../common/Button';
import { ApartmentOptions } from '../../common/EntranceOptions';

/** Bank import (BankImportReviewScreen) dialogs: new expense category, split a receipt row, bank column presets. */

export const NewExpenseCategoryModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  newCategoryName: string;
  setNewCategoryName: (name: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}> = ({ isOpen, onClose, newCategoryName, setNewCategoryName, onSubmit }) => (
  <Modal
    isOpen={isOpen}
    onClose={onClose}
    title="הוספת סוג הוצאה חדש"
  >
    <form onSubmit={onSubmit} className="space-y-4" dir="rtl">
      <div>
        <label className="block text-xs font-bold text-sand-700 mb-1">
          שם סוג ההוצאה:
        </label>
        <input
          aria-label="שם סוג ההוצאה"
          type="text"
          value={newCategoryName}
          onChange={(e) => setNewCategoryName(e.target.value)}
          placeholder="למשל: הדברה, תיקון אינטרקום..."
          className="w-full px-3 py-2 rounded-xl border border-sand-300 bg-white text-sm font-bold text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600"
          autoFocus
        />
      </div>

      <div className="dialog-actions flex justify-end gap-2 pt-3 border-t border-sand-100">
        <Button type="button" variant="outline" onClick={onClose}>
          ביטול
        </Button>
        <Button type="submit" variant="primary">
          הוסף סוג הוצאה
        </Button>
      </div>
    </form>
  </Modal>
);

export const SplitRowModal: React.FC<{
  /** The row's total in shekels; null while the dialog is closed. */
  rowAmountShekels: number | null;
  apartments: Apartment[];
  splitError: string | null;
  splitsWorkingCopy: ApartmentSplitAllocation[];
  setSplitsWorkingCopy: React.Dispatch<React.SetStateAction<ApartmentSplitAllocation[]>>;
  onClose: () => void;
  onSave: () => void;
}> = ({ rowAmountShekels, apartments, splitError, splitsWorkingCopy, setSplitsWorkingCopy, onClose, onSave }) => (
  <Modal
    isOpen={rowAmountShekels !== null}
    onClose={onClose}
    title="פיצול שורת תקבול למספר דירות"
  >
    <div className="space-y-4" dir="rtl">
      {rowAmountShekels !== null && (
        <div className="p-3 bg-brand-50 rounded-xl text-brand-950 text-xs font-bold">
          סכום השורה הכולל: ₪{rowAmountShekels.toFixed(2)}
          <span className="block text-brand-700 font-normal mt-0.5">
            יש לחלק את הסכום כך שסך הפיצול יהיה שווה בדיוק לסכום השורה.
          </span>
        </div>
      )}

      {splitError && (
        <div className="p-3 bg-danger-50 border border-danger-200 rounded-xl text-xs text-danger-900 font-bold">
          {splitError}
        </div>
      )}

      <div className="space-y-3 max-h-64 overflow-y-auto">
        {splitsWorkingCopy.map((split, sIdx) => (
          <div key={sIdx} className="p-3 border border-sand-200 rounded-2xl bg-sand-50/50 flex items-center gap-3">
            <div className="w-1/2">
              <label className="block text-[12px] font-bold text-sand-600 mb-0.5">דירה:</label>
              <select
                aria-label="דירה"
                value={split.apartmentNumber}
                onChange={(e) => {
                  const num = parseInt(e.target.value, 10);
                  const apt = apartments.find((a) => a.apartmentNumber === num);
                  setSplitsWorkingCopy((prev) =>
                    prev.map((s, idx) =>
                      idx === sIdx
                        ? {
                            ...s,
                            apartmentNumber: num,
                            apartmentId: apt?.id || `apt-${num}`,
                            ownerAccountId: apt?.currentOwnerAccountId || apt?.ownerAccountId
                          }
                        : s
                    )
                  );
                }}
                className="w-full px-2 py-1.5 rounded-xl border border-sand-300 bg-white text-xs font-bold"
              >
                <ApartmentOptions apartments={apartments} valueFor={(a) => a.apartmentNumber} />
              </select>
            </div>

            <div className="w-1/2">
              <label className="block text-[12px] font-bold text-sand-600 mb-0.5">סכום בש"ח:</label>
              <input
                aria-label="סכום בש&quot;ח"
                type="number"
                step="0.01"
                value={split.amountShekels}
                onChange={(e) => {
                  const val = parseFloat(e.target.value) || 0;
                  setSplitsWorkingCopy((prev) =>
                    prev.map((s, idx) =>
                      idx === sIdx
                        ? { ...s, amountShekels: val, amountAgorot: Math.round(val * 100) }
                        : s
                    )
                  );
                }}
                className="w-full px-2 py-1.5 rounded-xl border border-sand-300 bg-white text-xs font-mono font-bold"
              />
            </div>

            {splitsWorkingCopy.length > 1 && (
              <button
                type="button"
                onClick={() => setSplitsWorkingCopy((prev) => prev.filter((_, idx) => idx !== sIdx))}
                className="text-danger-600 hover:text-danger-800 p-1 mt-4"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        ))}
      </div>

      <button
        type="button"
        onClick={() => {
          setSplitsWorkingCopy((prev) => [
            ...prev,
            { apartmentNumber: 1, apartmentId: 'apt-1', amountAgorot: 0, amountShekels: 0 }
          ]);
        }}
        className="text-xs text-brand-700 hover:text-brand-900 font-bold flex items-center gap-1"
      >
        <Plus className="w-3.5 h-3.5" />
        <span>הוסף דירה נוספת לפיצול</span>
      </button>

      <div className="dialog-actions flex justify-end gap-2 pt-3 border-t border-sand-200">
        <Button type="button" variant="outline" onClick={onClose}>
          ביטול
        </Button>
        <Button type="button" variant="primary" onClick={onSave}>
          שמור פיצול
        </Button>
      </div>
    </div>
  </Modal>
);

export const BankPresetsModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  selectedPresetId: string;
  onSelectPreset: (id: string) => void;
}> = ({ isOpen, onClose, selectedPresetId, onSelectPreset }) => (
  <Modal
    isOpen={isOpen}
    onClose={onClose}
    title="הגדרות תבניות ומיפוי עמודות בנק"
  >
    <div className="space-y-4 text-xs text-sand-700" dir="rtl">
      <p className="leading-relaxed">
        המערכת כוללת תבניות מיפוי מוכנות מראש. ניתן לבחור תבנית קיימת או להתאים אישית:
      </p>

      <div className="space-y-2">
        {BANK_PRESETS.map((p) => (
          <div
            key={p.id}
            onClick={() => onSelectPreset(p.id)}
            className={`p-3.5 rounded-2xl border-2 cursor-pointer transition-all ${
              selectedPresetId === p.id
                ? 'border-brand-600 bg-brand-50/60'
                : 'border-sand-200 hover:border-sand-300'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="font-extrabold text-sm text-sand-900">{p.name}</span>
              {selectedPresetId === p.id && (
                <span className="px-2 py-0.5 rounded-full text-[12px] font-bold bg-brand-700 text-white">
                  פעיל
                </span>
              )}
            </div>
            <p className="text-sand-500 mt-1">{p.description}</p>
            <div className="text-[12px] text-sand-500 mt-2 font-mono">
              עמודות מזוהות: תאריך ({String(p.columnMapping.dateCol)}), תיאור ({String(p.columnMapping.descriptionCol)}), סכום ({String(p.columnMapping.amountCol || `${p.columnMapping.creditCol}/${p.columnMapping.debitCol}`)})
            </div>
          </div>
        ))}
      </div>

      <div className="dialog-actions flex justify-end pt-3 border-t border-sand-200">
        <Button variant="primary" size="sm" onClick={onClose}>
          סגור ואישור
        </Button>
      </div>
    </div>
  </Modal>
);
