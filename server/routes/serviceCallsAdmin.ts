import express from 'express';
import { adminDb, cleanFirestoreData } from '../lib/firebase';
import { requireAdminUser, AuthenticatedRequest } from '../lib/authMiddleware';
import {
  buildServiceCallStatusNotificationEvent,
  getServiceCallStatusHebrew
} from '../../src/domain/serviceCallEvents';
import type { ServiceCall, ServiceCallStatus, ServiceCallStatusHistory } from '../../src/types/index';

const router = express.Router();

const VALID_STATUSES: ServiceCallStatus[] = ['NEW', 'IN_PROGRESS', 'DONE'];

// Update Service Call status (NEW -> IN_PROGRESS -> DONE), internal notes, who/when history,
// audit log, and record a Stage 8 notification event for opener + me-too users on every status change.
router.put(
  '/admin/service-calls/:id/status',
  requireAdminUser,
  async (req: AuthenticatedRequest, res) => {
    const callId = String(req.params.id || '').trim();
    const nextStatus = String(req.body?.status || '').trim() as ServiceCallStatus;
    const internalNotes =
      req.body?.internalNotes !== undefined ? String(req.body.internalNotes).trim() : undefined;
    const adminEmail = req.buildingUser?.email || 'admin';
    const adminUid = req.buildingUser?.uid || 'admin';

    if (!callId) {
      return res.status(400).json({ error: 'מזהה קריאת שירות חסר' });
    }
    if (!VALID_STATUSES.includes(nextStatus)) {
      return res.status(400).json({ error: 'סטטוס לא תקין (נדרש NEW, IN_PROGRESS או DONE)' });
    }

    try {
      const callRef = adminDb.collection('service_calls').doc(callId);
      const authSnap = await adminDb.collection('authorized_users').get();
      const emailToOwnerAccountId: Record<string, string> = {};
      authSnap.docs.forEach((d) => {
        const data = d.data();
        const em = String(data.email || d.id || '').trim().toLowerCase();
        if (em && data.ownerAccountId) {
          emailToOwnerAccountId[em] = String(data.ownerAccountId);
        }
      });

      const now = new Date().toISOString();
      let updatedCall: ServiceCall | null = null;
      let notificationEventId: string | null = null;
      let notifiedRecipientsCount = 0;
      let statusChanged = false;

      await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(callRef);
        if (!snap.exists) {
          throw new Error('NOT_FOUND');
        }

        const prevCall = { id: snap.id, ...snap.data() } as ServiceCall;
        const previousStatus: ServiceCallStatus = prevCall.status || 'NEW';
        statusChanged = previousStatus !== nextStatus;

        const existingHistory: ServiceCallStatusHistory[] = Array.isArray(prevCall.statusHistory)
          ? [...prevCall.statusHistory]
          : [];

        const historyEntry: ServiceCallStatusHistory = {
          status: nextStatus,
          previousStatus,
          changedAt: now,
          changedBy: adminEmail,
          notes: internalNotes !== undefined ? internalNotes : prevCall.internalNotes
        };
        existingHistory.unshift(historyEntry);

        updatedCall = {
          ...prevCall,
          status: nextStatus,
          internalNotes: internalNotes !== undefined ? internalNotes : prevCall.internalNotes,
          statusHistory: existingHistory,
          updatedAt: now
        };

        tx.set(callRef, cleanFirestoreData(updatedCall), { merge: true });

        // Record Stage 8 notification event for opener + all me-too users on every status change
        const notifEvent = buildServiceCallStatusNotificationEvent({
          serviceCall: updatedCall,
          previousStatus,
          newStatus: nextStatus,
          updatedBy: adminEmail,
          updatedAt: now,
          emailToOwnerAccountId
        });

        if (notifEvent) {
          const notifRef = adminDb.collection('notification_queue').doc();
          notificationEventId = notifRef.id;
          notifiedRecipientsCount = notifEvent.recipients.length;
          tx.set(
            notifRef,
            cleanFirestoreData({
              id: notifRef.id,
              ...notifEvent
            })
          );
        }

        const auditRef = adminDb.collection('audit_logs').doc();
        tx.set(
          auditRef,
          cleanFirestoreData({
            id: auditRef.id,
            timestamp: now,
            adminEmail,
            adminUid,
            action: statusChanged ? 'UPDATE_SERVICE_CALL_STATUS' : 'UPDATE_SERVICE_CALL_NOTES',
            entityType: 'service_calls',
            entityId: callId,
            details: statusChanged
              ? `עדכון סטטוס קריאת שירות (כניסה ${prevCall.entrance}, ${prevCall.location}): ${getServiceCallStatusHebrew(previousStatus)} -> ${getServiceCallStatusHebrew(nextStatus)}${notifiedRecipientsCount > 0 ? ` · נרשם אירוע התראה ל-${notifiedRecipientsCount} דיירים` : ''}`
              : `עדכון הערה פנימית בקריאת שירות (כניסה ${prevCall.entrance}, ${prevCall.location})`,
            beforeValue: {
              status: previousStatus,
              internalNotes: prevCall.internalNotes || ''
            },
            afterValue: {
              status: nextStatus,
              internalNotes: updatedCall.internalNotes || '',
              notificationEventId
            }
          })
        );
      });

      return res.json({
        success: true,
        serviceCall: updatedCall,
        statusChanged,
        notificationEventId,
        notifiedRecipientsCount
      });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        return res.status(404).json({ error: 'קריאת השירות לא נמצאה' });
      }
      console.error('[ServiceCallsAdmin] status update error:', err);
      return res.status(500).json({ error: 'שגיאה בעדכון קריאת השירות: ' + err.message });
    }
  }
);

export default router;
