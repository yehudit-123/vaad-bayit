/**
 * Bank reconciliation (SPEC A11) and the system balance on a date (SPEC A8 opening balance).
 * Pure, integer agorot. The system balance is computed from the monthly aggregates (with their
 * per-day net flows), so no ledger scan is needed.
 */
import { netFlowBefore, netFlowThrough, type MonthlyAggregate } from './monthlyAggregates';

export interface OpeningBalance {
  amountAgorot: number | null; // null = not set yet
  date: string; // YYYY-MM-DD
}

export interface SystemBalance {
  balanceAgorot: number;
  /** False when the opening balance is not set: the balance then covers system flows only. */
  includesOpeningBalance: boolean;
}

/**
 * System (committee) balance at the end of `date`: opening balance + net flows dated on/after
 * the opening date and on/before `date`. Without an opening balance: net flows only.
 */
export function systemBalanceAt(aggregates: MonthlyAggregate[], opening: OpeningBalance, date: string): SystemBalance {
  if (opening.amountAgorot === null) {
    return { balanceAgorot: netFlowThrough(aggregates, date), includesOpeningBalance: false };
  }
  const flowsSinceOpening = netFlowThrough(aggregates, date) - netFlowBefore(aggregates, opening.date);
  return { balanceAgorot: opening.amountAgorot + flowsSinceOpening, includesOpeningBalance: true };
}

export interface BankStatementLine {
  date: string;
  amountAgorot: number; // signed: + credit (income), - debit (expense)
  description: string;
  reference?: string;
}

export interface SystemMovement {
  id: string;
  kind: 'PAYMENT' | 'REFUND' | 'EXPENSE';
  date: string;
  amountAgorot: number; // signed like the bank: payments +, refunds and expenses -
  description: string;
}

export interface ReconciliationResult {
  closingBalanceAgorot: number | null;
  systemBalanceAgorot: number;
  differenceAgorot: number | null; // bank - system; null without a bank closing balance
  openingBalanceMissing: boolean;
  matchedCount: number;
  unmatchedBankLines: BankStatementLine[];
  unmatchedSystemMovements: SystemMovement[];
}

export const MATCH_WINDOW_DAYS = 3;

function dayDiff(a: string, b: string): number {
  return Math.abs((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
}

/**
 * One-to-one matching by equal signed amount and date within MATCH_WINDOW_DAYS (closest date
 * first). Lists what appears only in the bank statement and only in the system.
 */
export function reconcile(params: {
  bankLines: BankStatementLine[];
  systemMovements: SystemMovement[];
  closingBalanceAgorot: number | null;
  statementEndDate: string;
  aggregates: MonthlyAggregate[];
  opening: OpeningBalance;
}): ReconciliationResult {
  const unmatchedSystem = [...params.systemMovements].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const unmatchedBank: BankStatementLine[] = [];
  let matchedCount = 0;

  const lines = [...params.bankLines].sort((a, b) => a.date.localeCompare(b.date));
  for (const line of lines) {
    let bestIndex = -1;
    let bestDiff = Infinity;
    unmatchedSystem.forEach((m, i) => {
      if (m.amountAgorot !== line.amountAgorot) return;
      const diff = dayDiff(m.date, line.date);
      if (diff <= MATCH_WINDOW_DAYS && diff < bestDiff) {
        bestDiff = diff;
        bestIndex = i;
      }
    });
    if (bestIndex >= 0) {
      unmatchedSystem.splice(bestIndex, 1);
      matchedCount++;
    } else {
      unmatchedBank.push(line);
    }
  }

  const system = systemBalanceAt(params.aggregates, params.opening, params.statementEndDate);
  return {
    closingBalanceAgorot: params.closingBalanceAgorot,
    systemBalanceAgorot: system.balanceAgorot,
    differenceAgorot: params.closingBalanceAgorot === null ? null : params.closingBalanceAgorot - system.balanceAgorot,
    openingBalanceMissing: !system.includesOpeningBalance,
    matchedCount,
    unmatchedBankLines: unmatchedBank,
    unmatchedSystemMovements: unmatchedSystem
  };
}
