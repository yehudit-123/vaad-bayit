/**
 * Browser test: the admin's second factor, end to end, with no bypass (SPEC A8, Stage 11a).
 * - An admin who never enrolled sees the enrollment (QR code, manual key, one-time recovery codes),
 *   never a code prompt, and completes it with a real TOTP code.
 * - After that, the same admin sees only the code prompt; a recovery code works once.
 * - The pre-enrolled test admin signs in with a real code computed from its test-only secret.
 * - Repeated wrong codes lock the second factor with a clear Hebrew message.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import {
  ADMIN_EMAIL,
  ENROLL_ADMIN_EMAIL,
  closeBrowser,
  newWatchedPage,
  signIn,
  startServer,
  stopServer,
  withShot
} from './helpers';
import { totpCodeFor } from './adminTotp';

async function waitForAdminShell(page: Page): Promise<void> {
  await page.locator('[data-testid="totp-prompt"], [data-testid="totp-enrollment"]').first().waitFor({ state: 'detached', timeout: 30_000 });
  await page.locator('nav').getByRole('button', { name: 'לוח בקרה' }).first().waitFor({ timeout: 30_000 });
}

describe('Admin sign-in with TOTP (browser, emulators, no bypass)', () => {
  let manualKey = '';
  let recoveryCodes: string[] = [];

  before(async () => {
    await startServer();
  });

  after(async () => {
    await closeBrowser();
    await stopServer();
  });

  it('a never-enrolled admin sees the enrollment, never a code prompt, and completes it with a real code', async () => {
    const w = await newWatchedPage();
    await withShot(w.page, 'totp-enrollment', async () => {
      await signIn(w.page, ENROLL_ADMIN_EMAIL);
      await w.page.getByRole('button', { name: 'התחלת הגדרת אפליקציית האימות' }).waitFor({ timeout: 30_000 });
      assert.equal(await w.page.locator('[data-testid="totp-prompt"]').count(), 0, 'no code prompt before enrollment');

      await w.page.getByRole('button', { name: 'התחלת הגדרת אפליקציית האימות' }).click();
      const form = w.page.locator('[data-testid="totp-enrollment"]');
      await form.waitFor({ timeout: 30_000 });
      const qr = form.locator('img[alt="קוד QR להגדרת אפליקציית האימות"]');
      assert.match((await qr.getAttribute('src')) || '', /^data:image\/png;base64,/);

      recoveryCodes = (await form.locator('[data-testid="recovery-codes"] > div').allInnerTexts()).map((t) => t.trim());
      assert.equal(recoveryCodes.length, 8);
      for (const c of recoveryCodes) assert.match(c, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);

      await form.getByRole('button', { name: /הקלדה ידנית/ }).click();
      manualKey = (await form.locator('div[dir="ltr"].select-all').innerText()).trim();
      assert.match(manualKey, /^[A-Z2-7]{32}$/);

      // The recovery codes must be confirmed as saved.
      await form.locator('input[inputmode="numeric"]').fill(totpCodeFor(manualKey));
      await form.locator('button[type="submit"]').click();
      await w.page.getByText('חובה לאשר ששמרתם את קודי השחזור').waitFor();

      await form.locator('#confirmSavedCodes').check();
      await form.locator('input[inputmode="numeric"]').fill(totpCodeFor(manualKey));
      await form.locator('button[type="submit"]').click();
      await waitForAdminShell(w.page);
    });
    await w.context.close();
  });

  it('then only the code prompt: a wrong code is refused in Hebrew, a recovery code signs in once', async () => {
    assert.ok(recoveryCodes.length > 0, 'runs after the enrollment test');
    const w = await newWatchedPage();
    await withShot(w.page, 'totp-recovery', async () => {
      await signIn(w.page, ENROLL_ADMIN_EMAIL);
      const prompt = w.page.locator('[data-testid="totp-prompt"]');
      await prompt.waitFor({ timeout: 30_000 });
      assert.equal(await w.page.locator('[data-testid="totp-enrollment"], img[alt="קוד QR להגדרת אפליקציית האימות"]').count(), 0);
      assert.equal(await w.page.getByRole('button', { name: 'התחלת הגדרת אפליקציית האימות' }).count(), 0);

      const wrong = totpCodeFor(manualKey) === '000000' ? '111111' : '000000';
      await prompt.locator('input[inputmode="numeric"]').fill(wrong);
      await prompt.locator('button[type="submit"]').click();
      await w.page.getByText('קוד אימות שגוי או שפג תוקפו').waitFor();

      await prompt.getByRole('button', { name: /כניסה בקוד שחזור/ }).click();
      await prompt.locator('input').first().fill(recoveryCodes[0]);
      await prompt.locator('button[type="submit"]').click();
      await waitForAdminShell(w.page);
    });
    await w.context.close();

    const again = await newWatchedPage();
    await withShot(again.page, 'totp-recovery-reuse', async () => {
      await signIn(again.page, ENROLL_ADMIN_EMAIL);
      const prompt = again.page.locator('[data-testid="totp-prompt"]');
      await prompt.waitFor({ timeout: 30_000 });
      await prompt.getByRole('button', { name: /כניסה בקוד שחזור/ }).click();
      await prompt.locator('input').first().fill(recoveryCodes[0]);
      await prompt.locator('button[type="submit"]').click();
      await again.page.getByText('קוד אימות שגוי או שפג תוקפו').waitFor();
      assert.equal(await prompt.count(), 1, 'a used recovery code does not sign in again');
    });
    await again.context.close();
  });

  it('the pre-enrolled test admin signs in with a real code from its test-only secret; a reload keeps the session', async () => {
    const w = await newWatchedPage();
    await withShot(w.page, 'totp-test-admin', async () => {
      await signIn(w.page, ADMIN_EMAIL); // types a real code (e2e/adminTotp.ts)
      await waitForAdminShell(w.page);
      // The server session (8 h) survives a reload: no new code is asked for.
      await w.page.reload({ waitUntil: 'domcontentloaded' });
      await w.page.locator('nav').getByRole('button', { name: 'לוח בקרה' }).first().waitFor({ timeout: 30_000 });
      assert.equal(await w.page.locator('[data-testid="totp-prompt"]').count(), 0, 'no code prompt after a reload');
      assert.deepEqual(w.serverErrors, []);
    });
    await w.context.close();
  });

  it('repeated wrong codes lock the second factor with a clear Hebrew message', async () => {
    const w = await newWatchedPage();
    await withShot(w.page, 'totp-lockout', async () => {
      await signIn(w.page, ENROLL_ADMIN_EMAIL);
      const prompt = w.page.locator('[data-testid="totp-prompt"]');
      await prompt.waitFor({ timeout: 30_000 });
      const lockMessage = w.page.getByText('בוצעו יותר מדי ניסיונות שגויים');
      for (let i = 0; i < 6 && !(await lockMessage.count()); i++) {
        const wrong = totpCodeFor(manualKey) === '000000' ? '111111' : '000000';
        await prompt.locator('input[inputmode="numeric"]').fill(wrong);
        await prompt.locator('button[type="submit"]').click();
        await w.page.locator('[role="alert"]').waitFor();
        await w.page.waitForTimeout(300);
      }
      await lockMessage.waitFor({ timeout: 5_000 });
      // Even the right code is refused while locked.
      await prompt.locator('input[inputmode="numeric"]').fill(totpCodeFor(manualKey));
      await prompt.locator('button[type="submit"]').click();
      await w.page.waitForTimeout(800);
      assert.equal(await prompt.count(), 1);
    });
    await w.context.close();
  });
});
