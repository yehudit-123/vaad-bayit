import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { requireAdminUser, AuthenticatedRequest } from '../lib/authMiddleware';
import type { Apartment, EntranceId } from '../../src/types/index';
import { apartmentLabel, unitLabel, unitLetterOf, entranceLabel, findNumberingConflict } from '../../src/domain/apartmentLabel';

/**
 * Admin: edit an apartment's display details in the building screen (מבנה ואכלוס):
 * entrance, number within the entrance, floor and notes (SPEC A3, apartment numbering).
 *
 * The internal id and `apartmentNumber` never change, so no ledger or history data moves.
 * Numbers are unique within an entrance (checked in the transaction). The owner's summary is
 * recomputed in the same transaction so every screen shows the new label at once.
 */
const router = express.Router();

const ENTRANCES: EntranceId[] = ['א', 'ב', 'ג'];

export class ApartmentDetailsError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function validateApartmentDetailsInput(body: any): {
  entrance: EntranceId;
  entranceNumber: number;
  floor: number;
  notes: string;
} {
  const entrance = String(body?.entrance || '').trim() as EntranceId;
  if (!ENTRANCES.includes(entrance)) {
    throw new ApartmentDetailsError(400, 'יש לבחור כניסה: א׳, ב׳ או ג׳.');
  }
  const entranceNumber = Number(body?.entranceNumber);
  if (!Number.isInteger(entranceNumber) || entranceNumber < 1 || entranceNumber > 99) {
    throw new ApartmentDetailsError(400, 'מספר הדירה בכניסה צריך להיות מספר שלם בין 1 ל-99.');
  }
  const floor = Number(body?.floor);
  if (!Number.isInteger(floor) || floor < 0 || floor > 20) {
    throw new ApartmentDetailsError(400, 'הקומה צריכה להיות מספר שלם בין 0 ל-20.');
  }
  const notes = String(body?.notes ?? '').trim();
  if (notes.length > 500) {
    throw new ApartmentDetailsError(400, 'ההערות ארוכות מדי (עד 500 תווים).');
  }
  return { entrance, entranceNumber, floor, notes };
}

router.post('/admin/apartments/:id/details', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  const apartmentId = String(req.params.id || '').trim();
  if (!apartmentId) {
    return res.status(400).json({ error: 'לא נבחרה דירה.' });
  }

  let input: ReturnType<typeof validateApartmentDetailsInput>;
  try {
    input = validateApartmentDetailsInput(req.body);
  } catch (err: any) {
    return res.status(err.status || 400).json({ error: err.message });
  }

  const now = new Date().toISOString();
  const adminEmail = req.buildingUser?.email || 'admin';
  const adminUid = req.buildingUser?.uid || 'admin';

  try {
    const { prepareTransactionalOwnerSummaryUpdate, rebuildAllSummaries } = await import('../lib/summaryService');
    let needsFullRebuild = false;

    const updated = await adminDb.runTransaction(async (tx) => {
      const allSnap = await tx.get(adminDb.collection('apartments'));
      const all = allSnap.docs.map((d) => ({ id: d.id, ...d.data() } as Apartment));
      const current = all.find((a) => a.id === apartmentId);
      if (!current) {
        throw new ApartmentDetailsError(404, 'הדירה לא נמצאה. רעננו את המסך ונסו שוב.');
      }

      const conflict = findNumberingConflict(all, {
        id: apartmentId,
        entrance: input.entrance,
        entranceNumber: input.entranceNumber
      });
      if (conflict) {
        throw new ApartmentDetailsError(
          409,
          `בכניסה ${entranceLabel(input.entrance)} כבר יש דירה מספר ${input.entranceNumber}. בחרו מספר אחר.`
        );
      }

      const base: Apartment = {
        ...current,
        entrance: input.entrance,
        entranceNumber: input.entranceNumber,
        floor: input.floor,
        notes: input.notes,
        updatedAt: now
      };
      const next: Apartment = {
        ...base,
        units: Array.isArray(current.units) && current.units.length > 0
          ? current.units.map((u, i) => {
              const letter = unitLetterOf(u, i);
              return { ...u, letter, name: unitLabel(base, { letter }) };
            })
          : current.units
      };

      const ownerAccountId = current.currentOwnerAccountId || current.ownerAccountId;
      const summaryPlan = ownerAccountId
        ? await prepareTransactionalOwnerSummaryUpdate(tx, ownerAccountId, {}, now, { apartments: [next] })
        : null;

      tx.set(adminDb.collection('apartments').doc(apartmentId), cleanFirestoreData(next), { merge: true });
      if (summaryPlan) {
        summaryPlan.writeSummaries();
        needsFullRebuild = summaryPlan.needsFullRebuild;
      }

      const before = {
        label: apartmentLabel(current),
        entrance: current.entrance,
        entranceNumber: current.entranceNumber ?? null,
        floor: current.floor,
        notes: current.notes || ''
      };
      const after = {
        label: apartmentLabel(next),
        entrance: next.entrance,
        entranceNumber: next.entranceNumber,
        floor: next.floor,
        notes: next.notes || ''
      };
      const auditRef = adminDb.collection('audit_logs').doc();
      tx.set(
        auditRef,
        cleanFirestoreData({
          id: auditRef.id,
          timestamp: now,
          adminEmail,
          adminUid,
          action: 'UPDATE_APARTMENT',
          entityType: 'apartments',
          entityId: apartmentId,
          details:
            before.label === after.label
              ? `עודכנו פרטי דירה ${after.label} (קומה ${next.floor})`
              : `מספור דירה עודכן: ${before.label} ← ${after.label} (קומה ${next.floor})`,
          beforeValue: before,
          afterValue: after
        })
      );
      return next;
    });

    if (needsFullRebuild) {
      await rebuildAllSummaries({ nowIso: now }).catch((e) => console.warn('[Admin] apartment details rebuild warning:', e?.message));
    }

    return res.json({ success: true, apartment: updated });
  } catch (err: any) {
    if (err instanceof ApartmentDetailsError) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error('[Admin] apartment details error:', err);
    return res.status(500).json({ error: 'שמירת פרטי הדירה נכשלה. נסו שוב בעוד רגע.' });
  }
});

export default router;
