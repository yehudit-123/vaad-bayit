import { adminDb, cleanFirestoreData } from '../firebase';
import { getCurrentIsraelMonth, getIsraelTodayIso } from '../summaryService';
import { loadOpeningBalance, readMonthlyAggregates } from '../monthlyAggregates';
import { buildAnonymousMonthlyReport, type AnonymousMonthlyReport } from '../../../src/domain/reports';
import { systemBalanceAt } from '../../../src/domain/bankReconciliation';
import { emptyMonthlyAggregate } from '../../../src/domain/monthlyAggregates';
import { addMonths } from '../../../src/domain/allocation';
import { renderReportPdf, type ReportDocument } from './reportDocument';
import { monthLabel } from './reportService';
import { buildingDisplayName, buildingIdentityFrom } from '../../../src/domain/buildingIdentity';

/**
 * Automatic anonymous monthly report (SPEC A11): income, expenses by type and closing balance,
 * with NO names, account ids or apartment numbers. Generated on the admin-defined day for the
 * previous month; the admin previews and approves it, or auto-send publishes it directly.
 * Publishing shows it in the owners' transparency area and queues one message per owner
 * through the Stage 8 dispatcher (Shabbat/holiday blocking and quiet hours apply there).
 */
export const MONTHLY_REPORTS = 'monthly_reports';

export interface MonthlyReportSettings {
  dayOfMonth: number; // 1-28
  autoSend: boolean;
}

export interface MonthlyReportDoc {
  month: string;
  status: 'DRAFT' | 'PUBLISHED';
  report: AnonymousMonthlyReport;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
  publishedBy?: string;
  autoSent?: boolean;
}

const BUILDING_REF = () => adminDb.collection('buildings').doc('building_main');

export function settingsFromBuildingData(data: any): MonthlyReportSettings {
  const day = Number(data?.monthlyReportDay);
  return {
    dayOfMonth: Number.isInteger(day) && day >= 1 && day <= 28 ? day : 5,
    autoSend: data?.monthlyReportAutoSend === true
  };
}

export async function loadMonthlyReportSettings(): Promise<MonthlyReportSettings> {
  const snap = await BUILDING_REF().get();
  return settingsFromBuildingData(snap.exists ? snap.data() : null);
}

export async function saveMonthlyReportSettings(settings: MonthlyReportSettings): Promise<void> {
  await BUILDING_REF().set(
    { monthlyReportDay: settings.dayOfMonth, monthlyReportAutoSend: settings.autoSend, updatedAt: new Date().toISOString() },
    { merge: true }
  );
}

function lastDayOfMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const day = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(day).padStart(2, '0')}`;
}

/** Anonymous report data for a month, from the monthly aggregates only. */
export async function computeMonthlyReport(month: string): Promise<AnonymousMonthlyReport> {
  const [aggregates, opening] = await Promise.all([readMonthlyAggregates('2000-01', month), loadOpeningBalance()]);
  const agg = aggregates.find((a) => a.month === month) || emptyMonthlyAggregate(month);
  const closing = systemBalanceAt(aggregates, opening, lastDayOfMonth(month)).balanceAgorot;
  return buildAnonymousMonthlyReport(agg, closing);
}

export function monthlyReportDocument(report: AnonymousMonthlyReport): ReportDocument {
  return {
    code: 'דוח-חודשי',
    title: 'דוח חודשי לדיירים',
    subtitle: 'דוח אנונימי: ללא שמות משלמים או חייבים',
    periodLabel: monthLabel(report.month),
    info: [
      { label: 'חודש', value: monthLabel(report.month) },
      { label: 'מספר סוגי הוצאות', value: String(report.expensesByType.length) }
    ],
    sections: [{
      title: 'הוצאות לפי סוג',
      columns: [
        { key: 'category', label: 'סוג הוצאה', widthRatio: 0.55 },
        { key: 'amountAgorot', label: 'סכום', widthRatio: 0.3, money: true },
        { key: 'share', label: 'חלק', widthRatio: 0.15 }
      ],
      rows: report.expensesByType.map((r) => ({ category: r.category, amountAgorot: r.amountAgorot, share: `${r.sharePct}%` })),
      emptyText: 'לא נרשמו הוצאות בחודש זה.'
    }],
    totals: [
      { label: 'הכנסות החודש', agorot: report.incomeAgorot },
      { label: 'הוצאות והחזרים', agorot: report.expensesAgorot + report.refundsAgorot },
      { label: 'נטו לחודש', agorot: report.netAgorot },
      { label: 'יתרת קופת הוועד בסוף החודש', agorot: report.closingBalanceAgorot, emphasized: true }
    ]
  };
}

export function renderMonthlyReportPdf(report: AnonymousMonthlyReport): Promise<Buffer> {
  return renderReportPdf(monthlyReportDocument(report));
}

/** Creates (or refreshes) the DRAFT of a month. A published report is never changed. */
export async function createOrRefreshDraft(month: string): Promise<MonthlyReportDoc> {
  const ref = adminDb.collection(MONTHLY_REPORTS).doc(month);
  const existing = await ref.get();
  if (existing.exists && existing.data()?.status === 'PUBLISHED') return existing.data() as MonthlyReportDoc;
  const now = new Date().toISOString();
  const doc: MonthlyReportDoc = {
    month,
    status: 'DRAFT',
    report: await computeMonthlyReport(month),
    createdAt: existing.exists ? existing.data()?.createdAt || now : now,
    updatedAt: now
  };
  await ref.set(cleanFirestoreData(doc));
  return doc;
}

function messageText(report: AnonymousMonthlyReport, buildingName: string): { title: string; body: string } {
  const ils = (a: number) => `₪${(a / 100).toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return {
    title: `דוח חודשי ${monthLabel(report.month)} – ${buildingName}`,
    body:
      `דוח חודשי לחודש ${monthLabel(report.month)}: הכנסות ${ils(report.incomeAgorot)}, ` +
      `הוצאות ${ils(report.expensesAgorot + report.refundsAgorot)}, יתרת קופת הוועד ${ils(report.closingBalanceAgorot)}. ` +
      'הדוח המלא זמין באזור השקיפות בפורטל הדיירים.'
  };
}

/**
 * Publishes a month's report: transparency area + one queued `monthly-report` message per
 * active owner account. Queue ids are deterministic, so publishing twice never sends twice.
 */
export async function publishMonthlyReport(month: string, actor: { email: string; uid: string }, autoSent = false): Promise<MonthlyReportDoc> {
  const ref = adminDb.collection(MONTHLY_REPORTS).doc(month);
  const draft = (await ref.get()).exists ? null : await createOrRefreshDraft(month);
  const current = draft || ((await ref.get()).data() as MonthlyReportDoc);
  if (current.status === 'PUBLISHED') return current;

  const [ownersSnap, buildingSnap] = await Promise.all([adminDb.collection('owner_accounts').get(), BUILDING_REF().get()]);
  const buildingName = buildingDisplayName(buildingIdentityFrom(buildingSnap.data()));
  const { title, body } = messageText(current.report, buildingName);
  const now = new Date().toISOString();

  const batch = adminDb.batch();
  for (const owner of ownersSnap.docs) {
    const data = owner.data();
    if (data.archived === true) continue;
    const safeId = owner.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
    batch.set(adminDb.collection('notification_queue').doc(`monthly-report_${month}_${safeId}`), cleanFirestoreData({
      type: 'monthly-report',
      ownerAccountId: owner.id,
      payload: { title, body, month, periodKey: `monthly-report_${month}`, templateName: 'vaad_monthly_report', templateVariables: [body] },
      status: 'PENDING',
      createdAt: now,
      updatedAt: now
    }));
  }
  const published: MonthlyReportDoc = { ...current, status: 'PUBLISHED', publishedAt: now, publishedBy: actor.email, autoSent, updatedAt: now };
  batch.set(ref, cleanFirestoreData(published));
  batch.set(BUILDING_REF(), { monthlyReportHandledMonth: month, monthlyReportHandledStatus: 'PUBLISHED' }, { merge: true });
  batch.set(adminDb.collection('audit_logs').doc(), cleanFirestoreData({
    timestamp: now,
    adminEmail: actor.email,
    adminUid: actor.uid,
    action: autoSent ? 'AUTO_PUBLISH_MONTHLY_REPORT' : 'PUBLISH_MONTHLY_REPORT',
    entityType: 'monthly_reports',
    entityId: month,
    details: `פרסום דוח חודשי אנונימי לחודש ${monthLabel(month)} באזור השקיפות ושליחתו לדיירים`,
    afterValue: { month, status: 'PUBLISHED', autoSent }
  }));
  await batch.commit();
  return published;
}

/**
 * Called by the 15-minute dispatch job: on/after the configured day, prepares last month's
 * report (draft, or published when auto-send is on). The building config records the month
 * already handled, so a run with nothing to do costs ONE document read.
 */
export async function runMonthlyReportSchedule(): Promise<{ month: string; action: 'none' | 'draft' | 'published' }> {
  const previousMonth = addMonths(getCurrentIsraelMonth(), -1);
  const day = Number(getIsraelTodayIso().slice(8, 10));
  const configSnap = await BUILDING_REF().get();
  const config = configSnap.exists ? configSnap.data() : null;
  const settings = settingsFromBuildingData(config);
  if (day < settings.dayOfMonth) return { month: previousMonth, action: 'none' };

  const handled = config?.monthlyReportHandledMonth === previousMonth;
  const handledAs = config?.monthlyReportHandledStatus;
  if (handled && (handledAs === 'PUBLISHED' || !settings.autoSend)) return { month: previousMonth, action: 'none' };

  const existing = await adminDb.collection(MONTHLY_REPORTS).doc(previousMonth).get();
  let status: MonthlyReportDoc['status'] = existing.exists ? (existing.data()?.status as MonthlyReportDoc['status']) : 'DRAFT';
  if (!existing.exists) await createOrRefreshDraft(previousMonth);
  let action: 'none' | 'draft' | 'published' = existing.exists ? 'none' : 'draft';
  if (settings.autoSend && status !== 'PUBLISHED') {
    await publishMonthlyReport(previousMonth, { email: 'system', uid: 'system' }, true);
    status = 'PUBLISHED';
    action = 'published';
  }
  await BUILDING_REF().set({ monthlyReportHandledMonth: previousMonth, monthlyReportHandledStatus: status }, { merge: true });
  return { month: previousMonth, action };
}
