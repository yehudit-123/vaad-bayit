import crypto from 'crypto';
import type { Request } from 'express';
import { adminDb, cleanFirestoreData } from './firebase';
import { signVerificationToken } from './verifyTokens';
import {
  formatHebrewDateSafe,
  loadBuildingPdfSettings,
  readOrRegeneratePdfFromStorage,
  renderAndSaveNoDebtPdf,
  renderAndSaveReceiptPdf,
  savePrivatePdfToStorage
} from './verifiedDocsPdf';

// Split for size; every name stays importable from this module.
export {
  formatHebrewDateSafe,
  loadBuildingPdfSettings,
  readOrRegeneratePdfFromStorage,
  renderAndSaveNoDebtPdf,
  renderAndSaveReceiptPdf,
  savePrivatePdfToStorage
};
import { resolveApartmentsForOwner } from '../../src/domain/allocation';
import { cardAmountsOf, paidByPayerAgorot } from '../../src/domain/cardFees';
import {
  computePaymentMonthsBreakdown,
  formatApartmentsSummary,
  formatReceiptNumber,
  paymentMethodToHebrew
} from '../../src/domain/verifiedDocuments';
import type {
  Apartment,
  LedgerEntry,
  NoDebtCertificateRecord,
  OccupancyHistoryRecord,
  OwnerAccount,
  OwnershipHistoryRecord,
  RateRecord,
  ReceiptRecord
} from '../../src/types';

export class VerifiedDocError extends Error {
  status: number;
  details?: Record<string, any>;
  constructor(status: number, message: string, details?: Record<string, any>) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function resolvePublicBaseUrl(req?: Request): string {
  const configured = (process.env.PUBLIC_APP_URL || process.env.APP_URL || '').trim();
  if (configured && /^https?:\/\//i.test(configured) && !configured.includes('MY_APP_URL') && !configured.includes('example.com')) {
    return configured.replace(/\/+$/, '');
  }
  // Production never builds links from request headers (Host / X-Forwarded-Host are chosen by
  // the caller); PUBLIC_APP_URL is required there (server.ts refuses to start without it).
  if (req && process.env.NODE_ENV !== 'production') {
    const protoHeader = req.headers['x-forwarded-proto'];
    const proto = (typeof protoHeader === 'string' ? protoHeader.split(',')[0].trim() : req.protocol) || 'https';
    const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
    const host = typeof hostHeader === 'string' ? hostHeader.split(',')[0].trim() : '';
    if (host) {
      return `${proto}://${host}`.replace(/\/+$/, '');
    }
  }
  return 'http://localhost:3000';
}

function resolvePaymentDateIso(payment: LedgerEntry): string {
  if (payment.date && /^\d{4}-\d{2}-\d{2}/.test(payment.date)) return payment.date.slice(0, 10);
  if (typeof payment.createdAt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(payment.createdAt)) {
    return payment.createdAt.slice(0, 10);
  }
  if (payment.effectiveMonth && /^\d{4}-\d{2}$/.test(payment.effectiveMonth)) {
    return `${payment.effectiveMonth}-01`;
  }
  return new Date().toISOString().slice(0, 10);
}

export async function loadScopedOwnerContext(ownerAccountId: string, fallbackApartmentId?: string) {
  const [ownerSnap, aptsSnap, ratesSnap, ledgerSnap, ownSnap] = await Promise.all([
    adminDb.collection('owner_accounts').doc(ownerAccountId).get(),
    adminDb.collection('apartments').where('currentOwnerAccountId', '==', ownerAccountId).get(),
    adminDb.collection('rates').get(),
    adminDb.collection('ledger').where('ownerAccountId', '==', ownerAccountId).get(),
    adminDb.collection('ownership_history').where('ownerAccountId', '==', ownerAccountId).get()
  ]);

  const owner: OwnerAccount = ownerSnap.exists
    ? ({ id: ownerSnap.id, ...ownerSnap.data() } as OwnerAccount)
    : {
        id: ownerAccountId,
        name: ownerAccountId,
        apartmentIds: fallbackApartmentId ? [fallbackApartmentId] : [],
        isMultipleApartments: false,
        authorizedUsers: [],
        phones: [],
        phoneType: 'smartphone',
        sharedCreditBalanceAgorot: 0
      };

  const aptMap = new Map<string, Apartment>();
  aptsSnap.forEach((d) => aptMap.set(d.id, { id: d.id, ...d.data() } as Apartment));

  const ownershipRecords: OwnershipHistoryRecord[] = [];
  ownSnap.forEach((d) =>
    ownershipRecords.push({ id: d.id, ...d.data() } as OwnershipHistoryRecord)
  );

  // Include any historical apartment referenced on ownershipRecords, ownerAccount.apartmentIds, or fallbackApartmentId
  const extraAptIds = new Set<string>([
    ...ownershipRecords.map((r) => r.apartmentId).filter(Boolean),
    ...(owner.apartmentIds || []),
    ...(fallbackApartmentId ? [fallbackApartmentId] : [])
  ]);
  for (const aid of extraAptIds) {
    if (aid && aid !== 'SHARED' && !aptMap.has(aid)) {
      const aSnap = await adminDb.collection('apartments').doc(aid).get();
      if (aSnap.exists) {
        aptMap.set(aSnap.id, { id: aSnap.id, ...aSnap.data() } as Apartment);
      }
    }
  }

  let ownerApartments = resolveApartmentsForOwner(
    owner,
    Array.from(aptMap.values()),
    ownershipRecords
  );
  if (ownerApartments.length === 0 && fallbackApartmentId && aptMap.has(fallbackApartmentId)) {
    ownerApartments = [aptMap.get(fallbackApartmentId)!];
  }
  const aptIds = ownerApartments.map((a) => a.id);

  // Scoped occupancy_history query ONLY for the owner's apartment(s)
  const occupancyRecords: OccupancyHistoryRecord[] = [];
  if (aptIds.length > 0) {
    for (let i = 0; i < aptIds.length; i += 10) {
      const chunk = aptIds.slice(i, i + 10);
      const occSnap = await adminDb
        .collection('occupancy_history')
        .where('apartmentId', 'in', chunk)
        .get();
      occSnap.forEach((d) =>
        occupancyRecords.push({ id: d.id, ...d.data() } as OccupancyHistoryRecord)
      );
    }
  }

  const rates: RateRecord[] = [];
  ratesSnap.forEach((d) => rates.push({ id: d.id, ...d.data() } as RateRecord));

  const ownerLedger: LedgerEntry[] = [];
  ledgerSnap.forEach((d) => ownerLedger.push({ id: d.id, ...d.data() } as LedgerEntry));

  return { owner, ownerApartments, rates, ownerLedger, occupancyRecords, ownershipRecords };
}

/**
 * Issues a sequential, verified Receipt PDF for a CONFIRMED payment.
 * Strictly idempotent: if a receipt already exists for paymentId, returns it without incrementing the counter.
 */
export async function issueReceiptForPayment(params: {
  paymentId: string;
  baseUrl: string;
  actorEmail: string;
  actorUid: string;
  isOnDemand?: boolean;
}): Promise<{ receipt: ReceiptRecord; alreadyExisted: boolean }> {
  const { paymentId, baseUrl, actorEmail, actorUid, isOnDemand } = params;
  const paymentRef = adminDb.collection('ledger').doc(paymentId);
  const paymentSnap = await paymentRef.get();

  if (!paymentSnap.exists) {
    throw new VerifiedDocError(404, 'רשומת התשלום לא נמצאה בכרטסת.');
  }

  const payment = { id: paymentSnap.id, ...paymentSnap.data() } as LedgerEntry;
  if (payment.type !== 'PAYMENT') {
    throw new VerifiedDocError(400, 'ניתן להפיק קבלה רק עבור רשומת תשלום.');
  }

  const paymentStatus = payment.paymentStatus || payment.status;
  if (paymentStatus !== 'CONFIRMED') {
    throw new VerifiedDocError(
      400,
      paymentStatus === 'CANCELLED'
        ? 'לא ניתן להפיק קבלה חדשה עבור תשלום שבוטל.'
        : 'ניתן להפיק קבלה רק לאחר שהתשלום אושר (CONFIRMED).'
    );
  }

  // Idempotent shortcut #1: linked directly on payment
  if (payment.receiptId) {
    const existingSnap = await adminDb.collection('receipts').doc(payment.receiptId).get();
    if (existingSnap.exists) {
      return {
        receipt: { id: existingSnap.id, ...existingSnap.data() } as ReceiptRecord,
        alreadyExisted: true
      };
    }
  }

  // Idempotent shortcut #2: existing receipt doc by paymentId
  const existingQuery = await adminDb
    .collection('receipts')
    .where('paymentId', '==', paymentId)
    .limit(1)
    .get();
  if (!existingQuery.empty) {
    const existingDoc = existingQuery.docs[0];
    const existingReceipt = { id: existingDoc.id, ...existingDoc.data() } as ReceiptRecord;
    await paymentRef.update(
      cleanFirestoreData({
        receiptId: existingReceipt.id,
        receiptNumber: existingReceipt.receiptNumber,
        receiptStatus: existingReceipt.status
      })
    );
    return { receipt: existingReceipt, alreadyExisted: true };
  }

  // Load scoped owner financial context & compute exact month-by-apartment breakdown
  const ctx = await loadScopedOwnerContext(payment.ownerAccountId, payment.apartmentId);
  const breakdownRows = computePaymentMonthsBreakdown({
    payment,
    owner: ctx.owner,
    ownerApartments: ctx.ownerApartments,
    rates: ctx.rates,
    ownerLedger: ctx.ownerLedger,
    occupancyRecords: ctx.occupancyRecords,
    ownershipRecords: ctx.ownershipRecords
  });

  const now = new Date().toISOString();
  const issueDate = now.slice(0, 10);
  const issueYear = Number(issueDate.slice(0, 4)) || new Date().getFullYear();
  const paymentDate = resolvePaymentDateIso(payment);
  const signed = signVerificationToken();
  const unguessableName = `${crypto.randomUUID()}-${crypto.randomBytes(12).toString('hex')}.pdf`;
  const storagePath = `receipts/${unguessableName}`;
  const ownerEmail = ctx.owner.authorizedUsers?.[0]?.email || undefined;
  const apartmentsSummary = formatApartmentsSummary(ctx.ownerApartments);
  const paymentMethodLabel = paymentMethodToHebrew(payment.paymentMethod);

  // Atomic Firestore transaction: sequential counter with NO duplicates and NO gaps
  const txResult = await adminDb.runTransaction(async (tx) => {
    const freshPaymentSnap = await tx.get(paymentRef);
    const freshPayment = freshPaymentSnap.data() as LedgerEntry | undefined;
    if (freshPayment?.receiptId) {
      return { existingReceiptId: freshPayment.receiptId, created: null as ReceiptRecord | null };
    }

    const counterRef = adminDb.collection('counters').doc('receipts');
    const counterSnap = await tx.get(counterRef);
    const lastNumber = Number(counterSnap.data()?.lastNumber || 0);
    const nextSeq = lastNumber + 1;
    const receiptNumber = formatReceiptNumber(nextSeq, issueYear);
    const receiptRef = adminDb.collection('receipts').doc();

    const ownerSummaryRef = adminDb.collection('owner_summaries').doc(payment.ownerAccountId);
    const ownerSummarySnap = await tx.get(ownerSummaryRef);

    const record: ReceiptRecord = {
      id: receiptRef.id,
      receiptNumber,
      sequenceNumber: nextSeq,
      year: issueYear,
      paymentId: payment.id,
      ownerAccountId: payment.ownerAccountId,
      accountName: ctx.owner.name,
      ownerEmail,
      apartmentIds: ctx.ownerApartments.map((a) => a.id),
      apartmentsSummary,
      // What the payer paid: gross for card payments (dues + card fee), stored with the breakdown.
      amountAgorot: paidByPayerAgorot(payment),
      cardBreakdown: cardAmountsOf(payment) || undefined,
      paymentDate,
      issueDate,
      paymentMethod: payment.paymentMethod,
      paymentMethodLabel,
      paymentReference: payment.paymentReference || payment.reference || undefined,
      breakdownRows,
      status: 'VALID',
      verificationTokenId: signed.tokenId,
      verificationToken: signed.token,
      storagePath,
      fileName: `receipt-${receiptNumber}.pdf`,
      createdBy: actorEmail,
      createdAt: now,
      updatedAt: now
    };

    tx.set(
      counterRef,
      cleanFirestoreData({
        lastNumber: nextSeq,
        lastReceiptNumber: receiptNumber,
        updatedAt: now
      }),
      { merge: true }
    );

    tx.set(receiptRef, cleanFirestoreData(record));

    tx.update(
      paymentRef,
      cleanFirestoreData({
        receiptId: receiptRef.id,
        receiptNumber,
        receiptStatus: 'VALID',
        updatedAt: now
      })
    );

    // Keep precomputed owner_summary recentPayments in sync inside the same transaction
    if (ownerSummarySnap.exists) {
      const sData = ownerSummarySnap.data() as any;
      if (Array.isArray(sData?.recentPayments)) {
        const updatedRecent = sData.recentPayments.map((rp: any) =>
          rp.id === payment.id
            ? { ...rp, receiptId: receiptRef.id, receiptNumber, receiptStatus: 'VALID' }
            : rp
        );
        tx.update(ownerSummaryRef, { recentPayments: updatedRecent, updatedAt: now });
      }
    }

    // Queue notification event for Stage 8 (receipt-issued)
    const notifRef = adminDb.collection('notification_queue').doc();
    tx.set(
      notifRef,
      cleanFirestoreData({
        type: 'receipt-issued',
        ownerAccountId: payment.ownerAccountId,
        apartmentId: payment.apartmentId,
        payload: {
          receiptId: receiptRef.id,
          receiptNumber,
          paymentId: payment.id,
          amountAgorot: record.amountAgorot,
          cardBreakdown: record.cardBreakdown,
          paymentDate,
          isOnDemand: Boolean(isOnDemand)
        },
        status: 'PENDING',
        createdAt: now
      })
    );

    const auditRef = adminDb.collection('audit_logs').doc();
    tx.set(
      auditRef,
      cleanFirestoreData({
        timestamp: now,
        adminEmail: actorEmail,
        adminUid: actorUid,
        action: 'ISSUE_RECEIPT',
        entityType: 'receipts',
        entityId: receiptRef.id,
        details: `הפקת קבלה מס׳ ${receiptNumber} (${isOnDemand ? 'לבקשת משתמש' : 'אוטומטית'}) על סך ₪${(record.amountAgorot / 100).toFixed(2)} עבור ${ctx.owner.name}`,
        afterValue: {
          receiptNumber,
          paymentId: payment.id,
          ownerAccountId: payment.ownerAccountId,
          amountAgorot: record.amountAgorot
        }
      })
    );

    return { existingReceiptId: null, created: record };
  });

  if (txResult.existingReceiptId) {
    const snap = await adminDb.collection('receipts').doc(txResult.existingReceiptId).get();
    if (snap.exists) {
      return {
        receipt: { id: snap.id, ...snap.data() } as ReceiptRecord,
        alreadyExisted: true
      };
    }
  }

  const createdReceipt = txResult.created!;
  // Generate PDF and upload privately to Cloud Storage
  try {
    await renderAndSaveReceiptPdf(createdReceipt, baseUrl);
  } catch (err) {
    console.error('[VerifiedDocs] Failed saving receipt PDF to Cloud Storage (will regenerate on demand):', err);
  }

  return { receipt: createdReceipt, alreadyExisted: false };
}

/**
 * Marks the receipt associated with a cancelled payment as CANCELLED.
 * Keeps the original PDF in Cloud Storage intact; QR verification immediately flips to CANCELLED.
 */
export async function markReceiptCancelledForPayment(params: {
  paymentId: string;
  reason: string;
  cancelledAt: string;
  adminEmail: string;
  adminUid: string;
}): Promise<{ cancelled: boolean; receiptId?: string; receiptNumber?: string }> {
  const { paymentId, reason, cancelledAt, adminEmail, adminUid } = params;
  const paymentRef = adminDb.collection('ledger').doc(paymentId);
  const paymentSnap = await paymentRef.get();
  const paymentData = paymentSnap.exists ? (paymentSnap.data() as LedgerEntry) : null;

  let receiptRef: FirebaseFirestore.DocumentReference | null = null;
  let receiptData: ReceiptRecord | null = null;

  if (paymentData?.receiptId) {
    const rSnap = await adminDb.collection('receipts').doc(paymentData.receiptId).get();
    if (rSnap.exists) {
      receiptRef = rSnap.ref;
      receiptData = { id: rSnap.id, ...rSnap.data() } as ReceiptRecord;
    }
  }

  if (!receiptRef) {
    const qSnap = await adminDb
      .collection('receipts')
      .where('paymentId', '==', paymentId)
      .limit(1)
      .get();
    if (!qSnap.empty) {
      receiptRef = qSnap.docs[0].ref;
      receiptData = { id: qSnap.docs[0].id, ...qSnap.docs[0].data() } as ReceiptRecord;
    }
  }

  if (!receiptRef || !receiptData) {
    return { cancelled: false };
  }

  const now = new Date().toISOString();
  await receiptRef.update(
    cleanFirestoreData({
      status: 'CANCELLED',
      cancelledAt,
      cancellationReason: reason,
      updatedAt: now
    })
  );

  if (paymentSnap.exists) {
    await paymentRef.update(
      cleanFirestoreData({
        receiptStatus: 'CANCELLED',
        updatedAt: now
      })
    );
  }

  // Update cached status inside owner_summaries recentPayments
  const ownerSummaryRef = adminDb.collection('owner_summaries').doc(receiptData.ownerAccountId);
  const ownerSummarySnap = await ownerSummaryRef.get();
  if (ownerSummarySnap.exists) {
    const sData = ownerSummarySnap.data() as any;
    if (Array.isArray(sData?.recentPayments)) {
      const updatedRecent = sData.recentPayments.map((rp: any) =>
        rp.id === paymentId ? { ...rp, receiptStatus: 'CANCELLED' } : rp
      );
      await ownerSummaryRef.update({ recentPayments: updatedRecent, updatedAt: now });
    }
  }

  await adminDb.collection('audit_logs').add(
    cleanFirestoreData({
      timestamp: now,
      adminEmail,
      adminUid,
      action: 'CANCEL_RECEIPT',
      entityType: 'receipts',
      entityId: receiptData.id,
      details: `סימון קבלה מס׳ ${receiptData.receiptNumber} כמבוטלת עקב ביטול תשלום (${reason}). קובץ ה-PDF נשמר בארכיון.`,
      beforeValue: { status: receiptData.status },
      afterValue: { status: 'CANCELLED', cancelledAt, cancellationReason: reason }
    })
  );

  return {
    cancelled: true,
    receiptId: receiptData.id,
    receiptNumber: receiptData.receiptNumber
  };
}
