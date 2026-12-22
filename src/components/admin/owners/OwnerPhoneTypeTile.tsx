import React, { useEffect, useState } from 'react';
import { MessageSquare, PhoneCall } from 'lucide-react';
import type { PhoneType } from '../../../types';
import { PHONE_TYPES, PHONE_TYPE_LABELS } from '../../../domain/israeliPhone';
import { authApiFetch } from '../../../utils/apiClient';
import { plainHebrewError } from '../../../utils/errorMessages';

interface OwnerContact {
  phones: string[];
  phoneType: PhoneType;
  email: string;
}

/**
 * Owner card tiles: phone, phone type and email for notifications (SPEC A9). The phone type
 * decides the phone channel that goes with every email: smartphone -> WhatsApp, kosher phone
 * or landline -> voice message. The card may be opened from a summary only (owner documents
 * load lazily), so the contacts are read from the server here.
 */
export const OwnerPhoneTypeTile: React.FC<{ ownerId: string }> = ({ ownerId }) => {
  const [contact, setContact] = useState<OwnerContact | null>(null);
  const [value, setValue] = useState<PhoneType>('smartphone');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setContact(null);
    setLoadError(null);
    setMessage(null);
    authApiFetch<OwnerContact>(`/api/admin/owner-accounts/${encodeURIComponent(ownerId)}/contact`)
      .then((res) => {
        if (cancelled) return;
        setContact({ phones: res.phones || [], phoneType: res.phoneType, email: res.email || '' });
        setValue(res.phoneType);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(plainHebrewError(err, 'לא ניתן היה לטעון את פרטי הקשר.'));
      });
    return () => {
      cancelled = true;
    };
  }, [ownerId]);

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const res = await authApiFetch<{ phones: string[] }>(
        `/api/admin/owner-accounts/${encodeURIComponent(ownerId)}/phone-type`,
        { method: 'POST', body: JSON.stringify({ phoneType: value }) }
      );
      setContact((c) => (c ? { ...c, phoneType: value, phones: res.phones || c.phones } : c));
      setMessage({ ok: true, text: 'סוג הטלפון נשמר' });
      window.dispatchEvent(new Event('app:data-refreshed'));
    } catch (err) {
      setMessage({ ok: false, text: plainHebrewError(err, 'לא ניתן היה לשמור את סוג הטלפון. נסו שוב.') });
    } finally {
      setSaving(false);
    }
  };

  const tile = 'p-3 bg-sand-50 rounded-2xl border border-sand-200';
  if (loadError) {
    return <div className={`${tile} col-span-2 text-danger-700`}>{loadError}</div>;
  }
  if (!contact) {
    return <div className={`${tile} col-span-2 text-sand-500`}>טוען פרטי קשר...</div>;
  }

  return (
    <>
      <div className={tile}>
        <span className="text-sand-500 block mb-1">טלפון להודעות</span>
        <span className="font-heading font-bold text-sand-900 truncate block" dir="ltr" data-testid="owner-contact-phone">
          {contact.phones[0] || 'חסר מספר טלפון'}
        </span>
      </div>
      <div className={`${tile} col-span-2 sm:col-span-1 space-y-2`} data-testid="owner-phone-type-tile">
        <label htmlFor={`phone-type-${ownerId}`} className="text-sand-500 block">
          סוג טלפון
        </label>
        <div className="flex items-center gap-1.5 font-bold text-brand-800">
          {contact.phoneType === 'smartphone' ? (
            <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <PhoneCall className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>{PHONE_TYPE_LABELS[contact.phoneType]}</span>
        </div>
        <select
          id={`phone-type-${ownerId}`}
          data-testid="owner-phone-type-select"
          value={value}
          onChange={(e) => setValue(e.target.value as PhoneType)}
          className="w-full min-h-[44px] px-2 border border-sand-300 rounded-xl bg-white text-sm"
        >
          {PHONE_TYPES.map((t) => (
            <option key={t} value={t}>
              {PHONE_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
        {value !== contact.phoneType && (
          <button
            type="button"
            onClick={save}
            disabled={saving}
            data-testid="owner-phone-type-save"
            className="w-full min-h-[44px] rounded-full bg-brand-700 text-white text-sm font-semibold disabled:opacity-60"
          >
            {saving ? 'שומר...' : 'שמירת סוג טלפון'}
          </button>
        )}
        {message && (
          <p role="status" className={`text-xs ${message.ok ? 'text-success-700' : 'text-danger-700'}`}>
            {message.text}
          </p>
        )}
      </div>
      <div className={tile}>
        <span className="text-sand-500 block mb-1">מייל להודעות</span>
        <span className="font-bold text-sand-900 truncate block" data-testid="owner-contact-email">
          {contact.email || 'חסרה כתובת מייל'}
        </span>
      </div>
    </>
  );
};
