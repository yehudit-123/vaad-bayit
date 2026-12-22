/** 'sms' and 'mock' appear only in older log entries; SMS is not used. */
export type NotificationChannelType = 'whatsapp' | 'sms' | 'voice' | 'email' | 'mock';

export type SendLogStatus =
  | 'queued'
  | 'postponed'
  | 'sent'
  | 'delivered'
  | 'failed'
  | 'mock'
  /** Not sent on this channel and not an error (e.g. "חסרה כתובת מייל"). */
  | 'skipped'
  /** A failed attempt with attempts left; `nextRetryAt` says when. */
  | 'retrying';

export type NotificationEventType =
  | 'coverage-shortened'
  | 'rate-changed'
  | 'special-charge-added'
  | 'service-call-updated'
  | 'receipt-issued'
  | 'standing-order-unconfirmed'
  | 'manual-reminder'
  | 'manual-message'
  | 'rule-scheduled'
  | 'admin-test';

export type NotificationRuleAudience =
  | 'all'
  | 'in_arrears'
  | 'arrears_months_gte'
  | 'specific_account';

export type NotificationRuleTimingType =
  | 'day_of_month'
  | 'days_before_month_end'
  | 'event';

export type NotificationRuleType =
  | 'personal'
  | 'general'
  | 'anonymous_general';

/**
 * @deprecated Every notification goes by email plus the owner's phone channel (SPEC A9).
 * Kept only because older rules store it; it no longer changes the channels.
 */
export type NotificationRuleChannel =
  | 'owner_preference'
  | 'whatsapp'
  | 'voice'
  | 'sms'
  | 'email';

export interface NotificationRule {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  isStarter?: boolean;
  starterKey?: string;
  audience: NotificationRuleAudience;
  minArrearsMonths?: number;
  specificOwnerAccountId?: string;
  timingType: NotificationRuleTimingType;
  dayOfMonth?: number;
  daysBeforeMonthEnd?: number;
  eventType?: NotificationEventType | string;
  ruleType: NotificationRuleType;
  templateTitle: string;
  templateBody: string;
  channel: NotificationRuleChannel;
  /** Marks sent messages from this rule as a recorded personal warning (prerequisite for debtor-name publishing) */
  isPersonalWarning?: boolean;
  lastRunPeriodKey?: string;
  lastRunAt?: string;
  createdAt: string;
  updatedAt: string;
  updatedByAdmin?: string;
}

export interface DebtorPublishCandidate {
  ownerAccountId: string;
  ownerName: string;
  apartmentNumbers: number[];
  /** Display labels ("א׳-1"); older records have only the internal numbers. */
  apartmentLabels?: string[];
  totalDebtAgorot: number;
  monthsInArrears: number;
  priorWarningsCount: number;
  lastPersonalWarningAt: string | null;
  lastPersonalWarningChannel: string | null;
  coveredUntilMonth: string | null;
  eligible: boolean;
  ineligibleReason?: string;
}

export interface BuildingCityPreset {
  id: string;
  hebrewName: string;
  englishName: string;
  lat: number;
  lon: number;
  candleLightingMins: number;
}

export interface BuildingSendRulesConfig {
  buildingName?: string;
  city: string;
  cityLat: number;
  cityLon: number;
  timezone: string; // 'Asia/Jerusalem'
  candleLightingMins: number; // default 20
  havdalahMins: number; // default 42
  quietHoursStart: string; // HH:mm, default '21:00'
  quietHoursEnd: string; // HH:mm, default '08:00'
}

export interface BlockedTimeWindow {
  start: Date;
  end: Date;
  label: string;
  labelHebrew: string;
}

export interface SendWindowEvaluation {
  allowed: boolean;
  reason?: 'SHABBAT_OR_HOLIDAY' | 'QUIET_HOURS';
  reasonHebrew?: string;
  nextAllowedAt: Date;
  activeWindow?: {
    startIso: string;
    endIso: string;
    labelHebrew: string;
  };
}

export interface NotificationPdfAttachment {
  fileName: string;
  documentUrl?: string;
  base64Content?: string;
  caption?: string;
}

export interface NotificationSendPayload {
  queueEventId: string;
  eventType: NotificationEventType | string;
  ownerAccountId: string;
  recipientName: string;
  phone?: string;
  email?: string;
  apartmentNumbers: number[];
  /** Display labels ("א׳-1"); older records have only the internal numbers. */
  apartmentLabels?: string[];
  /** Email subject / message title. */
  title: string;
  /** The exact text of this channel: email text, WhatsApp text or voice script. */
  body: string;
  /** Meta-approved 1:1 WhatsApp template identifier */
  templateName: string;
  /** Ordered template variable values for WhatsApp 1:1 templates */
  templateVariables: string[];
  pdfAttachment?: NotificationPdfAttachment;
  periodKey: string;
  dedupKey: string;
  ruleId?: string;
  isPersonalWarning?: boolean;
  isAdminTest?: boolean;
}

export interface NotificationSendResult {
  ok: boolean;
  channel: NotificationChannelType;
  requestedChannel: NotificationChannelType;
  provider: string;
  status: 'sent' | 'mock' | 'failed';
  providerMessageId?: string;
  errorMessage?: string;
}

export interface NotificationSendLogEntry {
  id: string;
  queueEventId: string;
  eventType: NotificationEventType | string;
  ownerAccountId: string;
  recipientName: string;
  recipientAddress: string;
  apartmentNumbers: number[];
  /** Display labels ("א׳-1"); older records have only the internal numbers. */
  apartmentLabels?: string[];
  /** The channel of this entry (one entry per channel). Older entries may hold 'mock'. */
  channel: NotificationChannelType;
  requestedChannel: NotificationChannelType;
  provider: string;
  status: SendLogStatus;
  title: string;
  /** The exact text of this channel (email text, WhatsApp text or voice script). */
  message: string;
  /** Attempts made on this channel (retries included). */
  attempts?: number;
  /** Set while status is 'retrying'. */
  nextRetryAt?: string;
  /** Set when status is 'skipped'. */
  skipReason?: 'missing_email' | 'missing_phone' | 'invalid_phone';
  templateName?: string;
  templateVariables?: string[];
  periodKey: string;
  dedupKey: string;
  ruleId?: string;
  isPersonalWarning?: boolean;
  isAdminTest?: boolean;
  providerMessageId?: string;
  errorMessage?: string;
  postponedUntil?: string;
  postponeReason?: string;
  /** Older entries only (email used to be a fallback). */
  fallbackUsed?: boolean;
  fallbackFromChannel?: NotificationChannelType;
  hasPdfAttachment?: boolean;
  createdAt: string;
  updatedAt: string;
  sentAt?: string;
  deliveredAt?: string;
}

export interface ChannelConfigStatus {
  whatsapp: { configured: boolean; provider: string };
  voice: { configured: boolean; provider: string };
  email: { configured: boolean; provider: string };
  defaultMode: 'LIVE' | 'MOCK';
}

export interface SendLogPageResponse {
  success: boolean;
  items: NotificationSendLogEntry[];
  nextCursor: string | null;
  hasMore: boolean;
  pendingQueueCount: number;
  channelsStatus: ChannelConfigStatus;
  sendWindow: {
    allowed: boolean;
    reason?: 'SHABBAT_OR_HOLIDAY' | 'QUIET_HOURS';
    reasonHebrew?: string;
    nextAllowedAt: string;
    city: string;
    quietHoursStart: string;
    quietHoursEnd: string;
  };
}

export interface DispatchRunSummary {
  success: boolean;
  checkedAt: string;
  queueEmpty: boolean;
  scannedEvents: number;
  sentCount: number;
  mockCount: number;
  postponedCount: number;
  deduplicatedCount: number;
  failedCount: number;
  /** Channels not sent and not counted as errors (missing email / phone). */
  skippedCount?: number;
  /** Channels that failed and are scheduled for another attempt. */
  retryCount?: number;
  sendWindowAllowed: boolean;
  nextAllowedAt?: string;
  reasonHebrew?: string;
  rulesEvaluated?: number;
  rulesDueCount?: number;
  rulesEnqueuedCount?: number;
}
