/**
 * Browser test: notification channels (SPEC A9). On the emulators with the demo data:
 * - the admin sets an owner's phone type in the owner card (a landline cannot be a smartphone);
 * - the owner changes the phone type in the profile and it is kept;
 * - the communications screen lists owners missing an email and previews every channel's text.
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

const LEVI_APT = 'apt-11'; // owner-levi-kosher: 052-0000001, kosher phone in the demo data
const AVRAHAM_APT = 'apt-14'; // owner-avraham: landline 03-0000001
const LEVI_EMAIL = 'moshe.levi.demo@example.com';

async function openOwnerCard(page: Page, aptId: string) {
  await openAdminTab(page, 'לוח שנה ותשלומים');
  await page.locator(`tr[data-apartment-row="${aptId}"] td button[title]`).first().click();
  await page.locator('[data-testid="owner-phone-type-tile"]').waitFor({ timeout: 60_000 });
}

describe('Notification channels: phone type in the owner card and the profile (browser, emulators)', () => {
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

  it('owner card: shows the phone type and the admin changes it to smartphone (WhatsApp)', async () => {
    const page = admin.page;
    await withShot(page, 'channels-owner-card', async () => {
      await openOwnerCard(page, LEVI_APT);
      const tile = page.locator('[data-testid="owner-phone-type-tile"]');
      assert.match(await tile.innerText(), /טלפון כשר או קווי – הודעה קולית/);
      assert.equal(await page.locator('[data-testid="owner-phone-type-select"]').inputValue(), 'kosher_or_landline');

      await page.locator('[data-testid="owner-phone-type-select"]').selectOption('smartphone');
      await page.locator('[data-testid="owner-phone-type-save"]').click();
      await tile.getByText('סוג הטלפון נשמר').waitFor({ timeout: 30_000 });
      assert.match(await tile.innerText(), /סמארטפון – וואטסאפ/);
      assert.equal(await page.locator('[data-testid="owner-phone-type-save"]').count(), 0);
    });
  });

  it('owner card: a landline cannot be set as a smartphone (plain Hebrew error)', async () => {
    const page = admin.page;
    await withShot(page, 'channels-owner-card-landline', async () => {
      await page.goto(page.url());
      await settle(page);
      await openOwnerCard(page, AVRAHAM_APT);
      const tile = page.locator('[data-testid="owner-phone-type-tile"]');
      assert.equal(await page.locator('[data-testid="owner-phone-type-select"]').inputValue(), 'kosher_or_landline');
      await page.locator('[data-testid="owner-phone-type-select"]').selectOption('smartphone');
      await page.locator('[data-testid="owner-phone-type-save"]').click();
      const status = tile.locator('[role="status"]');
      await status.waitFor({ timeout: 30_000 });
      const text = await status.innerText();
      assert.match(text, /קווי/, text);
      assert.doesNotMatch(text, /\b[45]\d\d\b|api\//i, 'no HTTP status or API path in the message');
      assert.match(await tile.innerText(), /טלפון כשר או קווי – הודעה קולית/, 'the stored type is unchanged');
    });
  });

  it('ownership-change wizard: the phone type is pre-filled from the number, editable, and a landline cannot be a smartphone', async () => {
    const page = admin.page;
    await withShot(page, 'channels-ownership-wizard', async () => {
      // Another tab first: it closes the owner card left open by the previous step
      await openAdminTab(page, 'שליחת הודעות');
      await openAdminTab(page, 'בעלי דירות');
      await page.getByRole('button', { name: 'העברת בעלות' }).first().click();
      await page.getByRole('button', { name: 'התחל העברת בעלות' }).click();
      await page.getByRole('button', { name: 'המשך להסדרת כספים' }).click();
      await page.getByRole('button', { name: 'המשך לפרטי הבעלים החדש' }).click();

      const phone = page.locator('[data-testid="ownership-new-owner-phone"]');
      const type = page.locator('[data-testid="ownership-new-owner-phone-type"]');
      await type.waitFor({ timeout: 30_000 });
      await page.getByPlaceholder('לדוגמה: ישראל ישראלי').fill('בדיקת טלפון');
      await page.getByPlaceholder('israel@example.com').fill('phone-test@example.com');

      await phone.fill('03-0000003');
      assert.equal(await type.inputValue(), 'kosher_or_landline', 'a landline suggests a voice message');
      await phone.fill('050-0000001');
      assert.equal(await type.inputValue(), 'smartphone', 'a mobile suggests WhatsApp');

      // The admin's own choice is kept when the number changes
      await type.selectOption('kosher_or_landline');
      await phone.fill('052-0000002');
      assert.equal(await type.inputValue(), 'kosher_or_landline');

      await phone.fill('03-0000003');
      await type.selectOption('smartphone');
      await page.getByRole('button', { name: 'המשך לתאריך וסיבה' }).click();
      await page.getByText(/הוא מספר קווי/).waitFor({ timeout: 10_000 });

      await type.selectOption('kosher_or_landline');
      await page.getByRole('button', { name: 'המשך לתאריך וסיבה' }).click();
      await page.getByRole('button', { name: 'המשך לסיכום ואישור' }).click();
      const summary = await page.locator('[data-testid="ownership-summary-phone"]').innerText();
      assert.match(summary, /03-0000003/);
      assert.match(summary, /טלפון כשר או קווי – הודעה קולית/);
      // Not executed: the demo data stays as it is for the other browser tests.
      await page.keyboard.press('Escape');
    });
  });

  it('communications screen: owners missing an email are listed; the preview shows email, WhatsApp and voice texts', async () => {
    const page = admin.page;
    await withShot(page, 'channels-communications', async () => {
      await openAdminTab(page, 'שליחת הודעות');
      const gaps = page.locator('[data-testid="contact-gaps-panel"]');
      await gaps.waitFor({ timeout: 60_000 });
      const gapsText = await gaps.innerText();
      assert.match(gapsText, /משפחת אוחיון/);
      assert.match(gapsText, /משפחת סולומון/);
      assert.match(gapsText, /חסרה כתובת מייל/);

      await page.getByPlaceholder('לדוגמה: הודעה חשובה מוועד הבית').fill('עדכון תעריף');
      await page.getByPlaceholder('שלום {name}, ...').fill('התעריף יעודכן ל-₪150.00 החל מ-2027-01.');
      const preview = page.locator('[data-testid="channel-preview"]');
      await preview.waitFor();
      assert.match(await preview.locator('[data-testid="preview-email"]').innerText(), /נושא: עדכון תעריף/);
      assert.match(await preview.locator('[data-testid="preview-whatsapp"]').innerText(), /vaad_manual_notice/);
      const voice = await preview.locator('[data-testid="preview-voice"]').innerText();
      assert.match(voice, /150 שקלים/);
      assert.match(voice, /ינואר 2027/);
      assert.match(voice, /אחזור על ההודעה/);
    });
    assert.deepEqual(admin.pageErrors, [], 'no page errors (admin)');
    assert.deepEqual(admin.serverErrors, [], 'no server errors (admin)');
  });

  it('owner profile: the owner sees the phone type set by the admin, changes it and it is kept', async () => {
    const w = await newWatchedPage();
    await withShot(w.page, 'channels-owner-profile', async () => {
      await signIn(w.page, LEVI_EMAIL);
      await w.page.getByRole('button', { name: 'פרופיל' }).first().click();
      const select = w.page.locator('[data-testid="owner-profile-phone-type"]');
      await select.waitFor({ timeout: 60_000 });
      assert.equal(await select.inputValue(), 'smartphone', 'set by the admin in the previous step');
      assert.match(await w.page.locator('body').innerText(), /במייל, ובנוסף\s*בוואטסאפ/);

      await select.selectOption('kosher_or_landline');
      await w.page.getByRole('button', { name: 'שמירת פרטים' }).click();
      await w.page.getByText('הפרטים האישיים עודכנו בהצלחה').waitFor({ timeout: 30_000 });

      await w.page.reload({ waitUntil: 'domcontentloaded' });
      await settle(w.page);
      await w.page.getByRole('button', { name: 'פרופיל' }).first().click();
      await select.waitFor({ timeout: 60_000 });
      assert.equal(await select.inputValue(), 'kosher_or_landline', 'kept after reload');
      assert.match(await w.page.locator('body').innerText(), /בהודעה קולית/);
    });
    assert.deepEqual(w.pageErrors, [], 'no page errors in the owner portal');
    assert.deepEqual(w.serverErrors, [], 'no server errors in the owner portal');
  });
});
