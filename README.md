# Vaad Bayit: house-committee management

Status: feature-complete through the final security review; preparing the first production deployment.

<div dir="rtl">

**סטטוס:** כל התכונות הושלמו, כולל סקירת האבטחה הסופית; בהכנה לפריסה הראשונה לייצור.

**בקצרה:** מערכת לניהול ועד בית של בניין בן 21 דירות בישראל. הוועד מנהל בה את הגבייה, ההוצאות, ייבוא דפי הבנק, הדוחות וההודעות לדיירים. כל בעל דירה רואה בפורטל משלו את היתרה שלו ואת סטטוס כל חודש, מוריד קבלות ומסמכים מאומתים ב-QR ופותח קריאות שירות. הכסף נשמר באגורות שלמות ביומן תנועות שאי אפשר לערוך, כל פעולה כספית רצה בשרת בתוך טרנזקציה ונרשמת ביומן הביקורת, והמנהל נכנס עם אימות דו-שלבי שנבדק בשרת. ההודעות לא יוצאות בשבת, בחג ובשעות השקט.

</div>

## Background

The committee ran its finances on spreadsheets and reconciled the bank statement by hand, and residents had to ask the committee for their balance. The goal was one system for the committee, with self-service and transparency for the owners.

A full-stack web application that runs the finances and the day-to-day communication of one residential building: a 21-apartment building in Israel with 3 entrances, 25 residential units and 4 split apartments. The committee (ADMIN) manages collection, expenses, bank statements, reports and notifications. Every apartment owner (OWNER) gets a mobile-first portal with their own balance, month statuses, receipts and service calls.

The interface is in Hebrew, right to left, and designed for elderly, non-technical users: large type, 44px tap targets, and statuses that never rely on colour alone. Code and comments are in English.

> All screenshots below come from the local Firebase emulators with generated demo data (`npm run qa:screens`). No real building, resident or bank data appears in them.

![Admin dashboard](docs/screenshots/admin-dashboard.png)

---

## Contents

- [Who it is for](#who-it-is-for)
- [Features](#features)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [Key design decisions](#key-design-decisions)
- [Security](#security)
- [Testing](#testing)
- [Running locally](#running-locally)
- [Project status and roadmap](#project-status-and-roadmap)
- [How it was built](#how-it-was-built)

---

## Who it is for

- **The committee (one admin role):** keeps the books, records payments, imports the monthly bank file, pays expenses, sends reminders and publishes reports, without spreadsheets.
- **Apartment owners:** see what they owe or have prepaid, month by month, pay by card (once a provider is connected), download receipts and debt-status documents, and report problems in the building.

The system is deliberately built for **one building**. Multiple buildings, renters, per-apartment rates and extra roles are out of scope.

## Features

### Admin side
- **Dashboard:** committee balance (system balance next to the last bank closing balance), current-month collection, arrears and pending standing orders, an action list (missing bank import, new service calls, overdue standing orders, apartments in arrears) and a per-entrance status board.
- **Calendar and payments table:** a year × month grid for all 21 apartments, grouped by entrance, with a status in every cell and a daily movements view for each month. On phones it switches to a one-month view.
- **Owner cards:** balance, month grid, payment history with receipts, contact details and phone type, authorized users, ownership and occupancy history.
- **Data entry:** single-payment form with a live allocation preview (balance and covered months before and after), and a quick-entry grid for many apartments at once.
- **Ownership change wizard:** open debt stays with the departing owner; credit is refunded or, for multi-apartment owners, moved to the remaining apartments.
- **Apartment X-ray:** the full timeline of an apartment: owners, occupancy, charges, payments, cancellations and refunds.
- **Expenses and annual budget:** expenses with attached invoices, recurring expenses with an alert when they are missing from the bank file, and an automatic budget (expected income from rates × multipliers, expected expenses from recurring + average variable) compared with actual.
- **Service calls, announcements, building documents** and a **read-only audit log** of every admin action with before and after values.

### Owner side
- Balance card (debt, credit or balanced), covered-until month, per-apartment drill-down for owners of several apartments.
- Year × month grid with tap-to-open month details (charges, allocated payments, cancellations).
- "How to pay" with the committee's bank details and a copy button; card payment when enabled.
- Receipts, a personal payments report and published monthly reports in a transparency area.
- One-button debt-status document: a no-debt certificate when nothing is owed, otherwise a debt statement.
- Service calls with photo upload and a "me too" button on similar open calls; profile and authorized family members.

### Ledger and allocation
- An **append-only ledger** per apartment: monthly charges, special charges, payments, cancellations, refunds and adjustments. Nothing is edited or deleted; corrections are counter-entries.
- A **pure, deterministic allocation function** turns ledger entries, rates, occupancy and ownership periods into a status for every apartment and month. Payments cover their exact amount, oldest open charge first, across all of an owner's apartments.
- **Payment window:** unpaid months up to and including next month are debt; 2–12 months ahead are open for prepayment; beyond 12 months they cannot be paid. Rate increases and special charges on prepaid months pull credit from the farthest prepaid months and notify the owner.
- **Standing orders** create an expected payment on their day, which is confirmed by the bank import or by the admin; accounts waiting for one get no debt reminders.

### Split apartments
Four apartments are split into two units. Each unit has a dated occupancy history, and one shared function derives the monthly multiplier from it: ×2 when both units are occupied, ×1 when one is empty, ×1.5 for a half-rate transition month. Retroactive occupancy changes recalculate charges from the chosen month on and re-allocate payments, with a confirmation that shows the charge before and after.

### Receipts and verified documents
- A numbered PDF receipt for every confirmed payment, plus no-debt certificates and debt statements, generated on the server with PDFKit, embedded Hebrew fonts and app-side bidirectional text handling.
- Every document carries a **QR code** with a random, HMAC-signed token. The public verification page shows only valid / cancelled / not found, document type, number, amount and date: no personal data. Cancelling a payment flips its receipt to "cancelled".

### Card payments (infrastructure)
A provider-agnostic interface: hosted payment page, signed webhook and a payment intent stored before redirect. The fee is grossed up so the committee receives the exact net amount (`gross = ceil(net / (1 − feeRate) + fixedFee)` in integer agorot). The ledger records the net, the receipt shows dues + fee = total. Webhooks are idempotent and amount-checked. A mock provider is used for development and cannot run in production.

### Notifications
- Every notification goes **by email and by one phone channel**, chosen by the owner's phone type: WhatsApp template messages for smartphones, or a Hebrew text-to-speech voice message for kosher phones and landlines (amounts and dates read as words, the message repeated once).
- A rules engine the admin edits without code: audience, timing (day of month, days before month end, or an event), template variables and starter templates.
- **No sending on Shabbat or Yom Tov** (computed with `@hebcal/core` for the building's city) and **no sending during admin-defined quiet hours**: messages are postponed to the next allowed time.
- Per-channel retries, idempotency, a send log, and a preview of the exact text on every channel. Multi-apartment owners get one combined message.
- Publishing a debtor's name is never automatic: it requires months of arrears, a recorded prior warning, per-case admin approval with re-authentication, and an audit entry.

### Reports
Income and expenses, expenses by type, debtors (per entrance), special charges and their collection, budget vs actual, and bank reconciliation, each exported to a designed right-to-left PDF and to Excel. An anonymous monthly report is prepared on a set day, previewed and approved by the admin, and published to the owners.

### Excel and bank import
- **Initial setup from Excel:** a generated, pre-filled RTL template; strict validation (blocking errors, warnings, valid rows) in the browser and again on the server; idempotent re-runs.
- **Monthly bank file** (PDF, Excel or CSV) through a configurable column mapping. Rows are classified as expense, matched income, duplicate or unmatched, de-duplicated by a row fingerprint, and matched through learning rules. One transfer can be split across several owners. Nothing is recorded before the admin approves the summary, and the commit is resumable and idempotent per row.

## Screenshots

| Sign-in | Payments calendar |
|---|---|
| ![Sign-in screen](docs/screenshots/login.png) | ![Year × month payments calendar](docs/screenshots/admin-calendar.png) |

| Income and expenses report | Messaging with per-channel preview |
|---|---|
| ![Income and expenses report](docs/screenshots/admin-report.png) | ![Messaging screen](docs/screenshots/admin-messages.png) |

| Owner portal, desktop | Owner portal, phone |
|---|---|
| ![Owner home on desktop](docs/screenshots/owner-home-desktop.png) | ![Owner home on a phone](docs/screenshots/owner-home-phone.png) |

## Architecture

```
Browser (React 19 + TypeScript, Vite, Tailwind CSS v4, PWA)
   │  Firebase Auth ID token on every /api request
   ▼
Node.js + Express server (TypeScript, Cloud Run)
   │  access policy → route → domain function → Firestore transaction
   ├── Cloud Firestore   ledger, summaries, audit log, settings
   ├── Cloud Storage     receipts, certificates, invoices, photos (private)
   └── Providers         email / WhatsApp / voice / card, behind adapters (mock until configured)
Cloud Scheduler ──► POST /api/jobs/dispatch-notifications (secret header, every 15 minutes)
```

| Layer | Technology |
|---|---|
| Front end | React 19, TypeScript, Vite, Tailwind CSS v4, lucide-react, `@hebcal/core` for Hebrew dates |
| Server | Node.js, Express, `firebase-admin`, `@google-cloud/firestore` |
| Data | Cloud Firestore (named database), Cloud Storage |
| Auth | Firebase Auth (Google sign-in and passwordless email link), TOTP via `otpauth` |
| Documents | PDFKit, `bidi-js`, `qrcode`, ExcelJS, `pdf-parse` for bank statements |
| Tests | Node's built-in test runner, Firebase Emulator Suite, `@firebase/rules-unit-testing`, Playwright (headless Chromium) |

**Code layout**

| Folder | Contents |
|---|---|
| `src/domain/` | Pure business logic with no Firebase dependency: allocation, payment window, occupancy, apartment labels, bank parsing and classification, import validation, fees, notification rules and send windows, reports |
| `src/components/` | Admin, owner, public (verification page) and shared UI |
| `server/routes/` | HTTP endpoints, one file per area |
| `server/lib/` | Access policy, sessions, summaries, dispatcher, PDF engine, bank commit, rate limiting |
| `tests/` | Unit, API and security-rules tests on the emulators |
| `e2e/` | Browser tests, screenshot walkthrough, read-cost measurement |
| `docs/` | Specification, design system, data model, admin guide (Hebrew) |

## Key design decisions

- **Money is integer agorot.** Every amount is stored and computed as an integer number of agorot (1 ₪ = 100 agorot). Halves round up to a whole agora; there is no floating point anywhere in the money path.
- **Append-only ledger.** Entries are never changed or removed. A cancelled payment stays visible as cancelled, and a counter-entry restores the debt. This keeps the history auditable and makes every balance reproducible.
- **One source of truth for payment status.** Month statuses come only from the pure allocation function and are stored in per-owner summaries. No screen computes a status itself, so the calendar, owner card, owner portal, reports, reminders, certificates and card-payment limits always agree.
- **One source of truth for occupancy.** Split-apartment occupancy lives only in a dated history, read through one function by charges, allocation, summaries, reports, PDFs and every screen. An earlier design kept a "current" copy as well, and screens disagreed; it was removed.
- **Summaries updated in the same transaction.** Every ledger write also updates the owner summary, the building summary and the monthly report aggregate inside the same Firestore transaction. A consistency check and a rebuild action compare them with a full recompute.
- **Low read cost by design.** Screens read precomputed summaries, never scan the ledger, paginate by 50 and use no realtime listeners on large collections. Reads per screen were measured on five years of generated data (for example, the admin dashboard costs about 60 reads), so a heavy day stays far inside the free daily quota.
- **The browser never writes data.** Every write, financial or not, goes through a server endpoint in a transaction with an audit entry. Firestore and Storage rules deny all client writes.
- **Server-side access policy, deny by default.** Every `/api` route is listed in one policy table (`public`, `signedIn`, `member`, `admin`). An unlisted route is admin-only, and a test fails if a route has no explicit rule or the public allowlist grows. Owners are scoped to their own account on the server; identity comes only from the verified token, never from the request body.
- **Admin TOTP on the server, in every mode.** The second factor is checked on the server for every admin request, including on the local emulators. There is no development bypass.
- **History has a single start date.** The history start month is one setting that the import, year pickers, reports and defaults follow. Every owner starts with a zero balance.

## Security

- **Authentication:** Google or passwordless email link; only pre-registered emails get in. Admin TOTP enrollment by QR code shown once, 8 one-time recovery codes stored only as keyed hashes, the TOTP secret encrypted (AES-256-GCM). Each code works once, 5 wrong codes lock the second factor for 15 minutes, and sign-out revokes the session on every device. A lost authenticator is reset only by a local script, never from the app.
- **Admin session:** an HttpOnly, SameSite=Strict, signed cookie bound to the admin's uid and a server-side session version.
- **Re-authentication** (a fresh code within 5 minutes) for rate changes, payment cancellation, debtor-name publishing, deleting a matching rule, retroactive occupancy changes, cancelling a split and the opening bank balance.
- **Rate limits** on sign-in, TOTP and recovery codes, the public verification page, payment webhooks and owner document issuing. In production the client IP is taken from the trusted end of `X-Forwarded-For`.
- **Uploads** are accepted only when their bytes are a real image or PDF, stored privately in Cloud Storage under unguessable names, and served with a fixed content type, `nosniff`, a sandbox CSP and `no-store`.
- **Privacy:** no owner ID numbers are kept; phone numbers and emails reach only the admin and the owner themselves; responses to owners are scrubbed of other residents' details and admin identity; the public verification page shows no personal data. No card data passes through the system.
- **Errors** shown to users are plain Hebrew sentences; technical details stay in server logs.
- **Production guards:** the server refuses to start in production without its required secrets (or with placeholders), refuses to run development mode against the live database, and development-only routes answer 404 in production. Secrets live only in environment variables.
- **Webhooks and scheduled jobs:** signature verification, timing-safe secret comparison and idempotency keys.

## Testing

All automated tests run on the **Firebase Emulator Suite** (Auth, Firestore, Storage) or an isolated dataset; a guard aborts the run if the emulator hosts are not set, so tests can never reach a live database.

- **Unit and integration tests** (`npm test`, 51 files, 403 tests): the allocation engine and payment window, occupancy and split multipliers, ledger endpoints over HTTP with summaries and audit entries, bank parsing and the resumable bank commit, Excel validation, card fees and webhook idempotency under concurrent deliveries, notification channels, send windows and retries, report figures and exports, PDF text order in right-to-left layouts, and end-to-end business scenarios.
- **Security tests:** every registered API route is called with real emulator tokens as anonymous, owner A, owner B, admin without TOTP session and admin; the real `firestore.rules` and `storage.rules` are evaluated on the emulator.
- **Browser tests** (`npm run test:e2e`, 61 tests): real server and headless Chromium on fresh emulators with the demo seed. The admin signs in with real TOTP codes computed from a test-only secret. Covered: enrollment and recovery codes, payments and receipts, owner documents and QR verification, split-apartment occupancy across screens, entrance numbering, responsive layout at 390px, colours from the palette only.
- **Read-cost measurement** (`npm run seed:volume`, `npm run perf:reads`, `npm run perf:compare`): every screen's Firestore reads and every ₪ amount on five years of generated data, compared before and after a change.
- **Screenshot walkthrough** (`npm run qa:screens`): every admin and owner screen and dialog at 360–1366px, with reports of horizontal overflow, dialog fit and tap targets under 44px.

## Running locally

**Prerequisites:** Node.js 24 and npm 11, Java 21+ (for the Firebase emulators).

```bash
git clone <repository-url>
cd <repository-folder>
npm install
cp .env.example .env      # fill in values; .env is never committed
npm run dev               # emulators + Emulator UI + app on http://localhost:3000
```

`npm run dev` starts the Firestore, Auth and Storage emulators and the app, and seeds an empty emulator with demo data from January 2026. Data is kept between runs in `.emulator-data/`; `npm run dev:reset` clears it.

**Environment variables** (names only; see `.env.example`): `ADMIN_EMAILS`, `ADMIN_SECRET_KEY`, `DOCUMENT_VERIFY_SECRET`, `SCHEDULER_SECRET`, `PUBLIC_APP_URL`. Email, WhatsApp and voice provider keys are optional; without them a mock channel records the messages.

**Signing in on the emulator**
- Owners: the email link is printed in the terminal (demo owners use `@example.com` addresses).
- Admin: sign in with an address listed in `ADMIN_EMAILS`, scan the QR code with an authenticator app, save the recovery codes and enter a code. `npm run admin:reset-totp` resets the enrollment.

**Other commands**

| Command | Purpose |
|---|---|
| `npm test` | Unit, integration and rules tests on the emulators |
| `npm run test:e2e` | Browser tests (one-time: `npx playwright-core install chromium-headless-shell`) |
| `npm run qa:screens` | Screenshots of every screen into `e2e/.output/` |
| `npm run typecheck` | TypeScript check |
| `npm run build` | Production build |
| `npm start` | Production server (`NODE_ENV=production`) |

**Firebase configuration**

`firebase-applet-config.json` holds the web-app settings that both the browser and the server read. In this repository it points to a fake project, `demo-vaad-bayit`, with a named Firestore database `vaad-db`. A `demo-` project id tells the Firebase CLI and SDKs to use the local emulators only, so `npm run dev` and `npm test` work without any real Firebase project or credentials.

To run against your own Firebase project:
1. Copy `firebase-applet-config.example.json` over `firebase-applet-config.json` and fill in the values from the Firebase console (Project settings → Your apps → Web app). The web API key is not a secret, but restrict it to your domains in Google Cloud Console.
2. Set the same project id in `.firebaserc`, and the same database id in the `firestore[0].database` field of `firebase.json`.
3. Deploy the rules and indexes: `npx firebase deploy --only firestore,storage --project <your-project-id>`.
4. Fill in `.env` from `.env.example` (server secrets, admin emails) and provide Google Application Default Credentials for the server.

## Project status and roadmap

**Done:** the full specification through Stage 11. Ledger and allocation, Excel and bank import, owner portal, admin features, receipts and verified documents, notifications, reports, card-payment infrastructure, responsive layout, sign-in security and a final security review. Type check, production build, 403 unit/integration tests and 61 browser tests pass.

**Before launch:**
- Deploy the Firestore indexes and run the launch checklist, including a manual check of TOTP enrollment on a real phone.
- Set up the daily Firestore and Storage backups.
- Connect real providers: email, WhatsApp Business templates, a voice-message provider and a card-payment provider (they run on mocks until then; see [`docs/PROVIDERS.md`](docs/PROVIDERS.md) and [`docs/PAYMENTS.md`](docs/PAYMENTS.md)).

**Later:**
- Matching card-provider deposits in the bank import (designed in `docs/PAYMENTS.md`).
- A public showcase copy of the repository and a separate demo site with sample admin and owner views and demo data only.

## How it was built

I own the product: I wrote the specification, made the product and architecture decisions, and tested every change by hand. The code was written with AI coding agents (first Google AI Studio, then Claude Code) in a branch-per-task, pull-request workflow. Nothing was merged without my review and manual testing (25+ pull requests).

## Documentation

| File | Contents |
|---|---|
| [`docs/SPEC.md`](docs/SPEC.md) | The specification |
| [`docs/DESIGN.md`](docs/DESIGN.md) | Design system: palette, typography, status matrix, layout rules |
| [`docs/DATA_MODEL.md`](docs/DATA_MODEL.md) | Firestore collections and fields |
| [`docs/ADMIN_GUIDE.md`](docs/ADMIN_GUIDE.md) | Guide for the committee (Hebrew) |
