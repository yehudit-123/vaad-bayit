import { getAuth } from 'firebase-admin/auth';
import { adminApp, adminDb, ADMIN_EMAILS, cleanFirestoreData } from './firebase';
import type { AdminSecretRecord } from './security';

/**
 * Recovery for a lost authenticator (SPEC A8): resets ONE admin's TOTP enrollment.
 *
 * Run only from the local script scripts/reset-admin-totp.ts with server credentials; there is no
 * route or button for it in the app. In one batch it deletes admin_secrets/{uid} (secret, recovery
 * code hashes and session version: every session of that admin stops working), marks the admin as
 * not enrolled and writes the audit log. At the next sign-in the admin sees the enrollment screen.
 */
export interface AdminTotpResetResult {
  email: string;
  uid: string;
  wasEnrolled: boolean;
  hadPendingEnrollment: boolean;
  applied: boolean;
  auditLogId?: string;
}

export class AdminTotpResetError extends Error {}

async function isAdminEmail(email: string): Promise<boolean> {
  if (ADMIN_EMAILS.includes(email)) return true;
  const snap = await adminDb.collection('authorized_users').doc(email).get();
  return snap.exists && snap.data()?.role === 'ADMIN';
}

export async function resetAdminTotp(params: {
  email: string;
  operator: string;
  reason: string;
  apply: boolean;
}): Promise<AdminTotpResetResult> {
  const email = String(params.email || '').trim().toLowerCase();
  if (!email || !email.includes('@')) throw new AdminTotpResetError('A valid admin email is required (--email).');
  const reason = String(params.reason || '').trim();
  if (params.apply && reason.length < 3) throw new AdminTotpResetError('A reason is required (--reason "...").');

  if (!(await isAdminEmail(email))) {
    throw new AdminTotpResetError(`${email} is not an admin (not in ADMIN_EMAILS and no ADMIN role in authorized_users).`);
  }

  let uid: string;
  try {
    uid = (await getAuth(adminApp).getUserByEmail(email)).uid;
  } catch {
    throw new AdminTotpResetError(`No Firebase Auth user with the email ${email} (has this admin ever signed in?).`);
  }

  const secretRef = adminDb.collection('admin_secrets').doc(uid);
  const snap = await secretRef.get();
  const record = snap.exists ? (snap.data() as AdminSecretRecord) : null;
  const result: AdminTotpResetResult = {
    email,
    uid,
    wasEnrolled: Boolean(record?.enrolled),
    hadPendingEnrollment: Boolean(record && !record.enrolled),
    applied: false
  };
  if (!params.apply) return result;

  const now = new Date().toISOString();
  const auditRef = adminDb.collection('audit_logs').doc();
  const batch = adminDb.batch();
  batch.delete(secretRef);
  batch.set(adminDb.collection('admins').doc(uid), { totpEnabled: false, updatedAt: now }, { merge: true });
  batch.set(
    auditRef,
    cleanFirestoreData({
      timestamp: now,
      adminEmail: `local-script:${params.operator}`,
      adminUid: 'local-script',
      action: 'RESET_ADMIN_TOTP',
      entityType: 'admin_secrets',
      entityId: uid,
      details: `איפוס אימות דו-שלבי (TOTP) של המנהל ${email} באמצעות סקריפט שחזור מקומי. סיבה: ${reason}`,
      beforeValue: { email, enrolled: result.wasEnrolled, pendingEnrollment: result.hadPendingEnrollment },
      afterValue: { email, enrolled: false }
    })
  );
  await batch.commit();
  return { ...result, applied: true, auditLogId: auditRef.id };
}
