import type { PhoneType } from '../types';
import { parseIsraeliPhone, resolveOwnerPhoneType } from './israeliPhone';

/**
 * Channel plan for one owner and one notification (SPEC A9, pure):
 * - Email is always the primary channel.
 * - Plus ONE phone channel by phone type: smartphone -> WhatsApp, kosher/landline -> voice message.
 * - SMS is not used.
 * A channel that cannot be used (no email, no phone, a landline for WhatsApp) is planned as
 * "skipped" with a Hebrew reason; it is logged, not counted as an error.
 */

export type DeliveryChannel = 'email' | 'whatsapp' | 'voice';

export type ChannelSkipReason = 'missing_email' | 'missing_phone' | 'invalid_phone';

export const SKIP_REASON_LABELS: Record<ChannelSkipReason, string> = {
  missing_email: 'חסרה כתובת מייל',
  missing_phone: 'חסר מספר טלפון',
  invalid_phone: 'מספר הטלפון אינו מתאים לסוג הטלפון'
};

export const DELIVERY_CHANNEL_LABELS: Record<DeliveryChannel, string> = {
  email: 'מייל',
  whatsapp: 'וואטסאפ',
  voice: 'הודעה קולית'
};

export interface PlannedChannel {
  channel: DeliveryChannel;
  /** Email address or phone (display form); empty when skipped. */
  address: string;
  skipReason?: ChannelSkipReason;
}

export function phoneChannelFor(phoneType: PhoneType): 'whatsapp' | 'voice' {
  return phoneType === 'smartphone' ? 'whatsapp' : 'voice';
}

export function ownerNotificationEmail(owner: { authorizedUsers?: Array<{ email?: string }> }): string {
  for (const u of owner.authorizedUsers || []) {
    const email = String(u?.email || '').trim().toLowerCase();
    if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return email;
  }
  return '';
}

export function planOwnerChannels(owner: {
  authorizedUsers?: Array<{ email?: string }>;
  phones?: string[];
  phoneType?: unknown;
  kosherPhone?: unknown;
  preferredChannel?: unknown;
}): PlannedChannel[] {
  const email = ownerNotificationEmail(owner);
  const phoneType = resolveOwnerPhoneType(owner);
  const phoneChannel = phoneChannelFor(phoneType);
  const rawPhone = String(owner.phones?.[0] || '').trim();
  const parsed = parseIsraeliPhone(rawPhone);

  const plan: PlannedChannel[] = [
    email ? { channel: 'email', address: email } : { channel: 'email', address: '', skipReason: 'missing_email' }
  ];

  if (!rawPhone) {
    plan.push({ channel: phoneChannel, address: '', skipReason: 'missing_phone' });
  } else if (!parsed || (phoneChannel === 'whatsapp' && parsed.kind !== 'mobile')) {
    plan.push({ channel: phoneChannel, address: rawPhone, skipReason: 'invalid_phone' });
  } else {
    plan.push({ channel: phoneChannel, address: parsed.display });
  }
  return plan;
}

export interface ContactGap {
  ownerAccountId: string;
  ownerName: string;
  missingEmail: boolean;
  missingPhone: boolean;
  invalidPhone: boolean;
  phoneType: PhoneType;
}

/** Owners missing an email or a usable phone (for the admin's list). Archived owners are left out. */
export function findContactGaps(
  owners: Array<{
    id: string;
    name: string;
    archived?: boolean;
    authorizedUsers?: Array<{ email?: string }>;
    phones?: string[];
    phoneType?: unknown;
    kosherPhone?: unknown;
    preferredChannel?: unknown;
  }>
): ContactGap[] {
  const gaps: ContactGap[] = [];
  for (const o of owners) {
    if (o.archived) continue;
    const plan = planOwnerChannels(o);
    const missingEmail = plan[0].skipReason === 'missing_email';
    const missingPhone = plan[1].skipReason === 'missing_phone';
    const invalidPhone = plan[1].skipReason === 'invalid_phone';
    if (missingEmail || missingPhone || invalidPhone) {
      gaps.push({
        ownerAccountId: o.id,
        ownerName: o.name,
        missingEmail,
        missingPhone,
        invalidPhone,
        phoneType: resolveOwnerPhoneType(o)
      });
    }
  }
  return gaps.sort((a, b) => a.ownerName.localeCompare(b.ownerName, 'he'));
}

// ---------------------------------------------------------------------------
// Retries (per channel)
// ---------------------------------------------------------------------------

/** Attempts per channel, including the first one. */
export const MAX_CHANNEL_ATTEMPTS = 3;
/** Wait before attempt 2 and attempt 3. */
export const RETRY_DELAYS_MINUTES = [15, 60];

/** When to retry after `attemptsMade` failed attempts; null when no attempts are left. */
export function nextRetryTime(attemptsMade: number, now: Date): Date | null {
  if (attemptsMade >= MAX_CHANNEL_ATTEMPTS) return null;
  const delay = RETRY_DELAYS_MINUTES[Math.max(0, attemptsMade - 1)] ?? RETRY_DELAYS_MINUTES[RETRY_DELAYS_MINUTES.length - 1];
  return new Date(now.getTime() + delay * 60_000);
}

/**
 * Final channel states: nothing more will be sent for this channel.
 * 'retrying' (a failed attempt with attempts left), 'postponed' and 'queued' are not final.
 */
export function isFinalChannelStatus(status: string | undefined): boolean {
  return (
    status === 'sent' ||
    status === 'delivered' ||
    status === 'mock' ||
    status === 'skipped' ||
    status === 'failed'
  );
}
