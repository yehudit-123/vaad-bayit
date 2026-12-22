import crypto from 'crypto';
import { adminDb, cleanFirestoreData } from '../firebase';
import { getCurrentIsraelMonth, getIsraelTodayIso, prepareTransactionalOwnerSummaryUpdate, rebuildAllSummaries } from '../summaryService';
import { accountMonthlyChargeAgorot, payableNowAgorot, prepaidCreditAgorot } from '../../../src/domain/prepaymentLimit';
import { prepareMonthlyAggregateUpdate } from '../monthlyAggregates';
import { issueReceiptForPayment } from '../verifiedDocsService';
import { activeProvider, loadPaymentSettings } from './paymentSettings';
import { getPaymentProvider, type PaymentAmountMode, type PaymentIntent, type WebhookRequest } from './provider';
import { computeCardCharge, maxCardNetAgorot, MIN_CARD_NET_AGOROT } from '../../../src/domain/cardFees';
import type { LedgerEntry, OwnerAccountSummary } from '../../../src/types';

/**
 * Stage 10 card payment flow:
 * 1. createPaymentIntent: the server computes net / fee / gross from its own data, stores the
 *    intent, and asks the provider for its hosted page.
 * 2. processPaymentWebhook: verifies the provider signature, then trusts ONLY the stored intent:
 *    the charged amount must equal intent.grossAgorot. The NET amount is recorded as a PAYMENT
 *    (source CARD) in one transaction with the owner and building summaries, the monthly report
 *    aggregates, the intent status and the audit log. The ledger id is derived from the intent,
 *    so a repeated webhook never creates a second payment. Then the receipt is issued, which
 *    queues the owner's "receipt-issued" message for the Stage 8 dispatcher.
 */
export const PAYMENT_INTENTS = 'payment_intents';
export const CARD_SYSTEM_ACTOR = { email: 'system:card-webhook', uid: 'system-card-webhook' };

export class PaymentError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const cardPaymentIdFor = (intentId: string) => `pay_card_${intentId}`;

export interface AccountPaymentFacts {
  debtAgorot: number; // "close the debt": arrears through next month
  oneMonthAgorot: number; // the account's monthly charge (base, current month)
  prepaidCreditAgorot: number;
  openForPaymentAgorot: number; // unpaid OPEN months (2-12 months ahead)
  maxNetAgorot: number; // debt + pending standing order + open months, max ₪20,000
  apartmentId: string | null;
}

/** Amounts the owner can choose, from the stored owner summary (one read). */
export async function loadAccountPaymentFacts(ownerAccountId: string): Promise<AccountPaymentFacts> {
  const snap = await adminDb.collection('owner_summaries').doc(ownerAccountId).get();
  const s = (snap.exists ? snap.data() : null) as OwnerAccountSummary | null;
  const current = (s?.apartmentsBreakdown || [])
    .filter((a) => a.isCurrentOwner !== false)
    .sort((a, b) => a.apartmentNumber - b.apartmentNumber);
  const debtAgorot = Math.max(0, Math.round(s?.totalDebtAgorot || 0));
  const oneMonthAgorot = accountMonthlyChargeAgorot(s, getCurrentIsraelMonth());
  const prepaid = prepaidCreditAgorot(s);
  return {
    debtAgorot,
    oneMonthAgorot,
    prepaidCreditAgorot: prepaid,
    openForPaymentAgorot: Math.max(0, Math.round(s?.openForPaymentAgorot || 0)),
    maxNetAgorot: maxCardNetAgorot(payableNowAgorot(s)),
    apartmentId: current[0]?.apartmentId || s?.apartmentIds?.[0] || null
  };
}

export function resolveNetAmount(mode: PaymentAmountMode, customAgorot: unknown, facts: AccountPaymentFacts): number {
  let net: number;
  if (mode === 'FULL_DEBT') {
    if (facts.debtAgorot <= 0) throw new PaymentError(400, 'אין חוב פתוח לסגירה בחשבון זה.');
    net = facts.debtAgorot;
  } else if (mode === 'ONE_MONTH') {
    if (facts.oneMonthAgorot <= 0) throw new PaymentError(400, 'לא נמצא חיוב חודשי לחשבון זה.');
    net = facts.oneMonthAgorot;
  } else if (mode === 'CUSTOM') {
    const n = Number(customAgorot);
    if (!Number.isInteger(n) || n <= 0) throw new PaymentError(400, 'יש להזין סכום חיובי בשקלים ואגורות.');
    net = n;
  } else {
    throw new PaymentError(400, 'סוג תשלום לא מוכר.');
  }
  if (net < MIN_CARD_NET_AGOROT) throw new PaymentError(400, 'הסכום המינימלי לתשלום בכרטיס הוא ₪1.00.');
  if (facts.maxNetAgorot < MIN_CARD_NET_AGOROT) {
    throw new PaymentError(400, 'החשבון כבר משולם 12 חודשים מראש, וזה המקסימום שמותר לשלם מראש.');
  }
  if (net > facts.maxNetAgorot) {
    throw new PaymentError(400, `הסכום גבוה מהמותר: אפשר לשלם עד ₪${(facts.maxNetAgorot / 100).toFixed(2)} (החוב הנוכחי ותשלום מראש של עד 12 חודשים).`);
  }
  return net;
}

export async function createPaymentIntent(params: {
  ownerAccountId: string;
  mode: PaymentAmountMode;
  customAmountAgorot?: unknown;
  actor: { email: string; uid: string };
  baseUrl: string;
}): Promise<{ intent: PaymentIntent; redirectUrl: string }> {
  const settings = await loadPaymentSettings();
  const provider = activeProvider(settings);
  if (!provider) throw new PaymentError(409, 'התשלום המקוון אינו פעיל כרגע.');
  const facts = await loadAccountPaymentFacts(params.ownerAccountId);
  if (!facts.apartmentId) throw new PaymentError(404, 'לא נמצאה דירה פעילה בחשבון זה.');
  const net = resolveNetAmount(params.mode, params.customAmountAgorot, facts);
  const charge = computeCardCharge(net, settings);
  const now = new Date().toISOString();
  const id = `pi_${crypto.randomBytes(12).toString('hex')}`;
  const returnUrl = `${params.baseUrl}/?cardPayment=${id}`;
  const intent: PaymentIntent = {
    id,
    ownerAccountId: params.ownerAccountId,
    apartmentId: facts.apartmentId,
    mode: params.mode,
    ...charge,
    feeRateBasisPoints: settings.feeRateBasisPoints,
    fixedFeeAgorot: settings.fixedFeeAgorot,
    currency: 'ILS',
    provider: provider.id,
    status: 'CREATED',
    returnUrl,
    createdByEmail: params.actor.email,
    createdByUid: params.actor.uid,
    createdAt: now,
    updatedAt: now
  };
  const ref = adminDb.collection(PAYMENT_INTENTS).doc(id);
  await ref.set(cleanFirestoreData(intent));
  const page = await provider.createPaymentPage({
    intent,
    returnUrl,
    webhookUrl: `${params.baseUrl}/api/webhooks/payments/${provider.id}`,
    baseUrl: params.baseUrl
  });
  const pending = { status: 'PENDING' as const, providerReference: page.providerReference || '', updatedAt: new Date().toISOString() };
  await ref.update(pending);
  return { intent: { ...intent, ...pending }, redirectUrl: page.redirectUrl };
}

export type WebhookResult =
  | { status: 200; result: 'RECORDED' | 'DUPLICATE' | 'FAILED_RECORDED' | 'IGNORED'; paymentId?: string; receiptNumber?: string }
  | { status: 400 | 401 | 404 | 409; result: 'BAD_SIGNATURE' | 'UNKNOWN_PROVIDER' | 'UNKNOWN_INTENT' | 'PROVIDER_MISMATCH' | 'AMOUNT_MISMATCH'; error: string };

function auditDoc(now: string, action: string, intentId: string, details: string, afterValue: Record<string, unknown>) {
  return cleanFirestoreData({
    timestamp: now,
    adminEmail: CARD_SYSTEM_ACTOR.email,
    adminUid: CARD_SYSTEM_ACTOR.uid,
    action,
    entityType: 'payment_intent',
    entityId: intentId,
    details,
    afterValue
  });
}

async function issueReceipt(paymentId: string, baseUrl: string): Promise<string | undefined> {
  try {
    const { receipt } = await issueReceiptForPayment({
      paymentId,
      baseUrl,
      actorEmail: CARD_SYSTEM_ACTOR.email,
      actorUid: CARD_SYSTEM_ACTOR.uid,
      isOnDemand: false
    });
    return receipt.receiptNumber;
  } catch (err: any) {
    // The payment is recorded; a provider retry or the admin's "issue receipt" completes it.
    console.error('[CardPayments] receipt issuance failed:', err?.message);
    return undefined;
  }
}

export async function processPaymentWebhook(providerId: string, request: WebhookRequest, baseUrl: string): Promise<WebhookResult> {
  const provider = getPaymentProvider(providerId);
  if (!provider) return { status: 404, result: 'UNKNOWN_PROVIDER', error: 'unknown payment provider' };
  const verification = await provider.verifyWebhook(request);
  if (!verification.ok) return { status: 401, result: 'BAD_SIGNATURE', error: verification.reason };
  const event = verification.event;
  const intentRef = adminDb.collection(PAYMENT_INTENTS).doc(event.intentId);
  const paymentId = cardPaymentIdFor(event.intentId);
  const now = new Date().toISOString();

  if (event.outcome === 'FAILED') {
    return adminDb.runTransaction(async (tx): Promise<WebhookResult> => {
      const snap = await tx.get(intentRef);
      if (!snap.exists) return { status: 404, result: 'UNKNOWN_INTENT', error: 'unknown payment intent' };
      const intent = snap.data() as PaymentIntent;
      if (intent.provider !== provider.id) return { status: 400, result: 'PROVIDER_MISMATCH', error: 'provider mismatch' };
      if (intent.status === 'SUCCEEDED' || intent.status === 'FAILED') return { status: 200, result: 'IGNORED' };
      tx.update(intentRef, { status: 'FAILED', failureReason: event.failureReason || 'התשלום נדחה', providerTransactionId: event.providerTransactionId, updatedAt: now });
      return { status: 200, result: 'FAILED_RECORDED' };
    });
  }

  let needsFullRebuild = false;
  const outcome = await adminDb.runTransaction(async (tx): Promise<WebhookResult> => {
    needsFullRebuild = false;
    const paymentRef = adminDb.collection('ledger').doc(paymentId);
    const [intentSnap, paymentSnap] = await Promise.all([tx.get(intentRef), tx.get(paymentRef)]);
    if (!intentSnap.exists) return { status: 404, result: 'UNKNOWN_INTENT', error: 'unknown payment intent' };
    const intent = intentSnap.data() as PaymentIntent;
    if (intent.provider !== provider.id) return { status: 400, result: 'PROVIDER_MISMATCH', error: 'provider mismatch' };

    if (paymentSnap.exists) {
      // Idempotent: this intent was already recorded. A different transaction id means a second
      // charge for the same intent: flag it for a manual refund at the provider, record nothing.
      if (intent.providerTransactionId && intent.providerTransactionId !== event.providerTransactionId) {
        tx.set(adminDb.collection('audit_logs').doc(), auditDoc(now, 'CARD_DUPLICATE_CHARGE', intent.id,
          `חיוב כפול בכרטיס לאותה כוונת תשלום (עסקה ${event.providerTransactionId}). יש לבצע החזר אצל ספק הסליקה.`,
          { intentId: intent.id, providerTransactionId: event.providerTransactionId, amountAgorot: event.amountAgorot }));
      }
      return { status: 200, result: 'DUPLICATE', paymentId };
    }

    if (event.currency !== 'ILS' || event.amountAgorot !== intent.grossAgorot) {
      tx.update(intentRef, { status: 'AMOUNT_MISMATCH', providerTransactionId: event.providerTransactionId, updatedAt: now });
      tx.set(adminDb.collection('audit_logs').doc(), auditDoc(now, 'CARD_AMOUNT_MISMATCH', intent.id,
        `סכום החיוב שאושר (${event.amountAgorot} ${event.currency}) שונה מהסכום שנשמר (${intent.grossAgorot} ILS). התשלום לא נרשם.`,
        { intentId: intent.id, confirmedAgorot: event.amountAgorot, expectedGrossAgorot: intent.grossAgorot, currency: event.currency }));
      return { status: 409, result: 'AMOUNT_MISMATCH', error: 'confirmed amount does not match the payment intent' };
    }

    const today = getIsraelTodayIso();
    const entry: LedgerEntry = {
      id: paymentId,
      type: 'PAYMENT',
      paymentStatus: 'CONFIRMED',
      ownerAccountId: intent.ownerAccountId,
      apartmentId: intent.apartmentId,
      effectiveMonth: today.slice(0, 7),
      date: today,
      amountAgorot: intent.netAgorot,
      paymentMethod: 'CREDIT_CARD',
      paymentReference: event.providerTransactionId,
      source: 'CARD',
      cardPayment: {
        intentId: intent.id,
        provider: provider.id,
        providerTransactionId: event.providerTransactionId,
        netAgorot: intent.netAgorot,
        feeAgorot: intent.feeAgorot,
        grossAgorot: intent.grossAgorot
      },
      description: 'תשלום בכרטיס אשראי',
      createdAt: now,
      createdByAdmin: CARD_SYSTEM_ACTOR.email
    };
    // All reads (summaries, aggregates) before any write.
    const summaryPlan = await prepareTransactionalOwnerSummaryUpdate(tx, intent.ownerAccountId, { upsert: [entry] }, now);
    const aggregatePlan = await prepareMonthlyAggregateUpdate(tx, { ledger: [{ before: null, after: entry }] }, now);
    needsFullRebuild = summaryPlan.needsFullRebuild || aggregatePlan.needsFullRebuild;
    const currentCredit = summaryPlan.ownerData?.sharedCreditBalanceAgorot || 0;
    const newCredit = summaryPlan.nextOwnerSummary ? summaryPlan.nextOwnerSummary.totalBalanceAgorot : currentCredit + intent.netAgorot;

    aggregatePlan.write();
    tx.set(paymentRef, cleanFirestoreData(entry));
    tx.set(adminDb.collection('owner_accounts').doc(intent.ownerAccountId), { sharedCreditBalanceAgorot: newCredit, updatedAt: now }, { merge: true });
    summaryPlan.writeSummaries();
    tx.update(intentRef, { status: 'SUCCEEDED', paymentId, providerTransactionId: event.providerTransactionId, updatedAt: now });
    tx.set(adminDb.collection('audit_logs').doc(), auditDoc(now, 'CARD_PAYMENT_CONFIRMED', intent.id,
      `תשלום בכרטיס אשראי אושר: נטו ₪${(intent.netAgorot / 100).toFixed(2)} נרשם בכרטסת (חויב ₪${(intent.grossAgorot / 100).toFixed(2)} כולל עמלה ₪${(intent.feeAgorot / 100).toFixed(2)}).`,
      { paymentId, ownerAccountId: intent.ownerAccountId, netAgorot: intent.netAgorot, grossAgorot: intent.grossAgorot, feeAgorot: intent.feeAgorot, providerTransactionId: event.providerTransactionId, newCredit }));
    return { status: 200, result: 'RECORDED', paymentId };
  });

  if (outcome.status !== 200) return outcome;
  if (needsFullRebuild) {
    await rebuildAllSummaries({ nowIso: now }).catch((e) => console.warn('[CardPayments] rebuild warning:', e?.message));
  }
  // Issue (or re-issue idempotently on a retried webhook) the receipt; it queues the owner's message.
  const receiptNumber = await issueReceipt(paymentId, baseUrl);
  return { ...outcome, receiptNumber };
}
