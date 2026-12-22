# Notification providers (SPEC A9)

Every notification goes to the owner by **email** (always the primary channel) and, in addition, by **one phone channel** chosen by the owner's phone type:

| Phone type (`phoneType`) | Phone channel | Number accepted |
|---|---|---|
| `smartphone` (סמארטפון – וואטסאפ) | WhatsApp 1:1 template message | Israeli mobile, 05X-XXXXXXX |
| `kosher_or_landline` (טלפון כשר או קווי – הודעה קולית) | Voice message (Hebrew text-to-speech) | Israeli mobile or landline (02/03/04/08/09, 07X) |

SMS is not used.

Until a real account exists, every channel runs on the **MockChannel**: the message is recorded in the send log with status `mock` and nothing leaves the system. A channel switches to its real provider by itself once all of its required environment variables are set; an empty or whitespace-only value counts as unset.

This file lists only environment variable **names**. Never commit values. Set them as secrets in Cloud Run.

## Where the code is

- Channel adapters: `server/lib/notificationChannels.ts`. Every channel implements `NotificationChannelAdapter` (`isConfigured()`, `send(payload)`). The voice channel wraps any `VoiceMessageProvider` (`sendVoiceMessage(phoneInternational, hebrewScript)`). To swap a provider, write a new adapter or voice provider and register it in `createDefaultChannelRegistry()`; the dispatcher does not change.
- Per-channel sending, status, retries and log entries: `server/lib/notificationDelivery.ts`.
- The texts (identical in the admin preview and in what is sent): `src/domain/notificationChannelTexts.ts`.
- Which channels an owner gets: `src/domain/notificationChannelPlan.ts`.

## 1. Email (primary channel)

Current adapter: **Resend** (`EmailChannelAdapter`).

| Variable | Required | Purpose |
|---|---|---|
| `RESEND_API_KEY` | yes | API key |
| `NOTIFICATION_FROM_EMAIL` | recommended | Sender address on a domain verified at the provider |

What the account needs:
- A sending domain verified at the provider (SPF and DKIM records in the domain's DNS), so mail is not marked as spam.
- The sender address in `NOTIFICATION_FROM_EMAIL` on that domain.
- Attachments: receipts and the monthly report PDF are attached to the email only.

Message: subject = the notification title; text = the message followed by "בברכה, ועד הבית <שם הבניין מההגדרות>".

## 2. WhatsApp Business API (smartphone owners)

Current adapter: **WhatsApp Cloud API by Meta** (`WhatsAppCloudAdapter`, Graph API `v21.0`).

| Variable | Required | Purpose |
|---|---|---|
| `WHATSAPP_CLOUD_ACCESS_TOKEN` | yes | Permanent system-user access token |
| `WHATSAPP_PHONE_NUMBER_ID` | yes | The sending number's id |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | for delivery status | Token you choose; entered in the Meta webhook settings |
| `WHATSAPP_APP_SECRET` | for delivery status | App secret, used to verify the webhook signature |

What the account needs:
- A Meta Business account (business verification), a WhatsApp Business account and a phone number registered to it, which is not used in the regular WhatsApp app.
- A permanent access token of a system user with permission to send messages.
- Webhook: `https://<server>/api/webhooks/whatsapp`, subscribed to `messages` (delivery status), with the verify token above.
- **An approved message template for each notification type**, in Hebrew (`he`), category *Utility*. The system sends only templates (1:1); automatic sending to WhatsApp groups is not possible. Template names and variables, in this order:

| Notification | Template name | Body variables ({{1}}, {{2}}, ...) | Header |
|---|---|---|---|
| Payment receipt (`receipt-issued`) | `vaad_payment_receipt` | name, amount, apartments, receipt number, covered until | Document (receipt PDF), when the server has a public URL for it |
| Rate change (`rate-changed`) | `vaad_rate_changed` | name, new rate, effective month, apartments | — |
| Special charge (`special-charge-added`) | `vaad_special_charge` | name, charge name, total amount, month, apartments | — |
| Prepaid coverage shortened (`coverage-shortened`) | `vaad_coverage_shortened` | name, apartments, previous covered-until, new covered-until, reason | — |
| Service call update (`service-call-updated`) | `vaad_service_call_update` | name, location, new status, description | — |
| Scheduled rule message (`rule-scheduled`, personal / general) | `vaad_scheduled_rule` | name, message text | — |
| Scheduled anonymous message (`rule-scheduled`, anonymous general) | `vaad_anonymous_reminder` | name, message text | — |
| Message sent by the admin (`manual-message`) | `vaad_manual_notice` | name, message text | — |
| Monthly report (`monthly-report`) | `vaad_monthly_report` | message text | — |
| Other events (e.g. `standing-order-unconfirmed`) | `vaad_general_notice` | name, apartments, message text | — |
| Admin test of a rule | `vaad_admin_test` | admin name, message text | — |

Notes for the templates:
- The approved template text must match the wording the system shows in the admin preview (the WhatsApp block). A rejected or missing template fails at Meta; the channel is then retried and finally logged as failed, while the email is unaffected.
- Templates whose variable is a whole message text: Meta limits a variable to one paragraph (no line breaks) and requires fixed text around it.

## 3. Voice messages for Israel (kosher phone or landline owners)

Current provider: **TextMe** (`TextMeVoiceProvider`). Its endpoint and request format must be checked against the provider's documentation when the account is opened. Any Israeli provider of Hebrew text-to-speech calls can replace it behind `VoiceMessageProvider`.

| Variable | Required | Purpose |
|---|---|---|
| `TEXTME_API_KEY` | yes | API key |
| `TEXTME_USER` | yes | Account user name |
| `TEXTME_SOURCE` | recommended | Caller ID shown to the owner (a number registered to the account) |

What the account needs:
- Outgoing voice calls to Israeli mobile **and landline** numbers, with Hebrew text-to-speech (`he-IL`); kosher phones must be reachable (no SMS, no data).
- An approved caller ID (`TEXTME_SOURCE`), so owners recognise the committee's calls.
- The script is plain Hebrew text (`src/domain/notificationChannelTexts.ts`): a short opening, the message with amounts, dates and apartments written as words ("150 שקלים", "14 בדצמבר 2026", "3 בכניסה ב׳"), the message repeated once, and a closing. Check with the provider that it reads numbers in Hebrew.
- Ask the provider about: a delivery or answer status (webhook or query), behaviour on no answer / busy (the system itself retries a failed send twice: after 15 and 60 minutes), and the maximum script length.

## Rules that apply to every channel

- Shabbat, Yom Tov and the admin's quiet hours (default 21:00–08:00): nothing is sent; every channel is postponed to the next allowed time.
- Each channel is sent, logged (`notification_send_log`, one entry per channel) and retried on its own: up to 3 attempts, then `failed`.
- An owner without an email gets only the phone channel; the email entry is logged as `skipped` with "חסרה כתובת מייל" (not an error). An owner without a phone gets only the email. The admin sees these owners on the שליחת הודעות screen.
