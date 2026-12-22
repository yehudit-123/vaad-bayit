import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { requireAdminUser, AuthenticatedRequest } from '../lib/authMiddleware';
import { findContactGaps, planOwnerChannels } from '../../src/domain/notificationChannelPlan';
import { isPhoneType, normalizePhonesForType, PHONE_TYPE_LABELS, resolveOwnerPhoneType } from '../../src/domain/israeliPhone';
import type { OwnerAccount } from '../../src/types';

/**
 * Owner contact details for notifications (SPEC A9):
 * - the admin's list of owners missing an email or a phone number;
 * - one owner's contacts for the owner card;
 * - the admin sets an owner's phone type from the owner card.
 */
const router = express.Router();

/** One building: at most a few dozen owner accounts, read with a hard limit. */
const OWNER_ACCOUNTS_LIMIT = 200;

router.get('/admin/notifications/contact-gaps', requireAdminUser, async (_req: AuthenticatedRequest, res) => {
  try {
    const snap = await adminDb.collection('owner_accounts').limit(OWNER_ACCOUNTS_LIMIT).get();
    const owners = snap.docs.map((d) => ({ ...(d.data() as OwnerAccount), id: d.id }));
    return res.json({ success: true, gaps: findContactGaps(owners) });
  } catch (err: any) {
    console.error('[OwnerContact] contact gaps failed:', err);
    return res.status(500).json({
      error: 'contact_gaps_failed',
      message: 'לא ניתן היה לטעון את רשימת בעלי הדירות שחסרים להם פרטי קשר. נסו שוב בעוד רגע.'
    });
  }
});

/**
 * One owner's notification contacts for the owner card (one document read). The card may be
 * opened from a summary only (owner documents load lazily), so it reads them here.
 */
router.get('/admin/owner-accounts/:ownerAccountId/contact', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  const ownerAccountId = String(req.params.ownerAccountId || '').trim();
  if (!ownerAccountId || !/^[A-Za-z0-9_-]{1,128}$/.test(ownerAccountId)) {
    return res.status(400).json({ error: 'invalid_owner', message: 'חשבון בעל הדירה אינו תקין' });
  }
  try {
    const snap = await adminDb.collection('owner_accounts').doc(ownerAccountId).get();
    if (!snap.exists) {
      return res.status(404).json({ error: 'owner_not_found', message: 'חשבון בעל הדירה לא נמצא' });
    }
    const owner = snap.data() as OwnerAccount;
    const plan = planOwnerChannels(owner);
    return res.json({
      success: true,
      phones: owner.phones || [],
      phoneType: resolveOwnerPhoneType(owner),
      email: plan[0].address,
      phoneSkipReason: plan[1].skipReason || null
    });
  } catch (err: any) {
    console.error('[OwnerContact] contact read failed:', err);
    return res.status(500).json({ error: 'contact_failed', message: 'לא ניתן היה לטעון את פרטי הקשר. נסו שוב בעוד רגע.' });
  }
});

router.post(
  '/admin/owner-accounts/:ownerAccountId/phone-type',
  requireAdminUser,
  async (req: AuthenticatedRequest, res) => {
    const ownerAccountId = String(req.params.ownerAccountId || '').trim();
    const phoneType = req.body?.phoneType;
    if (!ownerAccountId || !/^[A-Za-z0-9_-]{1,128}$/.test(ownerAccountId)) {
      return res.status(400).json({ error: 'invalid_owner', message: 'חשבון בעל הדירה אינו תקין' });
    }
    if (!isPhoneType(phoneType)) {
      return res.status(400).json({ error: 'invalid_phone_type', message: 'יש לבחור סוג טלפון: סמארטפון, או טלפון כשר או קווי' });
    }

    try {
      const ref = adminDb.collection('owner_accounts').doc(ownerAccountId);
      const result = await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return { error: 'not_found' as const };
        const owner = snap.data() as OwnerAccount;
        const normalized = normalizePhonesForType(owner.phones || [], phoneType);
        if (!normalized.ok) return { error: 'invalid_phone' as const, message: normalized.error };
        const now = new Date().toISOString();
        tx.set(ref, { phoneType, phones: normalized.phones, updatedAt: now }, { merge: true });
        tx.set(
          adminDb.collection('audit_logs').doc(),
          cleanFirestoreData({
            timestamp: now,
            adminEmail: req.buildingUser?.email || 'admin',
            adminUid: req.buildingUser?.uid || 'admin',
            action: 'UPDATE_OWNER_PHONE_TYPE',
            entityType: 'owner_accounts',
            entityId: ownerAccountId,
            details: `סוג טלפון של ${owner.name}: ${PHONE_TYPE_LABELS[phoneType]}`,
            beforeValue: { phoneType: owner.phoneType ?? null },
            afterValue: { phoneType }
          })
        );
        return { ok: true as const, phones: normalized.phones };
      });

      if ('error' in result) {
        if (result.error === 'not_found') {
          return res.status(404).json({ error: 'owner_not_found', message: 'חשבון בעל הדירה לא נמצא' });
        }
        return res.status(400).json({ error: 'invalid_phone', message: result.message });
      }
      return res.json({ success: true, phoneType, phones: result.phones });
    } catch (err: any) {
      console.error('[OwnerContact] phone type update failed:', err);
      return res.status(500).json({
        error: 'phone_type_failed',
        message: 'לא ניתן היה לשמור את סוג הטלפון. נסו שוב בעוד רגע.'
      });
    }
  }
);

export default router;
