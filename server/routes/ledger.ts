import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import {
  getApartmentMultiplier,
  calculateBaseMonthlyCharge,
  getEffectiveRate,
  isMonthInOwnership
} from '../../src/domain/allocation';
import { rebuildAllSummaries } from '../lib/summaryService';
import type {
  RateRecord,
  LedgerEntry,
  Apartment,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord
} from '../../src/types/index';
import ledgerPaymentsRouter from './ledgerPayments';
import ledgerStandingOrdersRouter from './ledgerStandingOrders';
import ledgerImportRouter from './ledgerImport';
import ledgerQueriesRouter from './ledgerQueries';
import { actorOf } from '../lib/authMiddleware';
import { requireRecentReauth } from '../lib/adminSession';
import { prepareMonthlyAggregateUpdate } from '../lib/monthlyAggregates';

const router = express.Router();

// Mount specialized ledger sub-routers
router.use('/', ledgerPaymentsRouter);
router.use('/', ledgerStandingOrdersRouter);
router.use('/', ledgerImportRouter);
router.use('/', ledgerQueriesRouter);

// 1. Set Rate with effective-from month (Requires Admin Re-Authentication)
router.post('/ledger/set-rate', async (req, res) => {
  const { effectiveMonth, amountAgorot, reason } = req.body;
  if (!effectiveMonth || !amountAgorot || Number(amountAgorot) <= 0) {
    return res.status(400).json({ error: 'חודש תחולה (YYYY-MM) וסכום תעריף תקין באגורות הם שדות חובה' });
  }

  // Admin role is enforced by the access policy; identity comes from the verified token only.
  const { email: cleanEmail, uid: adminUid } = actorOf(req);

  // Sensitive action: requires a recent TOTP re-authentication, checked on the server.
  if (!(await requireRecentReauth(req, res))) return;

  const rateDocId = `rate-${effectiveMonth}`;
  const now = new Date().toISOString();
  const rateValue = Math.round(Number(amountAgorot));

  try {
    await adminDb.runTransaction(async (transaction) => {
      const rateRef = adminDb.collection('rates').doc(rateDocId);
      const buildingRef = adminDb.collection('buildings').doc('building_main');
      const auditRef = adminDb.collection('audit_logs').doc();

      const buildingSnap = await transaction.get(buildingRef);
      const prevActiveRate = buildingSnap.exists ? buildingSnap.data()?.activeRateAgorot : null;

      transaction.set(rateRef, cleanFirestoreData({
        id: rateDocId,
        effectiveMonth,
        amountAgorot: rateValue,
        reason: reason || 'עדכון תעריף דמי ועד',
        approvedByAdmin: cleanEmail,
        createdAt: now
      }), { merge: true });

      transaction.set(buildingRef, cleanFirestoreData({
        activeRateAgorot: rateValue,
        effectiveRateFrom: effectiveMonth,
        updatedAt: now
      }), { merge: true });

      transaction.set(auditRef, cleanFirestoreData({
        timestamp: now,
        adminEmail: cleanEmail,
        adminUid: actorOf(req).uid,
        action: 'SET_RATE',
        entityType: 'rates',
        entityId: rateDocId,
        details: `עדכון תעריף דמי ועד ל-₪${(rateValue / 100).toFixed(2)} החל מחודש ${effectiveMonth}. סיבה: ${reason || 'ללא'}`,
        beforeValue: prevActiveRate ? { activeRateAgorot: prevActiveRate } : null,
        afterValue: { effectiveMonth, amountAgorot: rateValue, reason }
      }));
    });

    // Snapshot previous coveredUntilMonth per owner so we detect and queue `coverage-shortened` events
    const prevCoveredMap = new Map<string, string | null>();
    try {
      const prevSumsSnap = await adminDb.collection('owner_summaries').get();
      prevSumsSnap.forEach((d) => {
        prevCoveredMap.set(d.id, (d.data()?.coveredUntilMonth as string | null) ?? null);
      });
    } catch {
      // non-fatal
    }

    const rebuildResult = await rebuildAllSummaries({ nowIso: now }).catch((e) => {
      console.warn('[Summary] Post-set-rate rebuild warning:', e?.message);
      return null;
    });

    try {
      const ownersSnap = await adminDb.collection('owner_accounts').get();
      const batch = adminDb.batch();
      ownersSnap.forEach((doc) => {
        const queueRef = adminDb.collection('notification_queue').doc();
        batch.set(queueRef, cleanFirestoreData({
          id: queueRef.id,
          type: 'rate-changed',
          ownerAccountId: doc.id,
          payload: {
            effectiveMonth,
            newRateAgorot: rateValue,
            reason: reason || ''
          },
          status: 'PENDING',
          createdAt: now
        }));
      });

      if (rebuildResult) {
        for (const nextSum of rebuildResult.ownerSummaries) {
          const prevCovered = prevCoveredMap.get(nextSum.ownerAccountId) ?? null;
          const nextCovered = nextSum.coveredUntilMonth ?? null;
          if (prevCovered && (!nextCovered || nextCovered < prevCovered)) {
            const shortRef = adminDb.collection('notification_queue').doc();
            batch.set(shortRef, cleanFirestoreData({
              id: shortRef.id,
              type: 'coverage-shortened',
              ownerAccountId: nextSum.ownerAccountId,
              payload: {
                previousCoveredUntilMonth: prevCovered,
                newCoveredUntilMonth: nextCovered,
                effectiveMonth,
                newRateAgorot: rateValue,
                reason: reason || 'עדכון תעריף קיצר את תקופת הכיסוי מראש'
              },
              status: 'PENDING',
              createdAt: now
            }));
          }
        }
      }
      await batch.commit();
    } catch (nqErr) {
      console.warn('[Server] Error queuing rate-changed / coverage-shortened notifications:', nqErr);
    }

    return res.json({ success: true, effectiveMonth, amountAgorot: rateValue, rateDocId });
  } catch (err: any) {
    console.error('[Server] set-rate error:', err);
    return res.status(500).json({ error: 'שגיאה בעדכון תעריף: ' + err.message });
  }
});

// 2. Monthly Charge Generation - Scheduled job endpoint, strictly idempotent
router.post('/ledger/generate-monthly-charges', async (req, res) => {
  const { month } = req.body;
  const now = new Date();
  const currentMonthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const targetMonth = month || currentMonthStr;

  const cleanEmail = actorOf(req).email;

  try {
    const [ratesSnap, aptsSnap, ownershipSnap, occupancySnap] = await Promise.all([
      adminDb.collection('rates').get(),
      adminDb.collection('apartments').get(),
      adminDb.collection('ownership_history').get(),
      adminDb.collection('occupancy_history').get()
    ]);

    const rates: RateRecord[] = ratesSnap.docs.map((d) => d.data() as RateRecord);
    const apartments: Apartment[] = aptsSnap.docs.map((d) => d.data() as Apartment);
    const ownershipRecords: OwnershipHistoryRecord[] = ownershipSnap.docs.map((d) => d.data() as OwnershipHistoryRecord);
    const occupancyRecords: OccupancyHistoryRecord[] = occupancySnap.docs.map((d) => d.data() as OccupancyHistoryRecord);

    const baseRateAgorot = getEffectiveRate(rates, targetMonth) || 14000;

    let createdCount = 0;
    let skippedExistingCount = 0;
    let skippedOwnershipCount = 0;

    await adminDb.runTransaction(async (transaction) => {
      // Reset per attempt (Firestore may retry the transaction function).
      createdCount = 0;
      skippedExistingCount = 0;
      skippedOwnershipCount = 0;
      const chargeRefs = apartments.map((apt) => adminDb.collection('ledger').doc(`charge-${apt.id}-${targetMonth}`));
      const existingSnaps = await Promise.all(chargeRefs.map((ref) => transaction.get(ref)));
      const newCharges: Array<{ ref: FirebaseFirestore.DocumentReference; entry: LedgerEntry }> = [];

      for (let i = 0; i < apartments.length; i++) {
        const apt = apartments[i];
        const existingSnap = existingSnaps[i];
        const chargeDocRef = chargeRefs[i];

        if (existingSnap.exists) {
          skippedExistingCount++;
          continue;
        }

        const inOwnership = isMonthInOwnership(apt.id, apt.currentOwnerAccountId, targetMonth, ownershipRecords);
        if (!inOwnership) {
          skippedOwnershipCount++;
          continue;
        }

        const multiplier = getApartmentMultiplier(apt, targetMonth, occupancyRecords);
        const chargeAgorot = calculateBaseMonthlyCharge(baseRateAgorot, multiplier);

        const newEntry: LedgerEntry = {
          id: `charge-${apt.id}-${targetMonth}`,
          type: 'MONTHLY_CHARGE',
          apartmentId: apt.id,
          ownerAccountId: apt.currentOwnerAccountId,
          effectiveMonth: targetMonth,
          amountAgorot: chargeAgorot,
          description: `חיוב חודשי ${targetMonth} (מכפיל x${multiplier})`,
          createdAt: new Date().toISOString(),
          createdByAdmin: cleanEmail
        };

        newCharges.push({ ref: chargeDocRef, entry: newEntry });
        createdCount++;
      }

      // Monthly report aggregates in the same transaction (reads before writes).
      const aggregatePlan = await prepareMonthlyAggregateUpdate(
        transaction,
        { ledger: newCharges.map((c) => ({ before: null, after: c.entry })) }
      );
      for (const c of newCharges) transaction.set(c.ref, cleanFirestoreData(c.entry));
      aggregatePlan.write();

      const auditRef = adminDb.collection('audit_logs').doc();
      transaction.set(auditRef, cleanFirestoreData({
        timestamp: new Date().toISOString(),
        adminEmail: cleanEmail,
        adminUid: actorOf(req).uid,
        action: 'GENERATE_MONTHLY_CHARGES',
        entityType: 'ledger',
        entityId: `charges-${targetMonth}`,
        details: `הפקת חיובי ועד לחודש ${targetMonth}: נוצרו ${createdCount} חיובים חדשים, דולגו ${skippedExistingCount} שכבר קיימים, דולגו ${skippedOwnershipCount} מחוץ לבעלות.`,
        afterValue: { targetMonth, createdCount, skippedExistingCount, skippedOwnershipCount, baseRateAgorot }
      }));
    });

    if (createdCount > 0) {
      await rebuildAllSummaries().catch((e) =>
        console.warn('[Summary] Post-generate-monthly-charges rebuild warning:', e?.message)
      );
    }

    return res.json({
      success: true,
      month: targetMonth,
      createdCount,
      skippedExistingCount,
      skippedOwnershipCount,
      baseRateAgorot
    });
  } catch (err: any) {
    console.error('[Server] generate-monthly-charges error:', err);
    return res.status(500).json({ error: 'שגיאה בהפקת חיובי חודש: ' + err.message });
  }
});

// 3. Special Charges (including historical ones)
router.post('/ledger/add-special-charge', async (req, res) => {
  const { name, effectiveMonth, amountAgorotPerApartment, reason, apartmentIds } = req.body;
  if (!name || !effectiveMonth || !amountAgorotPerApartment || Number(amountAgorotPerApartment) <= 0) {
    return res.status(400).json({ error: 'שם חיוב, חודש תחולה וסכום תקין לדירה הם שדות חובה' });
  }

  const cleanEmail = actorOf(req).email;
  const amountVal = Math.round(Number(amountAgorotPerApartment));
  const chargeId = `sc_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const now = new Date().toISOString();

  try {
    const [aptsSnap, ownershipSnap] = await Promise.all([
      adminDb.collection('apartments').get(),
      adminDb.collection('ownership_history').get()
    ]);

    const allApts: Apartment[] = aptsSnap.docs.map((d) => d.data() as Apartment);
    const targetApts = Array.isArray(apartmentIds) && apartmentIds.length > 0
      ? allApts.filter((a) => apartmentIds.includes(a.id))
      : allApts;

    const ownershipRecords: OwnershipHistoryRecord[] = ownershipSnap.docs.map((d) => d.data() as OwnershipHistoryRecord);

    let createdCount = 0;
    const affectedOwnerIds = new Set<string>();

    await adminDb.runTransaction(async (transaction) => {
      // Build the entries first: all reads (aggregates) must happen before any write.
      createdCount = 0;
      affectedOwnerIds.clear();
      const entries: LedgerEntry[] = [];
      for (const apt of targetApts) {
        const inOwnership = isMonthInOwnership(apt.id, apt.currentOwnerAccountId, effectiveMonth, ownershipRecords);
        if (!inOwnership) continue;
        const ledgerDocId = `sc-${chargeId}-${apt.id}`;
        entries.push({
          id: ledgerDocId,
          type: 'SPECIAL_CHARGE',
          specialChargeId: chargeId,
          apartmentId: apt.id,
          ownerAccountId: apt.currentOwnerAccountId,
          effectiveMonth,
          amountAgorot: amountVal,
          description: `חיוב מיוחד: ${name}`,
          createdAt: now,
          createdByAdmin: cleanEmail
        });
        affectedOwnerIds.add(apt.currentOwnerAccountId);
        createdCount++;
      }

      const aggregatePlan = await prepareMonthlyAggregateUpdate(
        transaction,
        { ledger: entries.map((e) => ({ before: null, after: e })) },
        now
      );

      const specialChargeRef = adminDb.collection('special_charges').doc(chargeId);
      transaction.set(specialChargeRef, cleanFirestoreData({
        id: chargeId,
        name,
        effectiveMonth,
        amountAgorotPerApartment: amountVal,
        reason: reason || 'חיוב מיוחד',
        approvedByAdmin: cleanEmail,
        createdAt: now
      }));
      for (const e of entries) {
        transaction.set(adminDb.collection('ledger').doc(e.id), cleanFirestoreData(e));
      }
      aggregatePlan.write();

      const auditRef = adminDb.collection('audit_logs').doc();
      transaction.set(auditRef, cleanFirestoreData({
        timestamp: now,
        adminEmail: cleanEmail,
        adminUid: actorOf(req).uid,
        action: 'ADD_SPECIAL_CHARGE',
        entityType: 'special_charges',
        entityId: chargeId,
        details: `הוספת חיוב מיוחד "${name}" בסך ₪${(amountVal / 100).toFixed(2)} לדירה לחודש ${effectiveMonth} (${createdCount} דירות).`,
        afterValue: { chargeId, name, effectiveMonth, amountAgorotPerApartment: amountVal, reason, createdCount }
      }));
    });

    const prevCoveredMap = new Map<string, string | null>();
    if (createdCount > 0) {
      try {
        const prevSnaps = await Promise.all(
          Array.from(affectedOwnerIds).map((oid) => adminDb.collection('owner_summaries').doc(oid).get())
        );
        for (const s of prevSnaps) {
          if (s.exists) prevCoveredMap.set(s.id, (s.data()?.coveredUntilMonth as string | null) ?? null);
        }
      } catch {
        // non-fatal
      }
    }

    const rebuildResult = createdCount > 0
      ? await rebuildAllSummaries({ nowIso: now }).catch((e) => {
          console.warn('[Summary] Post-special-charge rebuild warning:', e?.message);
          return null;
        })
      : null;

    try {
      const batch = adminDb.batch();
      affectedOwnerIds.forEach((ownerId) => {
        const queueRef = adminDb.collection('notification_queue').doc();
        batch.set(queueRef, cleanFirestoreData({
          id: queueRef.id,
          type: 'special-charge-added',
          ownerAccountId: ownerId,
          payload: {
            chargeId,
            name,
            effectiveMonth,
            amountAgorot: amountVal,
            reason: reason || ''
          },
          status: 'PENDING',
          createdAt: now
        }));
      });
      if (rebuildResult) {
        for (const nextSum of rebuildResult.ownerSummaries) {
          if (!affectedOwnerIds.has(nextSum.ownerAccountId)) continue;
          const prevCovered = prevCoveredMap.get(nextSum.ownerAccountId) ?? null;
          const nextCovered = nextSum.coveredUntilMonth ?? null;
          if (prevCovered && (!nextCovered || nextCovered < prevCovered)) {
            const shortRef = adminDb.collection('notification_queue').doc();
            batch.set(shortRef, cleanFirestoreData({
              id: shortRef.id,
              type: 'coverage-shortened',
              ownerAccountId: nextSum.ownerAccountId,
              payload: {
                previousCoveredUntilMonth: prevCovered,
                newCoveredUntilMonth: nextCovered,
                chargeId,
                name,
                effectiveMonth,
                amountAgorot: amountVal,
                reason: `חיוב מיוחד "${name}" קיצר את תקופת הכיסוי מראש`
              },
              status: 'PENDING',
              createdAt: now
            }));
          }
        }
      }
      await batch.commit();
    } catch (nqErr) {
      console.warn('[Server] Error queuing special-charge notifications:', nqErr);
    }

    return res.json({ success: true, chargeId, createdCount, affectedOwners: affectedOwnerIds.size });
  } catch (err: any) {
    console.error('[Server] add-special-charge error:', err);
    return res.status(500).json({ error: 'שגיאה בהוספת חיוב מיוחד: ' + err.message });
  }
});

export default router;
