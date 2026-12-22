import React, { useEffect, useState } from 'react';
import type { Apartment, EntranceId } from '../../../types';
import { Modal } from '../../common/Modal';
import { Input } from '../../common/Input';
import { Button } from '../../common/Button';
import { AptLabel } from '../../common/AptLabel';
import { ENTRANCE_ORDER, apartmentLabel, entranceLabel, findNumberingConflict, resolveEntrance, resolveEntranceNumber } from '../../../domain/apartmentLabel';
import { authApiFetch } from '../../../utils/apiClient';
import { plainHebrewError } from '../../../utils/errorMessages';

/**
 * Building screen (מבנה ואכלוס): edit an apartment's entrance, number within the entrance,
 * floor and notes. Numbers are unique within an entrance: checked here and again on the server
 * (POST /api/admin/apartments/:id/details), which also writes the audit log.
 */
export const ApartmentEditModal: React.FC<{
  isOpen: boolean;
  apartment: Apartment | null;
  apartments: Apartment[];
  onClose: () => void;
  onSaved: (apartment: Apartment) => void;
}> = ({ isOpen, apartment, apartments, onClose, onSaved }) => {
  const [editFloor, setEditFloor] = useState<number>(1);
  const [editNotes, setEditNotes] = useState<string>('');
  const [editEntrance, setEditEntrance] = useState<EntranceId>('א');
  const [editEntranceNumber, setEditEntranceNumber] = useState<number>(1);
  const [editError, setEditError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen || !apartment) return;
    setEditFloor(apartment.floor);
    setEditNotes(apartment.notes || '');
    setEditEntrance(resolveEntrance(apartment));
    setEditEntranceNumber(resolveEntranceNumber(apartment));
    setEditError(null);
  }, [isOpen, apartment]);

  const editConflict = apartment
    ? findNumberingConflict(apartments, { id: apartment.id, entrance: editEntrance, entranceNumber: Number(editEntranceNumber) })
    : undefined;

  const handleSaveApartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apartment || editConflict) return;
    setIsSaving(true);
    setEditError(null);
    try {
      const data = await authApiFetch<{ apartment: Apartment }>(
        `/api/admin/apartments/${encodeURIComponent(apartment.id)}/details`,
        {
          method: 'POST',
          body: JSON.stringify({
            entrance: editEntrance,
            entranceNumber: Number(editEntranceNumber),
            floor: Number(editFloor),
            notes: editNotes.trim()
          })
        }
      );
      onSaved(data.apartment);
    } catch (err: any) {
      console.error('Error saving apartment:', err);
      setEditError(plainHebrewError(err, 'שמירת פרטי הדירה נכשלה. נסו שוב.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
          <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={apartment ? `עריכת דירה ${apartmentLabel(apartment)}` : ''}
      maxWidth="sm"
    >
      <form onSubmit={handleSaveApartment} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5 text-right">
            <label htmlFor="apt-edit-entrance" className="text-base font-semibold text-sand-800">כניסה</label>
            <select
              id="apt-edit-entrance"
              value={editEntrance}
              onChange={(e) => setEditEntrance(e.target.value as EntranceId)}
              className="w-full px-3 py-2.5 text-base rounded-xl border border-sand-300 bg-white focus:outline-none focus:ring-4 focus:ring-brand-100 focus:border-brand-600"
            >
              {ENTRANCE_ORDER.map((ent) => (
                <option key={ent} value={ent}>כניסה {entranceLabel(ent)}</option>
              ))}
            </select>
          </div>
          <Input
            label="מספר דירה בכניסה"
            type="number"
            value={editEntranceNumber}
            onChange={(e) => setEditEntranceNumber(Number(e.target.value))}
            required
            min={1}
            max={99}
            data-testid="apt-edit-entrance-number"
          />
        </div>
        <p className="text-sm text-sand-600" data-testid="apt-edit-preview">
          התווית שתוצג: <span className="font-bold text-sand-900"><AptLabel apt={{ entrance: editEntrance, entranceNumber: Number(editEntranceNumber) || 1 }} /></span>
          {apartment?.isSplit ? <> · יחידות <AptLabel apt={{ entrance: editEntrance, entranceNumber: Number(editEntranceNumber) || 1 }} unit="a" />, <AptLabel apt={{ entrance: editEntrance, entranceNumber: Number(editEntranceNumber) || 1 }} unit="b" /></> : null}
        </p>
        {(editConflict || editError) && (
          <p role="alert" className="text-sm font-semibold text-danger-800 bg-danger-50 border border-danger-200 rounded-xl p-3">
            {editConflict
              ? `בכניסה ${entranceLabel(editEntrance)} כבר יש דירה מספר ${editEntranceNumber}. בחרו מספר אחר.`
              : editError}
          </p>
        )}
        <Input
          label="קומה"
          type="number"
          value={editFloor}
          onChange={(e) => setEditFloor(Number(e.target.value))}
          required
          min={0}
          max={20}
        />

        <div className="flex flex-col gap-1.5 text-right">
          <label className="text-base font-semibold text-sand-800">
            הערות מנהל
          </label>
          <textarea
            aria-label="הערות מנהל"
            value={editNotes}
            onChange={(e) => setEditNotes(e.target.value)}
            rows={3}
            className="w-full p-3 text-base rounded-xl border border-sand-300 focus:outline-none focus:ring-4 focus:ring-brand-100 focus:border-brand-600 bg-white"
            placeholder="הערות פנימיות לגבי הדירה..."
          />
        </div>

        <div className="pt-3 flex gap-2">
          <Button
            type="submit"
            variant="primary"
            isLoading={isSaving}
            className="flex-1"
          >
            שמירת שינויים
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
          >
            ביטול
          </Button>
        </div>
      </form>
    </Modal>
  );
};
