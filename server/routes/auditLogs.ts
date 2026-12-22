import express from 'express';
import { adminDb } from '../lib/firebase';
import { requireAdminUser } from '../lib/authMiddleware';
import type { AuditLogEntry } from '../../src/types/index';

const router = express.Router();

function normalizeTimestamp(ts: any): string {
  if (!ts) return '';
  if (typeof ts === 'string') return ts;
  if (typeof ts.toDate === 'function') return ts.toDate().toISOString();
  if (typeof ts._seconds === 'number') return new Date(ts._seconds * 1000).toISOString();
  if (typeof ts.seconds === 'number') return new Date(ts.seconds * 1000).toISOString();
  return String(ts);
}

const ENTITY_ALIASES: Record<string, string[]> = {
  expenses: ['expenses', 'expense'],
  recurring_expenses: ['recurring_expenses', 'recurring_expense'],
  apartments: ['apartments', 'apartment'],
  owners: ['owners', 'owner_accounts', 'owner'],
  owner_accounts: ['owner_accounts', 'owners'],
  ledger: ['ledger', 'rates', 'special_charges', 'receipts', 'no_debt_certificates', 'debt_statements'],
  service_calls: ['service_calls', 'service_call'],
  documents: ['documents', 'document'],
  announcements: ['announcements', 'announcement'],
  bank_import: ['bank_import', 'bank_imports', 'bank_rules', 'bank'],
  building: ['building', 'buildings']
};

// Strictly read-only Audit Log Viewer endpoint (Paginated 50/page, Spec A8)
router.get('/admin/audit-logs', requireAdminUser, async (req, res) => {
  try {
    const entityFilter = String(req.query.entityType || '').trim();
    const actionTypeFilter = String(req.query.actionType || '').trim();
    const searchQuery = String(req.query.action || '').trim().toLowerCase();
    const startDate = String(req.query.startDate || '').trim();
    const endDate = String(req.query.endDate || '').trim();
    const cursor = String(req.query.cursor || '').trim();
    const rawLimit = Number(req.query.pageSize || req.query.limit || 50);
    const pageSize = Math.min(Math.max(1, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 50), 50);

    let query: FirebaseFirestore.Query = adminDb
      .collection('audit_logs')
      .orderBy('timestamp', 'desc')
      .limit(pageSize + 1);

    if (cursor) {
      const cursorSnap = await adminDb.collection('audit_logs').doc(cursor).get();
      if (cursorSnap.exists) {
        query = adminDb
          .collection('audit_logs')
          .orderBy('timestamp', 'desc')
          .startAfter(cursorSnap)
          .limit(pageSize + 1);
      }
    }

    const snap = await query.get();
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const nextCursor = hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1].id : null;

    const allLogs: AuditLogEntry[] = pageDocs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        adminEmail: String(data.adminEmail || 'admin'),
        adminUid: String(data.adminUid || ''),
        action: String(data.action || ''),
        entityType: String(data.entityType || 'general'),
        entityId: String(data.entityId || ''),
        details: String(data.details || ''),
        beforeValue: data.beforeValue,
        afterValue: data.afterValue,
        timestamp: normalizeTimestamp(data.timestamp),
        ...(data.actorRole === 'OWNER' ? { actorRole: 'OWNER' as const } : {})
      };
    });

    const availableActions = Array.from(
      new Set(allLogs.map((l) => l.action).filter(Boolean))
    ).sort();
    const availableEntityTypes = Array.from(
      new Set(allLogs.map((l) => l.entityType).filter(Boolean))
    ).sort();

    let filtered = allLogs;

    if (entityFilter && entityFilter !== 'ALL') {
      const allowedEntities = ENTITY_ALIASES[entityFilter] || [entityFilter];
      filtered = filtered.filter((l) => allowedEntities.includes(l.entityType));
    }

    if (actionTypeFilter && actionTypeFilter !== 'ALL') {
      filtered = filtered.filter((l) => l.action === actionTypeFilter);
    }

    if (searchQuery) {
      filtered = filtered.filter(
        (l) =>
          l.action.toLowerCase().includes(searchQuery) ||
          l.details.toLowerCase().includes(searchQuery) ||
          l.adminEmail.toLowerCase().includes(searchQuery) ||
          l.entityId.toLowerCase().includes(searchQuery)
      );
    }

    if (startDate) {
      filtered = filtered.filter((l) => String(l.timestamp).slice(0, 10) >= startDate);
    }
    if (endDate) {
      filtered = filtered.filter((l) => String(l.timestamp).slice(0, 10) <= endDate);
    }

    return res.json({
      success: true,
      logs: filtered,
      totalMatched: filtered.length,
      pageSize,
      hasMore,
      nextCursor,
      availableActions,
      availableEntityTypes
    });
  } catch (err: any) {
    console.error('[AuditLogs] read error:', err);
    return res.status(500).json({ error: 'שגיאה בטעינת יומן הביקורת: ' + err.message });
  }
});

export default router;
