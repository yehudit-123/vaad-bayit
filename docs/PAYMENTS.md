# Credit card payments (SPEC A5, Stage 10)

Stage 10 builds the provider-agnostic infrastructure and a test-only mock provider. No real provider is connected yet. Refunds are out of scope: a card refund is handled at the provider and recorded in the system like any other refund (SPEC A5).

## How the flow works

1. **Settings.** The admin enables online payment, chooses a provider and sets `feeRate` (percent) and `fixedFee` (agorot). This requires the server-side TOTP session. Settings are stored in `payment_config/settings` and written to the audit log. While payment is off, or the selected provider is unusable in this environment, the owner's Pay button stays disabled and the server refuses to create payments.
2. **Amount.** The owner chooses an amount: close the whole debt, one month, or a custom amount. A multi-apartment owner pays at the account level.
   - Net limits: at least ₪1, and at most the debt (through next month, including a pending standing order) plus the unpaid open months up to 12 months ahead (SPEC A5 payment window), never above ₪20,000 (`src/domain/cardFees.ts`, `src/domain/prepaymentLimit.ts`, `src/domain/paymentWindow.ts`). Closed months (13+ ahead) can never be paid. The owner sees the maximum on screen; an account already 12 months ahead cannot pay more by card.
   - The fee is grossed up so the committee receives the exact net amount: `gross = ceil(net / (1 - feeRate) + fixedFee)`. The rate is stored in basis points, so the computation is exact integer arithmetic. The owner sees net + fee = total before paying.
3. **Intent.** `POST /api/owner/payments/intents`. The server recomputes the amounts from its own data: the stored owner summary and the stored settings, never browser amounts. It stores a payment intent in `payment_intents/{id}` with account, apartment anchor, net, fee, gross, fee settings, provider and status, then asks the provider for the hosted page URL. The browser is redirected there.
4. **Hosted page.** The owner pays on the provider's page. Card data never reaches this system (SPEC A12). The provider sends the payer back to `/?cardPayment=<intentId>`, and the owner portal shows the result page. The result page polls the intent status for up to 30 seconds, since the webhook may arrive after the payer returns.
5. **Webhook.** `POST /api/webhooks/payments/:provider` is an explicit public route in `server/lib/accessPolicy.ts`. It goes to the provider's `verifyWebhook`; a bad signature returns 401 and nothing is recorded. The handler then trusts only the stored intent:
   - Unknown intent: 404. An intent of another provider: 400.
   - Charged amount ≠ `intent.grossAgorot`, or currency ≠ ILS: the intent becomes `AMOUNT_MISMATCH`, an audit entry is written, the response is 409, and nothing is recorded.
   - Success: ONE Firestore transaction writes all of the following:
     - the **NET** amount as a `PAYMENT` in the ledger, through the existing allocation (oldest open charge first);
     - the owner and building summaries;
     - the monthly report totals;
     - the owner credit;
     - intent status `SUCCEEDED`;
     - the audit log.
   - Idempotency: the ledger id is derived from the intent (`pay_card_<intentId>`), so repeated or concurrent deliveries record one payment (`DUPLICATE` on the others). A success for an already-recorded intent with a *different* provider transaction id means a double charge. It is written to the audit log (`CARD_DUPLICATE_CHARGE`) for a manual refund at the provider; nothing is recorded.
   - Failure event: the intent becomes `FAILED`.
6. **Receipt and message.** After the transaction, the Stage 7 receipt is issued. It is idempotent, so a retried webhook also completes a missing receipt. Issuing it queues the owner's `receipt-issued` message ("thank you for your payment… receipt no.") for the Stage 8 dispatcher, so Shabbat/holiday blocking, quiet hours and dedup apply. One message per payment.

## Marking card payments (for the bank import)

Every card payment has the following fields in the ledger:

- `source: 'CARD'`
- `paymentMethod: 'CREDIT_CARD'`
- `paymentReference`: the provider transaction id
- `cardPayment: { intentId, provider, providerTransactionId, netAgorot, feeAgorot, grossAgorot }`

**Gross vs net.** The ledger `amountAgorot` is the NET, used by allocation, balances, summaries, all reports and the bank reconciliation (the provider deposits the net). The payer is shown the gross with the breakdown "דמי ועד ₪X + עמלת סליקה ₪Y = סה״כ ₪Z": on the receipt (its `amountAgorot` is the gross and `cardBreakdown` holds all three; the PDF adds a card fee row and the totals dues / fee / total), the result page, the owner's payment history and personal report, and the `receipt-issued` message.

**Not built yet: matching the provider's deposits in the bank import.** The committee's bank statement does not show each card payment. It shows the provider's settlement deposits, usually one batch per day or week, net of the provider's fees, with the provider's name in the description. Without matching, the bank import would classify such a deposit as new income and count the card payments twice. The planned design:

1. Add a bank classification `CARD_SETTLEMENT`, suggested when the description matches the provider's settlement pattern (configured per provider, like the bank column mapping).
2. On approval, the settlement row is linked to the unsettled `source: 'CARD'` payments it covers. It is matched by the provider's settlement report or batch id when the provider supplies one, otherwise by date window and total. The deposit is never recorded as income again. Linked payments get `cardPayment.settlementId`.
3. The difference between the gross charged and the deposit is the provider's fee, which the owner already paid through the gross-up. It is recorded as a bank-fee expense only if the provider deducts more than what was grossed up, and the reconciliation report shows it.
4. The bank reconciliation lists card payments not yet settled after N days.

## What a real provider adapter must implement

Create `server/lib/payments/<provider>Provider.ts` that exports a `PaymentProvider` (`server/lib/payments/provider.ts`), and register it in `server/lib/payments/paymentSettings.ts`.

```ts
interface PaymentProvider {
  id: string;                 // used in the webhook URL: /api/webhooks/payments/<id>
  label: string;              // Hebrew name shown to the admin and owners
  productionAllowed: true;    // false only for test providers
  createPaymentPage(input: {
    intent: PaymentIntent;    // id, netAgorot, feeAgorot, grossAgorot, currency 'ILS', ownerAccountId
    returnUrl: string;        // where the provider sends the payer back
    webhookUrl: string;       // where the provider posts the confirmation
    baseUrl: string;
  }): Promise<{ redirectUrl: string; providerReference?: string }>;
  verifyWebhook(request: { headers; rawBody: Buffer }): Promise<
    | { ok: true; event: { intentId; providerTransactionId; outcome: 'SUCCEEDED' | 'FAILED'; amountAgorot; currency; failureReason? } }
    | { ok: false; reason: string }
  >;
}
```

Requirements:

- **createPaymentPage**
  - Create a hosted payment page / session for exactly `intent.grossAgorot` in ILS.
  - Pass `intent.id` as the provider's order / merchant reference, so the webhook can name it.
  - Set the success, failure and cancel return URLs to `returnUrl`, and the notification URL to `webhookUrl`.
  - Never collect card data in this system.
  - Do not let the payer change the amount on the hosted page.
  - Return the provider page URL.
- **verifyWebhook**
  - Verify the provider's signature over the **raw** request body (`rawBody`) with the provider secret, in constant time, and reject anything else.
  - Check the event is for this terminal / merchant.
  - Return the intent id (the merchant reference), the provider transaction id, the outcome, and the **charged amount in agorot** and currency, as reported by the provider.
  - Do not trust amounts from the browser or the return URL query string; the shared handler compares the amount with the stored intent.
  - If the provider confirms only through a server-to-server query (no signed webhook), `verifyWebhook` must call the provider's API to fetch the transaction by id and return its verified data.
- The handler already provides idempotency, the amount check, the ledger transaction, the receipt and the message. The adapter must not write to Firestore.
- Add tests on the emulators like `tests/cardPayments.test.ts`: signature accepted or rejected, amount mismatch, idempotency, and a recorded payment.

## Environment variables (names only)

The mock needs none: it derives its signing key from `ADMIN_SECRET_KEY`. A real provider adds:

- `PAYMENT_PROVIDER_TERMINAL_ID`: the merchant terminal / account id.
- `PAYMENT_PROVIDER_API_KEY`: the API key or user name for creating payment pages.
- `PAYMENT_PROVIDER_API_SECRET`: the API password or secret.
- `PAYMENT_PROVIDER_WEBHOOK_SECRET`: the secret for verifying webhook signatures.
- `PAYMENT_PROVIDER_API_BASE_URL`: the provider's API base URL (sandbox vs production).
- `PUBLIC_APP_URL` (existing): the public base URL used for return and webhook URLs.

## Open questions for the provider

1. Which providers support a hosted payment page with a signed server-to-server notification (webhook)? Which algorithm and header? Is a raw-body HMAC available, or only an API query to confirm?
2. Can we pass our own reference (the intent id) and get it back in the notification and in settlement reports?
3. Are notifications retried on failure? How often, and for how long? Can the same transaction be notified more than once (we handle that)?
4. Is the amount locked on the hosted page? Can the payer change it, or pay in installments (תשלומים)? Installments must be disabled or agreed.
5. Fee structure: percent, fixed per transaction, monthly fee, and any extra fee for foreign or business cards? Is the fee deducted from the deposit or invoiced separately? This decides whether the gross-up covers it exactly.
6. Settlement: how often are deposits made to the Mizrahi-Tefahot account, what does the bank statement description look like, and is there a settlement report or API listing the transactions in each deposit? This is needed for bank matching.
7. Does the provider issue its own receipt to the payer? We issue the committee's receipt; avoid two documents.
8. Chargebacks and cancellations: how are they notified? A future stage records them as refunds.
9. Sandbox and test cards, and IP ranges for webhooks, if they publish them.
10. PCI scope confirmation: with a hosted page and redirect, no card data touches our servers.
