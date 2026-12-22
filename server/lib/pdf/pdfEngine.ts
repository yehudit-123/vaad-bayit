import path from 'path';
import PDFDocument from 'pdfkit';
import { toVisualRtl, wrapLogicalLines } from '../../../src/domain/hebrewBidi';
import { drawLogo } from './pdfLogo';
import { drawVerificationQrBlock } from './pdfQrBlock';
import {
  PDF_COLORS,
  PdfFontName,
  PdfHeaderOptions,
  PdfInfoItem,
  PdfTableColumn,
  PdfTotalRow,
  PdfTone,
  PdfVerificationQrOptions,
  resolveColumnFont,
  resolveTonePalette
} from './pdfTypes';

export {
  PDF_COLORS,
  type PdfFontName,
  type PdfHeaderOptions,
  type PdfInfoItem,
  type PdfTableColumn,
  type PdfTotalRow,
  type PdfVerificationQrOptions
};

const FONTS_DIR = path.resolve(process.cwd(), 'server', 'assets', 'fonts');

/**
 * Reusable Hebrew RTL PDF layout engine (built on PDFKit + bidi-js + bundled Rubik & Assistant TTFs).
 * Shared across Stage 7 Receipts, Stage 7 No-Debt Certificates, and Stage 9 Reports.
 */
export class HebrewPdfBuilder {
  public readonly doc: PDFKit.PDFDocument;
  public readonly pageWidth = 595.28; // A4 width in pt
  public readonly pageHeight = 841.89; // A4 height in pt
  public readonly margin = 42;
  public readonly contentWidth: number;
  public readonly footerReserve = 48;

  private y: number;
  private chunks: Buffer[] = [];
  private footerBuildingLine = '';
  private footerDateLine = '';

  constructor(meta?: { title?: string; author?: string; subject?: string }) {
    this.contentWidth = this.pageWidth - this.margin * 2;
    this.doc = new PDFDocument({
      size: 'A4',
      margin: this.margin,
      bufferPages: true,
      info: {
        Title: meta?.title || 'מסמך ועד הבית',
        Author: meta?.author || 'ועד הבית',
        Subject: meta?.subject || 'מסמך רשמי'
      }
    });

    this.doc.on('data', (chunk: Buffer) => this.chunks.push(chunk));

    this.registerLtrShapedFont('Rubik-Regular', path.join(FONTS_DIR, 'Rubik-Regular.ttf'));
    this.registerLtrShapedFont('Rubik-Bold', path.join(FONTS_DIR, 'Rubik-Bold.ttf'));
    this.registerLtrShapedFont('Assistant-Regular', path.join(FONTS_DIR, 'Assistant-Regular.ttf'));
    this.registerLtrShapedFont('Assistant-Bold', path.join(FONTS_DIR, 'Assistant-Bold.ttf'));

    this.y = this.margin;
  }

  /**
   * Registers a TTF font and pins fontkit's OpenType layout direction to 'ltr'.
   * Because bidi-js (`toVisualRtl`) already outputs exact visual left-to-right order,
   * pinning fontkit to 'ltr' prevents fontkit from auto-reversing pure-Hebrew lines a second time.
   */
  private registerLtrShapedFont(name: PdfFontName, fontPath: string): void {
    this.doc.registerFont(name, fontPath);
    this.doc.font(name);
    const embeddedFont = (this.doc as any)._font;
    const fkFont = embeddedFont?.font;
    if (fkFont && typeof fkFont.layout === 'function' && !fkFont.__ltrPinned) {
      const originalLayout = fkFont.layout.bind(fkFont);
      fkFont.layout = (
        str: string,
        userFeatures?: any,
        script?: string,
        language?: string,
        direction?: string
      ) => originalLayout(str, userFeatures, script, language, direction || 'ltr');
      fkFont.__ltrPinned = true;
    }
  }

  public getCursorY(): number {
    return this.y;
  }

  public setCursorY(y: number): void {
    this.y = y;
  }

  public moveDown(pts: number): void {
    this.y += pts;
  }

  public ensureSpace(requiredHeight: number): void {
    const limitY = this.pageHeight - this.margin - this.footerReserve;
    if (this.y + requiredHeight > limitY) {
      this.doc.addPage();
      this.y = this.margin;
    }
  }

  public drawRoundedCard(
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
    fill: string,
    stroke?: string,
    lineWidth = 0.9
  ): void {
    this.doc.save().roundedRect(x, y, w, h, radius).fill(fill);
    if (stroke) {
      this.doc.roundedRect(x, y, w, h, radius).lineWidth(lineWidth).stroke(stroke);
    }
    this.doc.restore();
  }

  /**
   * Draws a single RTL line or wrapped RTL block inside (x, y, width).
   * Always wraps in logical order FIRST, then applies Unicode BiDi to each visual line.
   */
  public drawRtlText(
    text: string,
    x: number,
    y: number,
    width: number,
    options: {
      font?: PdfFontName;
      size?: number;
      color?: string;
      align?: 'right' | 'center' | 'left';
      lineGap?: number;
      maxLines?: number;
    } = {}
  ): number {
    const font = options.font || 'Assistant-Regular';
    const size = options.size || 10.5;
    const color = options.color || PDF_COLORS.ink900;
    const align = options.align || 'right';
    const lineGap = options.lineGap ?? 3;

    this.doc.font(font).fontSize(size).fillColor(color);
    const lines = wrapLogicalLines(text, width, (s) => this.doc.widthOfString(s));
    const capped = options.maxLines ? lines.slice(0, options.maxLines) : lines;
    const lineHeight = this.doc.currentLineHeight(false);

    let currY = y;
    for (const logicalLine of capped) {
      const visual = toVisualRtl(logicalLine);
      this.doc.text(visual, x, currY, { width, align, lineBreak: false });
      currY += lineHeight + lineGap;
    }

    return Math.max(lineHeight, currY - y - lineGap);
  }

  public measureRtlTextHeight(
    text: string,
    width: number,
    font: PdfFontName = 'Assistant-Regular',
    size = 10.5,
    lineGap = 3
  ): number {
    this.doc.font(font).fontSize(size);
    const lines = wrapLogicalLines(text, width, (s) => this.doc.widthOfString(s));
    const lineHeight = this.doc.currentLineHeight(false);
    return lines.length * lineHeight + Math.max(0, lines.length - 1) * lineGap;
  }

  /**
   * Draws the official building header with arched-window accent, building settings
   * (name + address), document title, number, and dual Gregorian/Hebrew date.
   */
  public drawHeader(opts: PdfHeaderOptions): void {
    this.footerBuildingLine = [opts.buildingName, opts.buildingAddress].filter(Boolean).join(' · ');
    this.footerDateLine = opts.issueDate;

    const headerHeight = 104;
    const x = this.margin;
    const y = this.y;

    this.drawRoundedCard(x, y, this.contentWidth, headerHeight, 12, PDF_COLORS.sand50, PDF_COLORS.border, 1);

    // Right side: the building logo (public/icon.svg), vertically centred in the header.
    const emblemW = 58;
    const emblemX = x + this.contentWidth - emblemW - 14;
    const emblemY = y + (headerHeight - emblemW) / 2;
    if (!drawLogo(this.doc, emblemX, emblemY, emblemW)) {
      this.drawRoundedCard(emblemX, emblemY, emblemW, emblemW, 14, PDF_COLORS.brand700);
    }

    // Building details on the right (next to emblem)
    const rightColWidth = 230;
    const rightColX = emblemX - rightColWidth - 12;
    this.drawRtlText(opts.buildingName, rightColX, y + 18, rightColWidth, {
      font: 'Rubik-Bold',
      size: 14,
      color: PDF_COLORS.brand900
    });
    this.drawRtlText(opts.buildingAddress, rightColX, y + 40, rightColWidth, {
      font: 'Assistant-Regular',
      size: 10,
      color: PDF_COLORS.ink700
    });
    if (opts.bankLabel) {
      this.drawRtlText(opts.bankLabel, rightColX, y + 57, rightColWidth, {
        font: 'Assistant-Regular',
        size: 9.2,
        color: PDF_COLORS.ink500
      });
    }

    // Document title & metadata on the left side
    const leftColX = x + 16;
    const leftColW = 200;
    this.drawRtlText(opts.documentTitle, leftColX, y + 14, leftColW, {
      font: 'Rubik-Bold',
      size: 17.5,
      color: PDF_COLORS.ink900,
      align: 'left'
    });
    this.drawRtlText(`מספר: ${opts.documentNumber}`, leftColX, y + 40, leftColW, {
      font: 'Rubik-Bold',
      size: 10,
      color: PDF_COLORS.brand700,
      align: 'left'
    });
    const dateLine = opts.hebrewDate
      ? `תאריך: ${opts.issueDate} (${opts.hebrewDate})`
      : `תאריך: ${opts.issueDate}`;
    this.drawRtlText(dateLine, leftColX, y + 57, leftColW, {
      font: 'Assistant-Regular',
      size: 9.3,
      color: PDF_COLORS.ink700,
      align: 'left'
    });

    if (opts.statusBadge) {
      const palette = resolveTonePalette(opts.statusBadge.tone);
      const badgeW = 132;
      const badgeH = 19;
      this.drawRoundedCard(leftColX, y + 76, badgeW, badgeH, 9.5, palette.bg, palette.border, 0.75);
      this.drawRtlText(opts.statusBadge.text, leftColX + 6, y + 79.5, badgeW - 12, {
        font: 'Assistant-Bold',
        size: 8.6,
        color: palette.fg,
        align: 'center'
      });
    }

    this.y = y + headerHeight + 16;
  }

  public drawSectionTitle(title: string): void {
    this.ensureSpace(26);
    this.drawRtlText(title, this.margin, this.y, this.contentWidth, {
      font: 'Rubik-Bold',
      size: 12,
      color: PDF_COLORS.brand900
    });
    this.y += 18;
    this.doc
      .save()
      .moveTo(this.margin, this.y)
      .lineTo(this.margin + this.contentWidth, this.y)
      .lineWidth(1)
      .strokeColor(PDF_COLORS.border)
      .stroke()
      .restore();
    this.y += 9;
  }

  public drawParagraph(
    text: string,
    opts?: { font?: PdfFontName; size?: number; color?: string; spaceAfter?: number }
  ): void {
    const font = opts?.font || 'Assistant-Regular';
    const size = opts?.size || 10.5;
    const h = this.measureRtlTextHeight(text, this.contentWidth, font, size, 4);
    this.ensureSpace(h + 8);
    this.drawRtlText(text, this.margin, this.y, this.contentWidth, {
      font,
      size,
      color: opts?.color || PDF_COLORS.ink700,
      lineGap: 4
    });
    this.y += h + (opts?.spaceAfter ?? 10);
  }

  /**
   * Renders a multi-column RTL metadata card (columns flow right-to-left).
   */
  public drawInfoGrid(items: PdfInfoItem[], columns: 2 | 3 = 2): void {
    const padX = 14;
    const padY = 12;
    const colGap = 14;
    const colW = (this.contentWidth - padX * 2 - colGap * (columns - 1)) / columns;

    const rows: PdfInfoItem[][] = [];
    for (let i = 0; i < items.length; i += columns) {
      rows.push(items.slice(i, i + columns));
    }

    const rowHeights = rows.map((row) => {
      let maxH = 0;
      for (const item of row) {
        const valFont: PdfFontName = item.highlight ? 'Rubik-Bold' : 'Assistant-Bold';
        const valSize = item.highlight ? 11.5 : 10.5;
        const valH = this.measureRtlTextHeight(item.value, colW, valFont, valSize, 2);
        maxH = Math.max(maxH, 13 + valH);
      }
      return maxH + 8;
    });

    const totalH = padY * 2 + rowHeights.reduce((a, b) => a + b, 0) - 4;
    this.ensureSpace(totalH + 10);

    const startY = this.y;
    this.drawRoundedCard(this.margin, startY, this.contentWidth, totalH, 10, PDF_COLORS.white, PDF_COLORS.border);

    let currY = startY + padY;
    rows.forEach((row, rIdx) => {
      row.forEach((item, cIdx) => {
        const colX = this.margin + this.contentWidth - padX - colW - cIdx * (colW + colGap);
        this.drawRtlText(item.label, colX, currY, colW, {
          font: 'Assistant-Regular',
          size: 8.8,
          color: PDF_COLORS.ink500
        });
        this.drawRtlText(item.value, colX, currY + 12.5, colW, {
          font: item.highlight ? 'Rubik-Bold' : 'Assistant-Bold',
          size: item.highlight ? 11.5 : 10.5,
          color: item.highlight ? PDF_COLORS.brand900 : PDF_COLORS.ink900
        });
      });
      currY += rowHeights[rIdx];
    });

    this.y = startY + totalH + 14;
  }

  /**
   * Renders an RTL data table (column index 0 is rightmost) with automatic
   * multi-line cell wrapping and page-break header repetition.
   */
  public drawTable(opts: {
    columns: PdfTableColumn[];
    rows: Record<string, string>[];
    emptyText?: string;
  }): void {
    const { columns, rows, emptyText = 'אין רשומות להצגה.' } = opts;
    const colWidths = columns.map((c) => c.widthRatio * this.contentWidth);
    const padX = 8;
    const padY = 7;

    const getColX = (colIndex: number): number => {
      let offsetFromRight = 0;
      for (let i = 0; i < colIndex; i++) offsetFromRight += colWidths[i];
      return this.margin + this.contentWidth - offsetFromRight - colWidths[colIndex];
    };

    const drawHeaderRow = () => {
      const headerH = 26;
      this.ensureSpace(headerH + 24);
      const y = this.y;
      this.drawRoundedCard(this.margin, y, this.contentWidth, headerH, 6, PDF_COLORS.brand800);
      columns.forEach((col, i) => {
        this.drawRtlText(col.label, getColX(i) + padX, y + 7, colWidths[i] - padX * 2, {
          font: 'Rubik-Bold',
          size: 9.2,
          color: PDF_COLORS.white,
          align: col.align || 'right'
        });
      });
      this.y = y + headerH;
    };

    drawHeaderRow();

    if (rows.length === 0) {
      const h = 28;
      this.doc.save().rect(this.margin, this.y, this.contentWidth, h).fill(PDF_COLORS.rowAlt).restore();
      this.drawRtlText(emptyText, this.margin + 10, this.y + 8, this.contentWidth - 20, {
        font: 'Assistant-Regular',
        size: 9.5,
        color: PDF_COLORS.ink500,
        align: 'center'
      });
      this.y += h + 12;
      return;
    }

    rows.forEach((row, rIdx) => {
      let rowContentH = 14;
      columns.forEach((col, cIdx) => {
        const h = this.measureRtlTextHeight(row[col.key] ?? '', colWidths[cIdx] - padX * 2, resolveColumnFont(col), 9.5, 2.5);
        rowContentH = Math.max(rowContentH, h);
      });

      const rowH = rowContentH + padY * 2;
      if (this.y + rowH > this.pageHeight - this.margin - this.footerReserve) {
        this.doc.addPage();
        this.y = this.margin;
        drawHeaderRow();
      }

      const rowY = this.y;
      if (rIdx % 2 === 1) {
        this.doc.save().rect(this.margin, rowY, this.contentWidth, rowH).fill(PDF_COLORS.rowAlt).restore();
      }

      columns.forEach((col, cIdx) => {
        this.drawRtlText(row[col.key] ?? '', getColX(cIdx) + padX, rowY + padY, colWidths[cIdx] - padX * 2, {
          font: resolveColumnFont(col),
          size: 9.5,
          color: col.bold ? PDF_COLORS.ink900 : PDF_COLORS.ink700,
          align: col.align || 'right',
          lineGap: 2.5
        });
      });

      this.doc
        .save()
        .moveTo(this.margin, rowY + rowH)
        .lineTo(this.margin + this.contentWidth, rowY + rowH)
        .lineWidth(0.6)
        .strokeColor(PDF_COLORS.border)
        .stroke()
        .restore();

      this.y = rowY + rowH;
    });

    this.y += 12;
  }

  /**
   * Renders a summary / totals box aligned to the left (natural RTL reading conclusion).
   */
  public drawTotalsBox(rows: PdfTotalRow[]): void {
    const boxW = 248;
    const boxX = this.margin;
    const rowH = 22;
    const padY = 10;
    const totalH = padY * 2 + rows.length * rowH;

    this.ensureSpace(totalH + 12);
    const startY = this.y;
    this.drawRoundedCard(boxX, startY, boxW, totalH, 10, PDF_COLORS.brand50, PDF_COLORS.brandBorder, 1);

    let currY = startY + padY;
    for (const row of rows) {
      this.drawRtlText(row.label, boxX + 108, currY + 3, boxW - 120, {
        font: row.emphasized ? 'Rubik-Bold' : 'Assistant-Regular',
        size: row.emphasized ? 10.5 : 9.5,
        color: row.emphasized ? PDF_COLORS.brand900 : PDF_COLORS.ink700,
        align: 'right'
      });
      this.drawRtlText(row.value, boxX + 12, currY + 3, 94, {
        font: row.emphasized ? 'Rubik-Bold' : 'Rubik-Regular',
        size: row.emphasized ? 11.5 : 10,
        color: row.emphasized ? PDF_COLORS.brand900 : PDF_COLORS.ink900,
        align: 'left'
      });
      currY += rowH;
    }

    this.y = startY + totalH + 12;
  }

  /**
   * Renders a clean official notice or attestation callout box.
   */
  public drawNoticeBox(text: string, tone: PdfTone = 'accent'): void {
    const palette = resolveTonePalette(tone);
    const padX = 12;
    const padY = 9;
    const textH = this.measureRtlTextHeight(text, this.contentWidth - padX * 2, 'Assistant-Bold', 9.8, 3);
    const boxH = textH + padY * 2;
    this.ensureSpace(boxH + 10);

    const startY = this.y;
    this.drawRoundedCard(this.margin, startY, this.contentWidth, boxH, 8, palette.bg, palette.border);
    this.drawRtlText(text, this.margin + padX, startY + padY, this.contentWidth - padX * 2, {
      font: 'Assistant-Bold',
      size: 9.8,
      color: palette.fg,
      lineGap: 3
    });

    this.y = startY + boxH + 12;
  }

  /** The QR verification panel (server/lib/pdf/pdfQrBlock.ts). */
  public drawVerificationQrBlock(opts: PdfVerificationQrOptions): Promise<void> {
    return drawVerificationQrBlock(this, opts);
  }

  /**
   * Stamps official footers across all pages and resolves the PDF Buffer.
   */
  public finalize(): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      this.doc.on('error', reject);
      this.doc.on('end', () => resolve(Buffer.concat(this.chunks)));

      const range = this.doc.bufferedPageRange();
      const totalPages = range.count;

      for (let i = range.start; i < range.start + totalPages; i++) {
        this.doc.switchToPage(i);
        const footerY = this.pageHeight - this.margin - 22;

        this.doc
          .save()
          .moveTo(this.margin, footerY - 6)
          .lineTo(this.margin + this.contentWidth, footerY - 6)
          .lineWidth(0.7)
          .strokeColor(PDF_COLORS.border)
          .stroke()
          .restore();

        this.drawRtlText(
          this.footerBuildingLine || 'ועד הבית',
          this.margin + 190,
          footerY,
          this.contentWidth - 190,
          { font: 'Assistant-Regular', size: 8.5, color: PDF_COLORS.ink500, align: 'right' }
        );

        const pageLabel = `עמוד ${i + 1} מתוך ${totalPages}${this.footerDateLine ? ` · הופק בתאריך ${this.footerDateLine}` : ''}`;
        this.drawRtlText(pageLabel, this.margin, footerY, 210, {
          font: 'Assistant-Regular',
          size: 8.5,
          color: PDF_COLORS.ink500,
          align: 'left'
        });
      }

      this.doc.end();
    });
  }
}
