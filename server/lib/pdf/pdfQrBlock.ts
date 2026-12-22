import QRCode from 'qrcode';
import { sand } from '../../../src/theme/palette';
import type { HebrewPdfBuilder } from './pdfEngine';
import { PDF_COLORS, type PdfVerificationQrOptions } from './pdfTypes';

/**
 * Renders the QR verification panel with a scannable QR code on the left
 * and Hebrew verification explanation on the right (HebrewPdfBuilder.drawVerificationQrBlock).
 */
export async function drawVerificationQrBlock(b: HebrewPdfBuilder, opts: PdfVerificationQrOptions): Promise<void> {
  const qrSize = 82;
  const qrX = b.margin + 12;
  const textX = qrX + qrSize + 18;
  const textW = b.contentWidth - (textX - b.margin) - 14;

  const subtitleH = b.measureRtlTextHeight(opts.subtitle, textW, 'Assistant-Regular', 9.2, 2.5);
  const textBlockH = 22 + subtitleH + 8 + 15 + (opts.note ? 16 : 0);
  const boxH = Math.max(106, textBlockH + 22);
  b.ensureSpace(boxH + 14);

  const qrBuf = await QRCode.toBuffer(opts.verificationUrl, {
    type: 'png',
    width: 240,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: { dark: sand['950'], light: '#FFFFFF' }
  });

  const startY = b.getCursorY();
  b.drawRoundedCard(b.margin, startY, b.contentWidth, boxH, 10, PDF_COLORS.sand50, PDF_COLORS.border, 1);

  const qrY = startY + Math.round((boxH - qrSize) / 2);
  b.drawRoundedCard(qrX - 3, qrY - 3, qrSize + 6, qrSize + 6, 6, PDF_COLORS.white);
  b.doc.image(qrBuf, qrX, qrY, { width: qrSize, height: qrSize });

  let cursorY = startY + 12;
  b.drawRtlText(opts.title, textX, cursorY, textW, {
    font: 'Rubik-Bold',
    size: 11,
    color: PDF_COLORS.brand900
  });
  cursorY += 19;

  const renderedSubH = b.drawRtlText(opts.subtitle, textX, cursorY, textW, {
    font: 'Assistant-Regular',
    size: 9.2,
    color: PDF_COLORS.ink700,
    lineGap: 2.5
  });
  cursorY += renderedSubH + 7;

  b.drawRtlText(opts.documentCodeLabel, textX, cursorY, textW, {
    font: 'Rubik-Regular',
    size: 8.8,
    color: PDF_COLORS.brand800
  });
  cursorY += 15;

  if (opts.note) {
    b.drawRtlText(opts.note, textX, cursorY, textW, {
      font: 'Assistant-Regular',
      size: 8.3,
      color: PDF_COLORS.ink500
    });
  }

  b.setCursorY(startY + boxH + 12);
}
