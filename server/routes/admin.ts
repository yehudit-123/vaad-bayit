import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { deleteServiceCallPhotoFile, getStorageErrorDetails } from '../lib/storageHelpers';
import { requireAdminUser, AuthenticatedRequest, actorOf } from '../lib/authMiddleware';
import {
  DEFAULT_CITY_PRESET,
  DEFAULT_QUIET_HOURS_END,
  DEFAULT_QUIET_HOURS_START,
  findCityPreset,
  isValidHHmm
} from '../../src/domain/sendRules';
import { bankDetailsFrom, validateBankDetails } from '../../src/domain/bankDetails';
import { HISTORY_START_MONTH } from '../../src/domain/historyStart';
import { buildingIdentityFrom } from '../../src/domain/buildingIdentity';
import { refreshBuildingIdentityCache } from '../lib/buildingIdentity';

const router = express.Router();

// Building config endpoints
router.get('/building/config', async (_req, res) => {
  try {
    let buildingDoc = await adminDb.collection('building').doc('main').get();
    if (!buildingDoc.exists) {
      buildingDoc = await adminDb.collection('buildings').doc('building_main').get();
    }
    const data = buildingDoc.exists ? buildingDoc.data() : null;
    const preset = findCityPreset(data?.city);
    return res.json({
      // Building identity: only from the settings, never a default name (src/domain/buildingIdentity.ts).
      name: buildingIdentityFrom(data).name,
      address: buildingIdentityFrom(data).address,
      city: data?.city || DEFAULT_CITY_PRESET.hebrewName,
      cityLat: typeof data?.cityLat === 'number' ? data.cityLat : preset.lat,
      cityLon: typeof data?.cityLon === 'number' ? data.cityLon : preset.lon,
      candleLightingMins:
        typeof data?.candleLightingMins === 'number'
          ? data.candleLightingMins
          : preset.candleLightingMins,
      entrances: data?.entrances || ['א', 'ב', 'ג'],
      ...bankDetailsFrom(data),
      activeRateAgorot: data?.activeRateAgorot || 14000,
      effectiveRateFrom: data?.effectiveRateFrom || HISTORY_START_MONTH,
      quietHoursStart: isValidHHmm(data?.quietHoursStart)
        ? data?.quietHoursStart
        : DEFAULT_QUIET_HOURS_START,
      quietHoursEnd: isValidHHmm(data?.quietHoursEnd)
        ? data?.quietHoursEnd
        : DEFAULT_QUIET_HOURS_END,
      standingOrderAlertDays: data?.standingOrderAlertDays || 5
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/admin/building/config', async (req, res) => {
  const {
    name,
    address,
    city,
    cityLat,
    cityLon,
    candleLightingMins,
    bankName,
    bankBranch,
    bankAccountNumber,
    bankAccountName,
    quietHoursStart,
    quietHoursEnd
  } = req.body;
  const { email: cleanEmail, uid: adminUid } = actorOf(req);
  const cleanCity = String(city || DEFAULT_CITY_PRESET.hebrewName).trim();
  const preset = findCityPreset(cleanCity);
  const parsedLat = Number(cityLat);
  const parsedLon = Number(cityLon);
  const parsedCandle = Number(candleLightingMins);

  if (quietHoursStart && !isValidHHmm(String(quietHoursStart))) {
    return res.status(400).json({ error: 'שעת תחילת שעות שקט אינה תקינה (נדרש HH:mm)' });
  }
  if (quietHoursEnd && !isValidHHmm(String(quietHoursEnd))) {
    return res.status(400).json({ error: 'שעת סיום שעות שקט אינה תקינה (נדרש HH:mm)' });
  }

  const bank = {
    bankBranch: typeof bankBranch === 'string' ? bankBranch.trim() : '',
    bankAccountNumber: typeof bankAccountNumber === 'string' ? bankAccountNumber.trim() : '',
    bankAccountName: typeof bankAccountName === 'string' ? bankAccountName.trim() : ''
  };
  const bankError = validateBankDetails(bank);
  if (bankError) {
    return res.status(400).json({ error: bankError });
  }

  const now = new Date().toISOString();
  const updateData = cleanFirestoreData({
    name: buildingIdentityFrom({ name }).name,
    address: buildingIdentityFrom({ address }).address,
    city: cleanCity,
    cityLat: Number.isFinite(parsedLat) && parsedLat !== 0 ? parsedLat : preset.lat,
    cityLon: Number.isFinite(parsedLon) && parsedLon !== 0 ? parsedLon : preset.lon,
    candleLightingMins:
      Number.isFinite(parsedCandle) && parsedCandle >= 10 && parsedCandle <= 60
        ? Math.round(parsedCandle)
        : preset.candleLightingMins,
    bankName: bankName || 'מזרחי-טפחות',
    ...bank,
    quietHoursStart: isValidHHmm(quietHoursStart)
      ? String(quietHoursStart).trim()
      : DEFAULT_QUIET_HOURS_START,
    quietHoursEnd: isValidHHmm(quietHoursEnd)
      ? String(quietHoursEnd).trim()
      : DEFAULT_QUIET_HOURS_END,
    updatedAt: now
  });

  try {
    await adminDb.collection('building').doc('main').set(updateData, { merge: true });
    await adminDb.collection('buildings').doc('building_main').set(updateData, { merge: true });
    refreshBuildingIdentityCache(null);

    const auditRef = adminDb.collection('audit_logs').doc();
    await auditRef.set(cleanFirestoreData({
      id: auditRef.id,
      timestamp: now,
      adminEmail: cleanEmail,
      adminUid,
      action: 'UPDATE_BUILDING_CONFIG',
      entityType: 'building',
      entityId: 'main',
      details: `עדכון פרטי בניין: ${updateData.name}, עיר: ${updateData.city}, שעות שקט: ${updateData.quietHoursStart}–${updateData.quietHoursEnd}`
    }));

    return res.json({ success: true, building: updateData });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Admin Data Counts Endpoint (1 read from system_meta/setup_status instead of scanning whole collections!)
router.get('/admin/data-counts', async (_req, res) => {
  try {
    const statusSnap = await adminDb.collection('system_meta').doc('setup_status').get();
    if (statusSnap.exists) {
      const data = statusSnap.data() || {};
      return res.json({
        apartmentsCount: Number(data.apartmentsCount || 0),
        unitsCount: Number(data.unitsCount || 0),
        ownerAccountsCount: Number(data.ownersCount || 0),
        ledgerEntriesCount: Number(data.ledgerEntriesCount || 0)
      });
    }
    const buildingSummarySnap = await adminDb.collection('building_summary').doc('main').get();
    if (buildingSummarySnap.exists) {
      const data = buildingSummarySnap.data() || {};
      return res.json({
        apartmentsCount: Number(data.totalApartments || 0),
        unitsCount: Number(data.totalUnits || 0),
        ownerAccountsCount: Number(data.totalOwners || 0),
        ledgerEntriesCount: 0
      });
    }
  } catch (err: any) {
    console.warn('Note on fetching data counts from Firestore:', err.message);
  }

  return res.json({
    apartmentsCount: 0,
    unitsCount: 0,
    ownerAccountsCount: 0,
    ledgerEntriesCount: 0
  });
});

// Lazy secondary metadata for admin tabs/dialogs (routed through server so reads are counted and isolated in tests)
router.get('/admin/secondary-metadata', requireAdminUser, async (_req: AuthenticatedRequest, res) => {
  try {
    const [ownersSnap, occSnap, ownSnap] = await Promise.all([
      adminDb.collection('owner_accounts').get(),
      adminDb.collection('occupancy_history').get(),
      adminDb.collection('ownership_history').get()
    ]);

    const owners = ownersSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a: any, b: any) => String(a.name || '').localeCompare(String(b.name || ''), 'he'));
    const occupancyRecords = occSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const ownershipRecords = ownSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    return res.json({
      success: true,
      owners,
      occupancyRecords,
      ownershipRecords
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בטעינת נתוני עזר: ' + err.message });
  }
});

// Admin Announcements Publish Endpoint (Firestore-backed)
router.post('/admin/announcements', async (req, res) => {
  const { title, content, priority, pinned, authorName } = req.body;
  const actor = actorOf(req);
  if (!title || title.trim().length === 0) {
    return res.status(400).json({ error: 'כותרת ההודעה הינה שדה חובה' });
  }
  if (!content || content.trim().length === 0) {
    return res.status(400).json({ error: 'תוכן ההודעה הינו שדה חובה' });
  }

  const now = new Date().toISOString();
  const annId = `ann_${Date.now()}`;
  const newAnn = {
    id: annId,
    title: title.trim(),
    content: content.trim(),
    priority: priority === 'URGENT' ? 'URGENT' : 'NORMAL',
    pinned: Boolean(pinned),
    authorName: authorName ? String(authorName).trim() : 'ועד הבית',
    publishedAt: now,
    createdAt: now
  };

  try {
    await adminDb.collection('announcements').doc(annId).set(cleanFirestoreData(newAnn));
    await adminDb.collection('audit_logs').add(cleanFirestoreData({
      timestamp: now,
      adminEmail: actor.email,
      adminUid: actor.uid,
      action: 'PUBLISH_ANNOUNCEMENT',
      entityType: 'announcements',
      entityId: annId,
      details: `פרסום הודעת ועד: "${newAnn.title}" (${newAnn.pinned ? 'נעוצה' : 'רגילה'})`,
      afterValue: newAnn
    }));
    return res.json({ success: true, announcement: newAnn });
  } catch (err: any) {
    console.error('[Server] Firestore announcement error:', err);
    return res.status(500).json({ error: 'שגיאה בשמירת הודעת הוועד: ' + err.message });
  }
});

// Transparency Area Endpoints (Firestore-backed, reading real building_summary/main)
router.get('/building/transparency', async (_req, res) => {
  try {
    const [buildingDocPrimary, buildingDocFallback, summarySnap] = await Promise.all([
      adminDb.collection('buildings').doc('building_main').get(),
      adminDb.collection('building').doc('main').get(),
      adminDb.collection('building_summary').doc('main').get()
    ]);
    const data = buildingDocPrimary.exists
      ? buildingDocPrimary.data()
      : buildingDocFallback.exists
      ? buildingDocFallback.data()
      : null;
    const enabled = data?.transparencyEnabled !== undefined ? Boolean(data.transparencyEnabled) : true;
    const bSum = summarySnap.exists ? (summarySnap.data() as any) : null;

    return res.json({
      success: true,
      enabled,
      summary: {
        incomeThisMonthAgorot: Number(bSum?.currentMonthCollectedAgorot || 0),
        expensesThisMonthAgorot: Number(bSum?.currentMonthExpensesAgorot || 0),
        committeeBalanceAgorot: Number(bSum?.committeeBalanceAgorot || 0),
        totalReserveAgorot: Number(bSum?.committeeBalanceAgorot || 0),
        totalDebtAgorot: Number(bSum?.totalDebtAgorot || 0),
        pendingStandingOrderDebtAgorot: Number(bSum?.pendingStandingOrderDebtAgorot || 0),
        apartmentsWithDebtCount: Number(bSum?.apartmentsWithDebtCount || 0),
        pendingStandingOrderApartmentsCount: Number(bSum?.pendingStandingOrderApartmentsCount || 0),
        recentReceiptsCount: Number(bSum?.currentMonthCounts?.paid || 0)
      }
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בטעינת הגדרות שקיפות: ' + err.message });
  }
});

router.post('/admin/building/transparency', async (req, res) => {
  const { enabled } = req.body;
  const actor = actorOf(req);
  const nextEnabled = Boolean(enabled);
  const now = new Date().toISOString();

  try {
    await Promise.all([
      adminDb.collection('buildings').doc('building_main').set({
        transparencyEnabled: nextEnabled,
        updatedAt: now
      }, { merge: true }),
      adminDb.collection('building').doc('main').set({
        transparencyEnabled: nextEnabled,
        updatedAt: now
      }, { merge: true })
    ]);

    await adminDb.collection('audit_logs').add(cleanFirestoreData({
      timestamp: now,
      adminEmail: actor.email,
      adminUid: actor.uid,
      action: 'SET_TRANSPARENCY',
      entityType: 'building',
      entityId: 'building_main',
      details: `הגדרת אזור שקיפות: ${nextEnabled ? 'מופעל' : 'מושבת'}`,
      afterValue: { transparencyEnabled: nextEnabled }
    }));

    return res.json({ success: true, enabled: nextEnabled });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בעדכון הגדרות שקיפות: ' + err.message });
  }
});

// Admin Content Moderation Endpoints (Firestore & GCS-backed)
router.delete('/admin/service-calls/:id', async (req, res) => {
  const { id } = req.params;
  const { email: adminEmail, uid: adminUid } = actorOf(req);

  try {
    const callRef = adminDb.collection('service_calls').doc(id);
    const callSnap = await callRef.get();
    const deletedCall = callSnap.exists ? callSnap.data() : null;

    if (deletedCall?.photoUrl || deletedCall?.photoStoragePath) {
      try {
        await deleteServiceCallPhotoFile(deletedCall.photoUrl || deletedCall.photoStoragePath);
      } catch (gcsErr: any) {
        const { status, message } = getStorageErrorDetails(gcsErr);
        return res.status(status).json({ error: message });
      }
    }

    await callRef.delete();

    await adminDb.collection('audit_logs').add(cleanFirestoreData({
      timestamp: new Date().toISOString(),
      adminEmail,
      adminUid,
      action: 'DELETE_SERVICE_CALL',
      entityType: 'service_calls',
      entityId: id,
      details: `מחיקת קריאת שירות ע״י מנהל: "${deletedCall?.description || id}" (כניסה ${deletedCall?.entrance || ''})`,
      beforeValue: deletedCall
    }));

    return res.json({ success: true, message: 'קריאת השירות נמחקה בהצלחה' });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה במחיקת קריאת שירות: ' + err.message });
  }
});

router.delete('/admin/service-calls/:id/photo', async (req, res) => {
  const { id } = req.params;
  const { email: adminEmail, uid: adminUid } = actorOf(req);

  try {
    const callRef = adminDb.collection('service_calls').doc(id);
    const callSnap = await callRef.get();
    if (!callSnap.exists) {
      return res.status(404).json({ error: 'קריאת השירות לא נמצאה' });
    }
    const callData = callSnap.data();

    if (callData?.photoUrl || callData?.photoStoragePath) {
      try {
        await deleteServiceCallPhotoFile(callData.photoUrl || callData.photoStoragePath);
      } catch (gcsErr: any) {
        const { status, message } = getStorageErrorDetails(gcsErr);
        return res.status(status).json({ error: message });
      }
    }

    await callRef.update({
      photoUrl: '',
      photoStoragePath: '',
      updatedAt: new Date().toISOString()
    });

    await adminDb.collection('audit_logs').add(cleanFirestoreData({
      timestamp: new Date().toISOString(),
      adminEmail,
      adminUid,
      action: 'DELETE_SERVICE_CALL_PHOTO',
      entityType: 'service_calls',
      entityId: id,
      details: `הסרת תמונה מקריאת שירות ע״י מנהל: ${id}`
    }));

    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה בהסרת התמונה: ' + err.message });
  }
});

router.delete('/admin/announcements/:id', async (req, res) => {
  const { id } = req.params;
  const { email: adminEmail, uid: adminUid } = actorOf(req);

  try {
    const annRef = adminDb.collection('announcements').doc(id);
    const annSnap = await annRef.get();
    const deletedAnn = annSnap.exists ? annSnap.data() : null;

    await annRef.delete();

    await adminDb.collection('audit_logs').add(cleanFirestoreData({
      timestamp: new Date().toISOString(),
      adminEmail,
      adminUid,
      action: 'DELETE_ANNOUNCEMENT',
      entityType: 'announcements',
      entityId: id,
      details: `מחיקת הודעת ועד ע״י מנהל: "${deletedAnn?.title || id}"`,
      beforeValue: deletedAnn
    }));

    return res.json({ success: true, message: 'ההודעה נמחקה בהצלחה' });
  } catch (err: any) {
    return res.status(500).json({ error: 'שגיאה במחיקת הודעה: ' + err.message });
  }
});

// Admin: Check consistency between stored precomputed summaries and full ledger recompute (read-only)
router.get('/admin/summaries/consistency-check', requireAdminUser, async (_req, res) => {
  try {
    const { checkSummaryConsistency } = await import('../lib/summaryConsistency');
    const report = await checkSummaryConsistency();
    return res.json({ success: true, report });
  } catch (err: any) {
    console.error('[Summaries] consistency-check error:', err);
    return res.status(500).json({ error: 'שגיאה בבדיקת עקביות הסיכומים: ' + err.message });
  }
});

// Admin: Rebuild all precomputed summaries from the canonical ledger collection
router.post('/admin/summaries/rebuild', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  try {
    const { rebuildAllSummaries } = await import('../lib/summaryService');
    const now = new Date().toISOString();
    const adminEmail = req.buildingUser?.email || 'admin';
    const adminUid = req.buildingUser?.uid || 'admin';

    const result = await rebuildAllSummaries({ nowIso: now });

    await adminDb.collection('audit_logs').add(
      cleanFirestoreData({
        timestamp: now,
        adminEmail,
        adminUid,
        action: 'REBUILD_SUMMARIES',
        entityType: 'summaries',
        entityId: 'building_summary/main',
        details: `חישוב מחדש של כלל הסיכומים מתוך הכרטסת: ${result.ownerSummaries.length} חשבונות בעלים, יתרת קופה ₪${(result.buildingSummary.committeeBalanceAgorot / 100).toFixed(2)}.`,
        afterValue: {
          ownersCount: result.ownerSummaries.length,
          committeeBalanceAgorot: result.buildingSummary.committeeBalanceAgorot,
          totalDebtAgorot: result.buildingSummary.totalDebtAgorot,
          pendingStandingOrderDebtAgorot: result.buildingSummary.pendingStandingOrderDebtAgorot,
          ledgerEntriesCount: result.setupStatus.ledgerEntriesCount
        }
      })
    );

    return res.json({
      success: true,
      rebuiltAt: now,
      ownersCount: result.ownerSummaries.length,
      committeeBalanceAgorot: result.buildingSummary.committeeBalanceAgorot,
      totalDebtAgorot: result.buildingSummary.totalDebtAgorot,
      pendingStandingOrderDebtAgorot: result.buildingSummary.pendingStandingOrderDebtAgorot,
      ledgerEntriesCount: result.setupStatus.ledgerEntriesCount
    });
  } catch (err: any) {
    console.error('[Summaries] rebuild error:', err);
    return res.status(500).json({ error: 'שגיאה בחישוב מחדש של הסיכומים: ' + err.message });
  }
});

export default router;
