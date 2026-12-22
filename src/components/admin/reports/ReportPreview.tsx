import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, CircleDashed, Clock } from 'lucide-react';
import { formatAgorot } from '../../../utils/money';
import { Chip } from '../../common/Chip';
import { IncomeExpenseChart, ExpenseTypeChart, ChartsLegendNote } from './ReportCharts';
import { apartmentLabel, apartmentLabelsText } from '../../../domain/apartmentLabel';
import { AptLabel, EntranceDivider } from '../../common/AptLabel';
import { otherEntrancesNote } from '../../../domain/entranceGroups';
import { entranceStyle } from '../../../theme/entranceColors';

export type ReportType = 'income-expenses' | 'expenses-by-type' | 'debtors' | 'special-charges' | 'budget' | 'bank-reconciliation';

const monthLabel = (m: string) => (m && m.length >= 7 ? `${m.slice(5, 7)}/${m.slice(0, 4)}` : m || '—');

interface Column {
  key: string;
  label: string;
  money?: boolean;
  render?: (row: any) => React.ReactNode;
}

export const NO_DATA_TEXT = 'אין נתונים להצגה';

/** Arrays from a report response; anything missing or malformed becomes an empty list. */
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);

export function Table({ columns, rows, totals, empty }: { columns: Column[]; rows?: any[] | null; totals?: any; empty?: string }) {
  if (!Array.isArray(rows)) return <p className="text-sm text-sand-500 py-3">{NO_DATA_TEXT}</p>;
  if (rows.length === 0) return <p className="text-sm text-sand-500 py-3">{empty || NO_DATA_TEXT}</p>;
  const cell = (c: Column, r: any) => (c.render ? c.render(r) : c.money ? formatAgorot(Number(r[c.key] || 0)) : r[c.key] ?? '');
  return (
    <div className="overflow-x-auto rounded-xl border border-sand-200">
      <table className="sticky-first w-full text-sm">
        <thead className="bg-brand-800 text-white">
          <tr>{columns.map((c) => <th key={c.key} className={`px-3 py-2 font-semibold ${c.money ? 'text-left' : 'text-right'}`}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-sand-100 even:bg-sand-50/60">
              {columns.map((c) => <td key={c.key} className={`px-3 py-2 ${c.money ? 'text-left font-mono' : ''}`} dir={c.money ? 'ltr' : undefined}>{cell(c, r)}</td>)}
            </tr>
          ))}
          {totals && (
            <tr className="border-t-2 border-sand-300 bg-brand-50 font-bold">
              {columns.map((c) => <td key={c.key} className={`px-3 py-2 ${c.money ? 'text-left font-mono' : ''}`} dir={c.money ? 'ltr' : undefined}>{cell(c, totals)}</td>)}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="font-heading text-base font-bold text-sand-900">{title}</h3>
      {children}
    </section>
  );
}

const SC_STATUS: Record<string, { label: string; variant: 'success' | 'warning' | 'danger'; icon: React.ReactNode }> = {
  PAID: { label: 'שולם', variant: 'success', icon: <CheckCircle2 className="w-3.5 h-3.5" /> },
  PARTIAL: { label: 'חלקי', variant: 'warning', icon: <CircleDashed className="w-3.5 h-3.5" /> },
  UNPAID: { label: 'לא שולם', variant: 'danger', icon: <AlertTriangle className="w-3.5 h-3.5" /> }
};

function SpecialChargeRow({ charge }: { charge: any }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-xl border border-sand-200 p-3 space-y-2">
      <button type="button" className="w-full flex items-center justify-between gap-3 min-h-[44px] text-right" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="font-semibold text-sand-900">{charge.name} · {monthLabel(charge.effectiveMonth)}</span>
        <span className="flex items-center gap-2 text-xs">
          <Chip variant="success" size="sm" icon={SC_STATUS.PAID.icon}>שולם {charge.paidCount}</Chip>
          <Chip variant="warning" size="sm" icon={SC_STATUS.PARTIAL.icon}>חלקי {charge.partialCount}</Chip>
          <Chip variant="danger" size="sm" icon={SC_STATUS.UNPAID.icon}>לא שולם {charge.unpaidCount}</Chip>
          {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </span>
      </button>
      <p className="text-sm text-sand-700">
        חויב {formatAgorot(charge.chargedAgorot)} · נגבה {formatAgorot(charge.collectedAgorot)} · יתרה לגבייה {formatAgorot(charge.outstandingAgorot)}
      </p>
      {open && (
        <Table
          columns={[
            { key: 'apartmentLabel', label: 'דירה', render: (r) => <AptLabel apt={r} /> },
            { key: 'chargedAgorot', label: 'חויב', money: true },
            { key: 'collectedAgorot', label: 'נגבה', money: true },
            { key: 'status', label: 'מצב', render: (r) => { const st = SC_STATUS[r.status] || SC_STATUS.UNPAID; return <Chip variant={st.variant} size="sm" icon={st.icon}>{st.label}</Chip>; } }
          ]}
          rows={charge.apartments}
          empty="אין דירות לחיוב זה."
        />
      )}
    </div>
  );
}

/**
 * Keeps a broken report from blanking the reports screen: shows a Hebrew error in place of the
 * preview. The parent remounts it (key) when the report type or filters change.
 */
export class ReportErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('[Reports] preview render error:', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <ReportErrorNotice />;
  }
}

export function ReportErrorNotice() {
  return (
    <div role="alert" className="rounded-xl border border-danger-200 bg-danger-50 p-4 text-sm text-danger-900 flex items-start gap-2">
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
      <span>לא ניתן להציג את הדוח בגלל שגיאה בנתונים. שאר המסך ממשיך לפעול: אפשר לרענן, לבחור דוח אחר או לייצא ל-PDF או Excel.</span>
    </div>
  );
}

export function ReportPreview({ type, result }: { type: ReportType; result: any }) {
  if (!result) return <p className="text-sm text-sand-500">{NO_DATA_TEXT}</p>;
  switch (type) {
    case 'income-expenses':
      return (
        <div className="space-y-5">
          <Section title="הכנסות מול הוצאות">
            <IncomeExpenseChart data={list(result.rows).map((r: any) => ({ label: monthLabel(r.month), incomeAgorot: Number(r.incomeAgorot) || 0, expensesAgorot: (Number(r.expensesAgorot) || 0) + (Number(r.refundsAgorot) || 0) }))} />
            <ChartsLegendNote />
          </Section>
          <Table
            columns={[
              { key: 'month', label: 'חודש', render: (r) => (r.month ? monthLabel(r.month) : 'סה״כ') },
              { key: 'incomeAgorot', label: 'הכנסות', money: true },
              { key: 'chargesAgorot', label: 'חיובים', money: true },
              { key: 'refundsAgorot', label: 'החזרים', money: true },
              { key: 'expensesAgorot', label: 'הוצאות', money: true },
              { key: 'netAgorot', label: 'נטו', money: true }
            ]}
            rows={result.rows}
            totals={result.totals}
            empty="אין נתונים בתקופה שנבחרה."
          />
        </div>
      );
    case 'expenses-by-type':
      return (
        <div className="space-y-5">
          <Section title="התפלגות ההוצאות">
            <ExpenseTypeChart rows={list(result.rows)} />
          </Section>
          <Table
            columns={[
              { key: 'category', label: 'סוג הוצאה', render: (r) => r.category ?? 'סה״כ' },
              { key: 'amountAgorot', label: 'סכום', money: true },
              { key: 'sharePct', label: 'חלק', render: (r) => (r.sharePct !== undefined ? `${r.sharePct}%` : '100%') }
            ]}
            rows={result.rows}
            totals={{ amountAgorot: result.totalAgorot }}
            empty="אין הוצאות בתקופה שנבחרה."
          />
        </div>
      );
    case 'debtors': {
      const cols = (key: string, label: string, last: Column): Column[] => [
        { key: 'ownerName', label: 'שם החשבון', render: (r) => (r.ownerName ? (r.otherEntrances?.length ? `${r.ownerName} (${otherEntrancesNote(r.otherEntrances)})` : r.ownerName) : 'סה״כ') },
        { key: 'apartmentLabels', label: 'דירות', render: (r) => apartmentLabelsText(r) },
        { key, label, money: true },
        last
      ];
      const sections: any[] = Array.isArray(result.byEntrance) ? result.byEntrance : [];
      return (
        <div className="space-y-8">
          {sections.length === 0 && <p className="text-sm text-sand-500">אין חשבונות בפיגור או הממתינים להוראת קבע.</p>}
          {sections.map((g) => (
            <section key={g.entrance} className={`space-y-4 rounded-2xl border-2 ${entranceStyle(g.entrance)?.frame ?? 'border-brand-100'} ${entranceStyle(g.entrance)?.stripe ?? ''} p-4`} data-entrance-group={g.entrance}>
              <EntranceDivider entrance={g.entrance} />
              <Section title="בפיגור">
                <Table
                  columns={cols('arrearsAgorot', 'סכום בפיגור', { key: 'monthsInArrears', label: 'חודשי פיגור' })}
                  rows={g.arrears}
                  totals={{ arrearsAgorot: g.totals?.arrearsAgorot ?? 0 }}
                  empty="אין חשבונות בפיגור בכניסה זו."
                />
              </Section>
              {g.pendingStandingOrders.length > 0 && (
                <Section title="ממתין להוראת קבע">
                  <p className="text-xs text-sand-600 flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" />חודשים המכוסים בתשלום צפוי מהוראת קבע. אינם נחשבים פיגור.</p>
                  <Table
                    columns={cols('pendingStandingOrderAgorot', 'ממתין להוראת קבע', { key: 'coveredUntilMonth', label: 'מכוסה עד', render: (r) => (r.coveredUntilMonth ? monthLabel(r.coveredUntilMonth) : '') })}
                    rows={g.pendingStandingOrders}
                    totals={{ pendingStandingOrderAgorot: g.totals?.pendingStandingOrderAgorot ?? 0 }}
                    empty="אין חשבונות הממתינים להוראת קבע."
                  />
                </Section>
              )}
            </section>
          ))}
          <div className="rounded-2xl bg-sand-50 border border-sand-200 p-4 text-sm font-bold text-sand-800 flex flex-wrap gap-x-6 gap-y-1" data-testid="debtors-grand-total">
            <span>סה״כ בפיגור בבניין: {formatAgorot(result.totals?.arrearsAgorot ?? 0)}</span>
            <span>סה״כ ממתין להוראת קבע: {formatAgorot(result.totals?.pendingStandingOrderAgorot ?? 0)}</span>
          </div>
        </div>
      );
    }
    case 'special-charges':
      return list(result).length === 0 ? (
        <p className="text-sm text-sand-500">אין חיובים מיוחדים בתקופה שנבחרה.</p>
      ) : (
        <div className="space-y-3">{list(result).map((c: any) => <SpecialChargeRow key={c.chargeId} charge={c} />)}</div>
      );
    case 'budget':
      return (
        <div className="space-y-6">
          <Section title="לפי חודש">
            <Table
              columns={[
                { key: 'month', label: 'חודש', render: (r) => (r.month ? monthLabel(r.month) : 'סה״כ') },
                { key: 'expectedIncomeAgorot', label: 'הכנסה צפויה', money: true },
                { key: 'actualIncomeAgorot', label: 'הכנסה בפועל', money: true },
                { key: 'expectedExpensesAgorot', label: 'הוצאה צפויה', money: true },
                { key: 'actualExpensesAgorot', label: 'הוצאה בפועל', money: true },
                { key: 'actualNetAgorot', label: 'נטו בפועל', money: true }
              ]}
              rows={result.monthlyRows}
              totals={result.totals}
              empty="אין נתונים לשנה זו."
            />
          </Section>
          <Section title="לפי סוג הוצאה">
            <Table
              columns={[
                { key: 'category', label: 'סוג' },
                { key: 'kind', label: 'אופי', render: (r) => (r.kind === 'RECURRING' ? 'קבועה' : 'משתנה') },
                { key: 'expectedAnnualAgorot', label: 'תקציב שנתי', money: true },
                { key: 'actualAnnualAgorot', label: 'ביצוע', money: true },
                { key: 'utilizationPct', label: 'ניצול', render: (r) => `${r.utilizationPct}%` }
              ]}
              rows={result.categoryRows}
              empty="אין סוגי הוצאות."
            />
          </Section>
        </div>
      );
    case 'bank-reconciliation': {
      // QA #23: the "no completed import" notice is already shown above the report; say what to do here.
      if (!result.import) return <p className="text-sm text-sand-500">ההתאמה תוצג כאן אחרי ייבוא דף בנק במסך ״ייבוא מהבנק״.</p>;
      const diff: number | null = typeof result.differenceAgorot === 'number' ? result.differenceAgorot : null;
      return (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-sand-200 p-3"><div className="text-xs text-sand-600">יתרת סגירה בבנק</div><div className="font-mono font-bold text-lg" dir="ltr">{typeof result.closingBalanceAgorot !== 'number' ? 'לא צוינה' : formatAgorot(result.closingBalanceAgorot)}</div></div>
            <div className="rounded-xl border border-sand-200 p-3"><div className="text-xs text-sand-600">יתרת המערכת באותו תאריך</div><div className="font-mono font-bold text-lg" dir="ltr">{formatAgorot(Number(result.systemBalanceAgorot) || 0)}</div></div>
            <div className={`rounded-xl border p-3 ${diff === 0 ? 'border-success-200 bg-success-50' : 'border-warning-200 bg-warning-50'}`}>
              <div className="text-xs text-sand-700 flex items-center gap-1">{diff === 0 ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}הפרש (בנק פחות מערכת)</div>
              <div className="font-mono font-bold text-lg" dir="ltr">{diff === null ? '—' : formatAgorot(diff)}</div>
            </div>
          </div>
          <p className="text-sm text-sand-700">תנועות שהותאמו: {Number(result.matchedCount) || 0}</p>
          <Section title="תנועות בבנק שאינן במערכת">
            <Table columns={[{ key: 'date', label: 'תאריך' }, { key: 'description', label: 'תיאור' }, { key: 'reference', label: 'אסמכתא' }, { key: 'amountAgorot', label: 'סכום', money: true }]} rows={result.unmatchedBankLines} empty="כל תנועות הבנק נמצאו במערכת." />
          </Section>
          <Section title="תנועות במערכת שאינן בבנק">
            <Table
              columns={[{ key: 'date', label: 'תאריך' }, { key: 'kind', label: 'סוג', render: (r) => ({ PAYMENT: 'תשלום', REFUND: 'החזר', EXPENSE: 'הוצאה' } as any)[r.kind] }, { key: 'description', label: 'תיאור' }, { key: 'amountAgorot', label: 'סכום', money: true }]}
              rows={result.unmatchedSystemMovements}
              empty="כל תנועות המערכת נמצאו בדף הבנק."
            />
          </Section>
        </div>
      );
    }
    default:
      return <p className="text-sm text-sand-500">{NO_DATA_TEXT}</p>;
  }
}
