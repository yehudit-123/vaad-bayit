import express from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { actorOf } from '../lib/authMiddleware';
import { HttpError } from '../lib/httpError';
import { rebuildAllSummaries } from '../lib/summaryService';
import { isPhoneType, normalizePhonesForType } from '../../src/domain/israeliPhone';
import { EMAIL_RE } from './ownerAuthorizedUsers';

/**
 * POST /api/admin/owner-accounts/save (admin + TOTP session; /api/admin/* in the access policy)
 *
 * Creates or edits an owner account from the owners screen: name, phones, phone type, the
 * authorized emails and the apartments linked to the account. The browser never writes these
 * documents itself: apartment links decide who is charged, and authorized_users decides who
 * may sign in. Everything is written in ONE transaction with the audit entry. The account's
 * credit balance is never taken from the browser.
 */
const router = express.Router();

const ACCOUNT_ID_RE = /^[a-zA-Z0-9_\-]{1,128}$/;
const APARTMENT_ID_RE = /^apt-\d{1,4}$/;

interface CleanAuthorizedUser {
  email: string;
  fullName: string;
  relationship: string;
}

function cleanAuthorizedUsers(value: unknown, accountName: string): CleanAuthorizedUser[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 10) {
    throw new HttpError(400, 'אפשר לשמור עד 10 כתובות דוא״ל מורשות לחשבון.');
  }
  const seen = new Set<string>();
  const out: CleanAuthorizedUser[] = [];
  for (const raw of value) {
    const email = String((raw as any)?.email || '').trim().toLowerCase();
    if (!email) continue;
    if (!EMAIL_RE.test(email)) throw new HttpError(400, `כתובת הדוא״ל "${email.slice(0, 80)}" אינה תקינה.`);
    if (seen.has(email)) continue;
    seen.add(email);
    out.push({
      email,
      fullName: String((raw as any)?.fullName || accountName).trim().slice(0, 100),
      relationship: String((raw as any)?.relationship || 'בעל/ת הדירה').trim().slice(0, 50)
    });
  }
  return out;
}

router.post('/admin/owner-accounts/save', async (req, res) => {
  const actor = actorOf(req);
  const now = new Date().toISOString();
  try {
    const body = req.body || {};
    const requestedId = typeof body.ownerAccountId === 'string' ? body.ownerAccountId.trim() : '';
    if (requestedId && !ACCOUNT_ID_RE.test(requestedId)) throw new HttpError(400, 'מזהה החשבון אינו תקין.');
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 100) throw new HttpError(400, 'נא להזין שם בעל חשבון (עד 100 תווים).');
    if (!isPhoneType(body.phoneType)) throw new HttpError(400, 'יש לבחור סוג טלפון: סמארטפון, או טלפון כשר או קווי.');
    const rawPhones = Array.isArray(body.phones) ? body.phones.map((p: unknown) => String(p)) : [];
    if (rawPhones.length > 5) throw new HttpError(400, 'אפשר לשמור עד 5 מספרי טלפון.');
    const phoneCheck = normalizePhonesForType(rawPhones, body.phoneType);
    if (!phoneCheck.ok) throw new HttpError(400, phoneCheck.error);
    const authorizedUsers = cleanAuthorizedUsers(body.authorizedUsers, name);
    if (authorizedUsers.length === 0 && phoneCheck.phones.length === 0) {
      throw new HttpError(400, 'יש להזין לפחות כתובת מייל או מספר טלפון, אחרת בעל הדירה לא יקבל הודעות.');
    }
    const apartmentIds: string[] = Array.isArray(body.apartmentIds)
      ? [...new Set<string>(body.apartmentIds.map((a: unknown) => String(a)))]
      : [];
    if (apartmentIds.length > 25 || apartmentIds.some((a) => !APARTMENT_ID_RE.test(a))) {
      throw new HttpError(400, 'רשימת הדירות אינה תקינה. יש לרענן את המסך ולנסות שוב.');
    }

    const accountId = requestedId || `owner-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const accountRef = adminDb.collection('owner_accounts').doc(accountId);

    const result = await adminDb.runTransaction(async (tx) => {
      // ---- reads ----
      const accountSnap = await tx.get(accountRef);
      if (requestedId && !accountSnap.exists) throw new HttpError(404, 'חשבון הבעלים לא נמצא. יש לרענן את המסך.');
      const before = accountSnap.exists ? (accountSnap.data() as any) : null;
      const prevEmails: string[] = Array.isArray(before?.authorizedUsers)
        ? before.authorizedUsers.map((u: any) => String(u?.email || '').trim().toLowerCase()).filter(Boolean)
        : [];
      const prevApartmentIds: string[] = Array.isArray(before?.apartmentIds) ? before.apartmentIds : [];
      const nextEmails = authorizedUsers.map((u) => u.email);
      const removedEmails = prevEmails.filter((e) => !nextEmails.includes(e));

      const aptSnaps = await Promise.all(apartmentIds.map((id) => tx.get(adminDb.collection('apartments').doc(id))));
      const missing = apartmentIds.filter((_, i) => !aptSnaps[i].exists);
      if (missing.length > 0) throw new HttpError(400, 'אחת הדירות שנבחרו לא נמצאה. יש לרענן את המסך ולנסות שוב.');
      // Who pays for an apartment changes only through the ownership-change wizard (SPEC A3/A8):
      // here an apartment can be linked only when it has no owner yet, and never unlinked.
      const droppedApartmentIds = prevApartmentIds.filter((id) => !apartmentIds.includes(id));
      if (droppedApartmentIds.length > 0) {
        throw new HttpError(409, 'אי אפשר להסיר דירה מחשבון במסך זה. מעבר בעלות נעשה דרך "העברת בעלות" בכרטיס הדירה.');
      }
      apartmentIds.forEach((id, i) => {
        const owner = aptSnaps[i].data()?.currentOwnerAccountId;
        if (owner && owner !== accountId) {
          throw new HttpError(409, 'אחת הדירות שנבחרו שייכת לבעלים אחר. מעבר בעלות נעשה דרך "העברת בעלות" בכרטיס הדירה.');
        }
      });

      const emailSnaps = await Promise.all(
        [...nextEmails, ...removedEmails].map((e) => tx.get(adminDb.collection('authorized_users').doc(e)))
      );
      const emailDoc = new Map([...nextEmails, ...removedEmails].map((e, i) => [e, emailSnaps[i]]));
      for (const email of nextEmails) {
        const data = emailDoc.get(email)?.exists ? (emailDoc.get(email)!.data() as any) : null;
        if (data?.role === 'ADMIN' || (data?.ownerAccountId && data.ownerAccountId !== accountId)) {
          throw new HttpError(409, `כתובת הדוא״ל ${email} כבר משויכת לחשבון אחר. יש להסיר אותה שם קודם.`);
        }
      }

      // ---- writes ----
      const accountData: Record<string, unknown> = {
        id: accountId,
        name,
        apartmentIds,
        isMultipleApartments: apartmentIds.length > 1,
        authorizedUsers,
        phones: phoneCheck.phones,
        phoneType: body.phoneType,
        updatedAt: now,
        // The owner ID number is not kept (SPEC A4): every save also removes a value stored before.
        idNumberMasked: FieldValue.delete(),
        idNumberEncrypted: FieldValue.delete()
      };
      if (!before) {
        accountData.createdAt = now;
        accountData.sharedCreditBalanceAgorot = 0;
      }
      tx.set(accountRef, accountData, { merge: true });

      const linkedApartmentIds = apartmentIds.filter((id, i) => aptSnaps[i].data()?.currentOwnerAccountId !== accountId);
      for (const id of linkedApartmentIds) {
        tx.set(adminDb.collection('apartments').doc(id), { currentOwnerAccountId: accountId, updatedAt: now }, { merge: true });
      }

      for (const u of authorizedUsers) {
        tx.set(
          adminDb.collection('authorized_users').doc(u.email),
          cleanFirestoreData({ email: u.email, role: 'OWNER', ownerAccountId: accountId, fullName: u.fullName, updatedAt: now }),
          { merge: true }
        );
      }
      for (const email of removedEmails) {
        const data = emailDoc.get(email)?.exists ? (emailDoc.get(email)!.data() as any) : null;
        if (data && data.role !== 'ADMIN' && data.ownerAccountId === accountId) {
          tx.delete(adminDb.collection('authorized_users').doc(email));
        }
      }

      tx.set(adminDb.collection('audit_logs').doc(), cleanFirestoreData({
        timestamp: now,
        adminEmail: actor.email,
        adminUid: actor.uid,
        action: before ? 'UPDATE_OWNER_ACCOUNT' : 'CREATE_OWNER_ACCOUNT',
        entityType: 'owner_accounts',
        entityId: accountId,
        details: `${before ? 'עודכן' : 'נוצר'} חשבון בעלים: ${name} (משויך ל-${apartmentIds.length} דירות)`,
        beforeValue: before
          ? { name: before.name, apartmentIds: prevApartmentIds, authorizedEmails: prevEmails, phones: before.phones || [], phoneType: before.phoneType || null }
          : null,
        afterValue: { name, apartmentIds, authorizedEmails: nextEmails, phones: phoneCheck.phones, phoneType: body.phoneType }
      }));

      const apartmentsChanged = linkedApartmentIds.length > 0;
      return { apartmentsChanged };
    });

    // A newly linked apartment is charged to this account from now on: rebuild the summaries
    // (owner and building) so every screen shows it.
    if (result.apartmentsChanged) {
      await rebuildAllSummaries({ nowIso: now }).catch((e) =>
        console.warn('[Summary] Post owner-account save rebuild warning:', e?.message)
      );
    }
    return res.json({ success: true, ownerAccountId: accountId });
  } catch (err: any) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('[OwnerAccounts] save error:', err);
    return res.status(500).json({ error: 'שגיאה בשמירת חשבון הבעלים' });
  }
});

export default router;
