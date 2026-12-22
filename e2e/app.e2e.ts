/**
 * Browser end-to-end tests: the real app (server + Vite) on the Firebase emulators, in headless
 * Chromium, with the demo data from the automatic seed. Run with `npm run test:e2e`.
 * The admin signs in by email link through the Auth emulator, then passes the real TOTP step
 * (enrolled with a test-only secret, see e2e/adminTotp.ts).
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Page } from 'playwright-core';
import { addMonths } from '../src/domain/allocation';
import { HISTORY_START_YEAR } from '../src/domain/historyStart';
import { israelMonthOf } from '../src/domain/paymentWindow';
import {
  ADMIN_EMAIL,
  BASE_URL,
  measureReads,
  bodyText,
  closeBrowser,
  newWatchedPage,
  openAdminTab,
  settle,
  signIn,
  startServer,
  stopServer,
  type Watched,
  withShot
} from './helpers';

const OWNER_EMAIL = 'resident5@example.com'; // apartment 5, paid one month ahead
const ADMIN_TABS = [
  'לוח בקרה', 'לוח שנה ותשלומים', 'הוצאות ותקציב', 'ייבוא מהבנק', 'בעלי דירות', 'מבנה ואכלוס',
  'קריאות שירות', 'שליחת הודעות', 'התראות אוטומטיות', 'יומן שליחה', 'דוחות', 'מסמכים וקבלות',
  'תעריפים', 'תשלום מקוון', 'ייבוא והקמה מאקסל', 'אבטחה וסטטוס מערכת', 'יומן פעולות'
];
const REPORTS = ['הכנסות והוצאות', 'הוצאות לפי סוג', 'רשימת חייבים', 'חיובים מיוחדים', 'תקציב מול ביצוע', 'התאמת בנק'];

/** No console errors, page errors or server 5xx since the given marks. */
function assertClean(w: Watched, label: string, since = { c: 0, p: 0, s: 0 }) {
  const c = w.consoleErrors.slice(since.c);
  const p = w.pageErrors.slice(since.p);
  const s = w.serverErrors.slice(since.s);
  assert.deepEqual({ console: c, page: p, server: s }, { console: [], page: [], server: [] }, `${label}: errors in the browser`);
}
const mark = (w: Watched) => ({ c: w.consoleErrors.length, p: w.pageErrors.length, s: w.serverErrors.length });

async function assertNotBlank(page: Page, label: string) {
  const text = await bodyText(page);
  assert.ok(text.length > 80, `${label}: blank screen (${text.length} characters)`);
  assert.equal(await page.getByText('לא ניתן להציג את הדוח').count(), 0, `${label}: error boundary shown`);
}

/** Saves a download and returns its bytes. */
async function download(page: Page, click: () => Promise<void>): Promise<{ name: string; bytes: Buffer }> {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), click()]);
  const file = await dl.path();
  return { name: dl.suggestedFilename(), bytes: fs.readFileSync(file!) };
}

/** Opens an owner's card from the "כרטיס בעלים" button on that owner's tile (innermost matching box). */
async function openOwnerCard(page: Page, ownerName: string) {
  await openAdminTab(page, 'בעלי דירות');
  // An owner card left open stays open when the tab is clicked again: go back to the list first.
  const back = page.getByRole('button', { name: 'חזרה', exact: true });
  if (await back.count()) {
    await back.first().click();
    await settle(page);
  }
  await page.locator('div')
    .filter({ has: page.getByText(ownerName, { exact: true }) })
    .filter({ has: page.getByRole('button', { name: 'כרטיס בעלים' }) })
    .last().getByRole('button', { name: 'כרטיס בעלים' }).click();
  await settle(page);
}

async function cardPaymentsOf(ownerAccountId: string) {
  const { adminDb } = await import('../server/lib/firebase');
  const snap = await adminDb.collection('ledger').where('ownerAccountId', '==', ownerAccountId).where('source', '==', 'CARD').get();
  return snap.docs.map((d) => d.data());
}

describe('Browser E2E on the emulators (demo data)', () => {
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

  describe('admin', () => {
    it('dashboard loads with the demo figures', async () => {
      const m = mark(admin);
      await openAdminTab(admin.page, 'לוח בקרה');
      await admin.page.getByText('חוב פתוח (בפיגור)').first().waitFor();
      await assertNotBlank(admin.page, 'dashboard');
      assert.match(await bodyText(admin.page), /₪1,330\.00/, 'arrears of the demo data (apts 2, 10, 15 incl. next month)');
      assertClean(admin, 'dashboard', m);
    });

    it('apartments table: paid / debt / open / prepaid / standing order, split apartments', async () => {
      const m = mark(admin);
      await openAdminTab(admin.page, 'לוח שנה ותשלומים');
      const row = (aptId: string) => admin.page.locator(`[data-payments-matrix-table] tr[data-apartment-row="${aptId}"], table[data-testid="payments-matrix-table"] tr[data-apartment-row="${aptId}"]`);
      // Current year: apt 1 paid, apt 2 in arrears in the last months.
      assert.ok((await row('apt-1').getByText('שולם', { exact: true }).count()) >= 11);
      assert.ok((await row('apt-2').getByText('חוב', { exact: true }).count()) >= 4, 'apt 2: arrears');
      assert.ok((await row('apt-9').locator('[data-split-cell="true"]').count()) >= 11, 'apt 9: split cells (א | ב)');
      // fix/feedback-1 #5: apt 7 prepaid 3 months ahead. Next month paid is "שולם"; "שולם מראש" only
      // from two months ahead (the open months). Checked in the year view that holds next month.
      const nextMonth = addMonths(israelMonthOf(new Date()), 1);
      const checkApt7NextMonth = async () => {
        const cell = row('apt-7').locator(`td[data-month-cell="${nextMonth}"]`);
        assert.equal(await cell.getByText('שולם', { exact: true }).count(), 1, 'apt 7: next month paid shows "שולם"');
        assert.equal(await cell.getByText('מראש', { exact: true }).count(), 0, 'apt 7: next month is not "שולם מראש"');
        assert.ok((await row('apt-7').getByText('מראש', { exact: true }).count()) >= 1, 'apt 7: months 2+ ahead are prepaid');
      };
      if (nextMonth.startsWith(String(new Date().getFullYear()))) await checkApt7NextMonth();
      // Next year: next month (January) is debt for apt 2, months 2-12 ahead are open, apt 7 prepaid.
      await admin.page.locator('button[title="שנה הבאה"]').click();
      await settle(admin.page);
      assert.equal(await row('apt-2').getByText('חוב', { exact: true }).count(), 1, 'apt 2: only next month is debt');
      assert.ok((await row('apt-2').getByText('פתוח', { exact: true }).count()) >= 10, 'apt 2: open months');
      assert.ok((await row('apt-1').getByText('פתוח', { exact: true }).count()) >= 10, 'apt 1: open months, not debt');
      if (nextMonth.startsWith(String(new Date().getFullYear() + 1))) await checkApt7NextMonth();
      assert.ok((await row('apt-16').getByText('ה. קבע', { exact: true }).count()) >= 1, 'apt 16: standing order');
      assert.ok((await row('apt-9').locator('[data-split-cell="true"]').count()) >= 10, 'apt 9: split cells in open months');
      assertClean(admin, 'apartments table', m);
    });

    it('year arrows: from the history start year up to next year only (QA #6)', async () => {
      const m = mark(admin);
      await openAdminTab(admin.page, 'לוח שנה ותשלומים');
      const next = admin.page.locator('button[title="שנה הבאה"]');
      const prev = admin.page.locator('button[title="שנה קודמת"]');
      const thisYear = new Date().getFullYear();
      for (let i = 0; i < 3; i++) if (await next.isEnabled()) { await next.click(); await settle(admin.page, 200); }
      assert.equal(await next.isDisabled(), true, 'next-year arrow stops');
      assert.ok((await bodyText(admin.page)).includes(String(thisYear + 1)), 'last viewable year is next year');
      for (let i = 0; i < 10; i++) if (await prev.isEnabled()) { await prev.click(); await settle(admin.page, 200); }
      assert.equal(await prev.isDisabled(), true, 'previous-year arrow stops');
      assert.equal(await admin.page.getByTestId('calendar-year').innerText(), String(HISTORY_START_YEAR), 'first viewable year is the history start year');
      assertClean(admin, 'year arrows', m);
    });

    it('calendar expenses: annual tile and monthly row show the real totals of the reports (QA #8)', async () => {
      const m = mark(admin);
      await openAdminTab(admin.page, 'לוח שנה ותשלומים');
      const year = new Date().getFullYear();
      // The previous test leaves the calendar on the history start year: move back to the current year.
      const shownYear = admin.page.getByTestId('calendar-year');
      for (let i = 0; i < 10 && Number(await shownYear.innerText()) < year; i++) {
        await admin.page.locator('button[title="שנה הבאה"]').click();
        await settle(admin.page, 300);
      }
      assert.equal(Number(await shownYear.innerText()), year);
      await settle(admin.page, 800);
      const { readMonthlyAggregates } = await import('../server/lib/monthlyAggregates');
      const { yearOutflows } = await import('../src/domain/monthlyAggregates');
      const expected = yearOutflows(await readMonthlyAggregates(`${year}-01`, `${year}-12`), year);
      assert.ok(expected.totalAgorot > 0, 'demo data has expenses this year');
      const ils = (agorot: number) => new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(agorot / 100);
      const total = admin.page.getByTestId('calendar-expenses-total');
      await total.waitFor();
      const norm = (t: string) => t.replace(/\s/g, '');
      assert.equal(norm(await total.innerText()), norm(ils(expected.totalAgorot)), 'monthly row total');
      assert.ok(norm(await bodyText(admin.page)).includes(norm(ils(expected.totalAgorot))), 'annual tile');
      for (const mo of expected.months) {
        const cell = admin.page.locator(`[data-expenses-month="${mo.month}"]`);
        if (await cell.count()) assert.equal(norm(await cell.innerText()), norm(ils(mo.expensesAgorot + mo.refundsAgorot)), `expenses ${mo.month}`);
      }
      assertClean(admin, 'calendar expenses', m);
    });

    it('apartments table: months beyond 12 ahead are "סגור" without split lines (QA #2)', async () => {
      // Next year is the last viewable year (QA #6), so the browser clock is moved to mid next year:
      // the year after it then has months beyond the stored evaluation range and 13+ months ahead.
      const w = await newWatchedPage();
      try {
        const nextYear = new Date().getFullYear() + 1;
        await w.page.clock.install({ time: new Date(`${nextYear}-06-15T09:00:00+03:00`) });
        await signIn(w.page, ADMIN_EMAIL);
        await openAdminTab(w.page, 'לוח שנה ותשלומים');
        await w.page.locator('button[title="שנה הבאה"]').click();
        await settle(w.page);
        assert.ok((await bodyText(w.page)).includes(String(nextYear + 1)));
        const r = w.page.locator('tr[data-apartment-row="apt-9"]');
        // July..December of that year are 13-18 months ahead of June: closed, no split lines.
        assert.ok((await r.getByText('סגור', { exact: true }).count()) >= 6, 'closed months');
        assert.equal(await r.getByText('—', { exact: true }).count(), 0, 'no "not relevant" for an owned apartment');
        const closedCells = r.locator('td', { hasText: 'סגור' });
        for (let i = 0; i < (await closedCells.count()); i++) {
          assert.equal(await closedCells.nth(i).locator('[data-split-cell="true"]').count(), 0, 'closed cell without split lines');
        }
      } finally {
        await w.context.close();
      }
    });

    it('record a manual payment and see the balance change', async () => {
      const m = mark(admin);
      await openAdminTab(admin.page, 'לוח בקרה');
      await admin.page.getByRole('button', { name: 'רישום תשלום' }).first().click();
      const dialog = admin.page.locator('[role="dialog"]').last();
      await dialog.getByPlaceholder('חיפוש לפי שם דייר').fill('גולדשטיין');
      await dialog.getByRole('button', { name: /גולדשטיין/ }).first().click();
      await dialog.getByPlaceholder('0.00').fill('140');
      await dialog.getByRole('button', { name: 'אישור ורישום תשלום' }).click();
      await dialog.waitFor({ state: 'detached', timeout: 30_000 });
      await settle(admin.page, 1500);
      await openAdminTab(admin.page, 'לוח בקרה');
      await admin.page.getByText('₪1,190.00').first().waitFor({ timeout: 30_000 });
      assertClean(admin, 'manual payment', m);
    });

    it('switch quickly between all six reports with no crash', async () => {
      const m = mark(admin);
      await openAdminTab(admin.page, 'דוחות');
      const select = admin.page.locator('label', { hasText: 'סוג דוח' }).locator('select');
      for (let round = 0; round < 2; round++) {
        for (const label of REPORTS) await select.selectOption({ label }); // no waiting: fast switching
      }
      for (const label of REPORTS) {
        await select.selectOption({ label });
        await settle(admin.page, 300);
        await assertNotBlank(admin.page, `report ${label}`);
      }
      assertClean(admin, 'reports', m);
    });

    it('download the Excel template', async () => {
      const m = mark(admin);
      await openAdminTab(admin.page, 'ייבוא והקמה מאקסל');
      const file = await download(admin.page, () => admin.page.getByRole('button', { name: /הורד תבנית אקסל/ }).click());
      assert.match(file.name, /\.xlsx$/);
      assert.equal(file.bytes.subarray(0, 2).toString(), 'PK', 'a real .xlsx (zip)');
      assertClean(admin, 'Excel template', m);
    });

    it('issue a receipt (PDF download)', () => withShot(admin.page, 'receipt', async () => {
      const m = mark(admin);
      await openOwnerCard(admin.page, 'משפחת דהן');
      // Receipts live on the "תשלומים וקבלות" tab of the owner card (a demo payment may already have one).
      await admin.page.getByRole('button', { name: 'תשלומים וקבלות', exact: true }).click();
      await settle(admin.page);
      await admin.page.getByRole('button', { name: /^(הפק קבלה|קבלה .+|צפייה בקבלה)$/ }).first().click();
      const receipt = await download(admin.page, () => admin.page.getByRole('link', { name: 'הורדת קובץ' }).click());
      assert.equal(receipt.bytes.subarray(0, 5).toString(), '%PDF-', 'receipt PDF');
      await admin.page.getByRole('button', { name: 'סגור' }).last().click();
      assertClean(admin, 'receipt', m);
    }));

    it('issue a no-debt certificate for an owner paid one month ahead (PDF download, QA #5 / #7)',
      async () => {
        try {
          await withShot(admin.page, 'no-debt-certificate', async () => {
            await openOwnerCard(admin.page, 'משפחת דהן');
            await admin.page.getByRole('button', { name: 'אישור / מצב חובות' }).first().click();
            // fix/feedback-1 #2: one button; the server picks the document (no debt: certificate).
            const dialog = admin.page.locator('[role="dialog"]').last();
            assert.equal(await dialog.getByRole('button', { name: /הפקת/ }).count(), 1, 'a single issue button');
            await dialog.getByRole('button', { name: 'הפקת אישור מצב חוב (PDF + QR)' }).click();
            // The PDF preview opens on top of this window: look for the message on the whole page.
            await admin.page.getByText(/אין חוב פתוח בדירה\. הופק אישור היעדר חובות מס׳ CERT-/).waitFor({ timeout: 15_000 });
            const refused = admin.page.getByText(/קיים חוב פתוח/);
            const issued = admin.page.getByRole('button', { name: /צפייה \/ הורדה/ }).first();
            await refused.or(issued).first().waitFor({ timeout: 15_000 });
            assert.equal(await refused.count(), 0, `certificate refused: ${await refused.first().innerText().catch(() => '')}`);
            // The new certificate opens in the preview by itself; otherwise open it from the list.
            const link = admin.page.getByRole('link', { name: 'הורדת קובץ' });
            await link.waitFor({ timeout: 5_000 }).catch(() => {});
            if (!(await link.isVisible())) await issued.click();
            const cert = await download(admin.page, () => admin.page.getByRole('link', { name: 'הורדת קובץ' }).click());
            assert.equal(cert.bytes.subarray(0, 5).toString(), '%PDF-', 'certificate PDF');
          });
        } finally {
          // A dialog left open would block the next tests (the screenshot above is taken first).
          await admin.page.reload({ waitUntil: 'domcontentloaded' });
          await settle(admin.page);
        }
      });

    it('admin single document button: an owner with debt gets a debt statement, errors in plain Hebrew (feedback #2)',
      async () => {
        const m = mark(admin);
        try {
          await openOwnerCard(admin.page, 'משפחת אשכנזי (בחוב פיגורים)');
          await admin.page.getByRole('button', { name: 'אישור / מצב חובות' }).first().click();
          const dialog = admin.page.locator('[role="dialog"]').last();
          await dialog.getByRole('button', { name: 'הפקת אישור מצב חוב (PDF + QR)' }).click();
          await admin.page.getByText(/בדירה קיים חוב פתוח בסך .+ הופק מסמך מצב חובות מס׳ DEBT-\d{4}-\d{5}/).waitFor({ timeout: 15_000 });
          const text = await bodyText(admin.page);
          assert.doesNotMatch(text, /שגיאת שרת|\/api\//, 'no status code or API path on screen');
          assertClean(admin, 'admin debt statement', m);
        } finally {
          await admin.page.reload({ waitUntil: 'domcontentloaded' });
          await settle(admin.page);
        }
      });

    it('calendar: the month movements panel lists every payment and expense of the month, with dates (feedback #1)', async () => {
      const m = mark(admin);
      await openAdminTab(admin.page, 'לוח שנה ותשלומים');
      const year = new Date().getFullYear();
      const shownYear = admin.page.getByTestId('calendar-year');
      for (let i = 0; i < 10 && Number(await shownYear.innerText()) < year; i++) {
        await admin.page.locator('button[title="שנה הבאה"]').click();
        await settle(admin.page, 300);
      }
      for (let i = 0; i < 3 && Number(await shownYear.innerText()) > year; i++) {
        await admin.page.locator('button[title="שנה קודמת"]').click();
        await settle(admin.page, 300);
      }
      const current = israelMonthOf(new Date());
      const month = addMonths(current, -1).startsWith(String(year)) ? addMonths(current, -1) : current;
      await admin.page.locator(`th[data-month-header="${month}"]`).click();
      await admin.page.getByTestId('month-movements-button').click();
      const panel = admin.page.getByTestId('month-movements-panel');
      await panel.waitFor();
      await panel.locator('[data-movement-date]').first().waitFor({ timeout: 15_000 });
      const dates = await panel.locator('[data-movement-date]').evaluateAll((els) => els.map((e) => e.getAttribute('data-movement-date') || ''));
      assert.ok(dates.every((d) => d.startsWith(`${month}-`)), `every movement is dated in ${month}`);
      assert.ok(new Set(dates).size >= 2, `movements on several days, not only the first: ${[...new Set(dates)].join(', ')}`);
      assert.ok(dates.some((d) => !d.endsWith('-01')), 'not only the first day of the month');
      assert.ok((await panel.locator('[data-movement-kind="PAYMENT"]').count()) >= 5, 'payments listed');
      assert.deepEqual([...dates].sort(), dates, 'sorted by date');
      await panel.getByTestId('month-movements-totals').waitFor();
      await panel.getByRole('button', { name: 'סגירת פאנל' }).click();
      assertClean(admin, 'month movements', m);
    });

    it('calendar: the first month column is fully visible next to the sticky name columns (feedback #4)', async () => {
      for (const size of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }]) {
        await admin.page.setViewportSize(size);
        await openAdminTab(admin.page, 'לוח שנה ותשלומים');
        await settle(admin.page, 500);
        // From the start of the table (an earlier test may have scrolled it sideways; scrolled
        // months do pass under the sticky columns, which is how sticky columns work).
        await admin.page.getByTestId('sticky-apartment-header').evaluate((th) => {
          for (let el: HTMLElement | null = th.parentElement; el; el = el.parentElement) {
            if (el.scrollWidth > el.clientWidth && getComputedStyle(el).overflowX !== 'visible') el.scrollLeft = 0;
          }
          window.scrollTo(0, 0);
        });
        await settle(admin.page, 200);
        const apt = await admin.page.getByTestId('sticky-apartment-header').boundingBox();
        const owner = await admin.page.getByTestId('sticky-owner-header').boundingBox();
        const first = await admin.page.locator('th[data-month-header$="-01"]').first().boundingBox();
        assert.ok(apt && owner && first, 'headers rendered');
        // RTL: apartment column at the right edge, owner column to its left, months to the left of both.
        assert.ok(Math.abs(owner!.x + owner!.width - apt!.x) <= 1, `owner column starts where the apartment column ends (${JSON.stringify({ apt, owner })})`);
        assert.ok(first!.x + first!.width <= owner!.x + 1, `first month not under the sticky columns (${JSON.stringify({ owner, first })})`);
        const cellOfFirst = await admin.page.locator('tr[data-apartment-row="apt-1"] td[data-month-cell$="-01"]').first().boundingBox();
        assert.ok(cellOfFirst && cellOfFirst.x + cellOfFirst.width <= owner!.x + 1, 'first month cell fully visible');
      }
      await admin.page.setViewportSize({ width: 1440, height: 900 });
    });

    it('enable online payment with the test provider', async () => {
      await openAdminTab(admin.page, 'תשלום מקוון');
      const enable = admin.page.getByLabel('הפעלת תשלום מקוון');
      if (!(await enable.isChecked())) await enable.check();
      await admin.page.locator('label', { hasText: 'ספק סליקה' }).locator('select').selectOption({ value: 'mock' });
      await admin.page.locator('label', { hasText: 'עמלת סליקה (אחוז)' }).locator('input').fill('1.5');
      await admin.page.getByRole('button', { name: 'שמירת הגדרות' }).click();
      await admin.page.getByText('ההגדרות נשמרו.').waitFor();
    });

    it('a page refresh on every main admin screen: no blank screen, no console errors', async () => {
      for (const tab of ADMIN_TABS) {
        await openAdminTab(admin.page, tab);
        const m = mark(admin);
        await admin.page.reload({ waitUntil: 'domcontentloaded' });
        await settle(admin.page, 800);
        await assertNotBlank(admin.page, `refresh on ${tab}`);
        assertClean(admin, `refresh on ${tab}`, m);
      }
    });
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

    it('sees only their own data', async () => {
      const text = await bodyText(owner.page);
      assert.match(text, /דירה א׳-5/);
      for (const other of ['גולדשטיין', 'אשכנזי', 'פרידמן', 'א׳-2', 'ב׳-4']) {
        assert.ok(!text.includes(other), `owner home shows another owner's data: ${other}`);
      }
      await owner.page.locator('nav button', { hasText: 'תשלומים' }).first().click();
      await settle(owner.page);
      const payments = await bodyText(owner.page);
      assert.ok(payments.includes('אסמכתא-5-'), 'own payments listed');
      assert.ok(!/אסמכתא-(?!5-)\d+-/.test(payments), 'no other apartment payment references');
      assertClean(owner, 'owner own data');
      // The API refuses another owner's account (the portal never asks for it, but a forged request must fail;
      // the browser logs that expected 403 as a console error, so it is checked after the clean check).
      const status = await owner.page.evaluate(async () => {
        const r = await fetch('/api/owner/portal-data?ownerAccountId=owner-apt-2');
        return r.status;
      });
      assert.ok([401, 403].includes(status), `forged request for another account: ${status}`);
    });

    it('card payment through the mock provider: success, failure, refresh and back without a duplicate', () => withShot(owner.page, 'card-payment', async () => {
      const { adminDb } = await import('../server/lib/firebase');
      const ownerId = (await adminDb.collection('apartments').doc('apt-5').get()).data()!.currentOwnerAccountId as string;
      const before = (await cardPaymentsOf(ownerId)).length;
      const m = mark(owner); // the previous test's forged request logged an expected 403

      await owner.page.goto(BASE_URL);
      await settle(owner.page);
      const pay = owner.page.getByRole('button', { name: 'תשלום מקוון' }).first();
      await pay.waitFor();
      assert.equal(await pay.isEnabled(), true, 'Pay button enabled once online payment is on');
      await pay.click();
      await owner.page.getByRole('button', { name: /המשך לתשלום/ }).click();
      await owner.page.waitForURL(/\/api\/payments\/mock\/checkout\/pi_/);
      const checkoutUrl = owner.page.url();
      await owner.page.getByRole('button', { name: /אישור תשלום/ }).click();
      await owner.page.waitForURL(/\?cardPayment=pi_/);
      // Checked in the database; the result page is checked in the next test.
      const deadline = Date.now() + 30_000;
      while ((await cardPaymentsOf(ownerId)).length === before && Date.now() < deadline) await owner.page.waitForTimeout(500);
      assert.equal((await cardPaymentsOf(ownerId)).length, before + 1, 'one card payment recorded');

      // Refresh, back, and a replayed confirmation never create a second payment.
      await owner.page.goto(BASE_URL);
      await settle(owner.page);
      await owner.page.reload({ waitUntil: 'domcontentloaded' });
      await settle(owner.page);
      await assertNotBlank(owner.page, 'refresh after payment');
      await owner.page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
      await settle(owner.page);
      await owner.page.goto(checkoutUrl);
      assert.match(await bodyText(owner.page), /תשלום זה כבר טופל/);
      const replay = await owner.page.request.post(`${checkoutUrl}/complete?outcome=SUCCEEDED`, { maxRedirects: 0 });
      assert.ok([200, 303].includes(replay.status()));
      assert.equal((await cardPaymentsOf(ownerId)).length, before + 1, 'no duplicate after refresh / back / replay');

      // Failure: nothing recorded.
      await owner.page.goto(BASE_URL);
      await settle(owner.page);
      await owner.page.getByRole('button', { name: 'תשלום מקוון' }).first().click();
      await owner.page.getByRole('button', { name: /המשך לתשלום/ }).click();
      await owner.page.waitForURL(/\/api\/payments\/mock\/checkout\/pi_/);
      await owner.page.getByRole('button', { name: /דחיית תשלום/ }).click();
      await owner.page.getByText('התשלום לא בוצע').waitFor({ timeout: 60_000 });
      assert.equal((await cardPaymentsOf(ownerId)).length, before + 1, 'failed payment recorded nothing');
      assertClean(owner, 'card payment', m);
    }));

    it('after a successful card payment the result page shows "התשלום התקבל" once, without a reload loop (QA #1)',
      () => withShot(owner.page, 'card-result-page', async () => {
        const m = mark(owner);
        await owner.page.goto(BASE_URL);
        await settle(owner.page);
        await owner.page.getByRole('button', { name: 'תשלום מקוון' }).first().click();
        await owner.page.getByRole('button', { name: /המשך לתשלום/ }).click();
        await owner.page.waitForURL(/\/api\/payments\/mock\/checkout\/pi_/);
        let portalLoads = 0;
        const count = (resp: any) => { if (resp.url().includes('/api/owner/portal-data')) portalLoads++; };
        owner.page.on('response', count);
        try {
          await owner.page.getByRole('button', { name: /אישור תשלום/ }).click();
          await owner.page.getByText('התשלום התקבל').waitFor({ timeout: 15_000 });
          const loadsAtSuccess = portalLoads;
          await owner.page.waitForTimeout(4000); // a reload loop would keep fetching and remounting
          assert.equal(await owner.page.getByText('התשלום התקבל').count(), 1, 'success shown once and still shown');
          assert.ok(portalLoads - loadsAtSuccess <= 1, `portal data reloaded ${portalLoads - loadsAtSuccess} times after success`);
          assert.ok(portalLoads <= 3, `portal data loaded ${portalLoads} times in all`);
        } finally {
          owner.page.off('response', count);
        }
        assertClean(owner, 'card result page', m);
      }));

    it('payments report on the transparency screen pages 50 rows at a time (QA #10)', async () => {
      // The demo history starts in January 2026 (about 13 payments per apartment): for this test
      // only, add 60 zero-amount payment rows on the emulator (no effect on any balance), then remove them.
      const { adminDb } = await import('../server/lib/firebase');
      const ownerId = (await adminDb.collection('apartments').doc('apt-5').get()).data()!.currentOwnerAccountId as string;
      const extraIds = Array.from({ length: 60 }, (_, i) => `e2e_paging_${i}`);
      const batch = adminDb.batch();
      for (const id of extraIds) {
        batch.set(adminDb.collection('ledger').doc(id), {
          id, type: 'PAYMENT', paymentStatus: 'CONFIRMED', ownerAccountId: ownerId, apartmentId: 'apt-5',
          effectiveMonth: `${HISTORY_START_YEAR}-01`, date: `${HISTORY_START_YEAR}-01-02`, amountAgorot: 0,
          paymentMethod: 'BANK_TRANSFER', description: 'בדיקת עימוד', createdAt: new Date().toISOString(), createdByAdmin: 'e2e'
        });
      }
      await batch.commit();
      try {
        await owner.page.goto(BASE_URL);
        await settle(owner.page);
        await owner.page.locator('nav button', { hasText: 'שקיפות' }).first().click();
        await settle(owner.page);
        const shown = owner.page.getByTestId('owner-payments-shown');
        await shown.waitFor();
        const total = Number(/מתוך (\d+)/.exec(await shown.innerText())![1]);
        assert.ok(total > 50, `apartment 5 has more than 50 payment rows (${total})`);
        assert.match(await shown.innerText(), /מוצגים 50 מתוך/);
        await owner.page.getByRole('button', { name: /טען עוד/ }).click(); // the next 50 come from the server
        await shown.filter({ hasText: new RegExp(`מוצגים ${Math.min(100, total)} מתוך ${total}`) }).waitFor({ timeout: 15_000 });
      } finally {
        const cleanup = adminDb.batch();
        for (const id of extraIds) cleanup.delete(adminDb.collection('ledger').doc(id));
        await cleanup.commit();
      }
    });

    it('payments screen shows "איך משלמים" with the bank details and a copy button (feedback #3)', async () => {
      await owner.page.locator('nav button', { hasText: 'תשלומים' }).first().click();
      await settle(owner.page);
      const box = owner.page.getByTestId('owner-how-to-pay');
      await box.waitFor();
      const text = await box.innerText();
      assert.match(text, /איך משלמים/);
      assert.match(text, /מזרחי-טפחות/);
      assert.equal((await owner.page.getByTestId('owner-bank-account').innerText()).trim(), '456789');
      await owner.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE_URL });
      await owner.page.getByTestId('copy-bank-account').click();
      await box.getByText('הועתק').waitFor();
      assert.equal(await owner.page.evaluate(() => navigator.clipboard.readText()), '456789');
    });

    it('a page refresh on every owner screen: no blank screen, no console errors', async () => {
      await owner.page.goto(BASE_URL);
      await settle(owner.page);
      const labels = (await owner.page.locator('nav button').allInnerTexts()).map((t) => t.replace(/\d+/g, '').trim()).filter(Boolean);
      assert.ok(labels.length >= 5, `owner navigation: ${labels.join(', ')}`);
      for (const label of [...new Set(labels)]) {
        await owner.page.locator('nav button', { hasText: label }).first().click();
        await settle(owner.page);
        const m = mark(owner);
        await owner.page.reload({ waitUntil: 'domcontentloaded' });
        await settle(owner.page, 800);
        await assertNotBlank(owner.page, `owner refresh on ${label}`);
        assertClean(owner, `owner refresh on ${label}`, m);
      }
    });

    it('owner logout button is visible on a phone and signs out (QA #9)', async () => {
      const phone = await newWatchedPage({ viewport: { width: 390, height: 844 } });
      try {
        await signIn(phone.page, OWNER_EMAIL);
        const logout = phone.page.getByTestId('owner-logout');
        await logout.waitFor();
        assert.equal(await logout.isVisible(), true, 'logout visible on a 390px screen');
        const box = (await logout.boundingBox())!;
        assert.ok(box.x >= 0 && box.x + box.width <= 390, 'logout inside the screen width');
        await logout.click();
        await phone.page.locator('input[type="email"]').waitFor({ timeout: 30_000 });
      } finally {
        await phone.context.close();
      }
    });
  });

  describe('Firestore reads (QA #11, measured on the emulator)', () => {
    it('one admin dashboard load and one owner portal load', async () => {
      const a = await newWatchedPage();
      const o = await newWatchedPage();
      try {
        await signIn(a.page, ADMIN_EMAIL);
        const adminLoad = await measureReads(a.page, async () => {
          await a.page.reload({ waitUntil: 'domcontentloaded' });
          await a.page.getByText('חוב פתוח (בפיגור)').first().waitFor();
          await settle(a.page, 2000);
        });
        await signIn(o.page, OWNER_EMAIL);
        const ownerLoad = await measureReads(o.page, async () => {
          await o.page.reload({ waitUntil: 'domcontentloaded' });
          await o.page.getByText(/א׳-5/).first().waitFor();
          await settle(o.page, 2000);
        });
        const out = { adminDashboard: adminLoad, ownerPortal: ownerLoad };
        console.log(`READ MEASUREMENT ${JSON.stringify(out)}`);
        fs.mkdirSync('e2e/.output', { recursive: true });
        fs.writeFileSync('e2e/.output/read-measurement.json', JSON.stringify(out, null, 2));
        assert.ok(adminLoad.serverReads > 0 && ownerLoad.serverReads > 0, 'reads were measured');
      } finally {
        await a.context.close();
        await o.context.close();
      }
    });
  });
});
