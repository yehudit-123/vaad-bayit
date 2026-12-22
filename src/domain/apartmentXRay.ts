import { occupancyEffectiveMonth } from './occupancy';
import type {
  Apartment,
  OwnerAccount,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnershipHistoryRecord,
  AuditLogEntry,
  ServiceCall
} from '../types';
import { apartmentLabel, unitLabel, unitsLabel } from './apartmentLabel';

export type XRayEventType =
  | 'OWNERSHIP'
  | 'CHARGE'
  | 'SPECIAL_CHARGE'
  | 'PAYMENT'
  | 'CANCELLATION'
  | 'REFUND'
  | 'ADJUSTMENT'
  | 'SPLIT_EVENT'
  | 'OCCUPANCY'
  | 'SERVICE_CALL';

export interface XRayTimelineEvent {
  id: string;
  date: string; // YYYY-MM-DD or ISO timestamp
  type: XRayEventType;
  hebrewLabel: string;
  title: string;
  description: string;
  amountAgorot?: number;
  actor?: string;
  ownerAccountId?: string;
  ownerName?: string;
  metadata?: Record<string, any>;
}

export interface ApartmentXRayResult {
  apartment: Apartment;
  timeline: XRayTimelineEvent[];
  stats: {
    totalChargedAgorot: number;
    totalPaidAgorot: number;
    totalRefundedAgorot: number;
    balanceAgorot: number;
    ownersCount: number;
    splitEventsCount: number;
    occupancyPeriodsCount: number;
    totalTimelineEvents: number;
    totalServiceCalls: number;
  };
}

export interface BuildApartmentXRayInput {
  apartment: Apartment;
  ownersById: Record<string, OwnerAccount>;
  ledgerEntries: LedgerEntry[];
  ownershipRecords: OwnershipHistoryRecord[];
  occupancyRecords: OccupancyHistoryRecord[];
  auditLogs: AuditLogEntry[];
  serviceCalls: ServiceCall[];
}

function toIsoDateString(val: any): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val.toDate === 'function') return val.toDate().toISOString();
  if (typeof val._seconds === 'number') return new Date(val._seconds * 1000).toISOString();
  if (typeof val.seconds === 'number') return new Date(val.seconds * 1000).toISOString();
  return String(val);
}

function paymentMethodHebrew(method?: string): string {
  if (method === 'STANDING_ORDER') return 'הוראת קבע';
  if (method === 'CREDIT_CARD') return 'כרטיס אשראי';
  return 'העברה בנקאית';
}

/**
 * Pure deterministic Apartment X-Ray timeline builder (Spec A8).
 * Aggregates every event that ever happened to an apartment since the history start (HISTORY_START_MONTH):
 * owners, monthly charges, special charges, payments, cancellations, refunds,
 * charge adjustments, split / cancel-split events, unit occupancy periods, and service calls.
 */
export function buildApartmentXRayTimeline(input: BuildApartmentXRayInput): ApartmentXRayResult {
  const {
    apartment,
    ownersById,
    ledgerEntries,
    ownershipRecords,
    occupancyRecords,
    auditLogs,
    serviceCalls
  } = input;

  const timeline: XRayTimelineEvent[] = [];

  let totalChargedAgorot = 0;
  let totalPaidAgorot = 0;
  let totalRefundedAgorot = 0;

  // 1. Ownership periods
  const aptOwnership = ownershipRecords.filter((r) => r.apartmentId === apartment.id);
  for (const own of aptOwnership) {
    const startStr = toIsoDateString(own.startDate).slice(0, 10);
    const endStr = own.endDate ? toIsoDateString(own.endDate).slice(0, 10) : null;
    const ownerName = own.ownerName || ownersById[own.ownerAccountId]?.name || own.ownerAccountId;

    timeline.push({
      id: `own_${own.id}`,
      date: startStr || toIsoDateString(own.createdAt),
      type: 'OWNERSHIP',
      hebrewLabel: 'תקופת בעלות',
      title: endStr ? `תקופת בעלות היסטורית: ${ownerName}` : `בעלות פעילה: ${ownerName}`,
      description: endStr
        ? `מתאריך ${startStr} עד ${endStr}${own.transitionReason ? ` · סיבה: ${own.transitionReason}` : ''}`
        : `החל מתאריך ${startStr} (בעלים נוכחי)${own.transitionReason ? ` · ${own.transitionReason}` : ''}`,
      actor: own.createdAdminEmail,
      ownerAccountId: own.ownerAccountId,
      ownerName
    });
  }

  // 2. Ledger entries (charges, special charges, payments, cancellations, refunds, adjustments)
  const aptLedger = ledgerEntries.filter((e) => e.apartmentId === apartment.id);
  for (const entry of aptLedger) {
    const ownerName = ownersById[entry.ownerAccountId]?.name || entry.ownerAccountId;
    const dateStr =
      entry.date ||
      (entry.effectiveMonth ? `${entry.effectiveMonth}-01` : '') ||
      toIsoDateString(entry.createdAt);
    const amount = Math.round(entry.amountAgorot || 0);
    const status = entry.paymentStatus || entry.status;

    if (entry.type === 'MONTHLY_CHARGE') {
      totalChargedAgorot += Math.abs(amount);
      timeline.push({
        id: `led_${entry.id}`,
        date: dateStr,
        type: 'CHARGE',
        hebrewLabel: 'חיוב חודשי',
        title: `חיוב דמי ועד חודש ${entry.effectiveMonth}`,
        description: entry.description || `חיוב שוטף עבור ${ownerName}`,
        amountAgorot: Math.abs(amount),
        actor: entry.createdByAdmin,
        ownerAccountId: entry.ownerAccountId,
        ownerName
      });
    } else if (entry.type === 'SPECIAL_CHARGE') {
      totalChargedAgorot += Math.abs(amount);
      timeline.push({
        id: `led_${entry.id}`,
        date: dateStr,
        type: 'SPECIAL_CHARGE',
        hebrewLabel: 'חיוב מיוחד',
        title: `חיוב מיוחד (${entry.effectiveMonth})`,
        description: entry.description || `חיוב מיוחד עבור ${ownerName}`,
        amountAgorot: Math.abs(amount),
        actor: entry.createdByAdmin,
        ownerAccountId: entry.ownerAccountId,
        ownerName
      });
    } else if (entry.type === 'PAYMENT') {
      if (status !== 'CANCELLED' && status !== 'EXPECTED') {
        totalPaidAgorot += Math.abs(amount);
      }
      const statusSuffix =
        status === 'CANCELLED'
          ? ' (בוטל)'
          : status === 'EXPECTED'
            ? ' (הוראת קבע צפויה)'
            : '';
      timeline.push({
        id: `led_${entry.id}`,
        date: dateStr,
        type: 'PAYMENT',
        hebrewLabel: status === 'CANCELLED' ? 'תשלום מבוטל' : 'תשלום',
        title: `תשלום ${paymentMethodHebrew(entry.paymentMethod)}${statusSuffix}`,
        description: [
          `בעלים: ${ownerName}`,
          entry.effectiveMonth ? `חודש: ${entry.effectiveMonth}` : '',
          entry.paymentReference || entry.reference ? `אסמכתא: ${entry.paymentReference || entry.reference}` : '',
          entry.cancellationReason ? `סיבת ביטול: ${entry.cancellationReason}` : '',
          entry.description || ''
        ]
          .filter(Boolean)
          .join(' · '),
        amountAgorot: Math.abs(amount),
        actor: entry.createdByAdmin,
        ownerAccountId: entry.ownerAccountId,
        ownerName,
        metadata: { status }
      });
    } else if (entry.type === 'PAYMENT_CANCELLATION') {
      timeline.push({
        id: `led_${entry.id}`,
        date: toIsoDateString(entry.createdAt) || dateStr,
        type: 'CANCELLATION',
        hebrewLabel: 'ביטול תשלום',
        title: `ביטול תשלום (${entry.effectiveMonth})`,
        description:
          entry.cancellationReason || entry.description || `בוטל תשלום בחשבון ${ownerName}`,
        amountAgorot: -Math.abs(amount),
        actor: entry.createdByAdmin,
        ownerAccountId: entry.ownerAccountId,
        ownerName
      });
    } else if (entry.type === 'REFUND') {
      totalRefundedAgorot += Math.abs(amount);
      timeline.push({
        id: `led_${entry.id}`,
        date: toIsoDateString(entry.createdAt) || dateStr,
        type: 'REFUND',
        hebrewLabel: 'החזר כספי',
        title: `החזר כספי לדייר (${entry.effectiveMonth})`,
        description: entry.description || `החזר ל-${ownerName}`,
        amountAgorot: -Math.abs(amount),
        actor: entry.createdByAdmin,
        ownerAccountId: entry.ownerAccountId,
        ownerName
      });
    } else if (entry.type === 'CHARGE_ADJUSTMENT') {
      totalChargedAgorot += amount;
      timeline.push({
        id: `led_${entry.id}`,
        date: toIsoDateString(entry.createdAt) || dateStr,
        type: 'ADJUSTMENT',
        hebrewLabel: 'התאמת חיוב',
        title: `התאמת חיוב רטרואקטיבית (${entry.effectiveMonth})`,
        description: entry.description || `התאמת חיוב בחשבון ${ownerName}`,
        amountAgorot: amount,
        actor: entry.createdByAdmin,
        ownerAccountId: entry.ownerAccountId,
        ownerName
      });
    }
  }

  // 3. Split / Cancel-split events (from audit_logs + fallback from apartment.splitEffectiveMonth)
  let splitEventsCount = 0;
  const splitAuditLogs = auditLogs.filter(
    (log) =>
      log.entityId === apartment.id &&
      (log.action === 'SPLIT_APARTMENT' || log.action === 'CANCEL_SPLIT_APARTMENT')
  );
  for (const log of splitAuditLogs) {
    splitEventsCount++;
    const isCancel = log.action === 'CANCEL_SPLIT_APARTMENT';
    timeline.push({
      id: `split_${log.id}`,
      date: toIsoDateString(log.timestamp),
      type: 'SPLIT_EVENT',
      hebrewLabel: isCancel ? 'ביטול פיצול' : 'פיצול דירה',
      title: isCancel
        ? `ביטול פיצול דירה ${apartmentLabel(apartment)}`
        : `פיצול דירה ${apartmentLabel(apartment)} לשתי יחידות`,
      description: log.details || (isCancel ? 'הדירה חזרה למכפיל x1' : 'הדירה פוצלה לשתי יחידות דיור'),
      actor: log.adminEmail
    });
  }

  if (splitEventsCount === 0 && apartment.isSplit && apartment.splitEffectiveMonth) {
    splitEventsCount++;
    const unitNames = unitsLabel(apartment);
    timeline.push({
      id: `split_initial_${apartment.id}`,
      date: `${apartment.splitEffectiveMonth}-01`,
      type: 'SPLIT_EVENT',
      hebrewLabel: 'פיצול דירה',
      title: `דירה ${apartmentLabel(apartment)} מסומנת כמפוצלת`,
      description: `החל מחודש ${apartment.splitEffectiveMonth}${unitNames ? ` · יחידות: ${unitNames}` : ''}`
    });
  }

  // 4. Unit Occupancy Periods
  const aptOcc = occupancyRecords.filter((o) => o.apartmentId === apartment.id);
  for (const occ of aptOcc) {
    const statusHe = occ.status === 'OCCUPIED' ? 'מאוכלסת' : 'ריקה';
    const ruleHe =
      occ.transitionMonthRule === 'HALF'
        ? ' · חודש מעבר: חצי תעריף ליחידה'
        : occ.transitionMonthRule === 'FULL'
          ? ' · חודש מעבר: תעריף מלא ליחידה'
          : '';
    timeline.push({
      id: `occ_${occ.id}`,
      date: occ.startDate || toIsoDateString(occ.createdAt),
      type: 'OCCUPANCY',
      hebrewLabel: 'תפוסת יחידה',
      title: `יחידה ${unitLabel(apartment, { id: occ.unitId })}: ${statusHe}`,
      description: `מחודש ${occupancyEffectiveMonth(occ)}${occ.supersededAt ? ' (הוחלף בשינוי מאוחר יותר)' : ''}${ruleHe}${occ.reason || occ.notes ? ` · ${occ.reason || occ.notes}` : ''}`,
      actor: occ.createdAdminEmail
    });
  }

  // 5. Service Calls related to this apartment
  const aptCalls = serviceCalls.filter((c) => Number(c.apartmentNumber) === apartment.apartmentNumber);
  for (const call of aptCalls) {
    const statusHe =
      call.status === 'DONE' ? 'הושלם' : call.status === 'IN_PROGRESS' ? 'בטיפול' : 'חדש';
    timeline.push({
      id: `call_${call.id}`,
      date: toIsoDateString(call.createdAt),
      type: 'SERVICE_CALL',
      hebrewLabel: 'קריאת שירות',
      title: `קריאת שירות (${statusHe}) — ${call.location}`,
      description: call.description,
      actor: call.openedByName || call.openedByEmail
    });
  }

  // Sort reverse-chronological (newest first)
  timeline.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

  return {
    apartment,
    timeline,
    stats: {
      totalChargedAgorot,
      totalPaidAgorot,
      totalRefundedAgorot,
      balanceAgorot: totalPaidAgorot - totalRefundedAgorot - totalChargedAgorot,
      ownersCount: aptOwnership.length,
      splitEventsCount,
      occupancyPeriodsCount: aptOcc.length,
      totalTimelineEvents: timeline.length,
      totalServiceCalls: aptCalls.length
    }
  };
}
