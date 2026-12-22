# Firestore Data Model Specification

This document details all Cloud Firestore collections and documents for the Va'ad Bayit (house-committee) management system.

## Global Conventions
- History start date: **January 2026 (`2026-01`)**, defined once in `src/domain/historyStart.ts` (`HISTORY_START_MONTH`).
- All money is stored as an integer count of **agorot** (1 ILS = 100 agorot). Floating point numbers are strictly forbidden for currency.
- All timestamps are Firestore Timestamps or ISO 8601 strings in UTC, formatted to `Asia/Jerusalem` timezone for UI presentation.
- Months are formatted as `YYYY-MM` strings (e.g., `2026-08`).
- All admin mutations trigger an append-only write to the `audit_logs` collection.
- Vacancy exemptions are completely eliminated. All apartments pay their standard monthly charge. `NOT_RELEVANT` means strictly: prior to ownership start date.

---

## 1. System & Authentication Collections

### `admins/{adminId}`
Stores administrator profile, authorized admin email, and TOTP configuration.
- `id`: string (UID or email identifier)
- `email`: string (canonical lowercase email)
- `fullName`: string
- `phone`: string
- `totpSecret`: string (base32 secret)
- `totpEnabled`: boolean
- `totpEnrolledAt`: timestamp (or null if pending enrollment)
- `recoveryCodes`: array of strings (one-time backup recovery codes)
- `createdAt`: timestamp
- `updatedAt`: timestamp

### `authorized_users/{userEmail}`
Allowlist index of registered emails permitted to access the application.
- `email`: string (document ID is lowercase email)
- `role`: `"ADMIN"` | `"OWNER"`
- `ownerAccountId`: string (nullable, linked to `owner_accounts`)
- `fullName`: string
- `phone`: string (optional)
- `createdAt`: timestamp
- `updatedAt`: timestamp

---

## 2. Building Structure

### `building/main`
Single document containing building metadata and global configuration.
- `name`: string (the building name, e.g. "בניין לדוגמה"; the only source of the building identity, with `address` and `city`)
- `city`: string ("תל אביב", used for Shabbat/holiday calculation in Hebcal)
- `entrances`: array of strings `["א", "ב", "ג"]`
- `activeRateAgorot`: integer (current monthly base rate in agorot)
- `effectiveRateFrom`: string (`YYYY-MM`, starting at the history start, `2026-01`)
- `transparencyEnabled`: boolean
- `quietHoursStart`: string (`HH:mm`, default `"22:00"`)
- `quietHoursEnd`: string (`HH:mm`, default `"08:00"`)
- `standingOrderAlertDays`: integer (default `5`)
- `transitionCutoffDay`: integer (day of month for split transition half/full suggestion, default `15`)
- `bankName`: string ("Mizrahi-Tefahot")
- `bankBranch?`: string (up to 4 digits), `bankAccountNumber?`: string (digits and dash, 3-20 characters), `bankAccountName?`: string (up to 80 characters): the committee's account, shown to owners under "איך משלמים" (fix/feedback-1)
- `historyStartMonth`: string ("2026-01")
- `updatedAt`: timestamp

### `apartments/{apartmentId}`
Apartments in the building (21 apartments total across entrances א, ב, ג).
- `id`: string (e.g., `"apt-7"`)
- `apartmentNumber`: integer (1 to 21). Internal number: never changes, used by the ledger, history, allocation order and every reference. Not shown to users.
- `entrance`: string (`"א"`, `"ב"`, `"ג"`)
- `entranceNumber`: integer, the apartment's number within its entrance (א 1-6, ב 1-6, ג 1-9). Unique within an entrance. Edited by the admin in the building screen through `POST /api/admin/apartments/:id/details` (server transaction: uniqueness check, owner summary update, audit `UPDATE_APARTMENT`). Documents written before this field existed fall back to the original layout (א = internal 1-6, ב = 7-12, ג = 13-21).
  The label shown everywhere is built by `src/domain/apartmentLabel.ts`: `"א׳-1"`, units `"א׳-a1"` / `"א׳-b1"`.
- `floor`: integer
- `currentOwnerAccountId`: string (references `owner_accounts`)
- `isSplit`: boolean (whether apartment is split into two units)
- `splitEffectiveMonth`: string or null (`YYYY-MM`)
- `units`: array of unit objects:
  - `id`: string (e.g., `"unit-1"`, `"unit-2"`), unchanged
  - `letter`: `"a"` | `"b"` (unit-1 = a, unit-2 = b when missing)
  - `name`: string, the unit label (e.g., `"ב׳-a3"`, `"ב׳-b3"`), rewritten when the apartment is renumbered
  - `currentOccupancyStatus`: legacy, no longer written and never read. Occupancy lives only in `occupancy_history`.
- `currentMultiplier`: number (1, 1.5, or 2). Cache of the current month's multiplier, written by the server from the shared occupancy function; never read by screens or calculations.
- `notes`: string (optional)
- `createdAt`: timestamp
- `updatedAt`: timestamp

### `apartments/{apartmentId}/ownership_history/{historyId}`
Historical ownership tracking for apartments.
- `id`: string
- `apartmentId`: string
- `ownerAccountId`: string
- `ownerName`: string
- `startDate`: timestamp
- `endDate`: timestamp (null if current)
- `transitionReason`: string
- `createdAdminEmail`: string

### `occupancy_history/{historyId}` (top-level; written by the server only)
Occupancy of the units of split apartments: the single source of truth. Read only through `src/domain/occupancy.ts`.
A record says "this unit is OCCUPIED / EMPTY from `effectiveMonth`". A unit's state in a month is its latest active record with `effectiveMonth` on or before that month (same month: the later-created record wins). A unit with no record is occupied; a unit whose first record is later is empty before it.
- `id`: string
- `apartmentId`: string
- `unitId`: string (`"unit-1"` or `"unit-2"`)
- `unitName`: string, the unit label at the time of the record (e.g. `"ב׳-a3"`; older records may hold `"9א"`). Screens show the current label from the unit id, not this text.
- `status`: `"OCCUPIED"` | `"EMPTY"`
- `effectiveMonth`: string (`YYYY-MM`), first month the status applies. Records written before this field existed derive it from `startDate`: day 1-15 that month, later the next month, or `transitionMonth` when a rule is set.
- `startDate`: string (`YYYY-MM-DD`); new records: the first day of `effectiveMonth`
- `endDate`: string or null. Legacy only: a record with an end date and no later record counts as empty after it.
- `transitionMonth`: string (`YYYY-MM`), the effective month when a transition rule is set
- `transitionMonthRule`: `"HALF"` | `"FULL"` | null. In the effective month only, the unit counts half (`HALF`, the apartment x1.5 when the other unit is occupied) or full (`FULL`).
- `reason`, `notes`: string
- `createdAdminEmail`: string
- `createdAt`: ISO timestamp
- `supersededAt`, `supersededById`: set when a later change replaced this record (a change replaces the unit's records from its month on). Kept in the history, ignored for charges.

Written by `POST /api/admin/apartments/:id/split` (initial records for both units) and `POST /api/admin/apartments/:id/occupancy` (`{ unitId, newStatus, effectiveMonth, transitionMonthRule?, reason? }`; one transaction: the new record, replaced records marked, owner and building summaries, a `coverage-shortened` notification event when prepaid coverage shrinks, audit `OCCUPANCY_CHANGE` with the multiplier before and after). Sent to the admin screens with `GET /api/admin/overview` (`occupancyRecords`), and to the owner portal inside the owner summary.

---

## 3. Owner Accounts & Contacts

### `owner_accounts/{accountId}`
Entity representing an apartment owner (individual or couple), potentially owning multiple apartments.
No ID number (ת.ז) is stored. Accounts written before its removal may still carry `idNumberMasked` / `idNumberEncrypted`; saving the account deletes them, and `npm run owners:remove-id-numbers` deletes them from all accounts.
- `id`: string
- `name`: string
- `apartmentIds`: array of strings (e.g., `["apt-9", "apt-14"]`)
- `isMultipleApartments`: boolean
- `authorizedUsers`: array of objects:
  - `email`: string (canonical lowercase)
  - `fullName`: string
  - `relationship`: string
- `phones`: array of strings, display form (`"050-0000001"`, `"03-0000001"`); validated as Israeli mobile or landline numbers. The first one gets the notifications.
- `phoneType`: `"smartphone"` | `"kosher_or_landline"` (SPEC A9). Smartphone: WhatsApp, the first phone must be a mobile number; kosher phone or landline: voice message. Set by the admin in the owner card (`POST /api/admin/owner-accounts/:id/phone-type`, audit `UPDATE_OWNER_PHONE_TYPE`) or by the owner in the profile (`POST /api/owner/profile`), and by the Excel import.
- `preferredChannel`, `kosherPhone`: legacy, no longer written. Read only when `phoneType` is missing: `kosherPhone: true` or `preferredChannel: "voice"` means `kosher_or_landline`, anything else `smartphone` (`resolveOwnerPhoneType`).
- `authorizedUsers` may be empty: an owner without email gets notifications by phone only.
- `standingOrder`: object (optional):
  - `amountAgorot`: integer
  - `dayOfMonth`: integer (1-28)
  - `active`: boolean
- `sharedCreditBalanceAgorot`: integer
- `createdAt`: timestamp
- `updatedAt`: timestamp

---

## 4. Financial Ledger & Rates

### `rates/{rateId}`
History of monthly committee base rates (from the history start, `2026-01`).
- `id`: string
- `effectiveMonth`: string (`YYYY-MM`)
- `amountAgorot`: integer
- `reason`: string
- `approvedByAdmin`: string
- `createdAt`: timestamp

### `ledger_entries/{entryId}`
Append-only financial entries. Never updated or deleted.
- `id`: string
- `type`: `"MONTHLY_CHARGE"` | `"SPECIAL_CHARGE"` | `"PAYMENT"` | `"PAYMENT_CANCELLATION"` | `"REFUND"` | `"CHARGE_ADJUSTMENT"`
- `ownerAccountId`: string
- `apartmentId`: string
- `targetMonth`: string (`YYYY-MM`)
- `amountAgorot`: integer (positive or negative)
- `method`: `"BANK_TRANSFER"` | `"CREDIT_CARD"` | `"STANDING_ORDER"` | `"INTERNAL_ADJUSTMENT"`
- `referenceNumber`: string
- `cancellationReason`: string (optional)
- `originalEntryId`: string (optional)
- `multiplier`: number (1, 1.5, or 2)
- `createdBy`: string
- `timestamp`: timestamp
- `metadata`: map

### `special_charges/{chargeId}`
One-time special building charges.
- `id`: string
- `title`: string
- `description`: string
- `totalAmountAgorot`: integer
- `amountPerApartmentAgorot`: integer
- `effectiveMonth`: string (`YYYY-MM`)
- `targetApartmentIds`: array of strings
- `createdAt`: timestamp
- `createdBy`: string

---

## 5. Bank Import & Matching

### `bank_mapping_rules/{ruleId}`
Rules for matching bank description lines to owner accounts. Preset: Mizrahi-Tefahot.
- `id`: string
- `matchPattern`: string
- `targetAccountIds`: array of strings
- `splitRatio`: array of numbers
- `category`: string (optional)
- `createdAt`: timestamp
- `updatedAt`: timestamp

### `bank_imports/{importId}`
Imported monthly bank statement batch.
- `id`: string
- `bankName`: string (default "Mizrahi-Tefahot")
- `fileName`: string
- `statementMonth`: string (`YYYY-MM`)
- `status`: `"PENDING_APPROVAL"` | `"APPROVED"` | `"REJECTED"`
- `rowsCount`: integer
- `approvedAt`: timestamp
- `approvedBy`: string

### `bank_rows/{rowId}`
Individual line items from Mizrahi-Tefahot bank imports.
- `id`: string
- `importId`: string
- `transactionDate`: string (`YYYY-MM-DD`)
- `description`: string
- `amountAgorot`: integer
- `classification`: `"EXPENSE"` | `"INCOME_MATCHED"` | `"DUPLICATE"` | `"UNMATCHED"`
- `matchedOwnerAccountId`: string (optional)
- `suggestedCategory`: string
- `resolved`: boolean
- `confirmedLedgerEntryId`: string (optional)

---

## 6. Expenses, Service Calls, Receipts, and Audit Logs

- `expenses/{expenseId}`: Building expenses. `category` is one of the expense categories (`DEFAULT_EXPENSE_CATEGORIES` in `src/domain/bankClassification.ts` plus custom ones); gardening and cleaning are one category, "גינון וניקיון".
- `recurring_expenses/{recId}`: Recurring maintenance expenses (for example "גינון וניקיון", ₪2,000 a month).
- `service_calls/{callId}`: Resident maintenance reports. `apartmentLabel?` (e.g. `"א׳-1"`) is stored with the call.
- `announcements/{announcementId}`: Building announcements.
- `documents/{docId}`: Invoices, policies, protocols.
- `receipts/{receiptId}`: Generated PDF receipts.
- `no_debt_certificates/{certId}`: Verified no-debt certificates (`CERT-YYYY-NNNNN`, `counters/no_debt_certificates`). Also: `createdBy` (email of whoever issued it), `issuedByRole` (`ADMIN` | `OWNER`); `createdByAdmin` only when the admin issued it. Also `entranceNumber` and `apartmentLabel` (`"ב׳-3"`) as on the issue date; `unitsLabel` lists the unit labels (`"יחידות ב׳-a3, ב׳-b3 (דירה מפוצלת)"`).
- `debt_statements/{statementId}`: Debt statements ("מסמך מצב חובות", `DEBT-YYYY-NNNNN`, `counters/debt_statements`). Admin-only direct read, server-only writes. Fields: `statementNumber`, `sequenceNumber`, `year`, `apartmentId`, `apartmentNumber`, `entrance`, `entranceNumber?`, `apartmentLabel?`, `floor`, `unitsLabel?`, `ownerAccountId`, `ownerName`, `ownerEmail?`, `asOfDate`, `issueDate` (YYYY-MM-DD), `totalDebtAgorot`, `rows[]` (`month`, `requiredAgorot`, `paidAgorot`, `remainingAgorot`, `specialChargesAgorot`, `status`: `ARREARS` | `PENDING_STANDING_ORDER`), `bankName`, `onlinePaymentAvailable` (as on the issue date, so the PDF can be rebuilt), `status` (`VALID` | `CANCELLED`), `verificationTokenId`, `verificationToken`, `storagePath` (private, `debt-statements/<unguessable>.pdf`), `fileName`, `createdBy`, `issuedByRole`, `createdAt`, `updatedAt`.
- `owner_document_limits/{ownerAccountId}__{YYYY-MM-DD}` (server-only): `count` of debt-status documents an owner account issued that Israel day (limit 5), updated in the issuing transaction.
- `audit_logs` entries written for an owner's action carry `actorRole: 'OWNER'` (the actor email is still in `adminEmail`).
- `notification_rules/{ruleId}`: Configurable communication rules. `channel` is legacy: always stored as `owner_preference`; every rule goes by email + the owner's phone channel.
- `notification_queue/{eventId}` (server-only): events waiting to be sent. `status`: `PENDING` | `POSTPONED` (Shabbat / Yom Tov / quiet hours, or a channel waiting for a retry; `nextAttemptAt`) | `PROCESSED` | `FAILED` (a channel failed after its last attempt).
- `notification_send_log/{logId}` (admin read, server-only write): ONE entry per message per channel, id `log_<eventId>_<ownerAccountId>_<channel>`. Fields: `channel` (`email` | `whatsapp` | `voice`; older entries may hold `mock` or `sms`), `requestedChannel`, `provider`, `status` (`queued` | `postponed` | `sent` | `delivered` | `failed` | `mock` | `retrying` | `skipped`), `recipientAddress`, `title`, `message` (the exact text of that channel: email text, WhatsApp text or voice script), `templateName`, `templateVariables`, `attempts`, `nextRetryAt?` (while `retrying`), `skipReason?` (`missing_email` | `missing_phone` | `invalid_phone`, with the Hebrew text in `errorMessage`, e.g. "חסרה כתובת מייל"), `postponedUntil?`, `postponeReason?`, `providerMessageId?`, `errorMessage?`, `apartmentNumbers`, `apartmentLabels?`, `periodKey`, `dedupKey`, `ruleId?`, `isPersonalWarning?`, `isAdminTest?`, `hasPdfAttachment?`, `createdAt`, `updatedAt`, `sentAt?`, `deliveredAt?`. Older entries (one per message) may carry `fallbackUsed` / `fallbackFromChannel`.
- `notification_dedup/{ownerAccountId}__{eventType}__{periodKey}__{channel}` (server-only): idempotency claim per channel; `queueEventId` of the event that claimed it (a retry of the same event may continue, another event for the same period is a duplicate).
- `audit_logs/{logId}`: Append-only immutable log of administrative operations.

## 7. Reports (Stage 9)

### `report_months/{YYYY-MM}` (server-only)
One aggregate per calendar month, updated in the same transaction as every ledger and expense write (full rebuild after bulk import / demo seed and in the admin "rebuild summaries" action). Integer agorot, cash basis.
- `month`: string (YYYY-MM)
- `incomeAgorot`, `paymentsCount`: confirmed payments by payment date (cancelled and EXPECTED payments excluded)
- `refundsAgorot`: refunds paid out (REFUND ledger entries; their expense documents are not counted twice)
- `expensesAgorot`, `expensesByCategory`: non-refund expenses
- `incomeByApartment`: map apartmentId -> agorot (entrance / apartment filters)
- `chargesByApartment`: map apartmentId -> { monthlyAgorot, specialAgorot, adjustmentsAgorot } (by effective month)
- `specialChargesById`: map special charge id -> agorot charged
- `dailyNetAgorot`: map 'DD' -> income - refunds - expenses on that day (system balance on any date)

### `monthly_reports/{YYYY-MM}` (server-only)
Anonymous monthly report (no names, account ids or apartment numbers).
- `month`, `status` ('DRAFT' | 'PUBLISHED'), `report` { incomeAgorot, refundsAgorot, expensesAgorot, expensesByType[], netAgorot, closingBalanceAgorot }, `createdAt`, `updatedAt`, `publishedAt?`, `publishedBy?`, `autoSent?`

### Building settings (`buildings/building_main`)
- `openingBankBalanceAgorot` (integer | absent until set), `openingBankBalanceDate` (YYYY-MM-DD, default 2026-01-01, the history start), `openingBankBalanceSetAt`, `openingBankBalanceSetBy`
- `monthlyReportDay` (1-28, default 5), `monthlyReportAutoSend` (boolean), `monthlyReportHandledMonth`, `monthlyReportHandledStatus`

### `building_summary/main` (additions)
- `openingBalanceAgorot`, `openingBalanceDate`, `preOpeningNetAgorot`; `committeeBalanceAgorot` = ledger net - non-refund expenses + opening balance - net flows dated before the opening date.

### `bank_imports/{importId}` (additions)
- `status` ('PARTIAL' | 'COMPLETED'): one transaction per row; the id is derived from the statement, so a rerun continues the same import.
- `statementRows[]`: { date, amountAgorot, description, reference, fingerprint, runningBalanceAgorot? } (all rows of the statement, for the bank reconciliation)
- `closingBalanceAgorot`: integer, or null when the statement had none.

### `bank_fingerprints/{fingerprint}` (additions)
- `importId`, `outcome` ('INCOME' | 'EXPENSE' | 'STANDING_ORDER' | 'SKIPPED'), written in the same transaction as the row.

### `ledger/{entryId}` (addition)
- `specialChargeId` on SPECIAL_CHARGE entries (older entries: id `sc-{chargeId}-{apartmentId}`).

## 8. Card payments (Stage 10)

See `docs/PAYMENTS.md`.

### `payment_config/settings` (server-only)
- `enabled` (boolean), `provider` (string | null), `feeRateBasisPoints` (integer, 150 = 1.5%), `fixedFeeAgorot` (integer), `updatedAt`, `updatedBy`. Changed only by the admin with a TOTP session; audit-logged.

### `payment_intents/{intentId}` (server-only)
- Stored before the redirect; the webhook trusts only this record.
- `ownerAccountId`, `apartmentId` (ledger anchor: the account's lowest current apartment; allocation is account-level), `mode` (`FULL_DEBT` | `ONE_MONTH` | `CUSTOM`).
- `netAgorot`, `feeAgorot`, `grossAgorot`, `feeRateBasisPoints`, `fixedFeeAgorot`, `currency` (`ILS`).
- `provider`, `status` (`CREATED` | `PENDING` | `SUCCEEDED` | `FAILED` | `AMOUNT_MISMATCH`), `returnUrl`, `providerReference`, `providerTransactionId`, `paymentId`, `failureReason`.
- `createdByEmail`, `createdByUid`, `createdAt`, `updatedAt`.

### `ledger/{entryId}` (card payments)
- Id `pay_card_<intentId>` (idempotency). `type: 'PAYMENT'`, `paymentStatus: 'CONFIRMED'`, `paymentMethod: 'CREDIT_CARD'`, `source: 'CARD'`, `amountAgorot` = the NET amount, `paymentReference` = provider transaction id.
- `cardPayment: { intentId, provider, providerTransactionId, netAgorot, feeAgorot, grossAgorot }`.

### `receipts/{receiptId}` (card payments)
- `amountAgorot` is what the payer paid (the gross for a card payment); `cardBreakdown: { netAgorot, feeAgorot, grossAgorot }`. The committee's figures use the ledger's net.
