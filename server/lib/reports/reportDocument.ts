import ExcelJS from 'exceljs';
import { HebrewPdfBuilder } from '../pdf/pdfEngine';
import type { PdfTableColumn } from '../pdf/pdfTypes';
import { loadBuildingPdfSettings } from '../verifiedDocsService';
import { formatPdfDate, formatPdfShekels } from '../../../src/domain/hebrewBidi';
import { argb, brand, warning } from '../../../src/theme/palette';

/**
 * One description of a report, rendered to a Hebrew RTL PDF (same layout engine as receipts)
 * and to an RTL Excel workbook, so both exports always show the same content.
 * Money columns hold integer agorot; they are formatted only at render time.
 */
export interface ReportColumn {
  key: string;
  label: string;
  widthRatio: number; // PDF column width share (sum ≈ 1)
  money?: boolean;
  align?: 'right' | 'center' | 'left';
}

export interface ReportSection {
  title: string;
  columns: ReportColumn[];
  rows: Array<Record<string, string | number>>;
  totalsRow?: Record<string, string | number>;
  emptyText?: string;
}

export interface ReportDocument {
  code: string; // e.g. "דוח-הכנסות-הוצאות"
  title: string;
  subtitle?: string;
  periodLabel: string;
  info: Array<{ label: string; value: string; highlight?: boolean }>;
  notices?: string[];
  sections: ReportSection[];
  totals?: Array<{ label: string; agorot: number; emphasized?: boolean }>;
}

function cellText(col: ReportColumn, value: string | number | undefined): string {
  if (value === undefined || value === null || value === '') return '';
  if (col.money && typeof value === 'number') return formatPdfShekels(value);
  return String(value);
}

export async function renderReportPdf(doc: ReportDocument): Promise<Buffer> {
  const building = await loadBuildingPdfSettings();
  const pdf = new HebrewPdfBuilder({ title: `${doc.title} - ${building.buildingName}`, author: building.buildingName, subject: doc.title });
  const todayIso = new Date().toISOString().slice(0, 10);
  pdf.drawHeader({
    buildingName: building.buildingName,
    buildingAddress: building.buildingAddress,
    bankLabel: building.bankName ? `חשבון ועד הבית: ${building.bankName}` : undefined,
    documentTitle: doc.title,
    documentSubtitle: doc.subtitle,
    documentNumber: doc.periodLabel,
    issueDate: formatPdfDate(todayIso)
  });
  for (const notice of doc.notices || []) pdf.drawNoticeBox(notice, 'warning');
  if (doc.info.length > 0) pdf.drawInfoGrid(doc.info, 2);

  for (const section of doc.sections) {
    pdf.drawSectionTitle(section.title);
    const columns: PdfTableColumn[] = section.columns.map((c) => ({
      key: c.key,
      label: c.label,
      widthRatio: c.widthRatio,
      align: c.align || (c.money ? 'left' : 'right')
    }));
    const rows = section.rows.map((r) => Object.fromEntries(section.columns.map((c) => [c.key, cellText(c, r[c.key])])));
    if (section.totalsRow) {
      rows.push(Object.fromEntries(section.columns.map((c) => [c.key, cellText(c, section.totalsRow![c.key])])));
    }
    pdf.drawTable({ columns, rows, emptyText: section.emptyText });
  }

  if (doc.totals && doc.totals.length > 0) {
    pdf.drawTotalsBox(doc.totals.map((t) => ({ label: t.label, value: formatPdfShekels(t.agorot), emphasized: t.emphasized })));
  }
  return pdf.finalize();
}

const MONEY_FORMAT = '₪#,##0.00;[Red]-₪#,##0.00';

/** Excel sheet names: max 31 chars, no []:*?/\ characters, unique. */
function sheetName(title: string, used: Set<string>): string {
  let name = title.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31).trim() || 'גיליון';
  let i = 2;
  while (used.has(name)) name = `${name.slice(0, 28)} ${i++}`;
  used.add(name);
  return name;
}

export async function renderReportExcel(doc: ReportDocument): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ועד הבית';
  wb.created = new Date();
  const used = new Set<string>();

  const summary = wb.addWorksheet(sheetName('סיכום', used), { views: [{ rightToLeft: true }] });
  summary.columns = [{ width: 34 }, { width: 28 }];
  summary.addRow([doc.title]).font = { bold: true, size: 14 };
  summary.addRow([doc.periodLabel]);
  if (doc.subtitle) summary.addRow([doc.subtitle]);
  summary.addRow([]);
  for (const item of doc.info) summary.addRow([item.label, item.value]);
  for (const t of doc.totals || []) {
    const row = summary.addRow([t.label, t.agorot / 100]);
    row.getCell(2).numFmt = MONEY_FORMAT;
    if (t.emphasized) row.font = { bold: true };
  }
  for (const n of doc.notices || []) summary.addRow([n]).font = { italic: true, color: { argb: argb(warning['800']) } };

  for (const section of doc.sections) {
    const ws = wb.addWorksheet(sheetName(section.title, used), { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
    ws.columns = section.columns.map((c) => ({ header: c.label, key: c.key, width: Math.max(12, Math.round(c.widthRatio * 110)) }));
    const header = ws.getRow(1);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(brand['700']) } };
    const addDataRow = (r: Record<string, string | number>, bold = false) => {
      const values: Record<string, string | number> = {};
      for (const c of section.columns) {
        const v = r[c.key];
        values[c.key] = c.money && typeof v === 'number' ? v / 100 : v ?? '';
      }
      const row = ws.addRow(values);
      section.columns.forEach((c, i) => {
        if (c.money) row.getCell(i + 1).numFmt = MONEY_FORMAT;
      });
      if (bold) row.font = { bold: true };
    };
    section.rows.forEach((r) => addDataRow(r));
    if (section.totalsRow) addDataRow(section.totalsRow, true);
    if (section.rows.length === 0 && section.emptyText) ws.addRow([section.emptyText]);
  }

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer as ArrayBuffer);
}

/** Safe ASCII-ish file name for downloads. */
export function reportFileName(code: string, periodLabel: string, ext: 'pdf' | 'xlsx'): string {
  const safe = `${code}-${periodLabel}`.replace(/[^\p{L}\p{N}_.-]+/gu, '-').replace(/-+/g, '-');
  return `${safe}.${ext}`;
}
