import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from './firebase';

/**
 * The owner ID number is not part of the system (SPEC A4). These fields may still exist on
 * owner accounts written before it was removed; this finds them and, with `apply`, deletes them.
 * Values are never read out or logged: only the account ids are returned.
 */
export const REMOVED_OWNER_ID_FIELDS = ['idNumberMasked', 'idNumberEncrypted'] as const;

export interface OwnerIdCleanupResult {
  accountsWithIdNumber: string[];
  cleared: number;
}

export async function removeStoredOwnerIdNumbers(apply: boolean): Promise<OwnerIdCleanupResult> {
  // owner_accounts is small (one document per owner, about 20).
  const snap = await adminDb.collection('owner_accounts').get();
  const withId = snap.docs.filter((d) => REMOVED_OWNER_ID_FIELDS.some((f) => d.get(f) !== undefined));
  if (apply) {
    for (let i = 0; i < withId.length; i += 400) {
      const batch = adminDb.batch();
      for (const d of withId.slice(i, i + 400)) {
        batch.update(d.ref, Object.fromEntries(REMOVED_OWNER_ID_FIELDS.map((f) => [f, FieldValue.delete()])));
      }
      await batch.commit();
    }
  }
  return { accountsWithIdNumber: withId.map((d) => d.id), cleared: apply ? withId.length : 0 };
}
