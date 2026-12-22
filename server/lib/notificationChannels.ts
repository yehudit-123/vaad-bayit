import crypto from 'node:crypto';
import type {
  ChannelConfigStatus,
  NotificationChannelType,
  NotificationSendPayload,
  NotificationSendResult
} from '../../src/types/notifications';
import { parseIsraeliPhone } from '../../src/domain/israeliPhone';
import type { DeliveryChannel } from '../../src/domain/notificationChannelPlan';

/**
 * Common adapter interface for all Stage 8a notification delivery channels.
 */
export interface NotificationChannelAdapter {
  readonly channelName: NotificationChannelType;
  readonly providerName: string;
  isConfigured(): boolean;
  send(payload: NotificationSendPayload): Promise<NotificationSendResult>;
}

/**
 * Generic voice-message provider contract (Hebrew text-to-speech call to an Israeli number).
 * Any Israeli provider can be plugged in behind it without changing the dispatcher.
 */
export interface VoiceMessageProvider {
  readonly providerName: string;
  isConfigured(): boolean;
  sendVoiceMessage(phoneInternational: string, hebrewScript: string): Promise<{ providerMessageId: string }>;
}

/**
 * Normalizes Israeli local numbers (e.g. 050-0000001 -> 972500000001) for WhatsApp/SMS/Voice APIs.
 */
export function normalizeIsraeliPhone(raw?: string): string | null {
  return parseIsraeliPhone(raw)?.international ?? null;
}

/**
 * 1. MockChannel — default when provider keys are not configured.
 * Records the message cleanly in the send log without making external network calls.
 */
export class MockChannelAdapter implements NotificationChannelAdapter {
  readonly channelName: NotificationChannelType = 'mock';
  readonly providerName = 'MockChannel';

  isConfigured(): boolean {
    return true;
  }

  async send(
    payload: NotificationSendPayload,
    requestedChannel: NotificationChannelType = 'mock'
  ): Promise<NotificationSendResult> {
    return {
      ok: true,
      channel: 'mock',
      requestedChannel,
      provider: this.providerName,
      status: 'mock',
      providerMessageId: `mock_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`
    };
  }
}

export const DEFAULT_WHATSAPP_GRAPH_API_VERSION = 'v21.0';

/**
 * Reads an optional env var cleanly; empty or whitespace-only values are strictly treated as unset.
 */
function readOptionalEnv(key: string): string {
  const raw = process.env[key];
  if (typeof raw !== 'string') return '';
  return raw.trim();
}

/**
 * 2. WhatsApp Cloud API adapter (Meta Graph API).
 * Strictly sends 1:1 pre-approved template messages only (template name + variables),
 * with optional PDF receipt document header.
 */
export class WhatsAppCloudAdapter implements NotificationChannelAdapter {
  readonly channelName: NotificationChannelType = 'whatsapp';
  readonly providerName = 'WhatsAppCloudAPI';
  private readonly apiVersion = DEFAULT_WHATSAPP_GRAPH_API_VERSION;

  private get accessToken(): string {
    return readOptionalEnv('WHATSAPP_CLOUD_ACCESS_TOKEN');
  }

  private get phoneNumberId(): string {
    return readOptionalEnv('WHATSAPP_PHONE_NUMBER_ID');
  }

  isConfigured(): boolean {
    return this.accessToken.length > 0 && this.phoneNumberId.length > 0;
  }

  buildTemplateRequestBody(payload: NotificationSendPayload, toPhone: string): Record<string, any> {
    const components: Array<Record<string, any>> = [];

    // Attach PDF receipt document in template header when available
    if (payload.pdfAttachment?.documentUrl) {
      components.push({
        type: 'header',
        parameters: [
          {
            type: 'document',
            document: {
              link: payload.pdfAttachment.documentUrl,
              filename: payload.pdfAttachment.fileName
            }
          }
        ]
      });
    }

    if (payload.templateVariables && payload.templateVariables.length > 0) {
      components.push({
        type: 'body',
        parameters: payload.templateVariables.map((val) => ({
          type: 'text',
          text: String(val)
        }))
      });
    }

    return {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: toPhone,
      type: 'template',
      template: {
        name: payload.templateName,
        language: { code: 'he' },
        ...(components.length > 0 ? { components } : {})
      }
    };
  }

  async send(payload: NotificationSendPayload): Promise<NotificationSendResult> {
    const phone = normalizeIsraeliPhone(payload.phone);
    if (!phone) {
      return {
        ok: false,
        channel: 'whatsapp',
        requestedChannel: 'whatsapp',
        provider: this.providerName,
        status: 'failed',
        errorMessage: 'מספר טלפון חסר או לא תקין לשליחת וואטסאפ'
      };
    }

    const requestBody = this.buildTemplateRequestBody(payload, phone);
    const endpoint = `https://graph.facebook.com/${this.apiVersion}/${encodeURIComponent(this.phoneNumberId)}/messages`;

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(requestBody)
      });
      const json: any = await response.json().catch(() => ({}));
      if (!response.ok) {
        return {
          ok: false,
          channel: 'whatsapp',
          requestedChannel: 'whatsapp',
          provider: this.providerName,
          status: 'failed',
          errorMessage: json?.error?.message || `WhatsApp Cloud API HTTP ${response.status}`
        };
      }
      return {
        ok: true,
        channel: 'whatsapp',
        requestedChannel: 'whatsapp',
        provider: this.providerName,
        status: 'sent',
        providerMessageId: json?.messages?.[0]?.id || `wamid_${Date.now()}`
      };
    } catch (err: any) {
      return {
        ok: false,
        channel: 'whatsapp',
        requestedChannel: 'whatsapp',
        provider: this.providerName,
        status: 'failed',
        errorMessage: err?.message || 'שגיאת תקשורת מול WhatsApp Cloud API'
      };
    }
  }
}

/**
 * 3a. TextMe voice messages: first implementation of VoiceMessageProvider.
 * The endpoint and request format must be checked against the provider's documentation
 * when the account is opened (docs/PROVIDERS.md).
 */
export class TextMeVoiceProvider implements VoiceMessageProvider {
  readonly providerName = 'TextMe';

  private get apiKey(): string {
    return readOptionalEnv('TEXTME_API_KEY');
  }

  private get user(): string {
    return readOptionalEnv('TEXTME_USER');
  }

  private get source(): string {
    return readOptionalEnv('TEXTME_SOURCE') || 'VaadBayit';
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0 && this.user.length > 0;
  }

  async sendVoiceMessage(phoneInternational: string, hebrewScript: string): Promise<{ providerMessageId: string }> {
    const response = await fetch('https://my.textme.co.il/api/voice', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        voice: {
          user: { username: this.user },
          source: this.source,
          destinations: { phone: [phoneInternational] },
          language: 'he-IL',
          tts: hebrewScript
        }
      })
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`TextMe voice HTTP ${response.status}: ${text.slice(0, 160)}`);
    }
    return { providerMessageId: `textme_voice_${Date.now()}` };
  }
}

/**
 * 3b. Voice-message channel adapter wrapping any VoiceMessageProvider (default: TextMe).
 */
export class VoiceChannelAdapter implements NotificationChannelAdapter {
  readonly channelName: NotificationChannelType = 'voice';
  readonly providerName: string;
  private readonly provider: VoiceMessageProvider;

  constructor(provider: VoiceMessageProvider = new TextMeVoiceProvider()) {
    this.provider = provider;
    this.providerName = `${provider.providerName}_Voice`;
  }

  isConfigured(): boolean {
    return this.provider.isConfigured();
  }

  async send(payload: NotificationSendPayload): Promise<NotificationSendResult> {
    const phone = normalizeIsraeliPhone(payload.phone);
    if (!phone) {
      return {
        ok: false,
        channel: 'voice',
        requestedChannel: 'voice',
        provider: this.providerName,
        status: 'failed',
        errorMessage: 'מספר טלפון חסר או לא תקין'
      };
    }
    try {
      const res = await this.provider.sendVoiceMessage(phone, payload.body);
      return {
        ok: true,
        channel: 'voice',
        requestedChannel: 'voice',
        provider: this.providerName,
        status: 'sent',
        providerMessageId: res.providerMessageId
      };
    } catch (err: any) {
      return {
        ok: false,
        channel: 'voice',
        requestedChannel: 'voice',
        provider: this.providerName,
        status: 'failed',
        errorMessage: err?.message || 'שגיאה בשליחת הודעה קולית'
      };
    }
  }
}

/**
 * 4. Email adapter backed by Resend (RESEND_API_KEY).
 * When RESEND_API_KEY is missing or empty, isConfigured() returns false and dispatcher uses MockChannel.
 */
export class EmailChannelAdapter implements NotificationChannelAdapter {
  readonly channelName: NotificationChannelType = 'email';
  readonly providerName = 'Resend';

  private get resendKey(): string {
    return readOptionalEnv('RESEND_API_KEY');
  }

  private get fromEmail(): string {
    return readOptionalEnv('NOTIFICATION_FROM_EMAIL') || 'vaad@example.com';
  }

  isConfigured(): boolean {
    return this.resendKey.length > 0;
  }

  async send(payload: NotificationSendPayload): Promise<NotificationSendResult> {
    const to = (payload.email || '').trim().toLowerCase();
    if (!to || !to.includes('@')) {
      return {
        ok: false,
        channel: 'email',
        requestedChannel: 'email',
        provider: this.providerName,
        status: 'failed',
        errorMessage: 'כתובת דוא״ל חסרה או לא תקינה'
      };
    }

    try {
      const bodyPayload: Record<string, any> = {
        from: this.fromEmail,
        to: [to],
        subject: payload.title,
        text: payload.body
      };
      if (payload.pdfAttachment?.base64Content) {
        bodyPayload.attachments = [
          {
            filename: payload.pdfAttachment.fileName,
            content: payload.pdfAttachment.base64Content
          }
        ];
      }
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.resendKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(bodyPayload)
      });
      const json: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          channel: 'email',
          requestedChannel: 'email',
          provider: this.providerName,
          status: 'failed',
          errorMessage: json?.message || `Resend HTTP ${res.status}`
        };
      }
      return {
        ok: true,
        channel: 'email',
        requestedChannel: 'email',
        provider: this.providerName,
        status: 'sent',
        providerMessageId: json?.id || `resend_${Date.now()}`
      };
    } catch (err: any) {
      return {
        ok: false,
        channel: 'email',
        requestedChannel: 'email',
        provider: this.providerName,
        status: 'failed',
        errorMessage: err?.message || 'שגיאה בשליחת דוא״ל'
      };
    }
  }
}

export interface ChannelRegistry {
  mock: MockChannelAdapter;
  email: NotificationChannelAdapter;
  whatsapp: NotificationChannelAdapter;
  voice: NotificationChannelAdapter;
}

export function createDefaultChannelRegistry(): ChannelRegistry {
  return {
    mock: new MockChannelAdapter(),
    email: new EmailChannelAdapter(),
    whatsapp: new WhatsAppCloudAdapter(),
    voice: new VoiceChannelAdapter(new TextMeVoiceProvider())
  };
}

export function getChannelConfigStatus(registry: ChannelRegistry = createDefaultChannelRegistry()): ChannelConfigStatus {
  const wa = registry.whatsapp.isConfigured();
  const vo = registry.voice.isConfigured();
  const em = registry.email.isConfigured();
  return {
    whatsapp: { configured: wa, provider: registry.whatsapp.providerName },
    voice: { configured: vo, provider: registry.voice.providerName },
    email: { configured: em, provider: registry.email.providerName },
    defaultMode: wa || vo || em ? 'LIVE' : 'MOCK'
  };
}

/**
 * Sends one channel's message. A channel whose provider is not configured uses the
 * MockChannel (recorded as status 'mock', no external call). No fallback to another
 * channel: every channel is sent, logged and retried on its own.
 */
export async function sendOnChannel(
  channel: DeliveryChannel,
  payload: NotificationSendPayload,
  registry: ChannelRegistry = createDefaultChannelRegistry()
): Promise<NotificationSendResult> {
  const adapter = registry[channel];
  if (!adapter || !adapter.isConfigured()) {
    return registry.mock.send(payload, channel);
  }
  const result = await adapter.send(payload);
  return { ...result, channel, requestedChannel: channel };
}

/**
 * Verifies Meta WhatsApp Cloud API webhook X-Hub-Signature-256 header using timing-safe HMAC-SHA256.
 */
export function verifyWhatsAppWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  appSecret: string = readOptionalEnv('WHATSAPP_APP_SECRET')
): boolean {
  const secret = appSecret.trim();
  if (!secret || !signatureHeader) return false;
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  const sigBuf = Buffer.from(signatureHeader);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

/**
 * Extracts delivery-status updates from a Meta WhatsApp Cloud API webhook payload.
 */
export function parseWhatsAppStatusWebhook(body: any): Array<{
  providerMessageId: string;
  status: 'sent' | 'delivered' | 'failed';
  timestampIso: string;
  errorMessage?: string;
}> {
  const updates: Array<{
    providerMessageId: string;
    status: 'sent' | 'delivered' | 'failed';
    timestampIso: string;
    errorMessage?: string;
  }> = [];

  const entries = Array.isArray(body?.entry) ? body.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const statuses = Array.isArray(change?.value?.statuses) ? change.value.statuses : [];
      for (const st of statuses) {
        const id = String(st?.id || '').trim();
        const rawStatus = String(st?.status || '').toLowerCase();
        if (!id) continue;
        let mapped: 'sent' | 'delivered' | 'failed' | null = null;
        if (rawStatus === 'delivered' || rawStatus === 'read') mapped = 'delivered';
        else if (rawStatus === 'sent') mapped = 'sent';
        else if (rawStatus === 'failed') mapped = 'failed';
        if (!mapped) continue;

        const tsSec = Number(st?.timestamp || 0);
        const timestampIso =
          Number.isFinite(tsSec) && tsSec > 0
            ? new Date(tsSec * 1000).toISOString()
            : new Date().toISOString();
        const errTitle = Array.isArray(st?.errors) && st.errors[0]?.title ? String(st.errors[0].title) : undefined;

        updates.push({
          providerMessageId: id,
          status: mapped,
          timestampIso,
          errorMessage: errTitle
        });
      }
    }
  }
  return updates;
}
