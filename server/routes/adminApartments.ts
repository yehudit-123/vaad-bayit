import express from 'express';
import { requireRecentReauth } from '../lib/adminSession';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { requireAdminUser, AuthenticatedRequest } from '../lib/authMiddleware';
import { prepareMonthlyAggregateUpdate } from '../lib/monthlyAggregates';
import { apartmentLabel, unitLabel } from '../../src/domain/apartmentLabel';
import { HISTORY_START_MONTH } from '../../src/domain/historyStart';
import {
  applyOccupancyChange,
  apartmentMultiplierForMonth,
  occupancyStatusLabel,
  splitUnitsOf,
  suggestTransitionRule
} from '../../src/domain/occupancy';
import type { Apartment, OccupancyHistoryRecord } from '../../src/types';
import { HttpError } from '../lib/httpError';


/**
 * Admin apartment structure changes (split, cancel split, split-unit occupancy), each in a
 * Firestore transaction with summary recomputation and audit log. Split out of admin.ts
 * (600-line limit).
 */
const router = express.Router();

// Admin: Transactional Apartment Split (writes apartment + top-level occupancy_history + recomputes summaries)
router.post('/admin/apartments/:id/split', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  const apartmentId = String(req.params.id || '').trim();
  const { unit1Occupied, unit2Occupied, splitEffectiveMonth, reason } = req.body;

  if (!apartmentId) {
    return res.status(400).json({ error: 'מזהה דירה חסר' });
  }
  if (!splitEffectiveMonth || !/^\d{4}-\d{2}$/.test(String(splitEffectiveMonth))) {
    return res.status(400).json({ error: 'חודש תחילת פיצול (YYYY-MM) הינו שדה חובה' });
  }
  if (!reason || String(reason).trim().length === 0) {
    return res.status(400).json({ error: 'סיבת הפיצול הינה שדה חובה' });
  }

  const now = new Date().toISOString();
  const adminEmail = req.buildingUser?.email || 'admin';
  const adminUid = req.buildingUser?.uid || 'admin';
  const cleanReason = String(reason).trim();
  const cleanMonth = String(splitEffectiveMonth).trim();

  try {
    const {
      prepareTransactionalOwnerSummaryUpdate,
      rebuildAllSummaries
    } = await import('../lib/summaryService');

    await adminDb.runTransaction(async (tx) => {
      const aptRef = adminDb.collection('apartments').doc(apartmentId);
      const aptSnap = await tx.get(aptRef);
      if (!aptSnap.exists) {
        throw new Error('הדירה לא נמצאה');
      }
      const aptData = { id: aptSnap.id, ...aptSnap.data() } as any;
      // Units are always a / b; their names are the shared labels ("ב׳-a3"), SPEC A3.
      const u1Name = unitLabel(aptData, { letter: 'a' });
      const u2Name = unitLabel(aptData, { letter: 'b' });
      const u1Status = unit1Occupied !== false ? 'OCCUPIED' : 'EMPTY';
      const u2Status = unit2Occupied !== false ? 'OCCUPIED' : 'EMPTY';
      // Occupancy lives only in occupancy_history (src/domain/occupancy.ts); the units carry no status.
      const newMultiplier = u1Status === 'OCCUPIED' && u2Status === 'OCCUPIED' ? 2 : 1;

      const updatedApt = {
        ...aptData,
        isSplit: true,
        splitEffectiveMonth: cleanMonth,
        currentMultiplier: newMultiplier,
        units: [
          { id: 'unit-1', letter: 'a', name: u1Name },
          { id: 'unit-2', letter: 'b', name: u2Name }
        ],
        updatedAt: now
      };

      const startDate = `${cleanMonth}-01`;
      const occ1Id = `occ_${apartmentId}_unit-1_${Date.now()}_1`;
      const occ2Id = `occ_${apartmentId}_unit-2_${Date.now()}_2`;
      const occ1 = {
        id: occ1Id,
        apartmentId,
        unitId: 'unit-1',
        unitName: u1Name,
        status: u1Status as 'OCCUPIED' | 'EMPTY',
        effectiveMonth: cleanMonth,
        startDate,
        endDate: null,
        reason: `הגדרת פיצול דירה: ${cleanReason}`,
        createdAdminEmail: adminEmail,
        createdAt: now
      };
      const occ2 = {
        id: occ2Id,
        apartmentId,
        unitId: 'unit-2',
        unitName: u2Name,
        status: u2Status as 'OCCUPIED' | 'EMPTY',
        effectiveMonth: cleanMonth,
        startDate,
        endDate: null,
        reason: `הגדרת פיצול דירה: ${cleanReason}`,
        createdAdminEmail: adminEmail,
        createdAt: now
      };

      const ownerAccountId = aptData.currentOwnerAccountId;
      const summaryPlan = ownerAccountId
        ? await prepareTransactionalOwnerSummaryUpdate(
            tx,
            ownerAccountId,
            {},
            now,
            { apartments: [updatedApt], occupancyRecords: [occ1, occ2] }
          )
        : null;

      tx.set(aptRef, cleanFirestoreData(updatedApt), { merge: true });
      tx.set(adminDb.collection('occupancy_history').doc(occ1Id), cleanFirestoreData(occ1));
      tx.set(adminDb.collection('occupancy_history').doc(occ2Id), cleanFirestoreData(occ2));

      if (summaryPlan) {
        summaryPlan.writeSummaries();
        if (summaryPlan.nextOwnerSummary && ownerAccountId) {
          tx.set(
            adminDb.collection('owner_accounts').doc(ownerAccountId),
            {
              sharedCreditBalanceAgorot: summaryPlan.nextOwnerSummary.totalBalanceAgorot,
              updatedAt: now
            },
            { merge: true }
          );
        }
      }

      const auditRef = adminDb.collection('audit_logs').doc();
      tx.set(
        auditRef,
        cleanFirestoreData({
          id: auditRef.id,
          timestamp: now,
          adminEmail,
          adminUid,
          action: 'SPLIT_APARTMENT',
          entityType: 'apartments',
          entityId: apartmentId,
          details: `פיצול דירה ${apartmentLabel(aptData)} לשתי יחידות (${u1Name}, ${u2Name}) מחודש ${cleanMonth}. מכפיל: ×${newMultiplier}. סיבה: ${cleanReason}`,
          afterValue: { isSplit: true, splitEffectiveMonth: cleanMonth, currentMultiplier: newMultiplier }
        })
      );
    });

    // Refresh building_summary totalUnits & expected monthly totals cleanly
    await rebuildAllSummaries({ nowIso: now }).catch((e) =>
      console.warn('[Split] Post-split rebuild warning:', e?.message)
    );

    return res.json({ success: true });
  } catch (err: any) {
    console.error('[Admin] split apartment error:', err);
    return res.status(500).json({ error: 'שגיאה בפיצול דירה: ' + err.message });
  }
});

// Admin: Transactional Cancel Split
router.post('/admin/apartments/:id/cancel-split', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  const apartmentId = String(req.params.id || '').trim();
  const { reason } = req.body;

  if (!apartmentId) {
    return res.status(400).json({ error: 'מזהה דירה חסר' });
  }
  if (!reason || String(reason).trim().length === 0) {
    return res.status(400).json({ error: 'סיבת ביטול הפיצול הינה שדה חובה' });
  }
  // Sensitive: re-authentication checked on the server (the client opens the TOTP dialog first).
  if (!(await requireRecentReauth(req, res))) return;

  const now = new Date().toISOString();
  const adminEmail = req.buildingUser?.email || 'admin';
  const adminUid = req.buildingUser?.uid || 'admin';
  const cleanReason = String(reason).trim();

  try {
    const {
      prepareTransactionalOwnerSummaryUpdate,
      rebuildAllSummaries
    } = await import('../lib/summaryService');

    await adminDb.runTransaction(async (tx) => {
      const aptRef = adminDb.collection('apartments').doc(apartmentId);
      const aptSnap = await tx.get(aptRef);
      if (!aptSnap.exists) {
        throw new Error('הדירה לא נמצאה');
      }
      const aptData = { id: aptSnap.id, ...aptSnap.data() } as any;
      const updatedApt = {
        ...aptData,
        isSplit: false,
        currentMultiplier: 1,
        updatedAt: now
      };

      const ownerAccountId = aptData.currentOwnerAccountId;
      const summaryPlan = ownerAccountId
        ? await prepareTransactionalOwnerSummaryUpdate(
            tx,
            ownerAccountId,
            {},
            now,
            { apartments: [updatedApt] }
          )
        : null;

      tx.set(
        aptRef,
        cleanFirestoreData({
          isSplit: false,
          currentMultiplier: 1,
          updatedAt: now
        }),
        { merge: true }
      );

      if (summaryPlan) {
        summaryPlan.writeSummaries();
        if (summaryPlan.nextOwnerSummary && ownerAccountId) {
          tx.set(
            adminDb.collection('owner_accounts').doc(ownerAccountId),
            {
              sharedCreditBalanceAgorot: summaryPlan.nextOwnerSummary.totalBalanceAgorot,
              updatedAt: now
            },
            { merge: true }
          );
        }
      }

      const auditRef = adminDb.collection('audit_logs').doc();
      tx.set(
        auditRef,
        cleanFirestoreData({
          id: auditRef.id,
          timestamp: now,
          adminEmail,
          adminUid,
          action: 'CANCEL_SPLIT_APARTMENT',
          entityType: 'apartments',
          entityId: apartmentId,
          details: `ביטול פיצול דירה ${apartmentLabel(aptData)} וחזרה לתעריף ×1. סיבה: ${cleanReason}`,
          beforeValue: { isSplit: aptData.isSplit, currentMultiplier: aptData.currentMultiplier },
          afterValue: { isSplit: false, currentMultiplier: 1 }
        })
      );
    });

    await rebuildAllSummaries({ nowIso: now }).catch((e) =>
      console.warn('[CancelSplit] Post-cancel-split rebuild warning:', e?.message)
    );

    return res.json({ success: true });
  } catch (err: any) {
    console.error('[Admin] cancel-split error:', err);
    return res.status(500).json({ error: 'שגיאה בביטול פיצול דירה: ' + err.message });
  }
});

// Admin: change one unit of a split apartment to OCCUPIED / EMPTY from a month (SPEC A3, A8).
// One transaction: the new occupancy record, later records of the unit marked superseded (kept in
// the history), the owner and building summaries recomputed from the shared occupancy function
// (src/domain/occupancy.ts), a coverage-shortened event when prepaid months shrink, and the audit
// log. Months before the change month are unchanged because their occupancy is unchanged.
router.post('/admin/apartments/:id/occupancy', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  const apartmentId = String(req.params.id || '').trim();
  const { unitId, newStatus, effectiveMonth, changeDate, transitionMonthRule, reason } = req.body || {};

  if (!apartmentId || !unitId) {
    return res.status(400).json({ error: 'מזהה דירה ומזהה יחידה הם שדות חובה' });
  }
  if (newStatus !== 'OCCUPIED' && newStatus !== 'EMPTY') {
    return res.status(400).json({ error: 'יש לבחור מצב: מאוכלסת או ריקה' });
  }
  // The month the change applies from. Older clients send a date; its day suggests the rule.
  const legacyDate = typeof changeDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(changeDate.trim()) ? changeDate.trim() : '';
  const cleanMonth = typeof effectiveMonth === 'string' && effectiveMonth.trim() ? effectiveMonth.trim() : legacyDate.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(cleanMonth)) {
    return res.status(400).json({ error: 'יש לבחור חודש תחילה תקין (YYYY-MM)' });
  }
  if (cleanMonth < HISTORY_START_MONTH) {
    return res.status(400).json({ error: `החודש ${cleanMonth} קודם לתחילת היסטוריית המערכת (${HISTORY_START_MONTH})` });
  }
  const cleanReason = String(reason || '').trim() || `יחידה ${occupancyStatusLabel(newStatus)} מ-${cleanMonth}`;
  const explicitRule: 'HALF' | 'FULL' | null =
    transitionMonthRule === 'HALF' || transitionMonthRule === 'FULL' ? transitionMonthRule : null;

  const now = new Date().toISOString();
  const adminEmail = req.buildingUser?.email || 'admin';
  const adminUid = req.buildingUser?.uid || 'admin';

  try {
    const { prepareTransactionalOwnerSummaryUpdate, rebuildAllSummaries, getCurrentIsraelMonth } = await import('../lib/summaryService');
    const currentMonth = getCurrentIsraelMonth();
    // SPEC A8: a retroactive occupancy change needs a recent TOTP re-authentication (checked here).
    if (cleanMonth < currentMonth && !(await requireRecentReauth(req, res))) return;

    let rule = explicitRule;
    if (!rule && legacyDate) {
      const buildingMainSnap = await adminDb.collection('building').doc('main').get();
      const cutoffDay = Number(buildingMainSnap.data()?.transitionCutoffDay || 15);
      rule = suggestTransitionRule(newStatus, Number(legacyDate.slice(8, 10)) || 1, cutoffDay);
    }

    await adminDb.runTransaction(async (tx) => {
      const aptRef = adminDb.collection('apartments').doc(apartmentId);
      const [aptSnap, aptOccSnap] = await Promise.all([
        tx.get(aptRef),
        tx.get(adminDb.collection('occupancy_history').where('apartmentId', '==', apartmentId))
      ]);
      if (!aptSnap.exists) throw new HttpError(404, 'הדירה לא נמצאה');
      const aptData = { id: aptSnap.id, ...aptSnap.data() } as Apartment;
      if (!aptData.isSplit) throw new HttpError(400, 'הדירה אינה מפוצלת: התפוסה משפיעה רק על דירה מפוצלת');
      if (aptData.splitEffectiveMonth && cleanMonth < aptData.splitEffectiveMonth) {
        throw new HttpError(400, `הדירה מפוצלת רק מ-${aptData.splitEffectiveMonth}; בחרו חודש מאז`);
      }
      const units = splitUnitsOf(aptData);
      const unitIdx = units.findIndex((u) => u.id === unitId);
      if (unitIdx < 0) throw new HttpError(400, 'היחידה המבוקשת לא נמצאה בדירה');
      const unitName = unitLabel(aptData, units[unitIdx], unitIdx);

      const existing = aptOccSnap.docs.map((d) => ({ id: d.id, ...d.data() } as OccupancyHistoryRecord));
      const occId = `occ_${apartmentId}_${unitId}_${cleanMonth}_${Date.now()}`;
      const change = { apartmentId, unitId, newStatus, effectiveMonth: cleanMonth, transitionMonthRule: rule } as const;
      const applied = applyOccupancyChange(existing, change, { id: occId, nowIso: now, unitName, adminEmail, reason: cleanReason });
      const newRecord = { ...applied.newRecord, reason: cleanReason };

      const beforeMultiplier = apartmentMultiplierForMonth(aptData, cleanMonth, existing);
      const afterMultiplier = apartmentMultiplierForMonth(aptData, cleanMonth, applied.records);
      // Cache only (never read by screens): this month's multiplier from the shared function.
      const currentMultiplier = apartmentMultiplierForMonth(aptData, currentMonth, applied.records);
      const updatedApt = { ...aptData, currentMultiplier, updatedAt: now };

      const ownerAccountId = aptData.currentOwnerAccountId;
      const summaryPlan = ownerAccountId
        ? await prepareTransactionalOwnerSummaryUpdate(tx, ownerAccountId, {}, now, {
            apartments: [updatedApt],
            occupancyRecords: [...applied.superseded, newRecord]
          })
        : null;

      tx.set(aptRef, cleanFirestoreData({ currentMultiplier, updatedAt: now }), { merge: true });
      for (const rec of applied.superseded) {
        tx.set(
          adminDb.collection('occupancy_history').doc(rec.id),
          { supersededAt: now, supersededById: occId, updatedAt: now },
          { merge: true }
        );
      }
      tx.set(adminDb.collection('occupancy_history').doc(occId), cleanFirestoreData(newRecord));

      if (summaryPlan) {
        summaryPlan.writeSummaries();
        const next = summaryPlan.nextOwnerSummary;
        if (next && ownerAccountId) {
          tx.set(
            adminDb.collection('owner_accounts').doc(ownerAccountId),
            { sharedCreditBalanceAgorot: next.totalBalanceAgorot, updatedAt: now },
            { merge: true }
          );
          // SPEC A3: an occupancy change while months are prepaid is handled like a rate increase.
          const prevCovered = summaryPlan.prevOwnerSummary?.coveredUntilMonth ?? null;
          const nextCovered = next.coveredUntilMonth ?? null;
          if (prevCovered && (!nextCovered || nextCovered < prevCovered)) {
            const nqRef = adminDb.collection('notification_queue').doc();
            tx.set(nqRef, cleanFirestoreData({
              id: nqRef.id,
              type: 'coverage-shortened',
              ownerAccountId,
              payload: {
                previousCoveredUntilMonth: prevCovered,
                newCoveredUntilMonth: nextCovered,
                effectiveMonth: cleanMonth,
                reason: `שינוי תפוסה ביחידה ${unitName} קיצר את תקופת הכיסוי מראש`
              },
              status: 'PENDING',
              createdAt: now
            }));
          }
        }
      }

      const auditRef = adminDb.collection('audit_logs').doc();
      tx.set(
        auditRef,
        cleanFirestoreData({
          id: auditRef.id,
          timestamp: now,
          adminEmail,
          adminUid,
          action: 'OCCUPANCY_CHANGE',
          entityType: 'apartments',
          entityId: apartmentId,
          details:
            `יחידה ${unitName} ${occupancyStatusLabel(newStatus)} מ-${cleanMonth}` +
            `${rule === 'HALF' ? ' (חודש המעבר בחצי תעריף)' : ''}. ` +
            `מכפיל ב-${cleanMonth}: x${beforeMultiplier} ← x${afterMultiplier}` +
            `${cleanMonth < currentMonth ? ' (שינוי רטרואקטיבי: חושב מחדש מחודש זה)' : ''}. סיבה: ${cleanReason}`,
          beforeValue: { multiplier: beforeMultiplier },
          afterValue: {
            unitId,
            newStatus,
            effectiveMonth: cleanMonth,
            transitionMonthRule: rule,
            multiplier: afterMultiplier,
            occupancyRecordId: occId,
            supersededRecordIds: applied.superseded.map((r) => r.id),
            retroactive: cleanMonth < currentMonth
          }
        })
      );
    });

    // Building totals (expected monthly income) and monthly aggregates, as after split / cancel split.
    await rebuildAllSummaries({ nowIso: now }).catch((e) =>
      console.warn('[Occupancy] Post-occupancy rebuild warning:', e?.message)
    );

    return res.json({ success: true });
  } catch (err: any) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('[Admin] occupancy update error:', err);
    return res.status(500).json({ error: 'שגיאה בעדכון אכלוס יחידה: ' + err.message });
  }
});

export default router;
