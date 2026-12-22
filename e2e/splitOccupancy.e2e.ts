/**
 * Browser test: split-unit occupancy has one source (src/domain/occupancy.ts). On the emulators
 * with the demo data, the admin changes unit b of the apartment that was number 11 before the
 * renumbering (now ב׳-5) from the apartment window (מבנה ואכלוס), and the calendar, the owner card
 * and the owner portal then all show the same state.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import {
  ADMIN_EMAIL,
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
import { israelMonthOf } from '../src/domain/paymentWindow';

const APT = 'apt-11'; // ב׳-5, split; demo data: unit b empty since May 2026
const OWNER_EMAIL = 'moshe.levi.demo@example.com';
const month = israelMonthOf();

const unitStatus = (page: Page, scope: string, unitId: string) =>
  page.locator(`${scope} [data-unit-occupancy="${APT}"] [data-unit-row="${unitId}"] [data-unit-status]`).first().getAttribute('data-unit-status');

describe('Split-unit occupancy: one state everywhere (browser, emulators)', () => {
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

  it('before the change: the apartment window, the calendar and the owner card agree (unit b empty)', async () => {
    const page = admin.page;
    await withShot(page, 'split-occupancy-before', async () => {
      await openAdminTab(page, 'מבנה ואכלוס');
      await page.locator(`[data-apartment-card="${APT}"]`).click();
      await page.locator(`[role="dialog"] [data-unit-occupancy="${APT}"]`).waitFor();
      assert.equal(await unitStatus(page, '[role="dialog"]', 'unit-1'), 'OCCUPIED');
      assert.equal(await unitStatus(page, '[role="dialog"]', 'unit-2'), 'EMPTY');
      await page.getByRole('button', { name: 'סגור חלון' }).first().click();

      await openAdminTab(page, 'לוח שנה ותשלומים');
      const cellB = page.locator(`tr[data-apartment-row="${APT}"] td[data-month-cell="${month}"] [data-unit-label="b"]`);
      await cellB.waitFor();
      assert.equal(await cellB.getAttribute('data-unit-striped'), 'true', 'calendar: unit b striped (empty)');

      await page.locator(`tr[data-apartment-row="${APT}"] td button[title]`).first().click();
      await page.locator(`[data-unit-occupancy="${APT}"]`).waitFor();
      assert.equal(await unitStatus(page, 'body', 'unit-2'), 'EMPTY', 'owner card: unit b empty');
    });
  });

  it('the admin changes unit b to occupied from this month in the apartment window; the confirmation shows the charge', async () => {
    const page = admin.page;
    await withShot(page, 'split-occupancy-change', async () => {
      await openAdminTab(page, 'מבנה ואכלוס');
      await page.locator(`[data-apartment-card="${APT}"]`).click();
      await page.locator(`[role="dialog"] [data-unit-change="unit-2"]`).click();
      const dialog = page.locator('[data-occupancy-dialog="unit-2"]');
      await dialog.waitFor();
      assert.equal(await dialog.locator('input[type="radio"][value="OCCUPIED"]').isChecked(), true, 'default: the opposite state');
      assert.equal(await dialog.locator('[data-occupancy-month]').inputValue(), month);
      const preview = (await dialog.locator('[data-occupancy-preview]').innerText()).replace(/\s+/g, ' ');
      assert.match(preview, /x1 \(₪140\.00\) ← x2 \(₪280\.00\)/, preview);
      assert.equal(await page.locator('[data-occupancy-past-warning]').count(), 0, 'no past-month warning for this month');

      // A past month shows the warning (not submitted).
      const [y, m] = month.split('-').map(Number);
      const past = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, '0')}`;
      await dialog.locator('[data-occupancy-month]').fill(past);
      await page.locator('[data-occupancy-past-warning]').waitFor();
      await dialog.locator('[data-occupancy-month]').fill(month);

      await dialog.getByRole('button', { name: 'אישור השינוי' }).click();
      await dialog.waitFor({ state: 'detached', timeout: 60_000 });
      await page.waitForFunction(
        (sel) => document.querySelector(sel)?.getAttribute('data-unit-status') === 'OCCUPIED',
        `[role="dialog"] [data-unit-occupancy="${APT}"] [data-unit-row="unit-2"] [data-unit-status]`,
        { timeout: 60_000 }
      );
      assert.equal(await unitStatus(page, '[role="dialog"]', 'unit-2'), 'OCCUPIED');
      await page.getByRole('button', { name: 'סגור חלון' }).first().click();
      await settle(page);
    });
  });

  it('after the change: the calendar and the owner card show the same state (unit b occupied, x2)', async () => {
    const page = admin.page;
    await withShot(page, 'split-occupancy-after', async () => {
      await openAdminTab(page, 'לוח שנה ותשלומים');
      const cellB = page.locator(`tr[data-apartment-row="${APT}"] td[data-month-cell="${month}"] [data-unit-label="b"]`);
      await cellB.waitFor();
      assert.equal(await cellB.getAttribute('data-unit-striped'), 'false', 'calendar: unit b occupied');
      assert.match((await cellB.innerText()).replace(/\s+/g, ''), /₪140/);

      await page.locator(`tr[data-apartment-row="${APT}"] td button[title]`).first().click();
      await page.locator(`[data-unit-occupancy="${APT}"]`).waitFor();
      assert.equal(await unitStatus(page, 'body', 'unit-2'), 'OCCUPIED', 'owner card: unit b occupied');
      assert.equal(await page.locator(`[data-unit-occupancy="${APT}"] [data-unit-multiplier]`).getAttribute('data-unit-multiplier'), '2');
    });
    assert.deepEqual(admin.pageErrors, [], 'no page errors');
  });

  it('the owner portal shows the same state', async () => {
    const w = await newWatchedPage();
    await withShot(w.page, 'split-occupancy-owner', async () => {
      await signIn(w.page, OWNER_EMAIL);
      const units = w.page.locator(`[data-owner-units="${APT}"] [data-unit-status]`);
      await units.first().waitFor({ timeout: 60_000 });
      assert.deepEqual(await units.evaluateAll((els) => els.map((e) => e.getAttribute('data-unit-status'))), ['OCCUPIED', 'OCCUPIED']);
    });
    assert.deepEqual(w.pageErrors, [], 'no page errors in the owner portal');
  });
});
