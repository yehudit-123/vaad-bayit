import express from 'express';
import { paymentWebhookRateLimit } from '../lib/rateLimit';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { actorOf, type AuthenticatedRequest } from '../lib/authMiddleware';
import { resolvePublicBaseUrl } from '../lib/verifiedDocsService';
import { resolveScopedOwnerAccountId } from './owner';
import { availablePaymentProviders, getPaymentProvider, type PaymentAmountMode, type PaymentIntent } from '../lib/payments/provider';
import { activeProvider, loadPaymentSettings, PAYMENT_SETTINGS_REF } from '../lib/payments/paymentSettings';
import {
  createPaymentIntent,
  loadAccountPaymentFacts,
  PAYMENT_INTENTS,
  PaymentError,
  processPaymentWebhook
} from '../lib/payments/cardPayments';
import {
  basisPointsToPercentText,
  computeCardCharge,
  isValidFeeSettings,
  MAX_FIXED_FEE_AGOROT,
  MIN_CARD_NET_AGOROT,
  percentToBasisPoints
} from '../../src/domain/cardFees';
import { MAX_PREPAID_MONTHS } from '../../src/domain/prepaymentLimit';

/**
 * Stage 10 card payments (SPEC A5): provider webhook (public, signature-verified), the owner
 * payment flow (member, own account only) and the admin payment settings (admin + TOTP session).
 */
const router = express.Router();
const MODES: PaymentAmountMode[] = ['FULL_DEBT', 'ONE_MONTH', 'CUSTOM'];

// ---------------------------------------------------------------------------
// Provider webhook (public in the access policy; the provider signature is verified here)
// ---------------------------------------------------------------------------
router.post('/webhooks/payments/:provider', paymentWebhookRateLimit, async (req: any, res) => {
  try {
    const result = await processPaymentWebhook(
      String(req.params.provider),
      { headers: req.headers, rawBody: req.rawBody || Buffer.from(JSON.stringify(req.body || {})) },
      resolvePublicBaseUrl(req)
    );
    return res.status(result.status).json(result);
  } catch (err: any) {
    console.error('[CardPayments] webhook error:', err?.message);
    return res.status(500).json({ error: 'webhook processing failed' }); // the provider retries
  }
});

// ---------------------------------------------------------------------------
// Owner flow
// ---------------------------------------------------------------------------
router.get('/owner/payments/options', async (req: AuthenticatedRequest, res) => {
  const ownerAccountId = resolveScopedOwnerAccountId(req, res, String(req.query.ownerAccountId || '').trim());
  if (ownerAccountId === null) return;
  if (!ownerAccountId) return res.status(403).json({ error: 'לא נמצא חשבון בעלים מורשה.' });
  const settings = await loadPaymentSettings();
  const provider = activeProvider(settings);
  if (!provider) return res.json({ success: true, enabled: false });
  const facts = await loadAccountPaymentFacts(ownerAccountId);
  const quote = (net: number) => (net >= MIN_CARD_NET_AGOROT && net <= facts.maxNetAgorot ? computeCardCharge(net, settings) : null);
  return res.json({
    success: true,
    enabled: true,
    providerLabel: provider.label,
    testProvider: !provider.productionAllowed,
    feeRateBasisPoints: settings.feeRateBasisPoints,
    feeRatePercent: basisPointsToPercentText(settings.feeRateBasisPoints),
    fixedFeeAgorot: settings.fixedFeeAgorot,
    minNetAgorot: MIN_CARD_NET_AGOROT,
    maxNetAgorot: facts.maxNetAgorot,
    maxPrepaidMonths: MAX_PREPAID_MONTHS,
    prepaidCreditAgorot: facts.prepaidCreditAgorot,
    openForPaymentAgorot: facts.openForPaymentAgorot,
    debtAgorot: facts.debtAgorot,
    oneMonthAgorot: facts.oneMonthAgorot,
    quotes: { FULL_DEBT: quote(facts.debtAgorot), ONE_MONTH: quote(facts.oneMonthAgorot) }
  });
});

router.post('/owner/payments/intents', async (req: AuthenticatedRequest, res) => {
  const ownerAccountId = resolveScopedOwnerAccountId(req, res, String(req.body?.ownerAccountId || '').trim());
  if (ownerAccountId === null) return;
  if (!ownerAccountId) return res.status(403).json({ error: 'לא נמצא חשבון בעלים מורשה.' });
  const mode = String(req.body?.mode || '') as PaymentAmountMode;
  if (!MODES.includes(mode)) return res.status(400).json({ error: 'סוג תשלום לא מוכר.' });
  try {
    const { intent, redirectUrl } = await createPaymentIntent({
      ownerAccountId,
      mode,
      customAmountAgorot: req.body?.amountAgorot,
      actor: actorOf(req),
      baseUrl: resolvePublicBaseUrl(req)
    });
    return res.json({
      success: true,
      intentId: intent.id,
      redirectUrl,
      netAgorot: intent.netAgorot,
      feeAgorot: intent.feeAgorot,
      grossAgorot: intent.grossAgorot
    });
  } catch (err: any) {
    if (err instanceof PaymentError) return res.status(err.status).json({ error: err.message });
    console.error('[CardPayments] intent error:', err?.message);
    return res.status(500).json({ error: 'שגיאה ביצירת התשלום. נסו שוב מאוחר יותר.' });
  }
});

router.get('/owner/payments/intents/:intentId', async (req: AuthenticatedRequest, res) => {
  const snap = await adminDb.collection(PAYMENT_INTENTS).doc(String(req.params.intentId)).get();
  if (!snap.exists) return res.status(404).json({ error: 'התשלום לא נמצא.' });
  const intent = snap.data() as PaymentIntent;
  // Scope: an owner sees only their own account's intents (404, not 403, to avoid probing).
  const user = req.buildingUser;
  if (!user || (!user.isAdmin && user.ownerAccountId !== intent.ownerAccountId)) {
    return res.status(404).json({ error: 'התשלום לא נמצא.' });
  }
  let receiptNumber: string | null = null;
  if (intent.paymentId) {
    const r = await adminDb.collection('receipts').where('paymentId', '==', intent.paymentId).limit(1).get();
    receiptNumber = r.empty ? null : String(r.docs[0].data().receiptNumber || '') || null;
  }
  return res.json({
    success: true,
    intent: {
      id: intent.id,
      status: intent.status,
      netAgorot: intent.netAgorot,
      feeAgorot: intent.feeAgorot,
      grossAgorot: intent.grossAgorot,
      failureReason: intent.failureReason || null,
      createdAt: intent.createdAt,
      receiptNumber
    }
  });
});

// ---------------------------------------------------------------------------
// Admin settings (admin level: requires the server-side TOTP session)
// ---------------------------------------------------------------------------
router.get('/admin/payments/settings', async (_req, res) => {
  const settings = await loadPaymentSettings();
  return res.json({
    success: true,
    settings: { ...settings, feeRatePercent: basisPointsToPercentText(settings.feeRateBasisPoints) },
    active: Boolean(activeProvider(settings)),
    providers: availablePaymentProviders()
  });
});

router.put('/admin/payments/settings', async (req: AuthenticatedRequest, res) => {
  const enabled = req.body?.enabled === true;
  const provider = req.body?.provider ? String(req.body.provider) : null;
  const feeRateBasisPoints = percentToBasisPoints(req.body?.feeRatePercent ?? 0);
  const fixedFeeAgorot = Number(req.body?.fixedFeeAgorot ?? 0);
  if (feeRateBasisPoints === null) return res.status(400).json({ error: 'שיעור העמלה חייב להיות אחוז בין 0 ל-19.99 (עד שתי ספרות אחרי הנקודה).' });
  if (!Number.isInteger(fixedFeeAgorot) || fixedFeeAgorot < 0 || fixedFeeAgorot > MAX_FIXED_FEE_AGOROT) {
    return res.status(400).json({ error: `עמלה קבועה חייבת להיות מספר שלם של אגורות בין 0 ל-${MAX_FIXED_FEE_AGOROT}.` });
  }
  if (provider && !getPaymentProvider(provider)) {
    return res.status(400).json({ error: 'ספק התשלום שנבחר אינו זמין בסביבה זו.' });
  }
  if (enabled && !provider) return res.status(400).json({ error: 'יש לבחור ספק תשלום לפני הפעלת התשלום המקוון.' });
  const next = { enabled, provider, feeRateBasisPoints, fixedFeeAgorot };
  if (!isValidFeeSettings(next)) return res.status(400).json({ error: 'הגדרות העמלה אינן תקינות.' });

  const actor = actorOf(req);
  const now = new Date().toISOString();
  const ref = PAYMENT_SETTINGS_REF();
  await adminDb.runTransaction(async (tx) => {
    const before = await tx.get(ref);
    tx.set(ref, cleanFirestoreData({ ...next, updatedAt: now, updatedBy: actor.email }));
    tx.set(adminDb.collection('audit_logs').doc(), cleanFirestoreData({
      timestamp: now,
      adminEmail: actor.email,
      adminUid: actor.uid,
      action: 'UPDATE_PAYMENT_SETTINGS',
      entityType: 'payment_config',
      entityId: 'settings',
      details: `הגדרות תשלום מקוון: ${enabled ? 'פעיל' : 'כבוי'}, ספק ${provider || 'לא נבחר'}, עמלה ${basisPointsToPercentText(feeRateBasisPoints)}% + ${fixedFeeAgorot} אג׳`,
      beforeValue: before.exists ? before.data() : null,
      afterValue: next
    }));
  });
  return res.json({ success: true, settings: { ...next, feeRatePercent: basisPointsToPercentText(feeRateBasisPoints) } });
});

export default router;
