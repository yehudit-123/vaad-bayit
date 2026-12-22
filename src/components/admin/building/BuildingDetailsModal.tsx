import React, { useCallback, useState } from 'react';
import { Button } from '../../common/Button';
import { Modal } from '../../common/Modal';
import { Input } from '../../common/Input';
import { apiFetch } from '../../../utils/apiClient';
import { plainHebrewError } from '../../../utils/errorMessages';
import {
  DEFAULT_CITY_PRESET,
  DEFAULT_QUIET_HOURS_END,
  DEFAULT_QUIET_HOURS_START,
  ISRAELI_CITY_PRESETS,
  findCityPreset
} from '../../../domain/sendRules';

/**
 * Building details editing (building screen): the form state lives in this hook, owned by the
 * screen, so unsaved edits stay when the window is closed and opened again.
 */
export function useBuildingDetailsForm(params: {
  currentUser: { email?: string | null; uid?: string } | null | undefined;
  onSaved: (building: any) => void;
  onError: (message: string) => void;
}) {
  const { currentUser, onSaved, onError } = params;
  const [isOpen, setIsOpen] = useState(false);
  const [editBuildingName, setEditBuildingName] = useState('');
  const [editBuildingAddress, setEditBuildingAddress] = useState('');
  const [editBuildingCity, setEditBuildingCity] = useState(DEFAULT_CITY_PRESET.hebrewName);
  const [editBuildingBank, setEditBuildingBank] = useState('מזרחי-טפחות');
  const [editBankBranch, setEditBankBranch] = useState('');
  const [editBankAccountNumber, setEditBankAccountNumber] = useState('');
  const [editBankAccountName, setEditBankAccountName] = useState('');
  const [editQuietStart, setEditQuietStart] = useState(DEFAULT_QUIET_HOURS_START);
  const [editQuietEnd, setEditQuietEnd] = useState(DEFAULT_QUIET_HOURS_END);
  const [isSaving, setIsSaving] = useState(false);

  /** Fills the form from the building config read by the screen. */
  const loadFrom = useCallback((data: any) => {
    setEditBuildingName(data.name || '');
    setEditBuildingAddress(data.address || '');
    setEditBuildingCity(data.city || DEFAULT_CITY_PRESET.hebrewName);
    setEditBuildingBank(data.bankName || 'מזרחי-טפחות');
    setEditBankBranch(data.bankBranch || '');
    setEditBankAccountNumber(data.bankAccountNumber || '');
    setEditBankAccountName(data.bankAccountName || '');
    setEditQuietStart(data.quietHoursStart || DEFAULT_QUIET_HOURS_START);
    setEditQuietEnd(data.quietHoursEnd || DEFAULT_QUIET_HOURS_END);
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const preset = findCityPreset(editBuildingCity);
      const data = await apiFetch('/api/admin/building/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editBuildingName,
          address: editBuildingAddress,
          city: editBuildingCity,
          cityLat: preset.lat,
          cityLon: preset.lon,
          candleLightingMins: preset.candleLightingMins,
          bankName: editBuildingBank,
          bankBranch: editBankBranch,
          bankAccountNumber: editBankAccountNumber,
          bankAccountName: editBankAccountName,
          quietHoursStart: editQuietStart,
          quietHoursEnd: editQuietEnd,
          adminEmail: currentUser?.email,
          adminUid: currentUser?.uid
        })
      });
      onSaved(data.building);
      setIsOpen(false);
    } catch (err: any) {
      onError(plainHebrewError(err, 'שגיאה בעדכון פרטי בניין'));
    } finally {
      setIsSaving(false);
    }
  };

  return {
    isOpen, setIsOpen, isSaving, save, loadFrom,
    editBuildingName, setEditBuildingName, editBuildingAddress, setEditBuildingAddress,
    editBuildingCity, setEditBuildingCity, editBuildingBank, setEditBuildingBank,
    editBankBranch, setEditBankBranch, editBankAccountNumber, setEditBankAccountNumber,
    editBankAccountName, setEditBankAccountName, editQuietStart, setEditQuietStart,
    editQuietEnd, setEditQuietEnd
  };
}

export type BuildingDetailsForm = ReturnType<typeof useBuildingDetailsForm>;

export const BuildingDetailsModal: React.FC<{ form: BuildingDetailsForm }> = ({ form }) => (
  <Modal
    isOpen={form.isOpen}
    onClose={() => form.setIsOpen(false)}
    title="עריכת פרטי הבניין"
    description="עדכון שם הבניין, כתובת וחשבון בנק"
    maxWidth="md"
  >
    <form onSubmit={form.save} className="space-y-4">
      <Input
        label="שם הבניין / כתובת ראשית"
        value={form.editBuildingName}
        onChange={(e) => form.setEditBuildingName(e.target.value)}
        required
        placeholder="בניין לדוגמה"
      />

      <Input
        label="כתובת מלאה"
        value={form.editBuildingAddress}
        onChange={(e) => form.setEditBuildingAddress(e.target.value)}
        placeholder="רחוב לדוגמה 1"
      />

      <div className="flex flex-col gap-1.5 text-right">
        <label className="text-sm font-semibold text-sand-800">
          עיר (לחישוב זמני הדלקת נרות והבדלה בשבת וחג)
        </label>
        <select
          aria-label="עיר (לחישוב זמני הדלקת נרות והבדלה בשבת וחג)"
          value={form.editBuildingCity}
          onChange={(e) => form.setEditBuildingCity(e.target.value)}
          className="w-full px-3 py-2.5 text-sm rounded-xl border border-sand-300 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
        >
          {ISRAELI_CITY_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.hebrewName}>
              {preset.hebrewName} (הדלקת נרות {preset.candleLightingMins} דק׳ לפני שקיעה)
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Input
          label="תחילת שעות שקט"
          type="time"
          value={form.editQuietStart}
          onChange={(e) => form.setEditQuietStart(e.target.value)}
        />
        <Input
          label="סיום שעות שקט"
          type="time"
          value={form.editQuietEnd}
          onChange={(e) => form.setEditQuietEnd(e.target.value)}
        />
      </div>

      <Input
        label="שם בנק הוועד"
        value={form.editBuildingBank}
        onChange={(e) => form.setEditBuildingBank(e.target.value)}
        placeholder="מזרחי-טפחות"
      />

      <div className="grid grid-cols-2 gap-3">
        <Input
          label="מספר סניף"
          value={form.editBankBranch}
          onChange={(e) => form.setEditBankBranch(e.target.value)}
          inputMode="numeric"
        />
        <Input
          label="מספר חשבון"
          value={form.editBankAccountNumber}
          onChange={(e) => form.setEditBankAccountNumber(e.target.value)}
          inputMode="numeric"
        />
      </div>
      <Input
        label="שם בעל החשבון"
        value={form.editBankAccountName}
        onChange={(e) => form.setEditBankAccountName(e.target.value)}
        placeholder="ועד הבית בניין לדוגמה"
      />
      <p className="text-xs text-sand-500">פרטי החשבון מוצגים לדיירים בפורטל תחת ״איך משלמים״ ובמסמך מצב חובות.</p>

      <div className="pt-3 flex gap-2">
        <Button
          type="submit"
          variant="primary"
          isLoading={form.isSaving}
          className="flex-1"
        >
          שמור פרטי בניין
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => form.setIsOpen(false)}
        >
          ביטול
        </Button>
      </div>
    </form>
  </Modal>
);
