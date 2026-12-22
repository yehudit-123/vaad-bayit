import React from 'react';
import { PhoneType } from '../../types';
import {
  PHONE_TYPES,
  PHONE_TYPE_LABELS,
  suggestPhoneType,
  validatePhoneForType
} from '../../domain/israeliPhone';

/** New-owner details collected by the ownership-change wizard (step 3). */
export interface NewOwnerDraft {
  name: string;
  email: string;
  phone: string;
  phoneType: PhoneType;
  /** True once the admin picked the phone type by hand; until then it follows the number. */
  phoneTypeTouched: boolean;
}

export const EMPTY_NEW_OWNER: NewOwnerDraft = {
  name: '',
  email: '',
  phone: '',
  phoneType: 'smartphone',
  phoneTypeTouched: false
};

/** Hebrew error for step 3, or null when the new-owner details can go on. */
export function newOwnerDraftError(draft: NewOwnerDraft): string | null {
  if (!draft.name.trim() || !draft.email.trim()) return 'חובה להזין שם ודוא״ל עבור הבעלים החדש';
  if (draft.phone.trim()) return validatePhoneForType(draft.phone, draft.phoneType);
  return null;
}

const inputClass =
  'w-full px-3.5 py-2.5 rounded-xl border border-sand-300 text-base focus:ring-2 focus:ring-brand-700';

export const OwnershipNewOwnerFields: React.FC<{
  value: NewOwnerDraft;
  onChange: (next: NewOwnerDraft) => void;
}> = ({ value, onChange }) => {
  const set = (patch: Partial<NewOwnerDraft>) => onChange({ ...value, ...patch });

  return (
    <div className="space-y-3 pt-1">
      <div>
        <label className="block text-sm font-bold text-sand-700 mb-1">שם מלא של הבעלים החדש *</label>
        <input
          aria-label="שם מלא של הבעלים החדש"
          type="text"
          required
          placeholder="לדוגמה: ישראל ישראלי"
          value={value.name}
          onChange={(e) => set({ name: e.target.value })}
          className={inputClass}
        />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-sm font-bold text-sand-700 mb-1">דוא״ל מורשה לכניסה *</label>
          <input
            aria-label="דוא״ל מורשה לכניסה"
            type="email"
            required
            placeholder="israel@example.com"
            value={value.email}
            onChange={(e) => set({ email: e.target.value })}
            className={inputClass}
          />
        </div>
        <div>
          <label className="block text-sm font-bold text-sand-700 mb-1">טלפון ליצירת קשר</label>
          <input
            aria-label="טלפון ליצירת קשר"
            type="tel"
            placeholder="050-0000001"
            value={value.phone}
            data-testid="ownership-new-owner-phone"
            onChange={(e) =>
              set({
                phone: e.target.value,
                ...(value.phoneTypeTouched ? {} : { phoneType: suggestPhoneType(e.target.value) })
              })
            }
            className={inputClass}
          />
        </div>
      </div>
      <div>
        <label htmlFor="ownership-new-owner-phone-type" className="block text-sm font-bold text-sand-700 mb-1">
          סוג טלפון
        </label>
        <select
          id="ownership-new-owner-phone-type"
          data-testid="ownership-new-owner-phone-type"
          value={value.phoneType}
          onChange={(e) => set({ phoneType: e.target.value as PhoneType, phoneTypeTouched: true })}
          className={`${inputClass} bg-white font-semibold`}
        >
          {PHONE_TYPES.map((t) => (
            <option key={t} value={t}>
              {PHONE_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
        <p className="text-xs text-sand-500 mt-1">
          נבחר לפי המספר, ואפשר לשנות. כל הודעה נשלחת במייל, ובנוסף בוואטסאפ (סמארטפון) או בהודעה קולית (טלפון כשר או קווי).
        </p>
      </div>
    </div>
  );
};
