/**
 * Theme palette (docs/DESIGN.md §2-3): one source of truth, no leftover teal or cold greys,
 * status colours apart from brand/accent/entrance colours, readable contrast, and the logo
 * used everywhere (favicon, app icon, PDF header).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { PALETTE_SCALES, LOGO, brand, accent, sand, entrance, open, warning, standing, success, prepaid } from '../src/theme/palette';
import { STATUS_STYLES } from '../src/theme/statusStyles';
import { entranceStyle } from '../src/theme/entranceColors';
import { PDF_COLORS } from '../server/lib/pdf/pdfTypes';
import { drawLogo, parseLogoSvg, LOGO_SVG_PATH } from '../server/lib/pdf/pdfLogo';

const css = fs.readFileSync(path.resolve('src/index.css'), 'utf8');

function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
function hue(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
const hueGap = (a: string, b: string) => { const d = Math.abs(hue(a) - hue(b)); return Math.min(d, 360 - d); };

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(tsx?|css|html)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('theme palette', () => {
  it('index.css declares exactly the values of src/theme/palette.ts', () => {
    for (const [name, scale] of Object.entries(PALETTE_SCALES)) {
      for (const [step, hex] of Object.entries(scale)) {
        assert.match(css, new RegExp(`--color-${name}-${step}: ${hex};`), `--color-${name}-${step} should be ${hex}`);
      }
    }
    for (const [key, e] of Object.entries(entrance)) {
      assert.match(css, new RegExp(`--color-ent-${key}: ${e.main};`));
      assert.match(css, new RegExp(`--color-ent-${key}-soft: ${e.soft};`));
    }
    assert.match(css, /--color-\*: initial;/, "Tailwind's default colours are switched off");
  });

  it('the primary brand colour is the deep blue of the logo', () => {
    const svg = fs.readFileSync(path.resolve('public/icon.svg'), 'utf8');
    assert.ok(svg.includes(`fill="${LOGO.deepBlue}"`));
    assert.equal(brand['700'], LOGO.deepBlue);
    assert.equal(PDF_COLORS.brand700, LOGO.deepBlue);
  });

  it('no old teal or Tailwind default colour classes remain in the app, the server or the page', () => {
    const files = [...walk('src'), ...walk('server'), 'index.html'].filter((f) => !f.endsWith(path.join('theme', 'palette.ts')));
    const offenders: string[] = [];
    const families = /(?<=-)(teal|slate|gray|zinc|stone|neutral|emerald|green|rose|red|pink|blue|sky|indigo|purple|violet|cyan|yellow|amber|orange|lime|fuchsia)-(50|[1-9]00|950)(?![0-9])/;
    const oldHex = /#(0f766e|115e59|134e4a|0d9488|14b8a6|f0fdfa|ccfbf1|99f6e4)\b/i;
    for (const f of files) {
      fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (families.test(line) || oldHex.test(line) || /\bteal\b/i.test(line)) offenders.push(`${f}:${i + 1}: ${line.trim().slice(0, 120)}`);
      });
    }
    assert.deepEqual(offenders, []);
  });

  it('brown (sand 500+) is never a large surface', () => {
    const offenders: string[] = [];
    for (const f of walk('src')) {
      fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/(?<![\w-])(?:[\w-]+:)*(bg|from|via|to)-sand-(500|600|700|800|900|950)(?![0-9])/.test(line)) offenders.push(`${f}:${i + 1}`);
      });
    }
    assert.deepEqual(offenders, []);
  });

  it('text colours are readable (WCAG AA 4.5:1 on white and on the page background)', () => {
    for (const bg of ['#ffffff', sand['50']]) {
      for (const [label, fg] of [
        ['brand-700', brand['700']], ['brand-600', brand['600']], ['accent-700', accent['700']], ['sand-500 (secondary text)', sand['500']],
        ['sand-900 (body text)', sand['900']], ['entrance א', entrance.a.main], ['entrance ב', entrance.b.main], ['entrance ג', entrance.c.main]
      ] as const) {
        assert.ok(contrast(fg, bg) >= 4.5, `${label} on ${bg}: ${contrast(fg, bg).toFixed(2)}`);
      }
    }
    assert.ok(contrast('#ffffff', brand['700']) >= 7, 'white on the primary button');
    assert.ok(contrast('#ffffff', accent['700']) >= 4.5, 'white on the accent button');
    for (const [label, s] of [['open', open], ['warning', warning], ['standing', standing], ['success', success], ['prepaid', prepaid]] as const) {
      assert.ok(contrast(s['900'], s['50']) >= 4.5, `${label}-900 on ${label}-50`);
    }
  });

  it('status colours never use brand, accent or entrance classes, and every status is defined once', () => {
    for (const [key, style] of Object.entries(STATUS_STYLES)) {
      const all = Object.values(style).join(' ');
      assert.doesNotMatch(all, /\b(bg|text|border)-(brand|accent|ent)-/, `${key} must not look like a brand/accent/entrance colour`);
    }
    // "Open" must not be confused with the amber accent: a clearly different hue.
    assert.ok(hueGap(open['500'], accent['500']) > 90, `open vs accent hue gap ${hueGap(open['500'], accent['500'])}`);
    assert.ok(hueGap(warning['600'], accent['600']) >= 10, 'warning (orange) vs accent (golden amber)');
    assert.ok(hueGap(standing['700'], brand['700']) >= 30, 'standing order vs brand blue');
    // "Paid ahead" is light blue: not green like "paid", and not the standing-order look.
    assert.match(STATUS_STYLES.PREPAID.cell, /\bbg-prepaid-100\b/);
    assert.doesNotMatch(Object.values(STATUS_STYLES.PREPAID).join(' '), /success-|standing-|border-dashed/);
    assert.match(STATUS_STYLES.EXPECTED.cell, /\bborder-dashed\b/);
    assert.match(STATUS_STYLES.EXPECTED.cell, /\bbg-white\b/);
    assert.ok(hueGap(prepaid['400'], success['600']) >= 30, 'prepaid vs paid');
    assert.ok(contrast(prepaid['400'], brand['700']) >= 3, 'prepaid is much lighter than the brand blue');
    assert.ok(contrast(prepaid['400'], entrance.b.main) >= 2.5, 'prepaid is much lighter than the steel-blue entrance');
    assert.ok(contrast(prepaid['400'], standing['700']) >= 2, 'prepaid vs the standing-order dashed border');
  });

  it('entrance colours are muted accents, distinct from each other and from the status colours', () => {
    const mains = Object.values(entrance).map((e) => e.main);
    for (let i = 0; i < mains.length; i++) for (let j = i + 1; j < mains.length; j++) assert.ok(hueGap(mains[i], mains[j]) >= 60);
    const statusHexes = [success['600'], open['600'], warning['600'], standing['600']];
    for (const m of mains) for (const s of statusHexes) assert.notEqual(m.toLowerCase(), s.toLowerCase());
    assert.equal(entranceStyle('א')?.key, 'a');
    assert.equal(entranceStyle('ב׳')?.key, 'b');
    assert.equal(entranceStyle('ג')?.key, 'c');
    assert.equal(entranceStyle(null), null);
    assert.match(css, /\.ent-stripe-a \{ border-inline-start: 4px solid var\(--color-ent-a\); \}/);
  });
});

describe('logo', () => {
  it('index.html and the manifest use public/icon.svg as favicon and app icon', () => {
    const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
    assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\/icon.svg" \/>/);
    assert.match(html, /<meta name="theme-color" content="#1e3a8a" \/>/);
    const manifest = JSON.parse(fs.readFileSync(path.resolve('public/manifest.webmanifest'), 'utf8'));
    assert.equal(manifest.icons[0].src, '/icon.svg');
    assert.equal(manifest.theme_color, LOGO.deepBlue);
  });

  it('PNG home-screen icons made from the SVG: 180 for iPhone, 192 and 512 for Android', () => {
    const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
    assert.match(html, /<link rel="apple-touch-icon" sizes="180x180" href="\/apple-touch-icon.png" \/>/);
    const manifest = JSON.parse(fs.readFileSync(path.resolve('public/manifest.webmanifest'), 'utf8'));
    for (const [file, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512]] as const) {
      const png = fs.readFileSync(path.resolve('public', file));
      assert.equal(png.subarray(1, 4).toString(), 'PNG', file);
      assert.equal(png.readUInt32BE(16), size, `${file} width`);
      assert.equal(png.readUInt32BE(20), size, `${file} height`);
      if (size !== 180) {
        assert.ok(manifest.icons.some((i: any) => i.src === `/${file}` && i.sizes === `${size}x${size}` && i.purpose === 'maskable'), `${file} in the manifest`);
      }
    }
    assert.match(fs.readFileSync(path.resolve('scripts/generate-icons.mjs'), 'utf8'), /public', 'icon\.svg'/, 'generated from the SVG');
  });

  it('the PDF header draws the logo from public/icon.svg itself', () => {
    const parsed = parseLogoSvg(fs.readFileSync(LOGO_SVG_PATH, 'utf8'));
    assert.deepEqual(parsed.viewBox, { width: 512, height: 512 });
    assert.equal(parsed.shapes.filter((s) => s.kind === 'path').length, 3, 'three buildings');
    assert.equal(parsed.shapes.filter((s) => s.kind === 'rect').length, 8, 'background, three doors, four windows');
    assert.equal(parsed.shapes[0].fill, LOGO.deepBlue);
    const doc = new PDFDocument({ size: 'A4' });
    assert.equal(drawLogo(doc, 10, 10, 58), true);
    doc.end();
  });

  it('the logo appears on the login screen, side menu, owner header and verify page', () => {
    for (const f of [
      'src/components/auth/LoginScreen.tsx',
      'src/components/layout/SideNav.tsx',
      'src/components/layout/OwnerLayout.tsx',
      'src/components/public/VerifyDocumentPage.tsx'
    ]) {
      assert.match(fs.readFileSync(path.resolve(f), 'utf8'), /<BrandLogo\b/, f);
    }
  });
});
