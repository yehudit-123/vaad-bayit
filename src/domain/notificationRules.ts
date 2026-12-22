import type { EntranceId, OwnerAccountSummary } from '../types';
import type {
  DebtorPublishCandidate,
  NotificationRule,
  NotificationSendLogEntry
} from '../types/notifications';
import {
  DEFAULT_TIMEZONE,
  formatAgorotILS,
  formatApartmentsLabel,
  getLocalTimeParts
} from './sendRules';
import { buildingDisplayName } from './buildingIdentity';

export const TEMPLATE_VARIABLE_TOKENS = [
  { token: '{name}', label: 'שם בעל הדירה', example: 'ישראל ישראלי' },
  { token: '{debt_amount}', label: 'סכום פיגור', example: '₪280.00' },
  { token: '{months_in_arrears}', label: 'מספר חודשי פיגור', example: '2' },
  { token: '{unpaid_count}', label: 'מספר דירות שטרם שילמו', example: '4' },
  { token: '{covered_until}', label: 'מכוסה עד חודש', example: '05/2026' }
] as const;

const HEBREW_MONTHS = [
  'ינואר',
  'פברואר',
  'מרץ',
  'אפריל',
  'מאי',
  'יוני',
  'יולי',
  'אוגוסט',
  'ספטמבר',
  'אוקטובר',
  'נובמבר',
  'דצמבר'
];

export function formatCoveredUntilHebrew(coveredUntilMonth?: string | null): string {
  if (!coveredUntilMonth) return 'לא מכוסה';
  const match = String(coveredUntilMonth).match(/^(\d{4})-(\d{2})$/);
  if (!match) return String(coveredUntilMonth);
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  if (monthIdx >= 0 && monthIdx < 12) {
    return `${HEBREW_MONTHS[monthIdx]} ${year}`;
  }
  return coveredUntilMonth;
}

/**
 * Counts distinct open months in REAL arrears ('DEBT' or 'PARTIAL') purely from owner_summaries.
 * Strictly ignores 'EXPECTED' standing-order months, 'PAID', 'PREPAID', and 'NOT_RELEVANT'.
 */
export function countOwnerMonthsInArrears(summary: OwnerAccountSummary): number {
  const arrearsMonths = new Set<string>();
  const byYear = summary.monthStatusesByYear || {};

  for (const yearMap of Object.values(byYear)) {
    if (!yearMap || typeof yearMap !== 'object') continue;
    for (const aptMonths of Object.values(yearMap)) {
      if (!Array.isArray(aptMonths)) continue;
      for (const m of aptMonths) {
        if (!m || m.isOutsideOwnership) continue;
        if (m.status === 'DEBT' || m.status === 'PARTIAL') {
          arrearsMonths.add(m.month);
        }
      }
    }
  }

  // Fallback for compact test/summary records that omit monthStatusesByYear
  if (arrearsMonths.size === 0 && (summary.totalDebtAgorot || 0) > 0) {
    const breakdownArrears = (summary.apartmentsBreakdown || []).some(
      (b) => b.currentMonthStatus === 'DEBT' || b.currentMonthStatus === 'PARTIAL' || (b.debtAgorot || 0) > 0
    );
    if (breakdownArrears || (summary.totalDebtAgorot || 0) > 0) {
      return 1;
    }
  }

  return arrearsMonths.size;
}

/**
 * Returns true if the account has NO real arrears, and its only open month(s)
 * are covered by an EXPECTED standing-order payment.
 */
export function isOnlyCoveredByExpectedStandingOrder(summary: OwnerAccountSummary): boolean {
  const realDebt = Number(summary.totalDebtAgorot || 0);
  if (realDebt > 0) return false;

  const pendingStandingOrder = Number(summary.pendingStandingOrderDebtAgorot || 0);
  if (pendingStandingOrder > 0) return true;

  const byYear = summary.monthStatusesByYear || {};
  let hasExpected = false;
  let hasRealArrears = false;

  for (const yearMap of Object.values(byYear)) {
    if (!yearMap || typeof yearMap !== 'object') continue;
    for (const aptMonths of Object.values(yearMap)) {
      if (!Array.isArray(aptMonths)) continue;
      for (const m of aptMonths) {
        if (!m || m.isOutsideOwnership) continue;
        if (m.status === 'DEBT' || m.status === 'PARTIAL') hasRealArrears = true;
        if (m.status === 'EXPECTED') hasExpected = true;
      }
    }
  }

  if (!hasExpected && Array.isArray(summary.apartmentsBreakdown)) {
    hasExpected = summary.apartmentsBreakdown.some((b) => b.currentMonthStatus === 'EXPECTED');
  }

  return !hasRealArrears && hasExpected;
}

/**
 * Checks whether an owner account is in REAL arrears (excluding EXPECTED standing orders).
 */
export function hasRealArrears(summary: OwnerAccountSummary): boolean {
  if (summary.archived) return false;
  if (isOnlyCoveredByExpectedStandingOrder(summary)) return false;
  return Number(summary.totalDebtAgorot || 0) > 0 && countOwnerMonthsInArrears(summary) > 0;
}

/**
 * Counts how many apartments across active owner_summaries currently have real unpaid arrears
 * (strictly excluding apartments covered only by an EXPECTED standing order).
 */
export function countUnpaidApartments(summaries: OwnerAccountSummary[]): number {
  let count = 0;
  for (const s of summaries) {
    if (s.archived) continue;
    if (!hasRealArrears(s)) continue;
    const breakdown = Array.isArray(s.apartmentsBreakdown) ? s.apartmentsBreakdown : [];
    const aptsInDebt = breakdown.filter((b) => Number(b.debtAgorot || 0) > 0).length;
    if (aptsInDebt > 0) {
      count += aptsInDebt;
    } else {
      count += Math.max(1, (s.apartmentNumbers || s.apartmentIds || []).length || 1);
    }
  }
  return count;
}

/**
 * Selects target accounts for a NotificationRule strictly from owner_summaries (never ledger).
 * Enforces Stage 8b Rule #2: debt reminders are NEVER sent to accounts whose only open month
 * is covered by an EXPECTED standing-order payment.
 */
export function selectRuleAudience(
  rule: Pick<NotificationRule, 'audience' | 'minArrearsMonths' | 'specificOwnerAccountId'>,
  summaries: OwnerAccountSummary[]
): OwnerAccountSummary[] {
  const active = summaries.filter((s) => !s.archived);

  switch (rule.audience) {
    case 'all':
      return active;

    case 'in_arrears':
      return active.filter((s) => hasRealArrears(s));

    case 'arrears_months_gte': {
      const minMonths = Math.max(1, Math.floor(Number(rule.minArrearsMonths || 1)));
      return active.filter((s) => hasRealArrears(s) && countOwnerMonthsInArrears(s) >= minMonths);
    }

    case 'specific_account': {
      const targetId = String(rule.specificOwnerAccountId || '').trim();
      if (!targetId) return [];
      return summaries.filter((s) => s.ownerAccountId === targetId);
    }

    default:
      return [];
  }
}

export interface ManualAudienceFilter {
  scope: 'all' | 'entrance' | 'selected';
  entrance?: EntranceId;
  selectedOwnerIds?: string[];
  excludeExpectedOnlyDebt?: boolean;
}

/**
 * Selects recipients for one-off manual messages strictly from owner_summaries.
 */
export function selectManualAudience(
  filter: ManualAudienceFilter,
  summaries: OwnerAccountSummary[]
): OwnerAccountSummary[] {
  const active = summaries.filter((s) => !s.archived);
  let matched: OwnerAccountSummary[] = [];

  if (filter.scope === 'all') {
    matched = active;
  } else if (filter.scope === 'entrance' && filter.entrance) {
    matched = active.filter((s) =>
      (s.apartmentsBreakdown || []).some((b) => b.entrance === filter.entrance)
    );
  } else if (filter.scope === 'selected') {
    const selectedSet = new Set((filter.selectedOwnerIds || []).map((id) => String(id).trim()));
    matched = active.filter((s) => selectedSet.has(s.ownerAccountId));
  }

  if (filter.excludeExpectedOnlyDebt) {
    matched = matched.filter((s) => !isOnlyCoveredByExpectedStandingOrder(s));
  }

  return matched;
}

export interface RuleTemplateVariables {
  name: string;
  debtAgorot: number;
  monthsInArrears: number;
  unpaidCount: number;
  coveredUntilMonth?: string | null;
  apartmentNumbers?: number[];
  apartmentLabels?: string[];
  buildingName?: string;
}

/**
 * Renders template variables: {name}, {debt_amount}, {months_in_arrears},
 * {unpaid_count}, {covered_until} (plus optional {apartments} and {building_name}).
 */
export function renderRuleTemplate(template: string, vars: RuleTemplateVariables): string {
  const replacements: Record<string, string> = {
    '{name}': vars.name || 'דייר/ת יקר/ה',
    '{debt_amount}': formatAgorotILS(Math.max(0, Math.round(vars.debtAgorot || 0))),
    '{months_in_arrears}': String(Math.max(0, Math.floor(vars.monthsInArrears || 0))),
    '{unpaid_count}': String(Math.max(0, Math.floor(vars.unpaidCount || 0))),
    '{covered_until}': formatCoveredUntilHebrew(vars.coveredUntilMonth),
    '{apartments}': formatApartmentsLabel(vars.apartmentLabels?.length ? vars.apartmentLabels : vars.apartmentNumbers || []),
    '{building_name}': vars.buildingName || buildingDisplayName(null)
  };

  let output = String(template || '');
  for (const [token, value] of Object.entries(replacements)) {
    output = output.split(token).join(value);
  }
  return output;
}

export function buildTemplateVarsForOwner(
  summary: OwnerAccountSummary,
  allSummaries: OwnerAccountSummary[],
  buildingName = buildingDisplayName(null)
): RuleTemplateVariables {
  return {
    name: summary.ownerName,
    debtAgorot: summary.totalDebtAgorot || 0,
    monthsInArrears: countOwnerMonthsInArrears(summary),
    unpaidCount: countUnpaidApartments(allSummaries),
    coveredUntilMonth: summary.coveredUntilMonth,
    apartmentNumbers: summary.apartmentNumbers || [],
    apartmentLabels: summary.apartmentLabels,
    buildingName
  };
}

/**
 * Checks whether a scheduled rule ('day_of_month' or 'days_before_month_end')
 * is due on the given date in Asia/Jerusalem local time.
 */
export function isRuleScheduledDueToday(
  rule: Pick<NotificationRule, 'id' | 'enabled' | 'timingType' | 'dayOfMonth' | 'daysBeforeMonthEnd'>,
  now: Date,
  timezone: string = DEFAULT_TIMEZONE
): { due: boolean; periodKey: string } {
  const local = getLocalTimeParts(now, timezone);
  const ym = `${local.year}-${String(local.month).padStart(2, '0')}`;
  const daysInMonth = new Date(Date.UTC(local.year, local.month, 0)).getUTCDate();

  if (!rule.enabled) {
    return { due: false, periodKey: `${rule.id}_${ym}` };
  }

  if (rule.timingType === 'day_of_month') {
    const targetDay = Math.min(daysInMonth, Math.max(1, Math.floor(Number(rule.dayOfMonth || 1))));
    return {
      due: local.day === targetDay,
      periodKey: `${rule.id}_${ym}_d${targetDay}`
    };
  }

  if (rule.timingType === 'days_before_month_end') {
    const daysBefore = Math.min(27, Math.max(0, Math.floor(Number(rule.daysBeforeMonthEnd ?? 3))));
    const targetDay = Math.max(1, daysInMonth - daysBefore);
    return {
      due: local.day === targetDay,
      periodKey: `${rule.id}_${ym}_e${daysBefore}`
    };
  }

  return { due: false, periodKey: `${rule.id}_${ym}` };
}

/**
 * Builds a manual Share to WhatsApp link (https://wa.me/?text=...).
 */
export function buildWhatsAppShareUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(String(message || '').trim())}`;
}

/**
 * Determines whether a send-log entry counts as a recorded prior personal warning
 * for debtor-name publishing eligibility.
 */
export function isRecordedPersonalWarningLog(log: NotificationSendLogEntry): boolean {
  const deliveredStatuses = new Set(['sent', 'delivered', 'mock']);
  if (!deliveredStatuses.has(log.status)) return false;
  if (log.isAdminTest) return false;
  if (log.isPersonalWarning === true) return true;

  // Also honor personal arrears reminders dispatched via starter/manual rules
  if (log.ruleId && (log.ruleId.includes('arrears') || log.ruleId.includes('warning'))) {
    return true;
  }
  return false;
}

/**
 * Evaluates candidates for the manual debtor-name publishing flow:
 * - Lists owners with real arrears of at least minArrearsMonths (excluding EXPECTED standing orders)
 * - Checks whether a recorded prior personal warning exists in notification_send_log
 * - Only marks eligible = true when BOTH conditions hold
 */
export function evaluateDebtorPublishCandidates(
  summaries: OwnerAccountSummary[],
  sendLogs: NotificationSendLogEntry[],
  minArrearsMonths = 2
): DebtorPublishCandidate[] {
  const threshold = Math.max(1, Math.floor(Number(minArrearsMonths || 2)));

  // One message has a log entry per channel (email + phone): a warning counts once per message.
  const warningsByOwner = new Map<string, NotificationSendLogEntry[]>();
  const seenMessages = new Set<string>();
  for (const log of sendLogs) {
    if (!log.ownerAccountId || !isRecordedPersonalWarningLog(log)) continue;
    const messageKey = `${log.ownerAccountId}|${log.queueEventId || log.id}`;
    if (seenMessages.has(messageKey)) continue;
    seenMessages.add(messageKey);
    const list = warningsByOwner.get(log.ownerAccountId) || [];
    list.push(log);
    warningsByOwner.set(log.ownerAccountId, list);
  }

  const candidates: DebtorPublishCandidate[] = [];

  for (const summary of summaries) {
    if (summary.archived) continue;
    if (!hasRealArrears(summary)) continue;

    const monthsInArrears = countOwnerMonthsInArrears(summary);
    if (monthsInArrears < threshold) continue;

    const warnings = (warningsByOwner.get(summary.ownerAccountId) || [])
      .slice()
      .sort((a, b) => String(b.sentAt || b.updatedAt || '').localeCompare(String(a.sentAt || a.updatedAt || '')));

    const lastWarning = warnings[0] || null;
    const eligible = warnings.length > 0;

    candidates.push({
      ownerAccountId: summary.ownerAccountId,
      ownerName: summary.ownerName,
      apartmentNumbers: (summary.apartmentNumbers || []).slice().sort((a, b) => a - b),
      ...(summary.apartmentLabels?.length ? { apartmentLabels: summary.apartmentLabels } : {}),
      totalDebtAgorot: summary.totalDebtAgorot || 0,
      monthsInArrears,
      priorWarningsCount: warnings.length,
      lastPersonalWarningAt: lastWarning ? (lastWarning.sentAt || lastWarning.updatedAt || null) : null,
      lastPersonalWarningChannel: lastWarning ? lastWarning.channel : null,
      coveredUntilMonth: summary.coveredUntilMonth || null,
      eligible,
      ineligibleReason: eligible
        ? undefined
        : 'לא נמצאה התראה אישית מתועדת קודמת ביומן השליחה — יש לשלוח קודם התראה אישית לפני פרסום שם'
    });
  }

  return candidates.sort((a, b) => b.totalDebtAgorot - a.totalDebtAgorot);
}

/**
 * Generates the manual WhatsApp group notice text AFTER per-case admin approval.
 */
export function buildDebtorPublishMessage(
  candidate: Pick<DebtorPublishCandidate, 'ownerName' | 'apartmentNumbers' | 'apartmentLabels' | 'totalDebtAgorot' | 'monthsInArrears'>,
  buildingName = buildingDisplayName(null)
): string {
  const aptLabel = formatApartmentsLabel(candidate.apartmentLabels?.length ? candidate.apartmentLabels : candidate.apartmentNumbers);
  const amountText = formatAgorotILS(candidate.totalDebtAgorot);
  return `הודעת ועד הבית — ${buildingName}:\nבהמשך להתראות האישיות שנשלחו, נבקש להסדיר בהקדם את חוב ועד הבית עבור ${aptLabel} (${candidate.ownerName}) בסך ${amountText} (${candidate.monthsInArrears} חודשי פיגור).\nתודה על שיתוף הפעולה.`;
}

export const BUILDING_WHATSAPP_GROUP_PRESETS = [
  {
    id: 'anonymous-unpaid-count',
    title: 'תזכורת אנונימית — מספר דירות שטרם שילמו',
    description: 'מציג את מספר הדירות בפיגור אמיתי בלבד (ללא שמות וללא הוראות קבע ממתינות)',
    template:
      'שלום לכולם מוועד הבית {building_name}!\nתזכורת עדינה: נכון להיום {unpaid_count} דירות טרם הסדירו את תשלום ועד הבית.\nנשמח להסדרה בהקדם לטובת התחזוקה השוטפת של הבניין. תודה רבה!'
  },
  {
    id: 'month-end-gentle-group',
    title: 'תזכורת כללית לפני סוף החודש',
    description: 'הודעה כללית לכלל הדיירים בקבוצת הבניין',
    template:
      'שלום לדיירי {building_name},\nמתקרבים לסוף החודש — נבקש ממי שטרם העביר את דמי ועד הבית להסדיר את התשלום.\nתודה מראש ושבוע טוב, ועד הבית.'
  },
  {
    id: 'general-update-group',
    title: 'עדכון כללי לקבוצת הבניין',
    description: 'תבנית פתוחה להודעה כללית מהוועד',
    template:
      'שלום לדיירי {building_name},\nעדכון מוועד הבית: '
  }
] as const;

/**
 * Starter templates required by Spec Section A9 — pre-created and fully editable.
 */
export const STARTER_NOTIFICATION_RULES: Array<
  Omit<NotificationRule, 'createdAt' | 'updatedAt'>
> = [
  {
    id: 'starter-gentle-month-end',
    starterKey: 'gentle-month-end',
    isStarter: true,
    name: 'תזכורת עדינה לפני סוף החודש',
    description: 'נשלחת אישית לדיירים שטרם שילמו 3 ימים לפני סוף החודש (לא נשלחת להוראת קבע ממתינה).',
    enabled: true,
    audience: 'in_arrears',
    timingType: 'days_before_month_end',
    daysBeforeMonthEnd: 3,
    ruleType: 'personal',
    templateTitle: 'תזכורת עדינה — תשלום ועד הבית',
    templateBody:
      'שלום {name}, תזכורת עדינה לקראת סוף החודש: קיימת יתרת חוב של {debt_amount} בוועד הבית {building_name} (כיסוי אחרון: {covered_until}). נשמח להסדרה בהקדם, תודה!',
    channel: 'owner_preference',
    isPersonalWarning: false
  },
  {
    id: 'starter-arrears-stage-1',
    starterKey: 'arrears-stage-1',
    isStarter: true,
    name: 'תזכורת פיגור אישית — שלב א׳ (חודש 1+)',
    description: 'תזכורת אישית ראשונה ב-5 לחודש לבעלי דירות עם פיגור אמיתי של חודש אחד ומעלה.',
    enabled: true,
    audience: 'arrears_months_gte',
    minArrearsMonths: 1,
    timingType: 'day_of_month',
    dayOfMonth: 5,
    ruleType: 'personal',
    templateTitle: 'תזכורת על יתרת חוב בוועד הבית',
    templateBody:
      'שלום {name}, לידיעתך קיים פיגור של {months_in_arrears} חודשים בוועד הבית {building_name} בסך {debt_amount} (מכוסה עד: {covered_until}). נודה להסדרת התשלום.',
    channel: 'owner_preference',
    isPersonalWarning: true
  },
  {
    id: 'starter-arrears-stage-2',
    starterKey: 'arrears-stage-2',
    isStarter: true,
    name: 'התראת פיגור אישית מתקדמת — שלב ב׳ (2+ חודשים)',
    description: 'התראה אישית מתועדת ב-15 לחודש לבעלי דירות בפיגור של חודשיים ומעלה (נרשמת כהתראה קודמת לפני פרסום שם).',
    enabled: true,
    audience: 'arrears_months_gte',
    minArrearsMonths: 2,
    timingType: 'day_of_month',
    dayOfMonth: 15,
    ruleType: 'personal',
    templateTitle: 'התראה אישית — פיגור מצטבר בוועד הבית',
    templateBody:
      'שלום {name}, זוהי התראה אישית מתועדת: בחשבונך בוועד הבית {building_name} הצטבר פיגור של {months_in_arrears} חודשים בסך {debt_amount}. אנא הסדר/י את החוב בהקדם או צור/י קשר עם הוועד.',
    channel: 'owner_preference',
    isPersonalWarning: true
  },
  {
    id: 'starter-anonymous-unpaid',
    starterKey: 'anonymous-unpaid-count',
    isStarter: true,
    name: 'הודעה כללית אנונימית — "X דירות טרם שילמו"',
    description: 'נשלחת ללא שמות ב-10 לחודש כדי לעודד גבייה קהילתית נעימה.',
    enabled: false,
    audience: 'all',
    timingType: 'day_of_month',
    dayOfMonth: 10,
    ruleType: 'anonymous_general',
    templateTitle: 'עדכון גבייה חודשי — {building_name}',
    templateBody:
      'שלום {name}, עדכון כללי מוועד הבית {building_name}: נכון להיום {unpaid_count} דירות טרם השלימו את תשלום ועד הבית. תודה לכל המשלמים בזמן!',
    channel: 'owner_preference',
    isPersonalWarning: false
  },
  {
    id: 'starter-rate-or-special-charge',
    starterKey: 'rate-or-special-charge',
    isStarter: true,
    name: 'הודעה על שינוי תעריף / חיוב מיוחד',
    description: 'מופעלת אוטומטית באירוע שינוי תעריף או הוספת חיוב מיוחד בבניין.',
    enabled: true,
    audience: 'all',
    timingType: 'event',
    eventType: 'rate-changed',
    ruleType: 'general',
    templateTitle: 'עדכון תעריף / חיוב מיוחד — {building_name}',
    templateBody:
      'שלום {name}, עודכן חיוב ועד הבית ב-{building_name}. מצב הכיסוי העדכני שלך הוא עד {covered_until}. פרטים מלאים זמינים בפורטל הדיירים.',
    channel: 'owner_preference',
    isPersonalWarning: false
  },
  {
    id: 'starter-payment-receipt',
    starterKey: 'payment-receipt',
    isStarter: true,
    name: 'שליחת קבלה על תשלום',
    description: 'נשלחת אוטומטית עם הפקת קבלה לתשלום שאושר.',
    enabled: true,
    audience: 'all',
    timingType: 'event',
    eventType: 'receipt-issued',
    ruleType: 'personal',
    templateTitle: 'קבלה על תשלום ועד הבית — {building_name}',
    templateBody:
      'שלום {name}, תודה על תשלומך לוועד הבית {building_name}! הקבלה הופקה ונשמרה בפורטל הדיירים. כיסוי עדכני: {covered_until}.',
    channel: 'owner_preference',
    isPersonalWarning: false
  },
  {
    id: 'starter-service-call-update',
    starterKey: 'service-call-update',
    isStarter: true,
    name: 'עדכון סטטוס קריאת שירות',
    description: 'נשלחת לפותח הקריאה ולדיירים שלחצו "גם אצלי" בכל שינוי סטטוס.',
    enabled: true,
    audience: 'all',
    timingType: 'event',
    eventType: 'service-call-updated',
    ruleType: 'personal',
    templateTitle: 'עדכון בקריאת שירות — {building_name}',
    templateBody:
      'שלום {name}, סטטוס קריאת השירות שפתחת או הצטרפת אליה ב-{building_name} עודכן. ניתן לצפות בפרטים המלאים בפורטל הדיירים.',
    channel: 'owner_preference',
    isPersonalWarning: false
  }
];
