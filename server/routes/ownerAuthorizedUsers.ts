import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { requireBuildingUser, type AuthenticatedRequest } from '../lib/authMiddleware';
import { resolveScopedOwnerAccountId } from './owner';

/**
 * Owner self-service management of the account's authorized users (owners: own account only).
 * Split out of owner.ts (600-line limit).
 */
const router = express.Router();

/**
 * An email may be linked to at most one owner account. Refuses emails that belong to a
 * different account or to an admin entry, so an owner can never take over or remove
 * another owner's authorized users.
 */
async function emailBelongsToAnotherAccount(cleanEmail: string, ownerAccountId: string): Promise<boolean> {
  const snap = await adminDb.collection('authorized_users').doc(cleanEmail).get();
  if (!snap.exists) return false;
  const data = snap.data() || {};
  if (data.role === 'ADMIN') return true;
  return Boolean(data.ownerAccountId) && data.ownerAccountId !== ownerAccountId;
}

export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

const OTHER_ACCOUNT_ERROR = 'כתובת הדוא״ל משויכת לחשבון אחר ואינה ניתנת לשינוי מחשבון זה.';

// 3. Authorized Users Management (Add / Remove)
router.post('/owner/authorized-users/add', requireBuildingUser, async (req: AuthenticatedRequest, res) => {
  const { ownerAccountId: reqOwnerId, email, fullName, relationship } = req.body;
  const ownerAccountId = resolveScopedOwnerAccountId(req, res, String(reqOwnerId || '').trim());
  if (ownerAccountId === null) return;
  if (!ownerAccountId || !email || !fullName) {
    return res.status(400).json({ error: 'שם מלא, כתובת דוא״ל ומזהה חשבון הם שדות חובה' });
  }

  const cleanEmail = String(email).trim().toLowerCase();
  if (!EMAIL_RE.test(cleanEmail) || String(fullName).length > 100 || String(relationship || '').length > 50) {
    return res.status(400).json({ error: 'יש להזין כתובת דוא״ל תקינה ושם מלא קצר.' });
  }
  if (await emailBelongsToAnotherAccount(cleanEmail, ownerAccountId)) {
    return res.status(403).json({ error: OTHER_ACCOUNT_ERROR });
  }
  const cleanName = String(fullName).trim();
  const cleanRel = relationship ? String(relationship).trim() : 'בן משפחה';
  const now = new Date().toISOString();

  try {
    const ownerRef = adminDb.collection('owner_accounts').doc(ownerAccountId);
    const ownerSnap = await ownerRef.get();
    const currentUsers = ownerSnap.exists ? (ownerSnap.data()?.authorizedUsers || []) : [];
    const updatedUsers = currentUsers.some((u: any) => String(u.email || '').toLowerCase() === cleanEmail)
      ? currentUsers
      : [...currentUsers, { email: cleanEmail, fullName: cleanName, relationship: cleanRel }];

    if (updatedUsers !== currentUsers) {
      await ownerRef.set({ authorizedUsers: updatedUsers, updatedAt: now }, { merge: true });
    }

    await adminDb.collection('authorized_users').doc(cleanEmail).set(cleanFirestoreData({
      email: cleanEmail,
      fullName: cleanName,
      role: 'OWNER',
      ownerAccountId,
      updatedAt: now
    }), { merge: true });

    return res.json({ success: true, authorizedUsers: updatedUsers });
  } catch (err: any) {
    console.error('[Server] add authorized user error:', err);
    return res.status(500).json({ error: 'שגיאה בהוספת משתמש מורשה: ' + err.message });
  }
});

router.post('/owner/authorized-users/remove', requireBuildingUser, async (req: AuthenticatedRequest, res) => {
  const { ownerAccountId: reqOwnerId, email } = req.body;
  const ownerAccountId = resolveScopedOwnerAccountId(req, res, String(reqOwnerId || '').trim());
  if (ownerAccountId === null) return;
  if (!ownerAccountId || !email) {
    return res.status(400).json({ error: 'כתובת דוא״ל ומזהה חשבון הם שדות חובה' });
  }

  const cleanEmail = String(email).trim().toLowerCase();
  if (await emailBelongsToAnotherAccount(cleanEmail, ownerAccountId)) {
    return res.status(403).json({ error: OTHER_ACCOUNT_ERROR });
  }
  const now = new Date().toISOString();

  try {
    const ownerRef = adminDb.collection('owner_accounts').doc(ownerAccountId);
    const ownerSnap = await ownerRef.get();
    const currentUsers = ownerSnap.exists ? (ownerSnap.data()?.authorizedUsers || []) : [];
    const updatedUsers = currentUsers.filter((u: any) => String(u.email || '').toLowerCase() !== cleanEmail);
    await ownerRef.set({ authorizedUsers: updatedUsers, updatedAt: now }, { merge: true });
    await adminDb.collection('authorized_users').doc(cleanEmail).delete();

    return res.json({ success: true, authorizedUsers: updatedUsers });
  } catch (err: any) {
    console.error('[Server] remove authorized user error:', err);
    return res.status(500).json({ error: 'שגיאה בהסרת משתמש מורשה: ' + err.message });
  }
});

export default router;
