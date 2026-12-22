import fs from 'fs';
import path from 'path';

/**
 * Draws the building logo (public/icon.svg) into a PDF, read from the file itself so the
 * PDF header always matches the app's logo. The logo uses only <rect> (with rx) and <path>
 * shapes with solid fills, which pdfkit draws natively; anything else in the file is ignored.
 */
export const LOGO_SVG_PATH = path.resolve(process.cwd(), 'public', 'icon.svg');

export type LogoShape =
  | { kind: 'rect'; x: number; y: number; width: number; height: number; rx: number; fill: string }
  | { kind: 'path'; d: string; fill: string };

export interface ParsedLogo {
  viewBox: { width: number; height: number };
  shapes: LogoShape[];
}

const attr = (tag: string, name: string): string | undefined => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? m[1] : undefined;
};
const num = (tag: string, name: string, fallback = 0): number => {
  const v = attr(tag, name);
  return v === undefined ? fallback : Number(v);
};

export function parseLogoSvg(svg: string): ParsedLogo {
  const root = /<svg\b[^>]*>/.exec(svg)?.[0] || '';
  const vb = (attr(root, 'viewBox') || '0 0 512 512').split(/\s+/).map(Number);
  const shapes: LogoShape[] = [];
  for (const m of svg.matchAll(/<(rect|path)\b[^>]*\/?>/g)) {
    const tag = m[0];
    const fill = attr(tag, 'fill');
    if (!fill || fill === 'none') continue;
    if (m[1] === 'rect') {
      shapes.push({ kind: 'rect', x: num(tag, 'x'), y: num(tag, 'y'), width: num(tag, 'width'), height: num(tag, 'height'), rx: num(tag, 'rx'), fill });
    } else {
      const d = attr(tag, 'd');
      if (d) shapes.push({ kind: 'path', d, fill });
    }
  }
  return { viewBox: { width: vb[2] || 512, height: vb[3] || 512 }, shapes };
}

let cached: ParsedLogo | null | undefined;
export function loadLogo(): ParsedLogo | null {
  if (cached === undefined) {
    try {
      cached = parseLogoSvg(fs.readFileSync(LOGO_SVG_PATH, 'utf8'));
      if (!cached.shapes.length) cached = null;
    } catch {
      cached = null;
    }
  }
  return cached;
}

/** Draws the logo with its top-left corner at (x, y), `size` points wide. Returns false if unavailable. */
export function drawLogo(doc: PDFKit.PDFDocument, x: number, y: number, size: number): boolean {
  const logo = loadLogo();
  if (!logo) return false;
  const scale = size / logo.viewBox.width;
  doc.save().translate(x, y).scale(scale);
  for (const s of logo.shapes) {
    if (s.kind === 'rect') {
      if (s.rx > 0) doc.roundedRect(s.x, s.y, s.width, s.height, s.rx).fill(s.fill);
      else doc.rect(s.x, s.y, s.width, s.height).fill(s.fill);
    } else {
      doc.path(s.d).fill(s.fill);
    }
  }
  doc.restore();
  return true;
}
