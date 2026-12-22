import React, { useState } from 'react';
import { formatAgorot } from '../../../utils/money';
import { accent, brand, sand } from '../../../theme/palette';

/**
 * Small inline-SVG charts for the reports screen (no chart library).
 * Palette validated with the dataviz validator (light surface, all checks pass): income =
 * brand-600 (#2f4fa8), expenses = accent-600 (#b57514). Two series always carry a legend;
 * every bar has a hover tooltip, and the numbers are also in the table under the chart.
 */
const INCOME_COLOR = brand['600'];
const EXPENSE_COLOR = accent['600'];

interface Tip {
  x: number;
  y: number;
  text: string;
}

function Tooltip({ tip }: { tip: Tip | null }) {
  if (!tip) return null;
  return (
    <div
      className="pointer-events-none absolute z-10 rounded-lg bg-brand-900 text-white text-xs px-2.5 py-1.5 shadow-lg whitespace-nowrap"
      style={{ left: tip.x, top: tip.y, transform: 'translate(-50%, -110%)' }}
      role="status"
    >
      {tip.text}
    </div>
  );
}

function niceMax(value: number): number {
  if (value <= 0) return 100;
  const pow = Math.pow(10, Math.floor(Math.log10(value)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s * 4 >= value) || pow * 10;
  return step * 4;
}

export interface MonthlyBarDatum {
  label: string; // e.g. "11/2026"
  incomeAgorot: number;
  expensesAgorot: number; // expenses + refunds
}

/**
 * Grouped bars: income vs expenses per month (one shared axis). Reads right to left like the
 * dashboard chart (QA #18): the first month is at the right, the amount axis on the right side,
 * and in each group the income bar comes first (right).
 */
export function IncomeExpenseChart({ data }: { data: MonthlyBarDatum[] }) {
  const [tip, setTip] = useState<Tip | null>(null);
  if (data.length === 0) return null;
  const width = Math.max(320, data.length * 56);
  const height = 220;
  const pad = { top: 12, right: 64, bottom: 28, left: 12 };
  const plotH = height - pad.top - pad.bottom;
  const plotW = width - pad.left - pad.right;
  const max = niceMax(Math.max(...data.map((d) => Math.max(d.incomeAgorot, d.expensesAgorot))));
  const groupW = plotW / data.length;
  const barW = Math.min(18, (groupW - 10) / 2);
  const y = (v: number) => pad.top + plotH - (Math.max(0, v) / max) * plotH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);

  const bar = (x: number, value: number, color: string, label: string, key: string) => {
    const top = y(value);
    const bottom = pad.top + plotH;
    const h = bottom - top;
    // Rounded (4px) data end, square on the baseline.
    const d =
      h > 4
        ? `M${x},${bottom} V${top + 4} Q${x},${top} ${x + 4},${top} H${x + barW - 4} Q${x + barW},${top} ${x + barW},${top + 4} V${bottom} Z`
        : `M${x},${top} h${barW} v${h} h${-barW} Z`;
    return (
      <g key={key}>
        <path d={d} fill={color} />
        {/* Hit target larger than the mark */}
        <rect
          x={x - 3}
          y={pad.top}
          width={barW + 6}
          height={plotH}
          fill="transparent"
          onMouseMove={(e) => {
            const box = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
            setTip({ x: e.clientX - box.left, y: e.clientY - box.top, text: `${label}: ${formatAgorot(value)}` });
          }}
          onMouseLeave={() => setTip(null)}
        />
      </g>
    );
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-4 text-xs text-sand-700" aria-hidden="true">
        <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm" style={{ background: INCOME_COLOR }} />הכנסות</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm" style={{ background: EXPENSE_COLOR }} />הוצאות והחזרים</span>
      </div>
      <div className="relative overflow-x-auto" dir="ltr">
        <svg width={width} height={height} role="img" aria-label="הכנסות מול הוצאות לפי חודש" data-testid="income-expense-chart" className="block ms-auto">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke={sand['200']} strokeWidth={1} />
              <text x={width - pad.right + 6} y={y(t) + 4} textAnchor="start" fontSize={10} fill={sand['500']}>
                {formatAgorot(t).replace('.00', '')}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const slot = data.length - 1 - i; // right to left
            const gx = pad.left + slot * groupW + (groupW - (barW * 2 + 2)) / 2;
            return (
              <g key={d.label} data-chart-month={d.label}>
                {bar(gx + barW + 2, d.incomeAgorot, INCOME_COLOR, `הכנסות ${d.label}`, `${d.label}-i`)}
                {bar(gx, d.expensesAgorot, EXPENSE_COLOR, `הוצאות ${d.label}`, `${d.label}-e`)}
                <text x={pad.left + slot * groupW + groupW / 2} y={height - 8} textAnchor="middle" fontSize={10} fill={sand['600']}>
                  {d.label}
                </text>
              </g>
            );
          })}
        </svg>
        <Tooltip tip={tip} />
      </div>
    </div>
  );
}

/** Horizontal bars: one series (expenses by type), largest first, value labels at the bar end. */
export function ExpenseTypeChart({ rows }: { rows: Array<{ category: string; amountAgorot: number; sharePct: number }> }) {
  const [tip, setTip] = useState<Tip | null>(null);
  if (rows.length === 0) return null;
  const top = rows.slice(0, 10);
  const max = Math.max(...top.map((r) => r.amountAgorot), 1);
  return (
    <div className="relative space-y-1.5" role="img" aria-label="הוצאות לפי סוג">
      {top.map((r, i) => (
        <div
          key={`${r.category}-${i}`}
          className="grid grid-cols-[9rem_1fr_6.5rem] items-center gap-2 text-xs"
          onMouseMove={(e) => {
            const box = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
            setTip({ x: e.clientX - box.left, y: e.clientY - box.top, text: `${r.category}: ${formatAgorot(r.amountAgorot)} (${r.sharePct}%)` });
          }}
          onMouseLeave={() => setTip(null)}
        >
          <span className="truncate text-sand-700" title={r.category}>{r.category}</span>
          <span className="h-3.5 rounded-e-[4px] block" style={{ width: `${Math.max(1, (r.amountAgorot / max) * 100)}%`, background: EXPENSE_COLOR }} />
          <span className="text-sand-800 font-heading tabular-nums text-left" dir="ltr">{formatAgorot(r.amountAgorot)}</span>
        </div>
      ))}
      {rows.length > top.length && <p className="text-xs text-sand-500">ועוד {rows.length - top.length} סוגים בטבלה.</p>}
      <Tooltip tip={tip} />
    </div>
  );
}

export const ChartsLegendNote: React.FC = () => (
  <p className="text-xs text-sand-500">הנתונים המלאים מופיעים בטבלה שמתחת לתרשים.</p>
);
