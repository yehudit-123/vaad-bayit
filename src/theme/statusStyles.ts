/**
 * One set of status colours for every screen (docs/DESIGN.md §3). Status colours never use the
 * brand blue, the amber accent or an entrance colour. Every status also carries an icon and a
 * Hebrew label: colour is never the only signal.
 */
export type StatusKey =
  | 'PAID'
  | 'PREPAID'
  | 'PARTIAL'
  | 'DEBT'
  | 'EXPECTED'
  | 'UNPAID'
  | 'VACANT_UNIT'
  | 'NOT_RELEVANT'
  | 'OPEN'
  | 'CLOSED'
  | 'WARNING';

export interface StatusStyle {
  /** Month cell (StatusCell): soft background, border, text. */
  cell: string;
  /** Strong text inside a cell (amount). */
  strong: string;
  /** Pill / badge: background, border, text (add `border`). */
  chip: string;
  /** Text only (labels in lists). */
  text: string;
  /** Icon colour. */
  icon: string;
  /** Legend dot / chart bar. */
  dot: string;
  /** Border colour on hover (clickable month cards). */
  hover: string;
}

export const STATUS_STYLES: Readonly<Record<StatusKey, StatusStyle>> = {
  PAID: {
    cell: 'bg-success-50 text-success-800 border-success-300',
    strong: 'text-success-950 font-bold',
    chip: 'bg-success-100 text-success-800 border-success-300',
    text: 'text-success-800',
    icon: 'text-success-600',
    dot: 'bg-success-600',
    hover: 'hover:border-success-500'
  },
  // Paid ahead: light blue (תכלת), a filled cell with a solid border and a ring check icon ("מראש").
  PREPAID: {
    cell: 'bg-prepaid-100 text-prepaid-900 border-prepaid-400',
    strong: 'text-prepaid-950 font-bold',
    chip: 'bg-prepaid-100 text-prepaid-900 border-prepaid-400',
    text: 'text-prepaid-800',
    icon: 'text-prepaid-700',
    dot: 'bg-prepaid-400',
    hover: 'hover:border-prepaid-600'
  },
  PARTIAL: {
    cell: 'bg-warning-50 text-warning-900 border-warning-300',
    strong: 'text-warning-950 font-bold',
    chip: 'bg-warning-100 text-warning-900 border-warning-300',
    text: 'text-warning-800',
    icon: 'text-warning-600',
    dot: 'bg-warning-500',
    hover: 'hover:border-warning-500'
  },
  DEBT: {
    cell: 'bg-danger-50 text-danger-800 border-danger-300',
    strong: 'text-danger-950 font-bold',
    chip: 'bg-danger-100 text-danger-800 border-danger-300',
    text: 'text-danger-800',
    icon: 'text-danger-600',
    dot: 'bg-danger-600',
    hover: 'hover:border-danger-500'
  },
  // Standing order (expected): always a dashed border and a clock icon.
  // On white with a darker dashed border, so it never reads as the filled light-blue "paid ahead".
  EXPECTED: {
    cell: 'bg-white text-standing-800 border-standing-700 border-dashed',
    strong: 'text-standing-950 font-medium',
    chip: 'bg-white text-standing-800 border-standing-700 border-dashed',
    text: 'text-standing-800',
    icon: 'text-standing-700',
    // standing-800: validated against paid green for the dashboard donut (normal-vision ΔE 18).
    dot: 'bg-standing-800',
    hover: 'hover:border-standing-900'
  },
  UNPAID: {
    cell: 'bg-sand-50 text-sand-600 border-sand-300',
    strong: 'text-sand-700 font-medium',
    chip: 'bg-sand-100 text-sand-700 border-sand-300',
    text: 'text-sand-600',
    icon: 'text-sand-500',
    dot: 'bg-sand-400',
    hover: 'hover:border-sand-400'
  },
  VACANT_UNIT: {
    cell: 'bg-sand-50 text-sand-500 border-sand-200',
    strong: 'text-sand-600 font-medium',
    chip: 'bg-sand-50 text-sand-600 border-sand-300',
    text: 'text-sand-500',
    icon: 'text-sand-400',
    dot: 'bg-sand-300',
    hover: 'hover:border-sand-300'
  },
  NOT_RELEVANT: {
    cell: 'bg-sand-100 text-sand-400 border-sand-200 opacity-60',
    strong: 'text-sand-400',
    chip: 'bg-sand-100 text-sand-600 border-sand-200',
    text: 'text-sand-500',
    icon: 'text-sand-300',
    dot: 'bg-sand-200',
    hover: ''
  },
  // 2-12 months ahead, unpaid: open for payment (not debt). Violet, never the amber accent.
  OPEN: {
    cell: 'bg-open-50 text-open-900 border-open-300',
    strong: 'text-open-950 font-medium',
    chip: 'bg-open-50 text-open-900 border-open-300',
    text: 'text-open-800',
    icon: 'text-open-600',
    dot: 'bg-open-500',
    hover: 'hover:border-open-500'
  },
  // 13+ months ahead: closed for payment, faded sand.
  CLOSED: {
    cell: 'bg-sand-50 text-sand-400 border-sand-200 opacity-50',
    strong: 'text-sand-400',
    chip: 'bg-sand-50 text-sand-500 border-sand-200 opacity-70',
    text: 'text-sand-400',
    icon: 'text-sand-400',
    dot: 'bg-sand-300',
    hover: ''
  },
  WARNING: {
    cell: 'bg-warning-50 text-warning-900 border-warning-300',
    strong: 'text-warning-950 font-bold',
    chip: 'bg-warning-50 text-warning-900 border-warning-300',
    text: 'text-warning-800',
    icon: 'text-warning-700',
    dot: 'bg-warning-500',
    hover: 'hover:border-warning-500'
  }
};

export const statusStyle = (key: StatusKey): StatusStyle => STATUS_STYLES[key];
