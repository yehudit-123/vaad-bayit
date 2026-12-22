=== A. SPECIFICATION ===

A1. Global rules
- All user-facing text in Hebrew, full RTL layout (dir=rtl, lang=he). Code, identifiers and comments in English.
- Mobile-first and fully responsive (phone, tablet, desktop). Installable PWA (manifest + service worker).
- Clean, bright, minimal UI with large fonts and large tap targets, designed for elderly, non-technical users. Use icons only; no photos or illustrations of people.
- UI Design System: Every screen and component strictly adheres to `docs/DESIGN.md` (deep blue palette from the building logo with warm amber accents and sand neutrals, central CSS tokens, Rubik & Assistant typography, arched window signature motif, 44px min tap targets, and full WCAG AA contrast).
- Never convey information by color alone: every status has a color + icon + text label (per `docs/DESIGN.md` status matrix).
- Show Gregorian dates, with the Hebrew date alongside on main views (use @hebcal/core).
- Timezone: Asia/Jerusalem for all date logic.
- System history starts in January 2026 (2026-01). See A3.
- Money: store every amount as an integer number of agorot (1 ILS = 100 agorot). Never use floating point for money. Display as ₪ with 2 decimals.
- Stack: React + TypeScript frontend; Node.js + TypeScript server (Cloud Run); Firebase Auth; Cloud Firestore; Cloud Storage. Scheduled jobs are HTTP endpoints on the server protected by a secret header, to be triggered by Cloud Scheduler.
- Security: the browser NEVER writes financial data directly. All money operations go through server endpoints that run inside Firestore transactions. Firestore security rules deny client writes to all financial collections and restrict reads to the owner's own data.
- Admin identity: must not be hard-coded in client code. Stored in server-side configuration / protected Firestore document, verified on server and in security rules.
- Owner-view switcher: visible only to ADMIN, read-only preview of owner portal; does not grant owner access to admin screens; server/rules strictly enforce roles.
- All secrets and API keys in environment variables, never in client code.
- Implement only the current stage. Never add features that are not in this spec.

A2. Roles
- Exactly two roles: ADMIN (the committee management, shown to users as "ניהול הוועד"; the word "גזבר" is not used anywhere in the app) and OWNER. No other roles.
- In this system the resident is the apartment OWNER. Renters are not modeled.

A3. Building structure
- Building -> 3 entrances (א, ב, ג) -> apartments. Entrances are organizational only: the monthly base rate is uniform for all apartments, and all expenses are shared by all apartments.
- Building composition:
  - Entrance א: 6 apartments, 3 floors x 2 apartments per floor.
  - Entrance ב: 6 apartments; 2 of them split into two units (one on floor 2, one on floor 3) = 8 units.
  - Entrance ג: 9 apartments; 2 of them split into two units (one on floor 1, one on floor 3) = 11 units.
  - Total: 21 apartments, 25 residential units.
- Apartment numbering (per entrance):
  - Apartments are numbered within their entrance: entrance א 1-6, entrance ב 1-6, entrance ג 1-9. Each apartment stores its entrance and its number within the entrance (`entranceNumber`). The two units of a split apartment carry the unit letters a and b.
  - One shared label function (`src/domain/apartmentLabel.ts`) builds the label everywhere (screens, tables, PDFs, notification text, reports, Excel template and import, bank import): "א׳-1" for an apartment, "א׳-a1" and "א׳-b1" for the units of a split apartment. Lists sort by entrance, then by number. The label is written entrance, hyphen, apartment: "א׳-1"; for a unit of a split apartment the letter comes before the number: "א׳-a1", "א׳-b1".
  - The internal apartment id and internal apartment number never change; the ledger, history and every reference keep them. Renumbering moves no data.
  - The admin edits the entrance and number in the building screen (מבנה ואכלוס). Numbers are unique within an entrance (checked on the server, inside the transaction; a clear Hebrew error otherwise). The change is written to the audit log and the owner's summary is updated in the same transaction.
  - Right to left, the label reads: entrance, hyphen, then the apartment ("a1"), on screen and in PDFs. The hyphen stays between them and never moves to the edge, and "a1" never becomes "1a".
  - The three entrances are clearly separated in every view, each with a visible heading ("כניסה א׳" / "כניסה ב׳" / "כניסה ג׳") and a divider or a separate card: the owners screen (בעלי דירות), the apartment cards (מבנה ואכלוס), the calendar, the dashboard, the debtors report (preview, PDF and Excel; one section per entrance with its own totals, the building totals at the end) and every list or picker of apartments or owners (payment window, payment form, quick payment grid, ledger, ownership change, certificates, bank import, reports filter, communications, debtor publishing). An owner with apartments in more than one entrance appears in each of those entrances, with a small note ("גם בכניסה ג׳"); in the debtors report each entrance shows that owner's amounts for the apartments in it.
  - Apartment search accepts the common ways of typing: "א1", "א 1", "א׳ 1", "א-1", "א׳-1", "א-a1" and "a1".
  - The public verification page shows no apartment numbers (A10), so it shows no label.
- History start: the system history starts in January 2026 (2026-01). Nothing earlier is recorded: owners, rates, payments, special charges and unit occupancy start on 2026-01-01 at the earliest (an owner who bought before that is recorded from 2026-01-01). Every owner starts with a zero balance on 2026-01-01: there are no per-apartment or per-owner opening balances. The start month is one system setting (`HISTORY_START_MONTH`), not repeated in the code; the Excel template, import validation, year pickers, reports and the opening bank balance date follow it.
- Split apartments (core concept):
  - An apartment may be SPLIT into two units, a and b (e.g., ב׳-a3 and ב׳-b3). Both units belong to the apartment's single owner; ownership stays at the apartment level.
  - Each unit has an occupancy history: records "OCCUPIED" or "EMPTY" from a month (effective-from month). A unit's state in a month is its latest record from that month or earlier; a unit with no record is occupied. The history is never deleted: a later change replaces the unit's records from its month on, and the replaced records stay in the history, marked as replaced.
  - One shared function (`src/domain/occupancy.ts`) gives a unit's state, the apartment's multiplier and the per-unit charge for any month. Every screen (calendar, owner cards, dashboard, apartment window, owner portal), the charges and allocation, the summaries, the reports, the budget and the PDFs read occupancy only through it. Occupancy is stored only in the occupancy history; nothing reads a stored "current" flag or multiplier.
  - Monthly charge of an apartment = rate x multiplier for that month:
    - not split: x1 (occupied or empty);
    - split, both units occupied: x2;
    - split, one or both units empty: x1;
    - transition month (a unit became occupied or empty during the month): the second unit is charged half or full. The system suggests by the change day (before/after an admin-defined cutoff day, default 15th) and the admin confirms or overrides, so the month multiplier is x1.5 or x2. Half a rate is rounded up to a whole agora: ceil(rate / 2).
  - The admin can split an apartment or cancel a split from a given month; history before the change is preserved.
  - The admin changes a unit's occupancy from a chosen month (see A8). The charges and the allocation are recalculated from that month on; earlier months are unchanged. A change goes through the server in one transaction with the summaries and is written to the audit log. A past month is allowed, with a clear warning, and requires admin re-authentication. Because monthly charges are derived from the occupancy, a retroactive change needs no separate CHARGE_ADJUSTMENT entry.
  - An occupancy change while months are prepaid is handled exactly like a rate increase (pull from the farthest prepaid months + owner notification event).
- Ownership history per apartment: owner account, start date, end date. A departing owner moves to an archive; the new owner starts clean. Past debts and payments stay recorded on the apartment and under the historical owner, never transferred to the new owner.
- Vacancy exemptions are completely prohibited: an apartment pays the regular monthly charge even if vacant. NOT_RELEVANT means strictly: before the ownership start date.

A4. Owner accounts
- An OwnerAccount represents one owner (person or couple) and may own MULTIPLE apartments.
- The account shows a combined view: monthly charge = sum of its apartments' charges (each apartment's charge = rate x its month multiplier), and one shared credit balance. Multi-apartment owners pay the sum of their apartments' multipliers (e.g., two fully occupied split apartments in two entrances = 4 x rate).
- Underneath, the ledger is still kept PER APARTMENT (needed for apartment history, no-debt certificates and sales).
- Selling one apartment: that apartment's state is closed; credit allocated to its future months is transferred to the account's remaining apartment(s).
- An account has one or more authorized users (e.g., spouse, family member), each identified by an email address. An account may have no email at all (it then gets notifications by phone only). Phones are Israeli mobile or landline numbers; the first one gets the notifications. Phone type ("סוג טלפון"): smartphone (סמארטפון – וואטסאפ) or kosher phone or landline (טלפון כשר או קווי – הודעה קולית); the admin sets it in the owner card and, for a new owner, in the ownership-change wizard (pre-filled from the number, editable), the owner in the profile (see A9). The system does not keep owner ID numbers (ת.ז) anywhere: not on screens, in the data, in the Excel template or import, or in documents.

A5. Ledger (core financial model)
- Append-only ledger of entries: MONTHLY_CHARGE, SPECIAL_CHARGE, PAYMENT, PAYMENT_CANCELLATION, REFUND, CHARGE_ADJUSTMENT. Entries are never edited or deleted; corrections are counter-entries.
- Rates table with effective-from month (starting at the history start, 2026-01). Each month's charge uses the rate in effect in that month. Changing the rate requires admin re-authentication.
- Every payment goes into the account's pool (credit). Allocation always covers the OLDEST open charge first (monthly, special, or adjustment), then future months. Multi-apartment accounts: oldest month first across all apartments; within the same month, apartments in ascending internal apartment-number order (the internal number, not the label, so renumbering never changes the allocation). An amount that does not cover a full month marks it PARTIAL.
- Payment window (one shared rule, `src/domain/paymentWindow.ts`; every screen, report, reminder, certificate and payment limit uses the statuses it produces):
  - **Debt**: unpaid months up to and including NEXT month. Every owner must be paid one month ahead. Debt keeps the distinction between "בפיגור" (arrears) and "ממתין להוראת קבע" (covered by an EXPECTED standing-order payment, or next month for an account with an active standing order).
  - **Open ("פתוח לתשלום")**: unpaid months from 2 to 12 months ahead. Not debt; the owner may pay them in advance. Shown in violet tones (never the amber accent).
  - **Closed ("סגור לתשלום")**: months beyond 12 months ahead. They cannot be paid. Shown greyed out and faded, without the split-apartment divider lines.
  - Debt totals (owner and building summaries, dashboard, debtors report and every other report), the no-debt certificate and payment reminders count debt only: open months are never debt and never reminded about.
  - Allocation is unchanged: oldest open charge first, so a payment beyond the debt covers open months in order.
- Prepayment limit: an owner may prepay at most 12 months ahead (the open months). Card payments: "close the debt" pays the debt only (including next month); the maximum is the debt plus the unpaid open months (and never above ₪20,000 per payment), so closed months can never be paid. The owner sees the maximum before paying. Money that has already arrived (manual payments, bank imports, standing orders, initial import) is never refused: it is recorded and allocated as usual, and the admin sees a clear Hebrew warning when part of it lies beyond 12 months ahead.
- Rate increase or multiplier increase (split unit occupied) while months are prepaid: recompute; cover the difference in the nearest months by pulling credit from the farthest prepaid months; notify the owner that coverage was shortened.
- Special charge (one-time, e.g., elevator repair): added to all apartments on top of the monthly charge. If credit exists, it is covered by pulling from the farthest prepaid months (same mechanism) and the owner is notified. Historical special charges can be entered.
- Cancel payment: admin only, reason required. The original payment stays visible as cancelled in that month's record; allocation is recomputed.
- Refund: paid by bank transfer outside the system. The admin records it in the relevant month; it reduces the apartment credit AND is recorded as a building expense in that month.
- Standing orders: the admin defines amount + day of month per account. On that day an EXPECTED payment is created. Accounts with an EXPECTED payment receive no debt reminders. It becomes CONFIRMED by bank-file matching or by manual admin approval. Unconfirmed after N days (admin setting) -> admin alert.
- Credit card (infrastructure only for now): provider-agnostic interface, hosted payment page, webhook confirms the payment automatically. The fee is grossed up so the committee receives the exact net amount: gross = ceil(net / (1 - feeRate) + fixedFee). The owner sees net + fee before paying. Gross vs net: the payer is always shown the full amount paid (gross) with the breakdown "דמי ועד ₪X + עמלת סליקה ₪Y = סה״כ ₪Z" on the receipt, the payment result page, the owner's payment history and the payment notification. Everywhere the committee counts money (ledger, allocation, balances, summaries, all reports, bank reconciliation) the NET amount is used, because the provider deposits the net. Net, fee and gross are all stored on the payment record.
- Allocation is computed by a PURE, deterministic function (ledger entries + rates + split/occupancy multipliers + ownership periods -> per-apartment, per-month status), covered by unit tests. Every confirmed payment enters the pool whatever its date, while charges start at the history start; payments dated before the history start therefore become credit. Month statuses are derived, never stored as the source of truth.
- Month statuses: PAID "שולם" (green, check icon: a paid month in the due window, i.e. past, current and NEXT month), PREPAID "שולם מראש" (light blue, filled, ring check icon: a paid month from two months ahead onward, i.e. an open month, or a closed month covered by money that already arrived), PARTIAL (orange, half icon), DEBT (red, exclamation icon), EXPECTED standing order (cyan dashed outline on white, clock icon), OPEN "פתוח לתשלום" (violet tones, 2-12 months ahead, not debt), CLOSED "סגור לתשלום" (sand and faded, beyond 12 months, no split divider lines), NOT_RELEVANT (muted sand, dash: before ownership start). PARTIAL, DEBT and EXPECTED occur only up to next month (the payment window).
- The PAID / PREPAID label of a paid month comes from the same payment-window rule (`coveredStatusFor` in src/domain/paymentWindow.ts), applied by the allocation and stored in owner_summaries; every screen and document shows the stored status.
- No cash and no checks.

A6. Data entry and bank sync
- Initial setup: export an empty Excel template (pre-filled with the real entrances and 21 apartments / 25 units). The admin fills owners, rates, payment history and special charges, then uploads it. Dates and months before the history start (2026-01) are rejected with a clear Hebrew error, in the validation preview and again on the server. Show a validation preview (valid rows, errors, warnings) and import only after confirmation.
- Owners sheet: a "סוג טלפון" column (סמארטפון / טלפון כשר או קווי, drop-down list). Phones are validated as Israeli mobile or landline numbers; a smartphone's first phone must be a mobile number. An invalid number or type blocks the import with a Hebrew error; a missing type is suggested from the number with a warning; an owner without email is allowed (warning). Older files with the "טלפון כשר" / "ערוץ מועדף" columns are still read.
- Apartments in the Excel template and import are written as labels: "א׳-1" (also accepted: "א1", "א 1"), split units as "ב׳-a3". A plain number without an entrance is rejected with a clear Hebrew error, because numbers repeat across entrances. The template's building sheet has the columns apartment, entrance, number within the entrance, floor, split, units and notes.
- Manual: a single-payment form, and a quick-edit grid to mark payments for many apartments at once.
- Monthly bank file import (PDF/Excel/CSV of the committee's current account at Mizrahi-Tefahot, account "ועד הבית <building name>"). Preset: Mizrahi-Tefahot (מזרחי-טפחות), implemented as a configurable column mapping so other banks can be added. Each row is classified as: EXPENSE (suggest a category from the description), INCOME_MATCHED (via mapping rules), DUPLICATE (already recorded manually, by card, or as an EXPECTED standing order; match by amount, nearby date and account, and confirm the existing entry instead of creating a new one), UNMATCHED (queue for manual assignment). An apartment written in the transfer description is recognized only with its entrance ("א׳-1", "א1", "כניסה ב דירה 3", "ב׳-a3"); a bare number ("דירה 7") is not used for matching.
- Learning mapping rules: every manual assignment saves a rule (payer text -> owner account). Rules are editable and deletable.
- One bank transfer paying for several different owner accounts: a rule can point to several accounts and the admin sets the split before approval. The original bank row stays one unit.
- Nothing is finally recorded before the admin approves the import summary.

A7. Owner portal
- Login: Google sign-in OR passwordless email link. Only emails pre-registered by the admin as authorized users can access; anyone else sees a polite screen saying they are not registered and should contact the committee. Remember me on personal devices.
- Owners see ONLY their own account's data, and only from their ownership start date.
- Dashboard: current balance (debt or credit), covered-until month, combined view for multi-apartment accounts with per-apartment drill-down (including split apartment multiplier status: e.g., 2 units occupied x2), and a Pay button (disabled until a payment provider is configured).
- Year x month grid with statuses; tapping a month shows details (charges, allocated payments, cancellations); special charges in a separate row.
- "איך משלמים" on the payments screen: the committee's bank details from the building settings (bank, branch, account number, account name), with a copy button for the account number and a note to state the apartment number in the transfer; if online payment is on, a note that the owner can also pay online. The admin enters branch, account number and account name in the building settings (מבנה ואכלוס).
- Profile: edit name, phones, email, phone type (סמארטפון – וואטסאפ / טלפון כשר או קווי – הודעה קולית).
- Service calls: open with description, entrance, location and optional photo. Before submitting, show similar open calls in the same entrance with a me-too button. Track status and get notified on status changes.
- Committee announcements.
- Transparency area (admin can enable/disable): anonymous monthly income/expense reports, personal payment report, download own receipts.
- Debt-status document: one button, "הפקת אישור מצב חוב". The owner picks the apartment when they own more than one; the date is always today. No debt -> the no-debt certificate (same rules, numbering and QR as the admin's). Open debt -> a debt statement (see A10). Only for the owner's own apartments (checked on the server). At most 5 documents per owner account per day; after that a clear Hebrew message.

A8. Admin
- Admin login with Google/email + second factor (TOTP authenticator app), checked on the server for every admin request, in every mode (also on the emulators; there is no bypass and no code fill-in button). The TOTP secret/QR is shown only once during enrollment, never on the login screen. 8 one-time recovery codes are shown once at enrollment (only their hashes are stored). A lost phone without recovery codes is handled by a local reset script, never by a button in the app.
- Re-authentication for sensitive actions (a fresh TOTP code when the last one is more than 5 minutes old): rate change, payment cancellation, publishing a debtor's name, deleting a mapping rule, retroactive occupancy changes, cancelling a split, changing the opening bank balance.
- Dashboard: committee balance, total open debt, number of apartments in arrears, pending tasks (unmatched bank rows, unconfirmed expected payments, new service calls).
- Opening bank balance ("יתרת פתיחה בבנק"): a building setting with an amount and a date (default 2026-01-01, the history start), entered once by the admin. Changing it requires re-authentication and is written to the audit log. The system (committee) balance is the opening balance plus all income minus refunds and expenses dated on or after the opening date; the dashboard, the transparency area and the bank reconciliation use this balance. Until the opening balance is set, the bank reconciliation shows a clear notice that it is missing.
- Manage apartments, split units, owner accounts, authorized users (every change through a server endpoint, in a transaction with the audit log; the owners screen links only apartments without an owner), ownership changes (guided flow: open debt stays on the departing owner; credit is refunded by bank transfer or, for multi-apartment owners, transferred), occupancy history, and standing orders.
- Mark an apartment as split, record occupancy changes per unit, view occupancy history, split / cancel split from a month.
- Occupancy control: in the apartment window (מבנה ואכלוס), the split-apartments list and the owner card, each unit of a split apartment shows "מאוכלסת" or "ריקה" for the current month, with a "שינוי" button. The change dialog takes the new state, the month it applies from (default: this month), an optional half-rate transition month and a reason. Its confirmation shows how the apartment's monthly charge changes (for example x1 (₪140) ← x2 (₪280)), following the split-apartment rule in A3. A past month shows a warning that the charges from that month on are recalculated and payments re-allocated.
- Demo seed tab: available only in a development build on the Firebase emulators, with a confirmation dialog; the seed endpoints refuse the live database and do not exist in production.
- Apartment X-ray: full history since system start (2026-01): all owners, units occupancy, charges, payments, cancellations, refunds, special charges.
- Expenses: manual or from the bank file, with category and attached invoice (image/PDF). Recurring expenses are defined once, with an alert if missing from the bank file. Gardening and cleaning are one expense category, "גינון וניקיון": one supplier does both for ₪2,000 a month (one recurring expense). Annual budget computed automatically (expected income = sum of rates x active apartment multipliers; expected expenses = recurring + average variable) vs actual.
- Service calls: status NEW -> IN_PROGRESS -> DONE, internal notes, who and when. A status change notifies the opener and me-too users.
- Documents: folders and search for invoices, insurance policies and protocols. Invoices attached to expenses are saved here automatically.
- Audit log: every admin action (what, when, before and after values). View-only, cannot be deleted.
- Calendar "פירוט תנועות החודש": lists every money movement of the selected month (confirmed payments by payment date and expenses of the month), each with its date, sorted by date, with income and expense totals; 50 rows at a time. Clicking a day shows only that day. The sticky apartment and owner columns never cover a month column.

A9. Notifications engine
- The admin creates, edits, deletes and schedules rules without code. Rule = audience (all / in arrears / arrears of at least Y months / specific account) + timing (day of month, N days before month end, or event: payment received, rate changed, special charge, occupancy changed, service call updated) + type (personal / general / anonymous general) + template with variables {name}, {debt_amount}, {months_in_arrears}, {unpaid_count}, {covered_until}. Rules and admin messages do not choose a channel: every notification goes by the channels below.
- Channels: every notification (every type, every owner) is sent by email AND by one phone channel.
  - Email is always the primary channel.
  - Phone channel by the owner's phone type: smartphone -> WhatsApp Cloud API (1:1 approved template messages only; automated sending to WhatsApp groups is NOT possible); kosher phone or landline -> a voice message through an Israeli provider (Hebrew text-to-speech, short and clear, amounts and dates read naturally, the message repeated once). SMS is not used.
  - An owner with no email still gets the phone channel; the email part is logged as "חסרה כתובת מייל" (not as an error). An owner with no phone gets the email only. The admin sees the owners missing an email or a phone number on the notifications screen (שליחת הודעות).
  - The dispatcher sends each channel separately, with its own status, retries (3 attempts: after 15 and 60 minutes) and send-log entry. Shabbat, Yom Tov and quiet hours apply to every channel.
  - The admin's message preview (manual send and rule editor) shows the exact text of each channel: email, WhatsApp, voice script.
  - Channels sit behind a generic adapter interface so a provider can be swapped. Providers stay on a mock until real accounts exist; docs/PROVIDERS.md lists what each real provider needs (environment variable names only).
- Building WhatsApp group: the system prepares the text and the admin sends it manually with a Share to WhatsApp button (wa.me share link).
- Built-in starter templates: gentle month-end reminder, staged personal arrears reminders, anonymous X apartments have not paid, rate increase / special charge / occupancy multiplier notice, payment receipt, service-call update.
- Publishing a debtor's name: only after Y months of arrears AND a recorded prior personal warning. Never automatic: the system surfaces the case, the admin approves each case individually, then shares it via the manual WhatsApp share. Logged in the audit log.
- Global send rules: no sending from Shabbat/holiday entry until exit (computed with @hebcal/core for the building's city); messages scheduled into a blocked window are postponed to the next allowed time; admin-defined quiet hours at night; no debt reminders for accounts with EXPECTED payments; multi-apartment accounts receive ONE combined message (per channel); send log (what, to whom, channel, delivery status), one entry per channel.

A10. Receipts and verified documents
- Every confirmed payment generates a PDF receipt (Hebrew title: קבלה; the committee is not a registered business, these are not tax invoices): receipt number, apartment(s), name, amount, method, date, months covered (per-apartment breakdown for multi-apartment accounts). Sent to the owner.
- No-debt certificate per apartment as of a date (for apartment sales); can only be issued when the apartment has no debt. Issued by the admin (any date) or by the owner in the portal (today, see A7).
- The admin's window on the owner card ("אישור מצב חוב") has ONE button, "הפקת אישור מצב חוב (PDF + QR)", like the owner portal: for the chosen apartment and date the server issues the no-debt certificate when there is no open debt, or the debt statement when there is, and the window says which document was issued.
- Debt statement ("מסמך מצב חובות", numbered DEBT-YYYY-NNNNN, its own counter) per apartment as of a date; can only be issued when the apartment HAS open debt. Same layout, fonts, header and QR as the no-debt certificate, but its title, badge and text say clearly that open debts to the house committee exist as of the date, so it can never be mistaken for a no-debt certificate. Contents: a table of the open months and special charges (month, required, paid, remaining, status "בפיגור" or "ממתין להוראת קבע"), the total debt, and how to pay (the bank from the building settings; if online payment is on, a note that the owner can pay in the portal). Debt follows the payment window (A5): it includes next month. Issued by the owner in the portal (A7) or by the admin from the owner card.
- Every no-debt certificate and debt statement, whoever issued it, is listed in the admin documents screen (with who issued it) and written to the audit log.
- Every document carries a QR code to a public verification page. The QR contains a random, HMAC-signed token (not a sequential id). The page shows only: valid / cancelled / not found, document type, document number, amount and date (for certificates and debt statements also the as-of date; for a debt statement the amount is the open debt and the page notes that it is not a no-debt certificate). No personal contact data.
- PDFs are generated on the server with PDFKit and embedded Hebrew fonts (server/lib/pdf), with right-to-left text handled by the app (bidi-js). No headless browser is used.

A11. Reports
- Admin report generator: filter by date range, entrance, apartment and type. Built-in reports: income and expenses, expenses by category, debtors list (by amount and months), special charges and their collection status, budget vs actual, bank reconciliation (system balance vs bank balance). Export to designed PDF and to Excel (ExcelJS).
- Automatic anonymous monthly report (no names), sent on an admin-defined date (respecting Shabbat/holiday blocking) and shown in the transparency area. The admin can preview and approve, or allow auto-send.

A12. Security and privacy
- No card data is ever stored in or passed through the system.
- Server-side authorization on every endpoint; owners can access only their own account.
- No owner ID numbers are kept (A4). Admin TOTP secrets are encrypted (AES-256-GCM) and recovery codes stored as keyed hashes. HTTPS only. Phone numbers and email addresses are visible only to the admin and to the owner's own account. Daily automatic backup of Firestore and Storage to a separate bucket with retention.
- Rate-limit login and verification endpoints.
- Uploaded files are accepted by their content (images and PDFs are recognised by their bytes) and served with a fixed type, never rendered as a web page. Errors never show technical details (A14).

A13. Out of scope (do NOT build): multiple buildings, renters, per-apartment or per-entrance rates (multiplier is solely derived from split status and occupancy), vacancy exemptions (no exemptions), extra roles, supplier management, reserve fund, price lock for prepaid months, inbound phone IVR, voting/surveys, cash/checks.

A14. Error messages
- Every error a user sees, on every screen, is a plain Hebrew sentence that says what happened and what to do. Never an HTTP status ("שגיאת שרת 400"), an API path, an error code or a technical English exception text.
