import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { actorOf, type AuthenticatedRequest } from '../lib/authMiddleware';
import { sortAnnouncements } from './owner';
import { apartmentLabel } from '../../src/domain/apartmentLabel';
import { cleanServiceCallPhotoUrl } from '../lib/storageHelpers';
import { serviceCallForOwner } from '../lib/serviceCallView';

/**
 * Shared building routes for members (owner or admin): service calls and announcements.
 * Split out of owner.ts (600-line limit). Owners never receive other residents' identities.
 */
const router = express.Router();


// 4. Service Calls Endpoints (Firestore-backed)
router.get('/service-calls', async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.buildingUser!;
    const snap = await adminDb.collection('service_calls').orderBy('createdAt', 'desc').get();
    const serviceCalls = snap.docs.map((d) => {
      const call: any = { id: d.id, ...d.data() };
      return user.isAdmin ? call : serviceCallForOwner(call, user.email);
    });
    return res.json({ success: true, serviceCalls });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בטעינת קריאות שירות: ' + err.message });
  }
});

router.post('/service-calls', async (req: AuthenticatedRequest, res) => {
  const { description, entrance, location, photoUrl, openedByName, apartmentNumber } = req.body;
  const user = req.buildingUser!;
  const ownerAccountId = user.isAdmin ? String(req.body.ownerAccountId || '') : user.ownerAccountId || '';
  const MAX_TEXT = 2000;
  if (
    typeof description !== 'string' ||
    typeof location !== 'string' ||
    (openedByName !== undefined && openedByName !== null && typeof openedByName !== 'string')
  ) {
    return res.status(400).json({ error: 'יש למלא תיאור ומיקום של התקלה.' });
  }
  if (description.length > MAX_TEXT || location.length > 200 || String(openedByName || '').length > 100) {
    return res.status(400).json({ error: 'הטקסט ארוך מדי. יש לקצר את התיאור ולנסות שוב.' });
  }
  const cleanPhotoUrl = cleanServiceCallPhotoUrl(photoUrl);
  if (cleanPhotoUrl === null) {
    return res.status(400).json({ error: 'התמונה המצורפת אינה תקינה. יש להעלות אותה שוב.' });
  }
  if (!description || description.trim().length < 3) {
    return res.status(400).json({ error: 'תיאור קריאת השירות חייב להכיל לפחות 3 תווים' });
  }
  if (!entrance || !['א', 'ב', 'ג'].includes(entrance)) {
    return res.status(400).json({ error: 'כניסה חייבת להיות א׳, ב׳ או ג׳' });
  }
  if (!location || location.trim().length === 0) {
    return res.status(400).json({ error: 'מיקום התקלה בבניין הינו שדה חובה' });
  }

  const now = new Date().toISOString();
  const callId = `call_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const cleanEmail = user.email;

  // The opener's apartment label as it is today ("א׳-1"); one small read, only when given.
  // An owner may name only one of their own apartments; anything else is dropped.
  let aptLabel: string | null = null;
  let cleanAptNum: number | null = null;
  const aptNum = Number(apartmentNumber);
  if (Number.isInteger(aptNum) && aptNum > 0 && aptNum < 1000) {
    const aptSnap = await adminDb.collection('apartments').doc(`apt-${aptNum}`).get().catch(() => null);
    const aptData = aptSnap?.exists ? (aptSnap.data() as any) : null;
    const aptOwner = aptData?.currentOwnerAccountId || aptData?.ownerAccountId;
    if (aptData && (user.isAdmin || aptOwner === user.ownerAccountId)) {
      aptLabel = apartmentLabel(aptData);
      cleanAptNum = aptNum;
    }
  }

  const newCall = {
    id: callId,
    description: description.trim(),
    entrance,
    location: location.trim(),
    photoUrl: cleanPhotoUrl,
    openedByEmail: cleanEmail,
    openedByName: openedByName ? String(openedByName).trim() : 'דייר בבניין',
    ownerAccountId: ownerAccountId || '',
    apartmentNumber: cleanAptNum,
    ...(aptLabel ? { apartmentLabel: aptLabel } : {}),
    status: 'NEW',
    meTooCount: 1,
    meTooUserIds: [cleanEmail],
    createdAt: now,
    updatedAt: now
  };

  try {
    await adminDb.collection('service_calls').doc(callId).set(cleanFirestoreData(newCall));
    return res.json({ success: true, call: newCall });
  } catch (err: any) {
    console.error('[Server] create service call error:', err);
    return res.status(500).json({ error: 'שגיאה בשמירת קריאת השירות: ' + err.message });
  }
});

// "Me-Too" endpoint (transactional in Firestore)
router.post('/service-calls/:id/me-too', async (req: AuthenticatedRequest, res) => {
  const { id } = req.params;
  const cleanEmail = actorOf(req).email;

  try {
    const callRef = adminDb.collection('service_calls').doc(id);
    const result = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(callRef);
      if (!snap.exists) {
        return null;
      }
      const data = snap.data() || {};
      const meTooUserIds: string[] = Array.isArray(data.meTooUserIds) ? [...data.meTooUserIds] : [];
      const existingIndex = meTooUserIds.indexOf(cleanEmail);
      let meTooCount = Number(data.meTooCount || 0);

      if (existingIndex >= 0) {
        meTooUserIds.splice(existingIndex, 1);
        meTooCount = Math.max(0, meTooCount - 1);
      } else {
        meTooUserIds.push(cleanEmail);
        meTooCount += 1;
      }

      const updatedAt = new Date().toISOString();
      tx.set(callRef, { meTooCount, meTooUserIds, updatedAt }, { merge: true });
      return {
        meTooCount,
        hasJoined: meTooUserIds.includes(cleanEmail)
      };
    });

    if (!result) {
      return res.status(404).json({ error: 'קריאת שירות לא נמצאה' });
    }

    return res.json({ success: true, ...result });
  } catch (err: any) {
    console.error('[Server] me-too error:', err);
    return res.status(500).json({ error: 'שגיאה בעדכון הצטרפות לקריאה: ' + err.message });
  }
});

// 5. Announcements Read Endpoint (Firestore-backed)
router.get('/announcements', async (_req, res) => {
  try {
    const snap = await adminDb.collection('announcements').get();
    const announcements = sortAnnouncements(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    return res.json({ success: true, announcements });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בטעינת הודעות ועד: ' + err.message });
  }
});

export default router;
