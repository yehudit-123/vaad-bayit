/**
 * Generates the PNG home-screen icons from the building logo (public/icon.svg), unchanged.
 * Run: npm run icons   (needs the headless Chromium used by the browser tests:
 *                       npx playwright-core install chromium-headless-shell)
 *
 * iOS (apple-touch-icon) and Android (maskable manifest icons) cut their own rounded shape, so
 * these PNGs are full-bleed: the logo is drawn on its own background colour (the fill of the
 * SVG's first <rect>, read from the file) so the rounded corners never show black or white.
 * The logo's content lies inside the maskable safe zone (the central circle of radius 40%).
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const svgPath = path.join(root, 'public', 'icon.svg');
const svg = fs.readFileSync(svgPath, 'utf8');
const background = /<rect\b[^>]*\sfill="(#[0-9a-fA-F]{3,8})"/.exec(svg)?.[1];
if (!background) throw new Error('icon.svg: no background <rect fill> found');

export const ICONS = [
  { file: 'apple-touch-icon.png', size: 180 },
  { file: 'icon-192.png', size: 192 },
  { file: 'icon-512.png', size: 512 }
];

const browser = await chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM || undefined });
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  for (const { file, size } of ICONS) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<html><body style="margin:0;background:${background}">` +
        `<img src="${dataUrl}" width="${size}" height="${size}" style="display:block"></body></html>`
    );
    await page.locator('img').evaluate((img) => (img.complete ? null : new Promise((r) => (img.onload = r))));
    const out = path.join(root, 'public', file);
    await page.screenshot({ path: out, clip: { x: 0, y: 0, width: size, height: size } });
    console.log(`${file}: ${size}x${size}`);
  }
} finally {
  await browser.close();
}
