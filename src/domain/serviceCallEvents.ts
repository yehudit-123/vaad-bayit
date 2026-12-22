import type { ServiceCall, ServiceCallStatus } from '../types';

export interface ServiceCallNotificationRecipient {
  email: string;
  ownerAccountId?: string;
  role: 'OPENER' | 'ME_TOO';
}

export interface ServiceCallStatusNotificationEvent {
  type: 'service-call-updated';
  ownerAccountId: string;
  recipients: ServiceCallNotificationRecipient[];
  payload: {
    serviceCallId: string;
    description: string;
    entrance: string;
    location: string;
    previousStatus: ServiceCallStatus;
    newStatus: ServiceCallStatus;
    statusHebrew: string;
    updatedBy: string;
    updatedAt: string;
  };
  status: 'PENDING';
  createdAt: string;
}

export function getServiceCallStatusHebrew(status: ServiceCallStatus): string {
  if (status === 'DONE') return 'הושלם';
  if (status === 'IN_PROGRESS') return 'בטיפול';
  return 'חדש';
}

/**
 * Pure builder for the Stage 8 notification event recorded whenever
 * a service call's status changes (Spec A8).
 * Deduplicates opener + me-too emails and returns null if status did not change.
 */
export function buildServiceCallStatusNotificationEvent(params: {
  serviceCall: ServiceCall;
  previousStatus: ServiceCallStatus;
  newStatus: ServiceCallStatus;
  updatedBy: string;
  updatedAt: string;
  emailToOwnerAccountId?: Record<string, string>;
}): ServiceCallStatusNotificationEvent | null {
  const {
    serviceCall,
    previousStatus,
    newStatus,
    updatedBy,
    updatedAt,
    emailToOwnerAccountId = {}
  } = params;

  if (previousStatus === newStatus) {
    return null;
  }

  const seen = new Set<string>();
  const recipients: ServiceCallNotificationRecipient[] = [];

  const openerEmail = String(serviceCall.openedByEmail || '').trim().toLowerCase();
  if (openerEmail) {
    seen.add(openerEmail);
    recipients.push({
      email: openerEmail,
      ownerAccountId: serviceCall.ownerAccountId || emailToOwnerAccountId[openerEmail],
      role: 'OPENER'
    });
  }

  const meTooList = Array.isArray(serviceCall.meTooUserIds) ? serviceCall.meTooUserIds : [];
  for (const rawEmail of meTooList) {
    const clean = String(rawEmail || '').trim().toLowerCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    recipients.push({
      email: clean,
      ownerAccountId: emailToOwnerAccountId[clean],
      role: 'ME_TOO'
    });
  }

  return {
    type: 'service-call-updated',
    ownerAccountId: serviceCall.ownerAccountId || recipients[0]?.ownerAccountId || 'unknown',
    recipients,
    payload: {
      serviceCallId: serviceCall.id,
      description: serviceCall.description,
      entrance: serviceCall.entrance,
      location: serviceCall.location,
      previousStatus,
      newStatus,
      statusHebrew: getServiceCallStatusHebrew(newStatus),
      updatedBy,
      updatedAt
    },
    status: 'PENDING',
    createdAt: updatedAt
  };
}
