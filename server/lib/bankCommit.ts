import crypto from 'crypto';
import { adminDb, cleanFirestoreData } from './firebase';
import { prepareTransactionalOwnerSummaryUpdate, prepareTransactionalExpenseSummaryUpdate, rebuildAllSummaries } from './summaryService';
import { prepareMonthlyAggregateUpdate } from './monthlyAggregates';
import { issueReceiptForPayment } from './verifiedDocsService';
import { safePrepaymentWarnings } from './prepaymentWarnings';
import { suggestExpenseCategory, type ClassifiedBankRow } from '../../src/domain/bankClassification';
import type { ParsedBankRow } from '../../src/domain/bankParser';
import type { BuildingExpense, LedgerEntry } from '../../src/types/index';
import { committeeDisplayName } from '../../src/domain/buildingIdentity';
import { getBuildingIdentity } from './buildingIdentity';

/**
 * Bank statement commit (SPEC A6), one Firestore transaction per approved row.
 *
 * Resumable and idempotent: the import id is derived from the statement (date range + approved
 * row fingerprints), each row's ledger/expense ids are derived from its fingerprint, and the row's
 * `bank_fingerprints/{fingerprint}` document is written in the same transaction. Running the same
 * commit again skips every committed row and continues from the first uncommitted one; a row is
 * never recorded twice. The import document stays `PARTIAL` until every row is committed.
 *
 * Each row transaction also updates owner_summaries / building_summary and the monthly report
 * aggregates. A row split across several owner accounts is followed by a full summary rebuild
 * (two owner plans in one transaction cannot both apply their building-summary delta).
 */

export interface StoredStatementRow {
  date: string;
  amountAgorot: number;
  description: string;
  reference: string;
  fingerprint: string;
  runningBalanceAgorot?: number;
}

export interface BankCommitInput {
  approvedRows: ClassifiedBankRow[];
  statementRows?: ParsedBankRow[];
  closingBalanceAgorot?: unknown;
  dateRangeStart?: string;
  dateRangeEnd?: string;
  actor: { email: string; uid: string };
  baseUrl: string;
}

export interface BankCommitResult {
  importId: string;
  status: 'COMPLETED';
  committedIncomes: number;
  committedExpenses: number;
  convertedStandingOrders: number;
  alreadyCommittedRows: number;
  issuedReceiptsCount: number;
  closingBalanceAgorot: number | null;
  /** Owners whose prepaid credit is now above 12 months (recorded anyway; SPEC A5). */
  prepaymentWarnings: string[];
}

function sha(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/** Fingerprint of a row (the parser's one, or a deterministic fallback). */
export function rowFingerprint(row: ParsedBankRow): string {
  if (row.fingerprint) return row.fingerprint;
  return sha([row.date, row.amountAgorot, row.reference || '', row.description || '', row.index].join('|')).slice(0, 40);
}

export function computeImportId(input: Pick<BankCommitInput, 'approvedRows' | 'dateRangeStart' | 'dateRangeEnd'>): string {
  const prints = input.approvedRows.map((r) => rowFingerprint(r.row)).sort();
  return `import_${sha([input.dateRangeStart || '', input.dateRangeEnd || '', ...prints].join('|')).slice(0, 20)}`;
}

function toStoredRow(row: ParsedBankRow): StoredStatementRow {
  return cleanFirestoreData({
    date: row.date,
    amountAgorot: Math.round(row.amountAgorot),
    description: row.description || '',
    reference: row.reference || '',
    fingerprint: rowFingerprint(row),
    runningBalanceAgorot: Number.isInteger(row.runningBalanceAgorot) ? row.runningBalanceAgorot : undefined
  }) as StoredStatementRow;
}

interface PlannedPayment {
  entry: LedgerEntry;
}

/** The payments a positive row creates (deterministic ids). */
function plannedPayments(item: ClassifiedBankRow, fp: string): PlannedPayment[] {
  const { row } = item;
  const base = {
    type: 'PAYMENT' as const,
    status: 'CONFIRMED' as const,
    paymentStatus: 'CONFIRMED' as const,
    effectiveMonth: row.date.substring(0, 7),
    paymentMethod: 'BANK_TRANSFER' as const,
    paymentReference: row.reference || '',
    date: row.date
  };
  if (item.splits && item.splits.length > 0) {
    return item.splits.map((split, i) => {
      const aptId = split.apartmentId || `apt-${split.apartmentNumber}`;
      return {
        entry: {
          ...base,
          id: `pay_bank_${fp.slice(0, 24)}_${i}`,
          ownerAccountId: split.ownerAccountId || `owner-${aptId}`,
          apartmentId: aptId,
          amountAgorot: Math.round(split.amountAgorot),
          description: `העברה בנקאית מפוצלת: ${row.description}`,
          createdAt: ''
        } as LedgerEntry
      };
    });
  }
  if (item.selectedApartmentId || item.selectedApartmentNumber) {
    const aptId = item.selectedApartmentId || `apt-${item.selectedApartmentNumber}`;
    return [{
      entry: {
        ...base,
        id: `pay_bank_${fp.slice(0, 24)}_0`,
        ownerAccountId: item.selectedOwnerAccountId || `owner-${aptId}`,
        apartmentId: aptId,
        amountAgorot: Math.round(row.amountAgorot),
        description: `העברה בנקאית: ${row.description}`,
        createdAt: ''
      } as LedgerEntry
    }];
  }
  return [];
}

type RowOutcome = 'INCOME' | 'EXPENSE' | 'STANDING_ORDER' | 'SKIPPED' | 'ALREADY_COMMITTED';

/** Commits one approved row in its own transaction. */
async function commitRow(
  item: ClassifiedBankRow,
  importId: string,
  actor: { email: string; uid: string },
  now: string
): Promise<{ outcome: RowOutcome; paymentIds: string[]; needsFullRebuild: boolean }> {
  const fp = rowFingerprint(item.row);
  const fpRef = adminDb.collection('bank_fingerprints').doc(fp);

  return adminDb.runTransaction(async (tx) => {
    const fpSnap = await tx.get(fpRef);
    if (fpSnap.exists) return { outcome: 'ALREADY_COMMITTED' as RowOutcome, paymentIds: [], needsFullRebuild: false };

    const { row } = item;
    let outcome: RowOutcome = 'SKIPPED';
    let paymentIds: string[] = [];
    let needsFullRebuild = false;
    const writes: Array<() => void> = [];

    if (item.isExpectedStandingOrderMatch && item.matchedStandingOrderEntryId) {
      // EXPECTED standing order -> CONFIRMED (counts as income now).
      const soRef = adminDb.collection('ledger').doc(item.matchedStandingOrderEntryId);
      const soSnap = await tx.get(soRef);
      const so = soSnap.exists ? ({ ...(soSnap.data() as LedgerEntry), id: soSnap.id }) : null;
      if (so && (so.paymentStatus || so.status) === 'EXPECTED') {
        const fields = { status: 'CONFIRMED' as const, paymentStatus: 'CONFIRMED' as const, confirmedAt: now, confirmedByAdmin: actor.email };
        const summaryPlan = await prepareTransactionalOwnerSummaryUpdate(tx, so.ownerAccountId, { patch: [{ id: so.id, fields }] }, now);
        const aggregatePlan = await prepareMonthlyAggregateUpdate(tx, { ledger: [{ before: so, after: { ...so, ...fields } }] }, now);
        needsFullRebuild = summaryPlan.needsFullRebuild || aggregatePlan.needsFullRebuild;
        writes.push(() => {
          tx.update(soRef, { ...fields, bankReference: row.reference || '', updatedAt: now });
          if (summaryPlan.nextOwnerSummary) {
            tx.set(adminDb.collection('owner_accounts').doc(so.ownerAccountId),
              { sharedCreditBalanceAgorot: summaryPlan.nextOwnerSummary.totalBalanceAgorot, updatedAt: now }, { merge: true });
          }
          summaryPlan.writeSummaries();
          aggregatePlan.write();
        });
        outcome = 'STANDING_ORDER';
        paymentIds = [so.id];
      }
    } else if (row.amountAgorot < 0 || item.classification === 'EXPENSE') {
      const expense: BuildingExpense = {
        id: `exp_bank_${fp.slice(0, 24)}`,
        month: row.date ? row.date.substring(0, 7) : now.substring(0, 7),
        date: row.date,
        amountAgorot: Math.abs(Math.round(row.amountAgorot)),
        category: item.selectedCategory || suggestExpenseCategory(row.description),
        description: row.description,
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: row.reference || '',
        recordedFromBankImport: true,
        createdAt: now,
        updatedAt: now
      };
      const summaryPlan = await prepareTransactionalExpenseSummaryUpdate(tx, expense.amountAgorot, now);
      const aggregatePlan = await prepareMonthlyAggregateUpdate(tx, { expenses: [{ before: null, after: expense }] }, now);
      needsFullRebuild = summaryPlan.needsFullRebuild || aggregatePlan.needsFullRebuild;
      writes.push(() => {
        tx.set(adminDb.collection('expenses').doc(expense.id), cleanFirestoreData(expense));
        summaryPlan.writeBuildingSummary();
        aggregatePlan.write();
      });
      outcome = 'EXPENSE';
    } else if (row.amountAgorot > 0) {
      const payments = plannedPayments(item, fp).map((p) => ({ ...p.entry, createdAt: now, createdByAdmin: actor.email, updatedAt: now }));
      const owners = [...new Set(payments.map((p) => p.ownerAccountId))];
      const summaryPlans: Awaited<ReturnType<typeof prepareTransactionalOwnerSummaryUpdate>>[] = [];
      for (const ownerId of owners) {
        summaryPlans.push(await prepareTransactionalOwnerSummaryUpdate(
          tx, ownerId, { upsert: payments.filter((p) => p.ownerAccountId === ownerId) }, now
        ));
      }
      const aggregatePlan = await prepareMonthlyAggregateUpdate(tx, { ledger: payments.map((p) => ({ before: null, after: p })) }, now);
      needsFullRebuild = owners.length > 1 || aggregatePlan.needsFullRebuild || summaryPlans.some((p) => p.needsFullRebuild);
      writes.push(() => {
        for (const p of payments) tx.set(adminDb.collection('ledger').doc(p.id), cleanFirestoreData(p));
        owners.forEach((ownerId, i) => {
          const plan = summaryPlans[i];
          if (plan.nextOwnerSummary) {
            tx.set(adminDb.collection('owner_accounts').doc(ownerId),
              { sharedCreditBalanceAgorot: plan.nextOwnerSummary.totalBalanceAgorot, updatedAt: now }, { merge: true });
          }
          plan.writeSummaries();
        });
        aggregatePlan.write();
      });
      if (payments.length > 0) {
        outcome = 'INCOME';
        paymentIds = payments.map((p) => p.id);
      }
    }

    // ---- writes (all reads are done) ----
    writes.forEach((w) => w());
    if (outcome !== 'SKIPPED') {
      // Each committed bank row carries its own audit entry in the same transaction, so a row
      // committed by an import that stopped half way is still in the audit log.
      const OUTCOME_HE: Record<string, string> = { INCOME: 'תקבול', EXPENSE: 'הוצאה', STANDING_ORDER: 'אישור הוראת קבע' };
      tx.set(adminDb.collection('audit_logs').doc(), cleanFirestoreData({
        timestamp: now,
        adminEmail: actor.email,
        adminUid: actor.uid,
        action: 'BANK_ROW_COMMITTED',
        entityType: 'bank_import',
        entityId: importId,
        details: `שורת דף בנק נקלטה (${OUTCOME_HE[outcome] || outcome}): ${row.date}, ₪${(Math.abs(row.amountAgorot) / 100).toFixed(2)}, ${String(row.description || '').slice(0, 80)}`,
        afterValue: { fingerprint: fp, outcome, amountAgorot: row.amountAgorot, paymentIds }
      }));
    }
    tx.set(fpRef, cleanFirestoreData({
      fingerprint: fp,
      date: row.date,
      amountAgorot: row.amountAgorot,
      reference: row.reference,
      importId,
      outcome,
      createdAt: now
    }));
    return { outcome, paymentIds, needsFullRebuild };
  });
}

export async function commitBankImport(input: BankCommitInput): Promise<BankCommitResult> {
  const now = new Date().toISOString();
  const importId = computeImportId(input);
  const importRef = adminDb.collection('bank_imports').doc(importId);
  const closing = Number.isInteger(input.closingBalanceAgorot) ? (input.closingBalanceAgorot as number) : null;

  const existing = await importRef.get();
  const statementRows = (input.statementRows && input.statementRows.length > 0
    ? input.statementRows
    : input.approvedRows.map((r) => r.row)
  ).map(toStoredRow);

  await importRef.set(cleanFirestoreData({
    id: importId,
    bankName: 'מזרחי-טפחות',
    accountName: committeeDisplayName(await getBuildingIdentity()),
    dateRangeStart: input.dateRangeStart || '',
    dateRangeEnd: input.dateRangeEnd || '',
    closingBalanceAgorot: closing,
    totalRowsApproved: input.approvedRows.length,
    statementRows,
    status: existing.exists && existing.data()?.status === 'COMPLETED' ? 'COMPLETED' : 'PARTIAL',
    importedBy: input.actor.email,
    createdAt: existing.exists ? existing.data()?.createdAt || now : now,
    updatedAt: now
  }), { merge: true });

  let committedIncomes = 0;
  let committedExpenses = 0;
  let convertedStandingOrders = 0;
  let alreadyCommittedRows = 0;
  let needsFullRebuild = false;
  const paymentIds: string[] = [];
  const ownerIds = new Set<string>();

  // In statement order: a rerun skips committed rows and continues from the first uncommitted one.
  for (const item of input.approvedRows) {
    const result = await commitRow(item, importId, input.actor, now);
    needsFullRebuild = needsFullRebuild || result.needsFullRebuild;
    if (result.outcome === 'ALREADY_COMMITTED') alreadyCommittedRows++;
    else if (result.outcome === 'INCOME') committedIncomes++;
    else if (result.outcome === 'EXPENSE') committedExpenses++;
    else if (result.outcome === 'STANDING_ORDER') convertedStandingOrders++;
  }
  // Payments of this import (also those committed by an interrupted earlier run) get receipts.
  for (const item of input.approvedRows) {
    const fp = rowFingerprint(item.row);
    if (item.isExpectedStandingOrderMatch && item.matchedStandingOrderEntryId) paymentIds.push(item.matchedStandingOrderEntryId);
    else if (item.row.amountAgorot > 0 && item.classification !== 'EXPENSE') {
      plannedPayments(item, fp).forEach((p) => {
        paymentIds.push(p.entry.id);
        ownerIds.add(p.entry.ownerAccountId);
      });
    }
  }

  if (needsFullRebuild) {
    await rebuildAllSummaries({ nowIso: now }).catch((e) => console.warn('[BankCommit] rebuild warning:', e?.message));
  }

  await importRef.set({
    status: 'COMPLETED',
    committedRowCount: input.approvedRows.length,
    committedIncomes,
    committedExpenses,
    convertedStandingOrders,
    completedAt: now,
    updatedAt: now
  }, { merge: true });

  await adminDb.collection('audit_logs').add(cleanFirestoreData({
    timestamp: now,
    adminEmail: input.actor.email,
    adminUid: input.actor.uid,
    action: 'IMPORT_BANK_FILE',
    entityType: 'bank_import',
    entityId: importId,
    details: `אישור ייבוא דף בנק מזרחי-טפחות: ${input.approvedRows.length} תנועות (${committedIncomes} תקבולים, ${committedExpenses} הוצאות, ${convertedStandingOrders} הו״ק אומתו, ${alreadyCommittedRows} נרשמו כבר קודם). יתרת סגירה: ${closing === null ? 'לא צוינה' : `₪${(closing / 100).toFixed(2)}`}`,
    afterValue: { importId, committedIncomes, committedExpenses, convertedStandingOrders, alreadyCommittedRows, closingBalanceAgorot: closing }
  }));
  await adminDb.collection('bank_import_drafts').doc('current_draft').delete();

  let issuedReceiptsCount = 0;
  for (const paymentId of [...new Set(paymentIds)]) {
    try {
      const { alreadyExisted } = await issueReceiptForPayment({
        paymentId,
        baseUrl: input.baseUrl,
        actorEmail: input.actor.email,
        actorUid: input.actor.uid,
        isOnDemand: false
      });
      if (!alreadyExisted) issuedReceiptsCount++;
    } catch (err: any) {
      console.warn(`[Receipts] Bank auto-issue warning for ${paymentId}:`, err?.message);
    }
  }

  // Owners of confirmed standing orders (the row does not carry the owner; read the entry).
  const soIds = input.approvedRows.filter((i) => i.isExpectedStandingOrderMatch && i.matchedStandingOrderEntryId).map((i) => i.matchedStandingOrderEntryId!);
  if (soIds.length > 0) {
    const soSnaps = await adminDb.getAll(...soIds.map((id) => adminDb.collection('ledger').doc(id)));
    soSnaps.forEach((s) => s.exists && ownerIds.add(String(s.data()?.ownerAccountId || '')));
  }

  return {
    importId,
    status: 'COMPLETED',
    committedIncomes,
    committedExpenses,
    convertedStandingOrders,
    alreadyCommittedRows,
    issuedReceiptsCount,
    closingBalanceAgorot: closing,
    prepaymentWarnings: await safePrepaymentWarnings(ownerIds)
  };
}
