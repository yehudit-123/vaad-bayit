import { adminDb } from './firebase';
import { getCurrentIsraelMonth } from './summaryService';
import { accountMonthlyChargeAgorot, beyondLimitCreditAgorot, prepaymentWarningText } from '../../src/domain/prepaymentLimit';
import type { OwnerAccountSummary } from '../../src/types';

/**
 * Admin warnings for money that already arrived (manual payments, batch entry, standing orders,
 * bank and Excel imports): the payment is always recorded, but when an owner's prepaid credit is
 * now above 12 months of the monthly charge the admin sees a Hebrew warning (SPEC A5).
 * Reads one owner summary per owner, after the write.
 */
export async function prepaymentWarningsForOwners(ownerAccountIds: Iterable<string>): Promise<string[]> {
  const ids = [...new Set([...ownerAccountIds].filter(Boolean))];
  if (ids.length === 0) return [];
  const month = getCurrentIsraelMonth();
  const snaps = await adminDb.getAll(...ids.map((id) => adminDb.collection('owner_summaries').doc(id)));
  const warnings: string[] = [];
  for (const snap of snaps) {
    if (!snap.exists) continue;
    const s = snap.data() as OwnerAccountSummary;
    const text = prepaymentWarningText(s.ownerName || snap.id, beyondLimitCreditAgorot(s), accountMonthlyChargeAgorot(s, month));
    if (text) warnings.push(text);
  }
  return warnings;
}

/** Same, for owners that have no summary loaded yet: never throws (a warning must not fail a write). */
export async function safePrepaymentWarnings(ownerAccountIds: Iterable<string>): Promise<string[]> {
  try {
    return await prepaymentWarningsForOwners(ownerAccountIds);
  } catch (err: any) {
    console.warn('[Prepayment] warning check failed:', err?.message);
    return [];
  }
}
