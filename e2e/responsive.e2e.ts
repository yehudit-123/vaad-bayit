/**
 * Browser test: responsive layout (fix/responsive). At 390px (a common phone) no main admin or
 * owner screen and no dialog makes the page scroll sideways, and every dialog fits the window.
 * Also: the phone calendar shows one month with a month switcher, entrance headings stay visible
 * on phones, and the owner home uses two columns on a wide screen while the phone keeps one.
 * On the emulators with the demo data (npm run test:e2e).
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_EMAIL,
  closeBrowser,
  newWatchedPage,
  settle,
  signIn,
  startServer,
  stopServer,
  withShot,
  type Watched
} from './helpers';
import {
  ADMIN_SCREENS,
  DIALOGS,
  OWNER_EMAIL,
  OWNER_SCREENS,
  closeDialog,
  dialogFit,
  hasOverflow,
  openAdminScreen,
  openOwnerScreen,
  pageOverflow,
  viewportFor
} from './responsive';

const PHONE = viewportFor(390);

describe('Responsive layout: no sideways page scrolling at 390px (browser, emulators)', () => {
  let admin: Watched;
  let owner: Watched;

  before(async () => {
    await startServer();
    admin = await newWatchedPage({ viewport: PHONE });
    await signIn(admin.page, ADMIN_EMAIL);
    owner = await newWatchedPage({ viewport: PHONE });
    await signIn(owner.page, OWNER_EMAIL);
    admin.page.setDefaultTimeout(20_000);
    owner.page.setDefaultTimeout(20_000);
  });

  after(async () => {
    await closeBrowser();
    await stopServer();
  });

  it('every admin screen fits 390px', () =>
    withShot(admin.page, 'responsive-admin', async () => {
      const failures: string[] = [];
      for (const screen of ADMIN_SCREENS) {
        await openAdminScreen(admin.page, screen);
        const r = await pageOverflow(admin.page);
        if (hasOverflow(r)) failures.push(`${screen}: page ${r.scrollWidth}px wide; ${r.offenders.join(' | ')}`);
      }
      assert.deepEqual(failures, []);
    }));

  it('every admin dialog fits 390px and scrolls inside', () =>
    withShot(admin.page, 'responsive-admin-dialogs', async () => {
      const failures: string[] = [];
      for (const d of DIALOGS.filter((x) => x.who === 'admin')) {
        await d.open(admin.page);
        await settle(admin.page);
        const r = await pageOverflow(admin.page);
        const fit = await dialogFit(admin.page);
        if (hasOverflow(r)) failures.push(`${d.name}: page ${r.scrollWidth}px wide; ${r.offenders.join(' | ')}`);
        if (!fit.ok) failures.push(`${d.name}: ${fit.problems.join('; ')}`);
        await closeDialog(admin.page);
        await closeDialog(admin.page);
      }
      assert.deepEqual(failures, []);
    }));

  it('every owner screen and dialog fits 390px', () =>
    withShot(owner.page, 'responsive-owner', async () => {
      const failures: string[] = [];
      for (const screen of OWNER_SCREENS) {
        await openOwnerScreen(owner.page, screen);
        const r = await pageOverflow(owner.page);
        if (hasOverflow(r)) failures.push(`${screen}: page ${r.scrollWidth}px wide; ${r.offenders.join(' | ')}`);
      }
      for (const d of DIALOGS.filter((x) => x.who === 'owner')) {
        await d.open(owner.page);
        await settle(owner.page);
        const r = await pageOverflow(owner.page);
        const fit = await dialogFit(owner.page);
        if (hasOverflow(r)) failures.push(`${d.name}: page ${r.scrollWidth}px wide; ${r.offenders.join(' | ')}`);
        if (!fit.ok) failures.push(`${d.name}: ${fit.problems.join('; ')}`);
        await closeDialog(owner.page);
      }
      assert.deepEqual(failures, []);
    }));

  it('phone calendar: one month with a month switcher, entrance headings visible', () =>
    withShot(admin.page, 'responsive-calendar', async () => {
      const page = admin.page;
      await openAdminScreen(page, 'לוח שנה ותשלומים');
      const view = page.getByTestId('calendar-month-view');
      await view.waitFor();
      assert.equal(await page.getByTestId('payments-matrix-table').isVisible(), false, 'the year table is hidden on a phone');
      const before = await view.getAttribute('data-month');
      await view.getByRole('button', { name: 'החודש הבא' }).click();
      assert.notEqual(await view.getAttribute('data-month'), before, 'the switcher moves to another month');
      for (const e of ['א', 'ב', 'ג']) {
        assert.ok(await view.locator(`[data-entrance-divider="${e}"]`).isVisible(), `heading for entrance ${e}`);
      }
      const rows = await view.locator('[data-apartment-row]').count();
      assert.equal(rows, 21, 'one row per apartment');
    }));

  it('owners and apartments screens: entrance headings and colour stripes on a phone', () =>
    withShot(admin.page, 'responsive-entrances', async () => {
      const page = admin.page;
      for (const screen of ['בעלי דירות', 'מבנה ואכלוס']) {
        await openAdminScreen(page, screen);
        const headings = page.locator('[data-entrance-divider]:visible');
        assert.ok((await headings.count()) >= 3, `${screen}: three entrance headings`);
        const stripe = await page.locator('[class*="ent-stripe-"]:visible').first().evaluate((el) => getComputedStyle(el).borderRightWidth);
        assert.equal(stripe, '4px', `${screen}: the 4px entrance stripe`);
      }
    }));

  it('owner home: one column on a phone, two columns on a wide screen', () =>
    withShot(owner.page, 'responsive-owner-home', async () => {
      const page = owner.page;
      await openOwnerScreen(page, 'בית');
      const hero = page.getByTestId('owner-balance-hero');
      const side = page.getByTestId('owner-home-side');
      let h = (await hero.boundingBox())!;
      assert.ok(h.width > 300, 'phone: the balance card spans the screen');
      assert.equal(await page.getByTestId('owner-home-how-to-pay').isVisible(), false, 'phone: no extra cards on the home screen');

      await page.setViewportSize(viewportFor(1366));
      await settle(page);
      h = (await hero.boundingBox())!;
      const s = (await side.boundingBox())!;
      assert.ok(Math.abs(h.y - s.y) < 4, 'wide: the side column starts level with the balance card');
      assert.ok(s.x + s.width <= h.x + 1, 'wide: the side column is beside the balance card (to its left)');
      assert.ok(await page.getByTestId('owner-home-how-to-pay').isVisible(), 'wide: "איך משלמים" on the home screen');
      assert.ok(await page.getByTestId('owner-recent-payments').isVisible(), 'wide: recent payments on the home screen');
      const main = (await page.locator('main').boundingBox())!;
      assert.ok(main.width <= 1240, 'wide: a centred content area with a maximum width');
      const r = await pageOverflow(page);
      assert.ok(!hasOverflow(r), r.offenders.join(' | '));
      await page.setViewportSize(PHONE);
      await settle(page);
    }));
});
