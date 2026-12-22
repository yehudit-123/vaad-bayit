import express from 'express';
import { adminDb } from '../lib/firebase';
import { isProductionEnv } from '../lib/runtimeEnv';
import { resolvePublicBaseUrl } from '../lib/verifiedDocsService';
import { buildMockWebhook, MOCK_PROVIDER_ID, MOCK_SIGNATURE_HEADER } from '../lib/payments/mockProvider';
import { PAYMENT_INTENTS, processPaymentWebhook } from '../lib/payments/cardPayments';
import type { PaymentIntent } from '../lib/payments/provider';
import { brand, danger, sand, warning } from '../../src/theme/palette';

/**
 * The mock provider's fake hosted page (development and tests only). It simulates the external
 * payment page: success / failure buttons send a SIGNED webhook through the same verification
 * and recording path as a real provider, then return the payer to the owner portal.
 * Every route here answers 404 when NODE_ENV=production.
 */
const router = express.Router();

function blockedInProduction(res: express.Response): boolean {
  if (!isProductionEnv()) return false;
  res.status(404).json({ error: 'not_found' });
  return true;
}

const shekels = (agorot: number) => `₪${(agorot / 100).toFixed(2)}`;

function page(body: string): string {
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>דף תשלום לבדיקה</title>
<style>body{font-family:system-ui,Arial,sans-serif;background:${sand['100']};color:${sand['900']};margin:0;padding:24px}main{max-width:420px;margin:0 auto;background:#fff;border-radius:16px;padding:24px;border:1px solid ${sand['300']}}
.warn{background:${warning['50']};border:1px solid ${warning['400']};border-radius:12px;padding:10px;font-size:14px}dl{display:grid;grid-template-columns:1fr auto;gap:6px 12px}dd{margin:0;font-family:monospace;direction:ltr;text-align:left}
button{width:100%;min-height:48px;border-radius:12px;font-size:16px;font-weight:700;margin-top:10px;cursor:pointer;border:0}.ok{background:${brand['700']};color:#fff}.fail{background:#fff;color:${danger['800']};border:2px solid ${danger['800']}}</style></head>
<body><main>${body}</main></body></html>`;
}

router.get('/payments/mock/checkout/:intentId', async (req, res) => {
  if (blockedInProduction(res)) return;
  const snap = await adminDb.collection(PAYMENT_INTENTS).doc(String(req.params.intentId)).get();
  const intent = snap.exists ? (snap.data() as PaymentIntent) : null;
  if (!intent || intent.provider !== MOCK_PROVIDER_ID) {
    return res.status(404).type('html').send(page('<h1>התשלום לא נמצא</h1>'));
  }
  if (intent.status !== 'PENDING') {
    return res.type('html').send(page(`<h1>תשלום זה כבר טופל</h1><p><a href="${intent.returnUrl}">חזרה לאזור האישי</a></p>`));
  }
  const action = (outcome: string) => `/api/payments/mock/checkout/${intent.id}/complete?outcome=${outcome}`;
  return res.type('html').send(page(`
<p class="warn">דף בדיקה בלבד. לא מתבצע חיוב אמיתי ואין להזין פרטי כרטיס.</p>
<h1>תשלום לוועד הבית</h1>
<dl><dt>סכום לוועד</dt><dd>${shekels(intent.netAgorot)}</dd><dt>עמלת סליקה</dt><dd>${shekels(intent.feeAgorot)}</dd><dt><strong>סה״כ לחיוב</strong></dt><dd><strong>${shekels(intent.grossAgorot)}</strong></dd></dl>
<form method="post" action="${action('SUCCEEDED')}"><button class="ok" type="submit">אישור תשלום (הצלחה)</button></form>
<form method="post" action="${action('FAILED')}"><button class="fail" type="submit">דחיית תשלום (כישלון)</button></form>`));
});

router.post('/payments/mock/checkout/:intentId/complete', async (req, res) => {
  if (blockedInProduction(res)) return;
  const snap = await adminDb.collection(PAYMENT_INTENTS).doc(String(req.params.intentId)).get();
  const intent = snap.exists ? (snap.data() as PaymentIntent) : null;
  if (!intent || intent.provider !== MOCK_PROVIDER_ID) return res.status(404).type('html').send(page('<h1>התשלום לא נמצא</h1>'));
  const outcome = req.query.outcome === 'SUCCEEDED' ? 'SUCCEEDED' : 'FAILED';
  const { rawBody, signature } = buildMockWebhook({
    intentId: intent.id,
    providerTransactionId: `mock_tx_${intent.id}`,
    outcome,
    amountAgorot: intent.grossAgorot,
    currency: 'ILS',
    failureReason: outcome === 'FAILED' ? 'התשלום נדחה בדף הבדיקה' : undefined
  });
  const result = await processPaymentWebhook(MOCK_PROVIDER_ID, { headers: { [MOCK_SIGNATURE_HEADER]: signature }, rawBody }, resolvePublicBaseUrl(req));
  if (result.status !== 200) console.warn('[CardPayments] mock webhook result:', result);
  return res.redirect(303, intent.returnUrl);
});

export default router;
