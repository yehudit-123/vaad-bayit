/**
 * The one source of truth for the app's colours (docs/DESIGN.md §2).
 *
 * Screens use these through the Tailwind tokens declared in src/index.css (`bg-brand-700`,
 * `text-sand-600`, ...); tests/themePalette.test.ts fails when index.css and this file disagree.
 * PDFs, Excel files, server-rendered HTML and inline SVG charts read the hex values from here.
 *
 * - brand:   the deep blue of the building logo (public/icon.svg, #1e3a8a = brand-700).
 * - accent:  warm golden amber, for highlights and secondary buttons only (never a status).
 * - sand:    warm neutrals. 50-300 are surfaces and borders; 400-950 are light-to-dark brown,
 *            for text, icons and borders only (never a large surface).
 * - success / danger / warning / open / standing: status colours, kept apart from brand and accent.
 * - entrance: one calm accent per entrance (stripe, heading, label chip only).
 */

export type Scale = Readonly<Record<'50' | '100' | '200' | '300' | '400' | '500' | '600' | '700' | '800' | '900' | '950', string>>;

/** The logo's own colours, as drawn in public/icon.svg (do not edit the logo). */
export const LOGO = {
  deepBlue: '#1e3a8a',
  window: '#3b82f6',
  sideBuilding: '#93c5fd',
  white: '#ffffff'
} as const;

export const brand: Scale = {
  '50': '#f0f4fb',
  '100': '#e0e8f6',
  '200': '#c4d3ee',
  '300': '#9bb4e2',
  '400': '#6d8fd2',
  '500': '#4a6cc2',
  '600': '#2f4fa8',
  '700': '#1e3a8a',
  '800': '#192f70',
  '900': '#142659',
  '950': '#0c1838'
};

export const accent: Scale = {
  '50': '#fdf8ec',
  '100': '#fbefcc',
  '200': '#f6dc98',
  '300': '#efc35e',
  '400': '#e5a935',
  '500': '#d18f1b',
  '600': '#b57514',
  '700': '#9a6110',
  '800': '#7a4c12',
  '900': '#633f13',
  '950': '#3a2308'
};

export const sand: Scale = {
  '50': '#faf7f2',
  '100': '#f3eee5',
  '200': '#e7dfd2',
  '300': '#d4c8b6',
  '400': '#a99883',
  '500': '#7a6a58',
  '600': '#5e5043',
  '700': '#4a3f35',
  '800': '#342b23',
  '900': '#251e18',
  '950': '#16110d'
};

/** Paid, prepaid, confirmations. */
export const success: Scale = {
  '50': '#ecfdf5',
  '100': '#d1fae5',
  '200': '#a7f3d0',
  '300': '#6ee7b7',
  '400': '#34d399',
  '500': '#10b981',
  '600': '#059669',
  '700': '#047857',
  '800': '#065f46',
  '900': '#064e3b',
  '950': '#022c22'
};

/** Debt, errors, destructive actions. */
export const danger: Scale = {
  '50': '#fff1f2',
  '100': '#ffe4e6',
  '200': '#fecdd3',
  '300': '#fda4af',
  '400': '#fb7185',
  '500': '#f43f5e',
  '600': '#e11d48',
  '700': '#be123c',
  '800': '#9f1239',
  '900': '#881337',
  '950': '#4c0519'
};

/** Partial payment and warnings (a red-leaning orange, clearly apart from the golden accent). */
export const warning: Scale = {
  '50': '#fff7ed',
  '100': '#ffedd5',
  '200': '#fed7aa',
  '300': '#fdba74',
  '400': '#fb923c',
  '500': '#f97316',
  '600': '#ea580c',
  '700': '#c2410c',
  '800': '#9a3412',
  '900': '#7c2d12',
  '950': '#431407'
};

/** "Open for payment": future months that may be paid ahead (not debt). */
export const open: Scale = {
  '50': '#f5f3ff',
  '100': '#ede9fe',
  '200': '#ddd6fe',
  '300': '#c4b5fd',
  '400': '#a78bfa',
  '500': '#8b5cf6',
  '600': '#7c3aed',
  '700': '#6d28d9',
  '800': '#5b21b6',
  '900': '#4c1d95',
  '950': '#2e1065'
};

/**
 * Paid ahead ("שולם מראש"): light blue (תכלת). Kept apart from paid green, from the standing-order
 * cyan (whose cell has a dashed standing-700 border on white), from the brand blue and from the
 * steel-blue entrance colour (dataviz validator, normal-vision ΔE 22-38 for prepaid-400).
 */
export const prepaid: Scale = {
  '50': '#f0f9ff',
  '100': '#e0f2fe',
  '200': '#bae6fd',
  '300': '#7dd3fc',
  '400': '#38bdf8',
  '500': '#0ea5e9',
  '600': '#0284c7',
  '700': '#0369a1',
  '800': '#075985',
  '900': '#0c4a6e',
  '950': '#082f49'
};

/** Standing order (expected), always with a dashed border and a clock icon. */
export const standing: Scale = {
  '50': '#ecfeff',
  '100': '#cffafe',
  '200': '#a5f3fc',
  '300': '#67e8f9',
  '400': '#22d3ee',
  '500': '#06b6d4',
  '600': '#0891b2',
  '700': '#0e7490',
  '800': '#155e75',
  '900': '#164e63',
  '950': '#083344'
};

export interface EntranceColor {
  /** Stripe, chip and heading text (AA on white). */
  main: string;
  /** Light tint for the section frame. */
  soft: string;
  /** Hebrew name of the colour, for DESIGN.md and titles. */
  name: string;
}

/** Calm, muted entrance accents: never behind amounts or statuses, never the only signal. */
export const entrance: Readonly<Record<'a' | 'b' | 'c', EntranceColor>> = {
  a: { main: '#4e6b43', soft: '#dfe8d9', name: 'ירוק מרווה' },
  b: { main: '#3f5f84', soft: '#dbe4ee', name: 'כחול פלדה' },
  c: { main: '#76496f', soft: '#ecdfe9', name: 'שזיף' }
};

export const PALETTE_SCALES = { brand, accent, sand, success, danger, warning, open, prepaid, standing } as const;

/** Excel (ExcelJS) colour: '#1e3a8a' -> 'FF1E3A8A'. */
export const argb = (hex: string): string => 'FF' + hex.replace('#', '').toUpperCase();
