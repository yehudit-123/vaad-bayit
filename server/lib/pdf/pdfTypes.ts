import { accent, brand, danger, sand, success, warning } from '../../../src/theme/palette';

export type PdfFontName =
  | 'Rubik-Regular'
  | 'Rubik-Bold'
  | 'Assistant-Regular'
  | 'Assistant-Bold';

/** PDF colours, all from the shared palette (src/theme/palette.ts, docs/DESIGN.md §2). */
export const PDF_COLORS = {
  brand900: brand['900'],
  brand800: brand['800'],
  brand700: brand['700'],
  brand50: brand['50'],
  brandBorder: brand['200'],
  sand50: sand['50'],
  sand100: sand['100'],
  accent900: accent['900'],
  accent50: accent['50'],
  accentBorder: accent['200'],
  warning900: warning['900'],
  warning50: warning['50'],
  warningBorder: warning['200'],
  success800: success['800'],
  success50: success['50'],
  successBorder: success['200'],
  danger800: danger['800'],
  danger50: danger['50'],
  dangerBorder: danger['200'],
  ink900: sand['900'],
  ink700: sand['700'],
  ink500: sand['600'],
  border: sand['200'],
  rowAlt: sand['50'],
  white: '#FFFFFF'
} as const;

export type PdfTone = 'neutral' | 'brand' | 'success' | 'accent' | 'warning' | 'danger';

export interface PdfHeaderOptions {
  buildingName: string;
  buildingAddress: string;
  bankLabel?: string;
  documentTitle: string;
  documentSubtitle?: string;
  documentNumber: string;
  issueDate: string;
  hebrewDate?: string;
  statusBadge?: {
    text: string;
    tone: Exclude<PdfTone, 'neutral'>;
  };
}

export interface PdfInfoItem {
  label: string;
  value: string;
  highlight?: boolean;
}

export interface PdfTableColumn {
  key: string;
  label: string;
  widthRatio: number; // Sum across columns should be 1.0 (Column 0 is rightmost in RTL)
  align?: 'right' | 'center' | 'left';
  bold?: boolean;
  font?: 'Rubik' | 'Assistant';
}

export interface PdfTotalRow {
  label: string;
  value: string;
  emphasized?: boolean;
}

export interface PdfVerificationQrOptions {
  verificationUrl: string;
  title: string;
  subtitle: string;
  documentCodeLabel: string;
  note?: string;
}

export function resolveTonePalette(tone: PdfTone) {
  if (tone === 'success') return { bg: PDF_COLORS.success50, border: PDF_COLORS.successBorder, fg: PDF_COLORS.success800 };
  if (tone === 'accent') return { bg: PDF_COLORS.accent50, border: PDF_COLORS.accentBorder, fg: PDF_COLORS.accent900 };
  if (tone === 'warning') return { bg: PDF_COLORS.warning50, border: PDF_COLORS.warningBorder, fg: PDF_COLORS.warning900 };
  if (tone === 'danger') return { bg: PDF_COLORS.danger50, border: PDF_COLORS.dangerBorder, fg: PDF_COLORS.danger800 };
  if (tone === 'neutral') return { bg: PDF_COLORS.sand50, border: PDF_COLORS.border, fg: PDF_COLORS.ink700 };
  return { bg: PDF_COLORS.brand50, border: PDF_COLORS.brandBorder, fg: PDF_COLORS.brand900 };
}

export function resolveColumnFont(col: PdfTableColumn): PdfFontName {
  if (col.font === 'Rubik') return col.bold ? 'Rubik-Bold' : 'Rubik-Regular';
  return col.bold ? 'Assistant-Bold' : 'Assistant-Regular';
}
