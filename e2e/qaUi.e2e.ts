/**
 * Browser test: visual and text QA items (Browser QA 2026-12-06: #3, #4, #12-#23),
 * at 1366x900 on the emulators with the demo data.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import {
  ADMIN_EMAIL,
  bodyText,
  closeBrowser,
  newWatchedPage,
  openAdminTab,
  settle,
  signIn,
  startServer,
  stopServer,
  withShot,
  type Watched
} from './helpers';
import { PALETTE_SCALES, entrance as ENTRANCE_PALETTE } from '../src/theme/palette';

const OWNER_EMAIL = 'resident5@example.com';
const TECHNICAL_ENGLISH = /\b(SDK|ExcelJS|Quick-Edit|Backend|Data Counts|Database ID|IAM)\b/;

/** Background, text and border colours of every element in the page section, as "r,g,b". */
async function usedColors(page: Page, selector: string): Promise<string[]> {
  return page.locator(selector).first().evaluate((root) => {
    const out = new Set<string>();
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
      const cs = getComputedStyle(el as Element);
      for (const c of [cs.backgroundColor, cs.color, cs.borderTopColor]) {
        // Tailwind v4 reports oklch(); the canvas converts any CSS colour to sRGB bytes.
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = c;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        if (a > 0) out.add(`${r},${g},${b}`);
      }
    }
    return [...out];
  });
}

/** Tailwind blue / sky / indigo / purple / violet accents (hue 200-300, clearly saturated). */
/** Colours allowed on screen: the shared palette (src/theme/palette.ts) plus white and black. */
const PALETTE_RGB: number[][] = [
  ...Object.values(PALETTE_SCALES).flatMap((scale) => Object.values(scale)),
  ...Object.values(ENTRANCE_PALETTE).flatMap((e) => [e.main, e.soft]),
  '#ffffff',
  '#000000'
].map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));

/** True for a colour that is not one of the palette tokens (small tolerance for oklch rounding). */
function offPalette(rgb: string): boolean {
  const c = rgb.split(',').map(Number);
  return !PALETTE_RGB.some((p) => Math.abs(p[0] - c[0]) <= 3 && Math.abs(p[1] - c[1]) <= 3 && Math.abs(p[2] - c[2]) <= 3);
}

describe('Visual QA items on the emulators (demo data, 1366x900)', () => {
  let admin: Watched;

  before(async () => {
    await startServer();
    admin = await newWatchedPage();
    await signIn(admin.page, ADMIN_EMAIL);
  });

  after(async () => {
    await closeBrowser();
    await stopServer();
  });

  it('#3 calendar: all 12 months and the balance column fit at 1366px without sideways scrolling', () =>
    withShot(admin.page, 'qa-ui-3', async () => {
      await openAdminTab(admin.page, 'לוח שנה ותשלומים');
      const table = admin.page.getByTestId('payments-matrix-table');
      await table.waitFor();
      const scroller = await table.evaluate((t) => {
        const s = t.parentElement as HTMLElement;
        return { scrollWidth: s.scrollWidth, clientWidth: s.clientWidth, left: s.getBoundingClientRect().left };
      });
      assert.ok(scroller.scrollWidth <= scroller.clientWidth + 1, `no horizontal scroll (${JSON.stringify(scroller)})`);
      const year = await admin.page.getByTestId('calendar-year').innerText();
      const dec = await admin.page.locator(`th[data-month-header="${year}-12"]`).boundingBox();
      const jan = await admin.page.locator(`th[data-month-header="${year}-01"]`).boundingBox();
      const owner = await admin.page.getByTestId('sticky-owner-header').boundingBox();
      assert.ok(dec && dec.x >= scroller.left - 1, 'December fully visible');
      assert.ok(jan && owner && jan.x + jan.width <= owner.x + 1, 'January not under the sticky name columns');
    }));

  it('#4 standing-order cells show the expected amount, not ₪0', () =>
    withShot(admin.page, 'qa-ui-4', async () => {
      for (const tab of ['לוח בקרה', 'לוח שנה ותשלומים']) {
        await openAdminTab(admin.page, tab);
        const cells = admin.page.locator('[role="button"]', { hasText: 'ה. קבע' });
        await cells.first().waitFor();
        const texts = await cells.allInnerTexts();
        assert.ok(texts.length >= 2, `${tab}: standing-order cells`);
        for (const t of texts) assert.doesNotMatch(t.replace(/\s/g, ''), /₪0(?!\d)/, `${tab}: "${t}"`);
        assert.ok(texts.some((t) => t.includes('₪140')), `${tab}: expected amount shown`);
      }
    }));

  it('#12 the "העלאת קובץ בנק" button is readable on the dark card; #13 no dev banner (removed in Stage 11a)', async () => {
    await openAdminTab(admin.page, 'לוח בקרה');
    const button = admin.page.getByRole('button', { name: 'העלאת קובץ בנק' });
    const color = await button.evaluate((el) => getComputedStyle(el).color);
    const [r, g, b] = (color.match(/\d+/g) || []).map(Number);
    assert.ok(r > 200 && g > 200 && b > 200, `light text on the dark card (${color})`);
    assert.equal(await admin.page.locator('aside[aria-label="הודעת מצב פיתוח"]').count(), 0, 'the dev auth-bypass banner is gone');
  });

  it('#14 the expense filters are fully visible', async () => {
    await openAdminTab(admin.page, 'הוצאות ותקציב');
    const tab = admin.page.getByRole('button', { name: /רשימת הוצאות/ }).first();
    if (await tab.count()) await tab.click();
    await settle(admin.page);
    const select = admin.page.locator('select[aria-label="סינון לפי חשבונית"]');
    await select.waitFor();
    const fits = await select.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().left >= 0);
    assert.ok(fits, 'invoice filter not cut off');
    const box = await select.boundingBox();
    assert.ok(box && box.width >= 120, `invoice filter wide enough (${box?.width})`);
  });

  it('#15 owner cards are in apartment order', async () => {
    await openAdminTab(admin.page, 'בעלי דירות');
    const back = admin.page.getByRole('button', { name: 'חזרה', exact: true });
    if (await back.count()) {
      await back.first().click();
      await settle(admin.page);
    }
    await admin.page.getByRole('button', { name: 'כרטיס בעלים' }).first().waitFor();
    const firstPerCard = (await admin.page.locator('[data-owner-first-apartment]').evaluateAll((els) =>
      els.map((e) => e.getAttribute('data-owner-first-apartment') || '')
    )).filter(Boolean);
    assert.ok(firstPerCard.length >= 10, `owner cards found (${firstPerCard.join(',')})`);
    // Labels "א׳-1": sorted by entrance, then by the number within the entrance.
    const key = (label: string) => {
      const m = /^([אבג])׳-[ab]?(\d+)/.exec(label);
      assert.ok(m, `apartment label: ${label}`);
      return 'אבג'.indexOf(m![1]) * 100 + Number(m![2]);
    };
    const keys = firstPerCard.map(key);
    assert.deepEqual(keys, [...keys].sort((a, b) => a - b), `cards in apartment order: ${firstPerCard.join(', ')}`);
  });

  it('#16 building screen: palette colours only, entrance chips on one line', async () => {
    await openAdminTab(admin.page, 'מבנה ואכלוס');
    await admin.page.getByText('כל הכניסות').first().waitFor();
    const colors = await usedColors(admin.page, 'main');
    assert.deepEqual(colors.filter(offPalette), [], 'only palette colours');
    const chips = admin.page.locator('[data-entrance-group]').getByText(/^קומה \d+$/);
    const n = await chips.count();
    assert.ok(n >= 21, `entrance chips (${n})`);
    for (let i = 0; i < n; i++) {
      const box = await chips.nth(i).boundingBox();
      assert.ok(box && box.height < 30, `chip ${i} on one line (${box?.height})`);
    }
  });

  it('#17 active rules read "X מתוך Y" (no "7 / 6")', async () => {
    await openAdminTab(admin.page, 'התראות אוטומטיות');
    const tile = admin.page.locator('div', { hasText: /^כללים פעילים/ }).filter({ hasText: 'מתוך' }).first();
    await tile.waitFor();
    assert.match(await tile.innerText(), /\d+\s*מתוך \d+/);
    assert.doesNotMatch(await tile.innerText(), /\d+\s*\/\s*\d+/);
  });

  it('#18 the income and expense chart reads right to left; #23 the bank message appears once', async () => {
    await openAdminTab(admin.page, 'דוחות');
    const select = admin.page.locator('label', { hasText: 'סוג דוח' }).locator('select');
    await select.selectOption({ label: 'הכנסות והוצאות' });
    const chart = admin.page.getByTestId('income-expense-chart');
    await chart.waitFor();
    const months = chart.locator('[data-chart-month]');
    const count = await months.count();
    assert.ok(count >= 2, 'several months in the chart');
    const firstBox = await months.first().boundingBox();
    const lastBox = await months.last().boundingBox();
    assert.ok(firstBox && lastBox && firstBox.x > lastBox.x, 'first month on the right, later months to its left');
    await select.selectOption({ label: 'התאמת בנק' });
    await settle(admin.page, 800);
    const text = await bodyText(admin.page);
    const occurrences = text.split('לא נמצא ייבוא דף בנק שהושלם').length - 1;
    assert.ok(occurrences <= 1, `the "no bank import" message appears ${occurrences} times`);
  });

  it('#19 demo expenses: every month has expenses and no month is a misleading spike', async () => {
    const { readMonthlyAggregates } = await import('../server/lib/monthlyAggregates');
    const year = new Date().getFullYear();
    const aggs = await readMonthlyAggregates(`${year}-01`, `${year}-12`);
    const totals = aggs.filter((a: any) => a.month < `${year}-12`).map((a: any) => a.expensesAgorot);
    assert.ok(totals.length >= 10 && totals.every((t: number) => t > 0), 'expenses in every month');
    const sorted = [...totals].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    assert.ok(Math.max(...totals) <= median * 4, `no spike (max ${Math.max(...totals)}, median ${median})`);
  });

  it('#20 the rates screen has a page title', async () => {
    await openAdminTab(admin.page, 'תעריפים');
    await admin.page.getByRole('heading', { level: 1, name: 'תעריפים' }).waitFor();
  });

  it('#21 Excel and security screens: palette colours and plain Hebrew', async () => {
    for (const tab of ['ייבוא והקמה מאקסל', 'אבטחה וסטטוס מערכת']) {
      await openAdminTab(admin.page, tab);
      await settle(admin.page, 800);
      assert.doesNotMatch(await admin.page.locator('main').first().innerText(), TECHNICAL_ENGLISH, `${tab}: technical English`);
      const colors = await usedColors(admin.page, 'main');
      assert.deepEqual(colors.filter(offPalette), [], `${tab}: only palette colours`);
    }
  });

  describe('owner portal', () => {
    let owner: Watched;
    before(async () => {
      owner = await newWatchedPage();
      await signIn(owner.page, OWNER_EMAIL);
    });
    after(async () => {
      await owner.context.close();
    });

    it('#22 owner screens use the normal font with tabular numbers (no monospace)', async () => {
      for (const tab of ['בית', 'תשלומים']) {
        await owner.page.locator('nav button', { hasText: tab }).first().click();
        await settle(owner.page, 800);
        const mono = await owner.page.evaluate(() =>
          Array.from(document.querySelectorAll('body *'))
            .filter((el) => el.children.length === 0 && (el.textContent || '').trim())
            .filter((el) => /mono|courier|consolas/i.test(getComputedStyle(el).fontFamily))
            .map((el) => (el.textContent || '').trim().slice(0, 30))
        );
        assert.deepEqual(mono, [], `${tab}: monospace text`);
      }
    });
  });
});
