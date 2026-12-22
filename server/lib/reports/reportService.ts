import { adminDb } from '../firebase';
import { getCurrentIsraelMonth } from '../summaryService';
import { loadOpeningBalance, readMonthlyAggregates } from '../monthlyAggregates';
import {
  buildDebtorsReport,
  buildExpensesByTypeReport,
  buildIncomeExpenseReport,
  buildSpecialChargesReport,
  type ReportFilters,
  type SpecialChargeDoc
} from '../../../src/domain/reports';
import { apartmentLabel, compareApartments, entranceLabel } from '../../../src/domain/apartmentLabel';
import { entranceHeading, otherEntrancesNote } from '../../../src/domain/entranceGroups';
import type { EntranceId } from '../../../src/types';
import { reconcile, type BankStatementLine, type SystemMovement } from '../../../src/domain/bankReconciliation';
import { computeAnnualBudget } from '../../../src/domain/expensesAndBudget';
import { DEFAULT_EXPENSE_CATEGORIES } from '../../../src/domain/bankClassification';
import { addMonths } from '../../../src/domain/allocation';
import type {
  Apartment,
  BuildingExpense,
  LedgerEntry,
  OccupancyHistoryRecord,
  OwnerAccountSummary,
  RateRecord,
  RecurringExpense
} from '../../../src/types';
import type { MonthlyAggregate } from '../../../src/domain/monthlyAggregates';
import type { ReportDocument } from './reportDocument';
import { HISTORY_START_YEAR } from '../../../src/domain/historyStart';

/**
 * Stage 9 admin reports: loads only bounded data (monthly aggregates, owner summaries, small
 * reference collections, one bank statement period) and builds both the on-screen result and
 * the export document. Never scans the ledger.
 */
export const REPORT_TYPES = ['income-expenses', 'expenses-by-type', 'debtors', 'special-charges', 'budget', 'bank-reconciliation'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export interface ReportParams extends ReportFilters {
  sort?: 'amount' | 'months';
  year?: number;
  importId?: string;
}

const MONTH_RE = /^\d{4}-\d{2}$/;

export function parseReportParams(query: Record<string, any>): ReportParams {
  const current = getCurrentIsraelMonth();
  const from = MONTH_RE.test(String(query.fromMonth || '')) ? String(query.fromMonth) : `${current.slice(0, 4)}-01`;
  const to = MONTH_RE.test(String(query.toMonth || '')) ? String(query.toMonth) : current;
  const year = Number(query.year);
  return {
    fromMonth: from <= to ? from : to,
    toMonth: from <= to ? to : from,
    entrance: ['א', 'ב', 'ג'].includes(String(query.entrance || '')) ? String(query.entrance) : undefined,
    apartmentId: query.apartmentId ? String(query.apartmentId).slice(0, 64) : undefined,
    category: query.category ? String(query.category).slice(0, 80) : undefined,
    sort: query.sort === 'months' ? 'months' : 'amount',
    year: Number.isInteger(year) && year >= HISTORY_START_YEAR && year <= 2100 ? year : Number(current.slice(0, 4)),
    importId: query.importId ? String(query.importId).slice(0, 80) : undefined
  };
}

export function monthLabel(month: string): string {
  return `${month.slice(5, 7)}/${month.slice(0, 4)}`;
}

function periodLabel(p: ReportParams): string {
  return p.fromMonth === p.toMonth ? monthLabel(p.fromMonth) : `${monthLabel(p.fromMonth)}-${monthLabel(p.toMonth)}`;
}

async function loadApartments(): Promise<Apartment[]> {
  const snap = await adminDb.collection('apartments').get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() } as Apartment)).sort(compareApartments);
}

async function loadOwnerSummaries(): Promise<OwnerAccountSummary[]> {
  const snap = await adminDb.collection('owner_summaries').get();
  return snap.docs.map((d) => d.data() as OwnerAccountSummary);
}

function filterInfo(p: ReportParams, apartments: Apartment[]): ReportDocument['info'] {
  const info: ReportDocument['info'] = [{ label: 'תקופה', value: periodLabel(p) }];
  if (p.entrance) info.push({ label: 'כניסה', value: entranceLabel(p.entrance) });
  if (p.apartmentId) {
    const apt = apartments.find((a) => a.id === p.apartmentId);
    info.push({ label: 'דירה', value: apt ? apartmentLabel(apt) : p.apartmentId });
  }
  if (p.category) info.push({ label: 'סוג הוצאה', value: p.category });
  return info;
}

export interface BuiltReport {
  type: ReportType;
  params: ReportParams;
  result: unknown;
  document: ReportDocument;
}

export async function buildReport(type: ReportType, p: ReportParams): Promise<BuiltReport> {
  switch (type) {
    case 'income-expenses': {
      const [apartments, aggregates] = await Promise.all([loadApartments(), readMonthlyAggregates(p.fromMonth, p.toMonth)]);
      const result = buildIncomeExpenseReport(aggregates, apartments, p);
      return {
        type, params: p, result,
        document: {
          code: 'דוח-הכנסות-והוצאות', title: 'דוח הכנסות והוצאות', periodLabel: periodLabel(p),
          info: filterInfo(p, apartments),
          notices: result.buildingLevelExpenses ? ['הוצאות והחזרים שייכים לכל הבניין ואינם מסוננים לפי כניסה או דירה.'] : [],
          sections: [{
            title: 'פירוט לפי חודש',
            columns: [
              { key: 'month', label: 'חודש', widthRatio: 0.16 },
              { key: 'incomeAgorot', label: 'הכנסות', widthRatio: 0.17, money: true },
              { key: 'chargesAgorot', label: 'חיובים', widthRatio: 0.17, money: true },
              { key: 'refundsAgorot', label: 'החזרים', widthRatio: 0.16, money: true },
              { key: 'expensesAgorot', label: 'הוצאות', widthRatio: 0.17, money: true },
              { key: 'netAgorot', label: 'נטו', widthRatio: 0.17, money: true }
            ],
            rows: result.rows.map((r) => ({ ...r, month: monthLabel(r.month) })),
            totalsRow: { month: 'סה״כ', ...result.totals },
            emptyText: 'אין נתונים בתקופה שנבחרה.'
          }],
          totals: [
            { label: 'סה״כ הכנסות', agorot: result.totals.incomeAgorot },
            { label: 'סה״כ הוצאות והחזרים', agorot: result.totals.expensesAgorot + result.totals.refundsAgorot },
            { label: 'נטו לתקופה', agorot: result.totals.netAgorot, emphasized: true }
          ]
        }
      };
    }
    case 'expenses-by-type': {
      const [apartments, aggregates] = await Promise.all([loadApartments(), readMonthlyAggregates(p.fromMonth, p.toMonth)]);
      const result = buildExpensesByTypeReport(aggregates, p);
      return {
        type, params: p, result,
        document: {
          code: 'דוח-הוצאות-לפי-סוג', title: 'הוצאות לפי סוג', periodLabel: periodLabel(p), info: filterInfo(p, apartments),
          sections: [{
            title: 'הוצאות לפי סוג',
            columns: [
              { key: 'category', label: 'סוג הוצאה', widthRatio: 0.5 },
              { key: 'amountAgorot', label: 'סכום', widthRatio: 0.3, money: true },
              { key: 'share', label: 'חלק מהסך', widthRatio: 0.2 }
            ],
            rows: result.rows.map((r) => ({ category: r.category, amountAgorot: r.amountAgorot, share: `${r.sharePct}%` })),
            totalsRow: { category: 'סה״כ', amountAgorot: result.totalAgorot, share: '100%' },
            emptyText: 'אין הוצאות בתקופה שנבחרה.'
          }],
          totals: [{ label: 'סה״כ הוצאות', agorot: result.totalAgorot, emphasized: true }]
        }
      };
    }
    case 'debtors': {
      const [apartments, summaries] = await Promise.all([loadApartments(), loadOwnerSummaries()]);
      const result = buildDebtorsReport(summaries, apartments, p, getCurrentIsraelMonth(), p.sort);
      const cols = (key: 'arrearsAgorot' | 'pendingStandingOrderAgorot', label: string) => [
        { key: 'ownerName', label: 'שם החשבון', widthRatio: 0.38 },
        { key: 'apartments', label: 'דירות', widthRatio: 0.18 },
        { key, label, widthRatio: 0.2, money: true },
        { key: 'months', label: key === 'arrearsAgorot' ? 'חודשי פיגור' : 'מכוסה עד', widthRatio: 0.24 }
      ];
      const toRow = (r: (typeof result.arrears)[number], months: string) => ({
        ownerName: r.otherEntrances?.length ? `${r.ownerName} (${otherEntrancesNote(r.otherEntrances as EntranceId[])})` : r.ownerName,
        apartments: r.apartmentLabels.join(', '),
        arrearsAgorot: r.arrearsAgorot, pendingStandingOrderAgorot: r.pendingStandingOrderAgorot, months
      });
      // One pair of sections per entrance (SPEC A3), the building totals at the end.
      const entranceSections: ReportDocument['sections'] = result.byEntrance.flatMap((g): ReportDocument['sections'] => [
        {
          title: `${entranceHeading(g.entrance)} · בפיגור`, columns: cols('arrearsAgorot', 'בפיגור'),
          rows: g.arrears.map((r) => toRow(r, String(r.monthsInArrears))),
          totalsRow: { ownerName: 'סה״כ', arrearsAgorot: g.totals.arrearsAgorot }, emptyText: 'אין חשבונות בפיגור בכניסה זו.'
        },
        ...(g.pendingStandingOrders.length > 0
          ? [{
              title: `${entranceHeading(g.entrance)} · ממתין להוראת קבע`, columns: cols('pendingStandingOrderAgorot', 'ממתין להוראת קבע'),
              rows: g.pendingStandingOrders.map((r) => toRow(r, r.coveredUntilMonth ? monthLabel(r.coveredUntilMonth) : '')),
              totalsRow: { ownerName: 'סה״כ', pendingStandingOrderAgorot: g.totals.pendingStandingOrderAgorot }, emptyText: ''
            }]
          : [])
      ]);
      return {
        type, params: p, result,
        document: {
          code: 'דוח-חייבים', title: 'רשימת חייבים', subtitle: 'מסמך פנימי לוועד בלבד', periodLabel: `נכון ל-${monthLabel(getCurrentIsraelMonth())}`,
          info: filterInfo(p, apartments).slice(1),
          sections: entranceSections.length
            ? entranceSections
            : [{ title: 'בפיגור', columns: cols('arrearsAgorot', 'בפיגור'), rows: [], emptyText: 'אין חשבונות בפיגור.' }],
          totals: [
            { label: 'סה״כ בפיגור', agorot: result.totals.arrearsAgorot, emphasized: true },
            { label: 'סה״כ ממתין להוראת קבע', agorot: result.totals.pendingStandingOrderAgorot }
          ]
        }
      };
    }
    case 'special-charges': {
      const [apartments, summaries, chargesSnap, entriesSnap] = await Promise.all([
        loadApartments(),
        loadOwnerSummaries(),
        adminDb.collection('special_charges').get(),
        adminDb.collection('ledger').where('type', '==', 'SPECIAL_CHARGE').get()
      ]);
      const charges = chargesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as SpecialChargeDoc));
      const entries = entriesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LedgerEntry));
      const result = buildSpecialChargesReport(charges, entries, summaries, apartments, p);
      const statusHe = { PAID: 'שולם', PARTIAL: 'שולם חלקית', UNPAID: 'לא שולם' } as const;
      return {
        type, params: p, result,
        document: {
          code: 'דוח-חיובים-מיוחדים', title: 'חיובים מיוחדים ומצב הגבייה', periodLabel: periodLabel(p), info: filterInfo(p, apartments),
          sections: [
            {
              title: 'סיכום לפי חיוב',
              columns: [
                { key: 'name', label: 'חיוב', widthRatio: 0.26 },
                { key: 'month', label: 'חודש', widthRatio: 0.12 },
                { key: 'chargedAgorot', label: 'חויב', widthRatio: 0.16, money: true },
                { key: 'collectedAgorot', label: 'נגבה', widthRatio: 0.16, money: true },
                { key: 'outstandingAgorot', label: 'יתרה לגבייה', widthRatio: 0.16, money: true },
                { key: 'counts', label: 'שולם / חלקי / לא', widthRatio: 0.14 }
              ],
              rows: result.map((r) => ({
                name: r.name, month: monthLabel(r.effectiveMonth), chargedAgorot: r.chargedAgorot, collectedAgorot: r.collectedAgorot,
                outstandingAgorot: r.outstandingAgorot, counts: `${r.paidCount} / ${r.partialCount} / ${r.unpaidCount}`
              })),
              emptyText: 'אין חיובים מיוחדים בתקופה שנבחרה.'
            },
            ...result.map((r) => ({
              title: `${r.name} (${monthLabel(r.effectiveMonth)})`,
              columns: [
                { key: 'apartmentLabel', label: 'דירה', widthRatio: 0.2 },
                { key: 'chargedAgorot', label: 'חויב', widthRatio: 0.25, money: true },
                { key: 'collectedAgorot', label: 'נגבה', widthRatio: 0.25, money: true },
                { key: 'status', label: 'מצב', widthRatio: 0.3 }
              ],
              rows: r.apartments.map((a) => ({ ...a, status: statusHe[a.status] }))
            }))
          ]
        }
      };
    }
    case 'budget':
      return buildBudgetReport(p);
    case 'bank-reconciliation':
      return buildReconciliationReport(p);
  }
}

async function buildBudgetReport(p: ReportParams): Promise<BuiltReport> {
  const year = p.year!;
  const referenceMonth = getCurrentIsraelMonth();
  const windowStart = [`${year}-01`, addMonths(referenceMonth, -11)].sort()[0];
  const windowEnd = [`${year}-12`, referenceMonth].sort()[1];
  const [apartments, ratesSnap, occSnap, recurringSnap, categoriesSnap, aggregates] = await Promise.all([
    loadApartments(),
    adminDb.collection('rates').get(),
    adminDb.collection('occupancy_history').get(),
    adminDb.collection('recurring_expenses').get(),
    adminDb.collection('bank_config').doc('categories').get(),
    readMonthlyAggregates(windowStart, windowEnd)
  ]);
  // Stage 6b budget logic, fed with per-month totals from the aggregates (cash basis).
  const ledgerEntries: LedgerEntry[] = [];
  const expenses: BuildingExpense[] = [];
  for (const agg of aggregates) {
    if (agg.incomeAgorot) ledgerEntries.push({ id: `agg-inc-${agg.month}`, type: 'PAYMENT', paymentStatus: 'CONFIRMED', apartmentId: '', ownerAccountId: '', effectiveMonth: agg.month, amountAgorot: agg.incomeAgorot, createdAt: '' });
    if (agg.refundsAgorot) ledgerEntries.push({ id: `agg-ref-${agg.month}`, type: 'REFUND', apartmentId: '', ownerAccountId: '', effectiveMonth: agg.month, amountAgorot: agg.refundsAgorot, createdAt: '' });
    for (const [category, amountAgorot] of Object.entries(agg.expensesByCategory || {})) {
      expenses.push({ id: `agg-exp-${agg.month}-${category}`, month: agg.month, amountAgorot, category, description: '', createdAt: '' });
    }
  }
  const custom = categoriesSnap.data()?.customCategories;
  const categories = [...new Set([...DEFAULT_EXPENSE_CATEGORIES, ...(Array.isArray(custom) ? custom : [])])];
  const result = computeAnnualBudget({
    year,
    apartments,
    rates: ratesSnap.docs.map((d) => d.data() as RateRecord),
    occupancyRecords: occSnap.docs.map((d) => d.data() as OccupancyHistoryRecord),
    ledgerEntries,
    expenses,
    recurringExpenses: recurringSnap.docs.map((d) => ({ id: d.id, ...d.data() } as RecurringExpense)),
    expenseCategories: categories,
    referenceMonth
  });
  return {
    type: 'budget', params: p, result,
    document: {
      code: 'דוח-תקציב-מול-ביצוע', title: 'תקציב מול ביצוע', periodLabel: String(year),
      info: [{ label: 'שנה', value: String(year) }],
      sections: [
        {
          title: 'לפי חודש',
          columns: [
            { key: 'month', label: 'חודש', widthRatio: 0.14 },
            { key: 'expectedIncomeAgorot', label: 'הכנסה צפויה', widthRatio: 0.15, money: true },
            { key: 'actualIncomeAgorot', label: 'הכנסה בפועל', widthRatio: 0.15, money: true },
            { key: 'expectedExpensesAgorot', label: 'הוצאה צפויה', widthRatio: 0.14, money: true },
            { key: 'actualExpensesAgorot', label: 'הוצאה בפועל', widthRatio: 0.14, money: true },
            { key: 'expectedNetAgorot', label: 'נטו צפוי', widthRatio: 0.14, money: true },
            { key: 'actualNetAgorot', label: 'נטו בפועל', widthRatio: 0.14, money: true }
          ],
          rows: result.monthlyRows.map((r) => ({ ...r, month: monthLabel(r.month) })),
          totalsRow: { month: 'סה״כ', ...result.totals }
        },
        {
          title: 'לפי סוג הוצאה',
          columns: [
            { key: 'category', label: 'סוג', widthRatio: 0.3 },
            { key: 'kind', label: 'אופי', widthRatio: 0.14 },
            { key: 'expectedAnnualAgorot', label: 'תקציב שנתי', widthRatio: 0.19, money: true },
            { key: 'actualAnnualAgorot', label: 'ביצוע', widthRatio: 0.19, money: true },
            { key: 'utilization', label: 'ניצול', widthRatio: 0.18 }
          ],
          rows: result.categoryRows.map((r) => ({
            category: r.category, kind: r.kind === 'RECURRING' ? 'קבועה' : 'משתנה',
            expectedAnnualAgorot: r.expectedAnnualAgorot, actualAnnualAgorot: r.actualAnnualAgorot, utilization: `${r.utilizationPct}%`
          }))
        }
      ],
      totals: [
        { label: 'הכנסה צפויה', agorot: result.totals.expectedIncomeAgorot },
        { label: 'הכנסה בפועל', agorot: result.totals.actualIncomeAgorot },
        { label: 'הוצאה צפויה', agorot: result.totals.expectedExpensesAgorot },
        { label: 'הוצאה בפועל', agorot: result.totals.actualExpensesAgorot },
        { label: 'נטו בפועל', agorot: result.totals.actualNetAgorot, emphasized: true }
      ]
    }
  };
}

async function loadReconciliationImport(importId?: string): Promise<any | null> {
  if (importId) {
    const snap = await adminDb.collection('bank_imports').doc(importId).get();
    return snap.exists ? { id: snap.id, ...snap.data() } : null;
  }
  const snap = await adminDb.collection('bank_imports').orderBy('createdAt', 'desc').limit(10).get();
  const docs = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
  return docs.find((d) => (d.status || 'COMPLETED') === 'COMPLETED') || null;
}

async function buildReconciliationReport(p: ReportParams): Promise<BuiltReport> {
  const [imp, opening] = await Promise.all([loadReconciliationImport(p.importId), loadOpeningBalance()]);
  const notices: string[] = [];
  if (opening.amountAgorot === null) {
    notices.push('יתרת הפתיחה בבנק טרם הוגדרה. יתרת המערכת מחושבת ללא יתרת פתיחה ולכן ההפרש כולל אותה. ניתן להגדיר אותה בהגדרות הבניין.');
  }
  if (!imp) {
    const document: ReportDocument = {
      code: 'דוח-התאמת-בנק', title: 'התאמת בנק', periodLabel: '—', info: [],
      notices: [...notices, 'לא נמצא ייבוא דף בנק שהושלם.'], sections: []
    };
    return { type: 'bank-reconciliation', params: p, result: { import: null, openingBalanceMissing: opening.amountAgorot === null }, document };
  }
  const start = String(imp.dateRangeStart || '').slice(0, 10);
  const end = String(imp.dateRangeEnd || imp.createdAt || '').slice(0, 10);
  const [aggregates, ledgerSnap, expenseSnap] = await Promise.all([
    readMonthlyAggregates('2000-01', end.slice(0, 7)),
    start ? adminDb.collection('ledger').where('date', '>=', start).where('date', '<=', end).get() : Promise.resolve(null),
    start ? adminDb.collection('expenses').where('date', '>=', start).where('date', '<=', end).get() : Promise.resolve(null)
  ]);
  const movements: SystemMovement[] = [];
  for (const d of ledgerSnap?.docs || []) {
    const e = { id: d.id, ...d.data() } as LedgerEntry;
    const st = e.paymentStatus || e.status;
    if (st === 'CANCELLED' || st === 'EXPECTED') continue;
    const amount = Math.abs(Math.round(e.amountAgorot));
    if (e.type === 'PAYMENT') movements.push({ id: e.id, kind: 'PAYMENT', date: e.date!, amountAgorot: amount, description: e.description || 'תשלום' });
    else if (e.type === 'REFUND') movements.push({ id: e.id, kind: 'REFUND', date: e.date!, amountAgorot: -amount, description: e.description || 'החזר' });
  }
  for (const d of expenseSnap?.docs || []) {
    const x = { id: d.id, ...d.data() } as BuildingExpense;
    if (x.relatedRefundEntryId) continue;
    movements.push({ id: x.id, kind: 'EXPENSE', date: x.date || `${x.month}-01`, amountAgorot: -Math.abs(Math.round(x.amountAgorot)), description: `${x.category}: ${x.description || ''}` });
  }
  const bankLines: BankStatementLine[] = (imp.statementRows || []).map((r: any) => ({
    date: r.date, amountAgorot: r.amountAgorot, description: r.description, reference: r.reference
  }));
  if (!Array.isArray(imp.statementRows) || imp.statementRows.length === 0) {
    notices.push('ייבוא זה נשמר לפני שמירת שורות דף הבנק, ולכן מוצגת השוואת יתרות בלבד.');
  }
  const closing = Number.isInteger(imp.closingBalanceAgorot) ? imp.closingBalanceAgorot : null;
  if (closing === null) notices.push('דף הבנק לא כלל יתרת סגירה, ולכן לא ניתן לחשב הפרש יתרות.');
  const result = reconcile({ bankLines, systemMovements: movements, closingBalanceAgorot: closing, statementEndDate: end, aggregates: aggregates as MonthlyAggregate[], opening });
  const kindHe = { PAYMENT: 'תשלום', REFUND: 'החזר', EXPENSE: 'הוצאה' } as const;
  return {
    type: 'bank-reconciliation', params: p,
    result: { import: { id: imp.id, dateRangeStart: start, dateRangeEnd: end, status: imp.status || 'COMPLETED' }, ...result },
    document: {
      code: 'דוח-התאמת-בנק', title: 'התאמת בנק', subtitle: 'יתרת דף הבנק מול יתרת המערכת', periodLabel: `${start} - ${end}`,
      notices,
      info: [
        { label: 'תקופת דף הבנק', value: `${start} - ${end}` },
        { label: 'תנועות שהותאמו', value: String(result.matchedCount) },
        { label: 'יתרת פתיחה בבנק', value: opening.amountAgorot === null ? 'לא הוגדרה' : `${(opening.amountAgorot / 100).toFixed(2)} ₪ (${opening.date})` }
      ],
      sections: [
        {
          title: 'תנועות בבנק שאינן במערכת',
          columns: [
            { key: 'date', label: 'תאריך', widthRatio: 0.18 },
            { key: 'description', label: 'תיאור', widthRatio: 0.42 },
            { key: 'reference', label: 'אסמכתא', widthRatio: 0.18 },
            { key: 'amountAgorot', label: 'סכום', widthRatio: 0.22, money: true }
          ],
          rows: result.unmatchedBankLines.map((l) => ({ ...l, reference: l.reference || '' })),
          emptyText: 'כל תנועות הבנק נמצאו במערכת.'
        },
        {
          title: 'תנועות במערכת שאינן בבנק',
          columns: [
            { key: 'date', label: 'תאריך', widthRatio: 0.18 },
            { key: 'kind', label: 'סוג', widthRatio: 0.14 },
            { key: 'description', label: 'תיאור', widthRatio: 0.46 },
            { key: 'amountAgorot', label: 'סכום', widthRatio: 0.22, money: true }
          ],
          rows: result.unmatchedSystemMovements.map((m) => ({ ...m, kind: kindHe[m.kind] })),
          emptyText: 'כל תנועות המערכת נמצאו בדף הבנק.'
        }
      ],
      totals: [
        ...(closing === null ? [] : [{ label: 'יתרת סגירה בבנק', agorot: closing }]),
        { label: 'יתרת המערכת באותו תאריך', agorot: result.systemBalanceAgorot },
        ...(result.differenceAgorot === null ? [] : [{ label: 'הפרש (בנק פחות מערכת)', agorot: result.differenceAgorot, emphasized: true }])
      ]
    }
  };
}
