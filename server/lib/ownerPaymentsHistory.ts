import { AggregateField, FieldPath } from 'firebase-admin/firestore';
import { adminDb } from './firebase';
import type { LedgerEntry } from '../../src/types';

/**
 * The owner's payment history, one page at a time (GET /api/owner/payments-history).
 *
 * Newest month first (effectiveMonth desc, then document id desc), PAYMENTS_PAGE_SIZE per page.
 * The cursor is the last row's (effectiveMonth, id): the next page costs no extra read.
 * Optional year filter on effectiveMonth. With `withTotals`, the first page also carries the count
 * and sum of the CONFIRMED payments of the whole selection (one aggregation query: one read per
 * up to 1000 index entries), so the screen's totals never depend on how many pages are loaded,
 * plus the number of valid receipts of the account (all years).
 *
 * Needs the composite indexes in firestore.indexes.json (deploy them before this code goes live).
 */
export const PAYMENTS_PAGE_SIZE = 50;

export interface PaymentsHistoryPage {
  payments: LedgerEntry[];
  nextCursor: string | null;
  totals?: { count: number; amountAgorot: number; receiptsIssued: number };
}

interface Cursor {
  m: string;
  id: string;
}

function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify(c)).toString('base64url');
}

function decodeCursor(raw: string): Cursor | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (typeof c?.m === 'string' && typeof c?.id === 'string' && /^\d{4}-\d{2}$/.test(c.m) && c.id) return c;
  } catch {
    // fall through
  }
  return null;
}

function baseQuery(ownerAccountId: string, year: string): FirebaseFirestore.Query {
  let q: FirebaseFirestore.Query = adminDb
    .collection('ledger')
    .where('ownerAccountId', '==', ownerAccountId)
    .where('type', '==', 'PAYMENT');
  if (year) q = q.where('effectiveMonth', '>=', `${year}-01`).where('effectiveMonth', '<=', `${year}-12`);
  return q;
}

export async function readOwnerPaymentsPage(params: {
  ownerAccountId: string;
  year?: string;
  cursor?: string;
  withTotals?: boolean;
}): Promise<PaymentsHistoryPage> {
  const year = /^\d{4}$/.test(params.year || '') ? String(params.year) : '';
  const cursor = decodeCursor(params.cursor || '');

  let q = baseQuery(params.ownerAccountId, year)
    .orderBy('effectiveMonth', 'desc')
    .orderBy(FieldPath.documentId(), 'desc');
  if (cursor) q = q.startAfter(cursor.m, cursor.id);
  const snap = await q.limit(PAYMENTS_PAGE_SIZE + 1).get();

  const docs = snap.docs.slice(0, PAYMENTS_PAGE_SIZE);
  const payments = docs.map((d) => ({ id: d.id, ...d.data() } as LedgerEntry));
  const last = payments[payments.length - 1];
  const nextCursor =
    snap.docs.length > PAYMENTS_PAGE_SIZE && last ? encodeCursor({ m: String(last.effectiveMonth || ''), id: last.id }) : null;

  const page: PaymentsHistoryPage = { payments, nextCursor };
  if (params.withTotals && !cursor) {
    const agg = await baseQuery(params.ownerAccountId, year)
      .where('paymentStatus', '==', 'CONFIRMED')
      .aggregate({ count: AggregateField.count(), amount: AggregateField.sum('amountAgorot') })
      .get();
    const receipts = await adminDb
      .collection('receipts')
      .where('ownerAccountId', '==', params.ownerAccountId)
      .where('status', '==', 'VALID')
      .count()
      .get();
    const data = agg.data();
    page.totals = {
      count: Number(data.count || 0),
      amountAgorot: Math.round(Number(data.amount || 0)),
      receiptsIssued: Number(receipts.data().count || 0)
    };
  }
  return page;
}
