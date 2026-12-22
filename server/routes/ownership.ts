import express from 'express';
import { isPhoneType, parseIsraeliPhone, suggestPhoneType, validatePhoneForType } from '../../src/domain/israeliPhone';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { requireAdminUser, AuthenticatedRequest } from '../lib/authMiddleware';
import {
  computeOwnershipSettlementPreview,
  CreditSettlementAction
} from '../../src/domain/ownershipSettlement';
import { apartmentLabel } from '../../src/domain/apartmentLabel';
import { buildApartmentXRayTimeline } from '../../src/domain/apartmentXRay';
import { rebuildAllSummaries } from '../lib/summaryService';
import type {
  Apartment,
  OwnerAccount,
  RateRecord,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord,
  AuditLogEntry,
  ServiceCall,
  BuildingExpense
} from '../../src/types/index';
import { prepareMonthlyAggregateUpdate } from '../lib/monthlyAggregates';

const router = express.Router();

// ---------------------------------------------------------------------------
// 1. Full Ownership Change & Financial Settlement (Spec A4 & A8)
// ---------------------------------------------------------------------------
router.post('/admin/ownership-change/settle', requireAdminUser, async (req: AuthenticatedRequest, res) => {
  const {
    apartmentId,
    departingOwnerAccountId,
    newOwnerMode,
    newOwnerAccountId,
    newOwnerData,
    transitionDate,
    reason,
    creditAction,
    creditTransferApartmentId,
    refundBankDetails
  } = req.body;

  const cleanAptId = String(apartmentId || '').trim();
  const cleanDate = String(transitionDate || '').trim();
  const cleanReason = String(reason || 'מכירת דירה').trim();
  const adminEmail = req.buildingUser?.email || 'admin';
  const adminUid = req.buildingUser?.uid || 'admin';

  if (!cleanAptId) {
    return res.status(400).json({ error: 'יש לבחור דירה להעברת בעלות' });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    return res.status(400).json({ error: 'תאריך כניסת הבעלות החדשה אינו תקין (נדרש YYYY-MM-DD)' });
  }
  if (newOwnerMode !== 'NEW' && newOwnerMode !== 'EXISTING') {
    return res.status(400).json({ error: 'מצב בחירת בעלים חדש אינו תקין' });
  }
  if (newOwnerMode === 'NEW') {
    const nm = String(newOwnerData?.name || '').trim();
    const em = String(newOwnerData?.email || '').trim().toLowerCase();
    if (!nm || !em || !em.includes('@')) {
      return res.status(400).json({ error: 'חובה להזין שם מלא ודוא״ל תקין עבור הבעלים החדש' });
    }
    const ph = String(newOwnerData?.phone || '').trim();
    if (newOwnerData?.phoneType !== undefined && !isPhoneType(newOwnerData.phoneType)) {
      return res.status(400).json({ error: 'סוג הטלפון אינו תקין' });
    }
    if (ph) {
      const phoneError = validatePhoneForType(
        ph,
        isPhoneType(newOwnerData?.phoneType) ? newOwnerData.phoneType : suggestPhoneType(ph)
      );
      if (phoneError) return res.status(400).json({ error: phoneError });
    }
  } else if (!newOwnerAccountId) {
    return res.status(400).json({ error: 'יש לבחור חשבון בעלים קיים בבניין' });
  }

  try {
    const aptDocSnap = await adminDb.collection('apartments').doc(cleanAptId).get();
    if (!aptDocSnap.exists) {
      return res.status(404).json({ error: 'הדירה המבוקשת לא נמצאה' });
    }
    const apartment = { id: aptDocSnap.id, ...aptDocSnap.data() } as Apartment;
    const effectiveDepartingId = departingOwnerAccountId || apartment.currentOwnerAccountId;

    const [aptsSnap, depOwnerSnap, ratesSnap, occSnap, ownAptSnap, ownDepSnap, depLedgerSnap] = await Promise.all([
      effectiveDepartingId
        ? adminDb.collection('apartments').where('currentOwnerAccountId', '==', effectiveDepartingId).get()
        : Promise.resolve(null),
      effectiveDepartingId
        ? adminDb.collection('owner_accounts').doc(effectiveDepartingId).get()
        : Promise.resolve(null),
      adminDb.collection('rates').get(),
      adminDb.collection('occupancy_history').get(),
      adminDb.collection('ownership_history').where('apartmentId', '==', cleanAptId).get(),
      effectiveDepartingId
        ? adminDb.collection('ownership_history').where('ownerAccountId', '==', effectiveDepartingId).get()
        : Promise.resolve(null),
      effectiveDepartingId
        ? adminDb.collection('ledger').where('ownerAccountId', '==', effectiveDepartingId).get()
        : Promise.resolve(null)
    ]);

    const departingOwner = depOwnerSnap && depOwnerSnap.exists
      ? ({ id: depOwnerSnap.id, ...depOwnerSnap.data() } as OwnerAccount)
      : null;

    if (newOwnerMode === 'EXISTING' && departingOwner && newOwnerAccountId === departingOwner.id) {
      return res.status(400).json({ error: 'הבעלים החדש אינו יכול להיות אותו חשבון של הבעלים היוצא' });
    }

    const aptMap = new Map<string, Apartment>([[apartment.id, apartment]]);
    aptsSnap?.docs.forEach((d) => aptMap.set(d.id, { id: d.id, ...d.data() } as Apartment));
    const allApartments = Array.from(aptMap.values());
    const allRates = ratesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as RateRecord));
    const allOccupancy = occSnap.docs.map((d) => ({ id: d.id, ...d.data() } as OccupancyHistoryRecord));
    const ownMap = new Map<string, OwnershipHistoryRecord>();
    ownAptSnap.docs.forEach((d) => ownMap.set(d.id, { id: d.id, ...d.data() } as OwnershipHistoryRecord));
    ownDepSnap?.docs.forEach((d) => ownMap.set(d.id, { id: d.id, ...d.data() } as OwnershipHistoryRecord));
    const allOwnership = Array.from(ownMap.values());
    const scopedLedger = depLedgerSnap
      ? depLedgerSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LedgerEntry))
      : [];

    const preview = computeOwnershipSettlementPreview({
      apartment,
      departingOwner,
      allApartments,
      rates: allRates,
      ledgerEntries: scopedLedger,
      occupancyRecords: allOccupancy,
      ownershipRecords: allOwnership,
      transitionDate: cleanDate
    });

    const requestedAction: CreditSettlementAction =
      preview.creditAgorot > 0
        ? (creditAction as CreditSettlementAction) || preview.defaultCreditAction
        : 'NONE';

    if (
      requestedAction === 'TRANSFER_TO_REMAINING_APARTMENT' &&
      !preview.isMultiApartmentOwner
    ) {
      return res.status(400).json({
        error: 'לא ניתן להעביר זכות לדירה נוספת כאשר לבעלים היוצא אין דירה נוספת בבניין'
      });
    }

    const targetTransferApt =
      requestedAction === 'TRANSFER_TO_REMAINING_APARTMENT'
        ? preview.remainingApartments.find((a) => a.id === creditTransferApartmentId) ||
          preview.remainingApartments[0]
        : null;

    const now = new Date().toISOString();
    const effectiveMonth = cleanDate.slice(0, 7);

    // Active departing ownership records on this apartment to close
    const activeOwnDocs = allOwnership.filter(
      (r) =>
        r.apartmentId === apartment.id &&
        (!r.endDate || r.endDate === '') &&
        (!departingOwner || r.ownerAccountId === departingOwner.id)
    );

    const createdNewOwnerId =
      newOwnerMode === 'NEW'
        ? `owner_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        : String(newOwnerAccountId);

    let refundEntryId: string | undefined;
    let refundExpenseId: string | undefined;

    await adminDb.runTransaction(async (tx) => {
      const aptRef = adminDb.collection('apartments').doc(apartment.id);
      const depOwnerRef = departingOwner
        ? adminDb.collection('owner_accounts').doc(departingOwner.id)
        : null;
      const newOwnerRef = adminDb.collection('owner_accounts').doc(createdNewOwnerId);

      // Reads before writes inside transaction
      const [depOwnerSnap, existingNewOwnerSnap] = await Promise.all([
        depOwnerRef ? tx.get(depOwnerRef) : Promise.resolve(null),
        newOwnerMode === 'EXISTING' ? tx.get(newOwnerRef) : Promise.resolve(null)
      ]);

      if (newOwnerMode === 'EXISTING' && !existingNewOwnerSnap?.exists) {
        throw new Error('חשבון הבעלים הקיים שנבחר לא נמצא');
      }

      // Monthly report aggregates for the credit refund (if any), same transaction; reads before writes.
      const willRefund =
        Boolean(departingOwner && depOwnerRef && depOwnerSnap?.exists) &&
        preview.creditAgorot > 0 &&
        requestedAction === 'REFUND';
      const aggregatePlan = await prepareMonthlyAggregateUpdate(
        tx,
        {
          ledger: willRefund
            ? [{
                before: null,
                after: {
                  id: 'pending-refund',
                  type: 'REFUND',
                  apartmentId: apartment.id,
                  ownerAccountId: departingOwner!.id,
                  effectiveMonth,
                  date: cleanDate,
                  amountAgorot: -preview.creditAgorot,
                  createdAt: now
                } as LedgerEntry
              }]
            : []
        },
        now
      );
      // (This route always runs rebuildAllSummaries after the commit.)

      // 1. Close departing ownership history records
      for (const rec of activeOwnDocs) {
        tx.set(
          adminDb.collection('ownership_history').doc(rec.id),
          cleanFirestoreData({
            endDate: preview.departingEndDate,
            updatedAt: now
          }),
          { merge: true }
        );
      }

      // 2. Create or update new owner account
      let resolvedNewOwnerName = '';
      if (newOwnerMode === 'NEW') {
        resolvedNewOwnerName = String(newOwnerData.name).trim();
        const cleanEmail = String(newOwnerData.email).trim().toLowerCase();
        const cleanPhone = newOwnerData.phone ? String(newOwnerData.phone).trim() : '';

        const newOwnerDoc: OwnerAccount = {
          id: createdNewOwnerId,
          name: resolvedNewOwnerName,
          apartmentIds: [apartment.id],
          isMultipleApartments: false,
          authorizedUsers: [
            {
              email: cleanEmail,
              fullName: resolvedNewOwnerName,
              relationship: 'בעל דירה'
            }
          ],
          phones: cleanPhone ? [parseIsraeliPhone(cleanPhone)?.display || cleanPhone] : [],
          phoneType: isPhoneType(newOwnerData.phoneType) ? newOwnerData.phoneType : suggestPhoneType(cleanPhone),
          sharedCreditBalanceAgorot: 0,
          createdAt: now,
          updatedAt: now
        };
        tx.set(newOwnerRef, cleanFirestoreData(newOwnerDoc));

        tx.set(
          adminDb.collection('authorized_users').doc(cleanEmail),
          cleanFirestoreData({
            email: cleanEmail,
            fullName: resolvedNewOwnerName,
            phone: cleanPhone || undefined,
            role: 'OWNER',
            ownerAccountId: createdNewOwnerId,
            createdAt: now,
            updatedAt: now
          }),
          { merge: true }
        );
      } else {
        const existingData = existingNewOwnerSnap!.data() as OwnerAccount;
        resolvedNewOwnerName = existingData.name;
        const nextAptIds = Array.from(new Set([...(existingData.apartmentIds || []), apartment.id]));
        tx.set(
          newOwnerRef,
          cleanFirestoreData({
            apartmentIds: nextAptIds,
            isMultipleApartments: nextAptIds.length > 1,
            archived: false,
            updatedAt: now
          }),
          { merge: true }
        );
      }

      // 3. Create new ownership history record starting cleanly on transitionDate
      const newOwnHistId = `own_${apartment.id}_${Date.now()}`;
      const newOwnHist: OwnershipHistoryRecord = {
        id: newOwnHistId,
        apartmentId: apartment.id,
        ownerAccountId: createdNewOwnerId,
        ownerName: resolvedNewOwnerName,
        startDate: cleanDate,
        endDate: null,
        transitionReason: cleanReason,
        createdAdminEmail: adminEmail,
        createdAt: now
      };
      tx.set(
        adminDb.collection('ownership_history').doc(newOwnHistId),
        cleanFirestoreData(newOwnHist)
      );

      // 4. Settle departing owner's account & finances (Spec A4 & A8)
      if (departingOwner && depOwnerRef && depOwnerSnap?.exists) {
        const depData = depOwnerSnap.data() as OwnerAccount;
        const remainingIds = (depData.apartmentIds || []).filter((id) => id !== apartment.id);
        let nextCreditBalance = Number(depData.sharedCreditBalanceAgorot || 0);

        if (preview.creditAgorot > 0 && requestedAction === 'REFUND') {
          refundEntryId = `ref_own_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          refundExpenseId = `exp_${refundEntryId}`;
          nextCreditBalance = nextCreditBalance - preview.creditAgorot;

          const bankInfoSuffix = refundBankDetails ? ` · פרטי העברה: ${String(refundBankDetails).trim()}` : '';
          const refundEntry: LedgerEntry = {
            id: refundEntryId,
            type: 'REFUND',
            apartmentId: apartment.id,
            ownerAccountId: departingOwner.id,
            effectiveMonth,
            date: cleanDate,
            amountAgorot: -preview.creditAgorot,
            paymentMethod: 'BANK_TRANSFER',
            paymentReference: refundBankDetails ? String(refundBankDetails).trim() : undefined,
            description: `החזר יתרת זכות בהעברת בעלות (דירה ${apartmentLabel(apartment)})${bankInfoSuffix}`,
            createdAt: now,
            createdByAdmin: adminEmail
          };
          tx.set(adminDb.collection('ledger').doc(refundEntryId), cleanFirestoreData(refundEntry));
          aggregatePlan.write();

          const expenseDoc: BuildingExpense = {
            id: refundExpenseId,
            month: effectiveMonth,
            date: cleanDate,
            amountAgorot: preview.creditAgorot,
            category: 'החזר לדייר',
            description: `החזר יתרת זכות לבעלים יוצא ${departingOwner.name} (דירה ${apartmentLabel(apartment)})${bankInfoSuffix}`,
            supplierName: departingOwner.name,
            paymentMethod: 'BANK_TRANSFER',
            paymentReference: refundBankDetails ? String(refundBankDetails).trim() : undefined,
            relatedApartmentId: apartment.id,
            relatedOwnerAccountId: departingOwner.id,
            relatedRefundEntryId: refundEntryId,
            createdAt: now,
            updatedAt: now,
            createdByAdmin: adminEmail
          };
          tx.set(adminDb.collection('expenses').doc(refundExpenseId), cleanFirestoreData(expenseDoc));
        }

        // Departing owner stays in DB (archived if 0 remaining apartments) with all past debts intact
        tx.set(
          depOwnerRef,
          cleanFirestoreData({
            apartmentIds: remainingIds,
            isMultipleApartments: remainingIds.length > 1,
            sharedCreditBalanceAgorot: nextCreditBalance,
            archived: remainingIds.length === 0,
            archivedAt: remainingIds.length === 0 ? now : undefined,
            updatedAt: now
          }),
          { merge: true }
        );
      }

      // 5. Update apartment current owner
      tx.set(
        aptRef,
        cleanFirestoreData({
          currentOwnerAccountId: createdNewOwnerId,
          ownerAccountId: createdNewOwnerId,
          updatedAt: now
        }),
        { merge: true }
      );

      // 6. Immutable audit log entry
      const settlementSummary =
        preview.openDebtAgorot > 0
          ? `חוב פתוח בסך ₪${(preview.openDebtAgorot / 100).toFixed(2)} נשאר על שם ${departingOwner?.name || 'הבעלים היוצא'}`
          : preview.creditAgorot > 0 && requestedAction === 'TRANSFER_TO_REMAINING_APARTMENT'
            ? `יתרת זכות בסך ₪${(preview.creditAgorot / 100).toFixed(2)} הועברה לדירה ${targetTransferApt ? apartmentLabel(targetTransferApt) : ''}`
            : preview.creditAgorot > 0 && requestedAction === 'REFUND'
              ? `יתרת זכות בסך ₪${(preview.creditAgorot / 100).toFixed(2)} נרשמה כהחזר בהעברה בנקאית`
              : 'מאזן מאופס';

      const auditRef = adminDb.collection('audit_logs').doc();
      tx.set(
        auditRef,
        cleanFirestoreData({
          id: auditRef.id,
          timestamp: now,
          adminEmail,
          adminUid,
          action: 'OWNERSHIP_CHANGE_SETTLED',
          entityType: 'apartments',
          entityId: apartment.id,
          details: `העברת בעלות בדירה ${apartmentLabel(apartment)}: מ-${departingOwner?.name || 'ללא'} אל ${resolvedNewOwnerName} מתאריך ${cleanDate} (${cleanReason}). הסדרה: ${settlementSummary}`,
          beforeValue: {
            currentOwnerAccountId: departingOwner?.id || null,
            departingOwnerName: departingOwner?.name || null,
            openDebtAgorot: preview.openDebtAgorot,
            creditAgorot: preview.creditAgorot
          },
          afterValue: {
            newOwnerAccountId: createdNewOwnerId,
            newOwnerName: resolvedNewOwnerName,
            transitionDate: cleanDate,
            reason: cleanReason,
            creditAction: requestedAction,
            creditTransferredToApartmentId: targetTransferApt?.id || null,
            refundEntryId: refundEntryId || null,
            refundExpenseId: refundExpenseId || null,
            departingArchived: !preview.isMultiApartmentOwner
          }
        })
      );
    });

    await rebuildAllSummaries({ nowIso: now }).catch((e) =>
      console.warn('[Summary] Post-ownership-change rebuild warning:', e?.message)
    );

    return res.json({
      success: true,
      apartmentId: apartment.id,
      newOwnerAccountId: createdNewOwnerId,
      settlement: {
        openDebtAgorot: preview.openDebtAgorot,
        creditAgorot: preview.creditAgorot,
        creditAction: requestedAction,
        refundEntryId,
        refundExpenseId,
        creditTransferredToApartmentId: targetTransferApt?.id || null
      }
    });
  } catch (err: any) {
    console.error('[Ownership] settle error:', err);
    return res.status(500).json({ error: 'שגיאה בביצוע העברת הבעלות: ' + err.message });
  }
});

// ---------------------------------------------------------------------------
// 2. Apartment X-Ray Timeline (Scoped reads + 50/page pagination, Spec A8)
// ---------------------------------------------------------------------------
router.get('/admin/apartments/:id/x-ray', requireAdminUser, async (req, res) => {
  const apartmentId = String(req.params.id || '').trim();
  if (!apartmentId) {
    return res.status(400).json({ error: 'מזהה דירה חסר' });
  }

  const rawPage = Number(req.query.page || 1);
  const page = Math.max(1, Number.isFinite(rawPage) ? Math.floor(rawPage) : 1);
  const rawPageSize = Number(req.query.pageSize || 50);
  const pageSize = Math.min(Math.max(1, Number.isFinite(rawPageSize) ? Math.floor(rawPageSize) : 50), 50);
  const categoryFilter = String(req.query.category || 'ALL').trim();

  try {
    const aptSnap = await adminDb.collection('apartments').doc(apartmentId).get();
    if (!aptSnap.exists) {
      return res.status(404).json({ error: 'הדירה לא נמצאה' });
    }
    const apartment = { id: aptSnap.id, ...aptSnap.data() } as Apartment;

    // Strictly scoped single-apartment queries (never scans full building ledger!)
    const [aptLedgerSnap, ownSnap, occSnap, auditSnap, callsSnap] = await Promise.all([
      adminDb.collection('ledger').where('apartmentId', '==', apartmentId).get(),
      adminDb.collection('ownership_history').where('apartmentId', '==', apartmentId).get(),
      adminDb.collection('occupancy_history').where('apartmentId', '==', apartmentId).get(),
      adminDb.collection('audit_logs').where('entityId', '==', apartmentId).get(),
      adminDb.collection('service_calls').where('entrance', '==', apartment.entrance).get()
    ]);

    const ownershipRecords = ownSnap.docs.map(
      (d) => ({ id: d.id, ...d.data() } as OwnershipHistoryRecord)
    );
    const occupancyRecords = occSnap.docs.map(
      (d) => ({ id: d.id, ...d.data() } as OccupancyHistoryRecord)
    );
    const auditLogs = auditSnap.docs.map((d) => ({ id: d.id, ...d.data() } as AuditLogEntry));
    const serviceCalls = callsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as ServiceCall));
    const aptLedger = aptLedgerSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LedgerEntry));

    // Fetch ONLY the owner accounts referenced by this apartment (typically 1-2 reads instead of all 21)
    const ownerIds = new Set<string>();
    if (apartment.currentOwnerAccountId) ownerIds.add(apartment.currentOwnerAccountId);
    for (const r of ownershipRecords) {
      if (r.ownerAccountId) ownerIds.add(r.ownerAccountId);
    }
    for (const e of aptLedger) {
      if (e.ownerAccountId) ownerIds.add(e.ownerAccountId);
    }

    const ownersById: Record<string, OwnerAccount> = {};
    if (ownerIds.size > 0) {
      const ownerSnaps = await Promise.all(
        Array.from(ownerIds).map((oid) => adminDb.collection('owner_accounts').doc(oid).get())
      );
      for (const s of ownerSnaps) {
        if (s.exists) {
          ownersById[s.id] = { id: s.id, ...s.data() } as OwnerAccount;
        }
      }
    }

    // 1 single read from authoritative owner_summaries so X-Ray displays the exact same statuses & balances
    let summaryStatus: any = null;
    if (apartment.currentOwnerAccountId) {
      const ownerSumSnap = await adminDb
        .collection('owner_summaries')
        .doc(apartment.currentOwnerAccountId)
        .get();
      if (ownerSumSnap.exists) {
        const s = ownerSumSnap.data() as any;
        const aptMonthStatusesByYear: Record<string, any[]> = {};
        for (const [yr, byApt] of Object.entries<any>(s.monthStatusesByYear || {})) {
          if (Array.isArray(byApt?.[apartmentId])) {
            aptMonthStatusesByYear[yr] = byApt[apartmentId];
          }
        }
        const aptBreakdown = Array.isArray(s.apartmentsBreakdown)
          ? s.apartmentsBreakdown.find((b: any) => b.apartmentId === apartmentId) || null
          : null;
        summaryStatus = {
          ownerAccountId: s.ownerAccountId,
          ownerName: s.ownerName,
          ownerBalanceAgorot: s.totalBalanceAgorot ?? 0,
          ownerDebtAgorot: s.totalDebtAgorot ?? 0,
          ownerCoveredUntilMonth: s.coveredUntilMonth ?? null,
          apartmentDebtAgorot: aptBreakdown?.debtAgorot ?? 0,
          apartmentCoveredUntilMonth: aptBreakdown?.coveredUntilMonth ?? null,
          currentMonthStatus: aptBreakdown?.currentMonthStatus ?? null,
          monthStatusesByYear: aptMonthStatusesByYear,
          updatedAt: s.updatedAt || null
        };
      }
    }

    const result = buildApartmentXRayTimeline({
      apartment,
      ownersById,
      ledgerEntries: aptLedger,
      ownershipRecords,
      occupancyRecords,
      auditLogs,
      serviceCalls
    });

    const filteredTimeline =
      categoryFilter && categoryFilter !== 'ALL'
        ? result.timeline.filter((ev) => ev.type === categoryFilter)
        : result.timeline;

    const totalTimelineEvents = filteredTimeline.length;
    const startIdx = (page - 1) * pageSize;
    const pagedTimeline = filteredTimeline.slice(startIdx, startIdx + pageSize);

    return res.json({
      success: true,
      ...result,
      summaryStatus,
      timeline: pagedTimeline,
      totalTimelineEvents,
      page,
      pageSize,
      hasMore: startIdx + pageSize < totalTimelineEvents
    });
  } catch (err: any) {
    console.error('[X-Ray] error:', err);
    return res.status(500).json({ error: 'שגיאה בטעינת רנטגן דירה: ' + err.message });
  }
});

export default router;
