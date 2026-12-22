import express from 'express';
import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';
import { adminDb, firestoreDbId, ADMIN_EMAILS, cleanFirestoreData } from '../lib/firebase';
import {
  isEncryptionKeyConfigured,
  encryptSecret,
  hashRecoveryCode,
  generateRecoveryCode,
  getAdminSecret,
  saveAdminSecret,
  type AdminSecretRecord
} from '../lib/security';
import { actorOf, getOptionalBuildingUser, type VerifiedIdentity } from '../lib/authMiddleware';
import { HttpError } from '../lib/httpError';
import { EMAIL_RE } from './ownerAuthorizedUsers';
import { verifyAdminTotp, totpFailureMessage } from '../lib/totp';
import {
  issueAdminSession,
  clearAdminSession,
  hasValidAdminSession,
  revokeAdminSessions,
  allowTotpAttempt
} from '../lib/adminSession';
import { LIMITS, clientIp, sendRateLimited } from '../lib/rateLimit';

const router = express.Router();

export const RECOVERY_CODE_COUNT = 8;

/** Sign-in steps (role resolution, admin bootstrap and status): per IP. */
function allowSignIn(req: express.Request, res: express.Response): boolean {
  if (!LIMITS.signInPerIp.allow(res, `ip:${clientIp(req)}`)) return false;
  const uid = (req as any).verifiedIdentity?.uid as string | undefined;
  return !uid || LIMITS.signInPerUser.allow(res, `uid:${uid}`);
}

/** Enrolled = a completed enrollment with a stored secret (never reset automatically). */
function isEnrolledRecord(record: AdminSecretRecord | null): boolean {
  return Boolean(record?.enrolled && record.secretEncrypted);
}

async function auditSecurityEvent(actor: { uid: string; email: string }, action: string, details: string): Promise<void> {
  try {
    await adminDb.collection('audit_logs').add(
      cleanFirestoreData({
        timestamp: new Date().toISOString(),
        adminEmail: actor.email,
        adminUid: actor.uid,
        action,
        entityType: 'admin_secrets',
        entityId: actor.uid,
        details
      })
    );
  } catch (err: any) {
    console.warn('[Auth] audit log note:', err.message);
  }
}

// API health endpoint. Public callers get only { ok: true } (no Firestore access, no config details).
// The signed-in admin with a valid TOTP session additionally gets the Admin SDK read/write diagnostic.
router.get('/health', async (req, res) => {
  const caller = await getOptionalBuildingUser(req);
  const adminWithTotp = Boolean(caller?.isAdmin && (await hasValidAdminSession(req, caller.uid)));
  if (!adminWithTotp) {
    return res.json({ ok: true });
  }

  let adminSdkCanReadWrite = false;
  let adminSdkError: string | null = null;

  try {
    const testDoc = adminDb.collection('test').doc('admin_health_check');
    await testDoc.set({
      ping: true,
      timestamp: new Date().toISOString()
    });
    const snap = await testDoc.get();
    if (snap.exists) {
      adminSdkCanReadWrite = true;
    }
  } catch (err: any) {
    adminSdkCanReadWrite = false;
    adminSdkError = err.message || String(err);
  }

  const adminEmailsSet = Boolean(process.env.ADMIN_EMAILS && process.env.ADMIN_EMAILS.trim().length > 0);
  const encryptionKeySet = isEncryptionKeyConfigured;

  res.json({
    ok: true,
    adminSdkCanReadWrite,
    databaseId: firestoreDbId,
    adminEmailsSet,
    encryptionKeySet,
    // The Admin SDK authenticates with Application Default Credentials:
    // locally the `gcloud auth application-default login` user, on Cloud Run the service's runtime account.
    credentialsSource: 'application-default',
    requiredRole: 'Cloud Datastore User (roles/datastore.user)',
    adminSdkError: adminSdkCanReadWrite ? null : adminSdkError,
    timestamp: new Date().toISOString()
  });
});

// Role resolution endpoint - checks server-configured admin emails
// Answers ONLY for the caller's own verified token (never for an email sent by the browser).
router.post('/auth/resolve-role', (req, res) => {
  if (!allowSignIn(req, res)) return;
  const identity = (req as any).verifiedIdentity as VerifiedIdentity | undefined;
  if (!identity) {
    return res.status(401).json({ error: 'נדרשת הזדהות במערכת' });
  }

  const cleanEmail = identity.email;
  const isAdmin = ADMIN_EMAILS.includes(cleanEmail);

  return res.json({
    email: cleanEmail,
    isAdmin,
    role: isAdmin ? 'ADMIN' : null
  });
});

// Admin bootstrap endpoint - called by the client when an authenticated admin signs in.
// Admin identity (uid, email) comes from the verified token; only ADMIN_EMAILS may bootstrap.
router.post('/auth/bootstrap-admin', async (req, res) => {
  if (!allowSignIn(req, res)) return;
  const { fullName } = req.body;
  const { uid, email: cleanEmail } = actorOf(req);

  if (!ADMIN_EMAILS.includes(cleanEmail)) {
    return res.status(403).json({ error: 'Not an authorized admin email' });
  }

  const totpEnabled = isEnrolledRecord(await getAdminSecret(uid));

  const adminData = cleanFirestoreData({
    id: uid,
    email: cleanEmail,
    fullName: fullName || 'ניהול ועד הבית',
    totpEnabled,
    updatedAt: new Date().toISOString()
  });

  try {
    await adminDb.collection('admins').doc(uid).set(adminData, { merge: true });
  } catch (err: any) {
    console.warn('[Server] adminDb.collection(admins).set() note:', err.message);
  }

  const authUserData = cleanFirestoreData({
    email: cleanEmail,
    role: 'ADMIN',
    fullName: fullName || 'ניהול ועד הבית',
    updatedAt: new Date().toISOString()
  });

  try {
    await adminDb.collection('authorized_users').doc(cleanEmail).set(authUserData, { merge: true });
  } catch (err: any) {
    console.warn('[Server] adminDb.collection(authorized_users).set() note:', err.message);
  }

  return res.json({
    success: true,
    isAdmin: true,
    email: cleanEmail,
    uid,
    totpEnabled,
    // A reload keeps a still-valid TOTP session (signed cookie + current session version):
    // the client skips the code prompt; the server keeps checking every admin request.
    sessionActive: totpEnabled && (await hasValidAdminSession(req, uid))
  });
});

// Admin status endpoint - checks TOTP enrollment status without exposing secrets
router.post('/auth/admin-status', async (req, res) => {
  if (!allowSignIn(req, res)) return;
  const { uid } = actorOf(req);
  return res.json({ isAdmin: true, totpEnabled: isEnrolledRecord(await getAdminSecret(uid)) });
});

/**
 * First TOTP enrollment: a new secret (QR code + manual key) and one-time recovery codes, shown
 * once and stored only as an encrypted secret and keyed hashes. Completed by the first valid code
 * at /api/auth/verify-totp. Refused once enrolled: replacing the factor of an enrolled admin is
 * done only by the local recovery script (scripts/reset-admin-totp.ts), never from the app.
 */
router.post('/auth/enroll-totp', async (req, res) => {
  const { uid, email } = actorOf(req);
  if (!LIMITS.enrollPerUser.allow(res, `uid:${uid}`)) return;
  if (isEnrolledRecord(await getAdminSecret(uid))) {
    return res.status(409).json({
      error: 'אימות דו-שלבי כבר מוגדר עבור מנהל זה. להחלפת המכשיר יש לפנות לאחראי הטכני לאיפוס מסודר.',
      code: 'already_enrolled'
    });
  }

  try {
    const secret = new OTPAuth.Secret({ size: 20 });
    const recoveryCodes: string[] = [];
    for (let i = 0; i < RECOVERY_CODE_COUNT; i++) recoveryCodes.push(generateRecoveryCode());

    const totp = new OTPAuth.TOTP({
      issuer: 'ועד הבית',
      label: email || 'ניהול ועד הבית',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret
    });
    const uri = totp.toString();

    await saveAdminSecret(uid, {
      uid,
      secretEncrypted: encryptSecret(secret.base32),
      recoveryCodeHashes: recoveryCodes.map((c) => hashRecoveryCode(c, uid)),
      enrolled: false,
      updatedAt: new Date().toISOString()
    });

    const qrDataUrl = await QRCode.toDataURL(uri, { errorCorrectionLevel: 'M', margin: 1, width: 240 });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ uri, qrDataUrl, manualKey: secret.base32, recoveryCodes });
  } catch (err: any) {
    console.error('[Server] TOTP enrollment error:', err?.message);
    return res.status(500).json({ error: 'שגיאה ביצירת הגדרות אימות דו-שלבי. נסו שוב.' });
  }
});

// TOTP verification: a 6-digit TOTP code OR a one-time recovery code (after enrollment).
// On success the server issues the admin TOTP session (HttpOnly cookie, see adminSession.ts).
router.post('/auth/verify-totp', async (req, res) => {
  const { token } = req.body || {};
  const actor = actorOf(req);
  const { uid } = actor;
  if (!token || typeof token !== 'string') {
    return res.status(400).json({ valid: false, error: 'יש להזין קוד אימות' });
  }
  if (!allowTotpAttempt(req, res, uid, token)) return;

  try {
    const result = await verifyAdminTotp(uid, token, { allowRecoveryCode: true });
    if (result.notEnrolled) {
      return res.status(404).json({ valid: false, error: 'טרם הוגדר אימות דו-שלבי עבור מנהל זה' });
    }
    if (result.lockedForSeconds) {
      return sendRateLimited(res, totpFailureMessage(result), result.lockedForSeconds);
    }
    if (!result.valid || !result.sessionVersion) {
      return res.json({ valid: false, error: totpFailureMessage(result) });
    }
    await issueAdminSession(req, res, uid, result.sessionVersion);
    if (result.completedEnrollment) {
      await auditSecurityEvent(actor, 'ENROLL_ADMIN_TOTP', 'הגדרת אימות דו-שלבי (TOTP) הושלמה');
    }
    if (result.usedRecoveryCode) {
      await auditSecurityEvent(
        actor,
        'USE_ADMIN_RECOVERY_CODE',
        `כניסה בקוד שחזור חד-פעמי. נותרו ${result.remainingCodesCount} קודים.`
      );
      return res.json({ valid: true, usedRecoveryCode: true, remainingCodesCount: result.remainingCodesCount });
    }
    return res.json({ valid: true });
  } catch (err: any) {
    console.error('[Server] TOTP verification error:', err?.message);
    return res.status(500).json({ valid: false, error: 'שגיאה בשרת בעת אימות הקוד' });
  }
});

// Sign-out: revokes the admin's TOTP sessions on the server and clears the cookie (harmless for owners).
router.post('/auth/logout', async (req, res) => {
  const identity = (req as any).verifiedIdentity as VerifiedIdentity | undefined;
  try {
    if (identity?.uid) await revokeAdminSessions(identity.uid);
  } catch (err: any) {
    console.warn('[Auth] session revocation note:', err?.message);
  }
  clearAdminSession(res);
  return res.json({ success: true });
});

// Admin-only endpoint: add or remove one authorized email of an owner account (owner card).
// The authorized_users entry, the account's list and the audit entry are written in one
// transaction. Only the OWNER role is ever granted here: admins come from ADMIN_EMAILS.
router.post('/admin/manage-authorized-email', async (req, res) => {
  const { action, email, ownerAccountId, fullName } = req.body || {};
  const actor = actorOf(req);
  const cleanEmail = String(email || '').trim().toLowerCase();
  const accountId = String(ownerAccountId || '').trim();
  if (!['ADD', 'REMOVE'].includes(action) || !EMAIL_RE.test(cleanEmail) || !/^[a-zA-Z0-9_\-]{1,128}$/.test(accountId)) {
    return res.status(400).json({ error: 'יש להזין כתובת דוא״ל תקינה ולבחור חשבון בעלים.' });
  }
  const cleanName = String(fullName || '').trim().slice(0, 100);
  const timestamp = new Date().toISOString();

  try {
    await adminDb.runTransaction(async (tx) => {
      const accountRef = adminDb.collection('owner_accounts').doc(accountId);
      const userRef = adminDb.collection('authorized_users').doc(cleanEmail);
      const [accountSnap, userSnap] = await Promise.all([tx.get(accountRef), tx.get(userRef)]);
      if (!accountSnap.exists) throw new HttpError(404, 'חשבון הבעלים לא נמצא. יש לרענן את המסך.');
      const existing = userSnap.exists ? (userSnap.data() as any) : null;
      if (existing?.role === 'ADMIN' || (existing?.ownerAccountId && existing.ownerAccountId !== accountId)) {
        throw new HttpError(409, 'כתובת הדוא״ל משויכת לחשבון אחר ואינה ניתנת לשינוי מחשבון זה.');
      }
      const users: any[] = Array.isArray(accountSnap.data()?.authorizedUsers) ? accountSnap.data()!.authorizedUsers : [];
      const others = users.filter((u) => String(u?.email || '').trim().toLowerCase() !== cleanEmail);
      if (action === 'ADD') {
        const name = cleanName || String(accountSnap.data()?.name || '');
        tx.set(userRef, cleanFirestoreData({ email: cleanEmail, role: 'OWNER', ownerAccountId: accountId, fullName: name, updatedAt: timestamp }), { merge: true });
        tx.set(accountRef, { authorizedUsers: [...others, { email: cleanEmail, fullName: name, relationship: 'בן משפחה' }], updatedAt: timestamp }, { merge: true });
      } else {
        if (existing) tx.delete(userRef);
        tx.set(accountRef, { authorizedUsers: others, updatedAt: timestamp }, { merge: true });
      }
      tx.set(adminDb.collection('audit_logs').doc(), cleanFirestoreData({
        timestamp,
        adminEmail: actor.email,
        adminUid: actor.uid,
        action: action === 'ADD' ? 'ADD_AUTHORIZED_EMAIL' : 'REMOVE_AUTHORIZED_EMAIL',
        entityType: 'authorized_users',
        entityId: cleanEmail,
        details: action === 'ADD'
          ? `הוספת דוא״ל מורשה: ${cleanEmail} לחשבון בעלים: ${accountId}`
          : `הסרת דוא״ל מורשה: ${cleanEmail} מחשבון בעלים: ${accountId}`,
        beforeValue: existing ? { email: cleanEmail, ownerAccountId: existing.ownerAccountId || null } : null,
        afterValue: action === 'ADD' ? { email: cleanEmail, ownerAccountId: accountId, role: 'OWNER' } : null
      }));
    });
    return res.json({ success: true, action, email: cleanEmail });
  } catch (err: any) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error(`[Server] manage-authorized-email (${action}) error:`, err?.message);
    return res.status(500).json({ error: 'שגיאה בעדכון כתובת הדוא״ל המורשית' });
  }
});

export default router;
