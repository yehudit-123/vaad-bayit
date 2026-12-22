/**
 * Firestore reads per screen on the realistic-volume dataset (not a test). Emulators only.
 *
 *   npm run perf:reads                 (label "run"; PERF_LABEL=before|after names the output)
 *
 * 1. Generates the volume dataset (scripts/seed-volume.ts: about five years from 2022-01, the
 *    history start override is honoured on the emulators only) on fresh emulators.
 * 2. Starts the app server with the same override and signs in as the admin and as two owners.
 * 3. Opens every admin screen, its inner tabs, the owner card, the admin's owner preview and every
 *    owner screen, and records for each step: server reads (X-Firestore-Reads of every API call),
 *    direct browser reads (client read meter) and every ₪ amount shown on the screen.
 * 4. Opens every admin screen a second time in the same session (session caching).
 *
 * Output: e2e/.output/perf/reads-<label>.json. `npx tsx e2e/perfCompare.ts before after` prints the
 * table and checks that every amount on every screen is identical.
 */
process.env.VAAD_HISTORY_START_OVERRIDE = process.env.VAAD_HISTORY_START_OVERRIDE || '2022-01';

import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { ADMIN_EMAIL, bodyText, closeBrowser, measureReads, newWatchedPage, requireEmulators, settle, signIn, startServer, stopServer } from './helpers';
import { ADMIN_SCREENS, OWNER_SCREENS, openAdminScreen, openOwnerScreen } from './responsive';

export interface StepResult {
  who: string;
  step: string;
  serverReads: number;
  clientReads: number;
  total: number;
  byEndpoint: Record<string, number>;
  amounts: string[];
  error?: string;
}

const OWNERS = [
  { email: 'resident5@example.com', label: 'דייר (דירה אחת)' },
  { email: 'israel.cohen.demo@example.com', label: 'דייר (שתי דירות מפוצלות)' }
];

/** Every ₪ amount on the screen, in order (the numbers that must not change). */
async function amountsOnScreen(page: Page): Promise<string[]> {
  const text = await bodyText(page);
  return (text.match(/-?₪\s?-?[\d,]+(?:\.\d+)?|-?[\d,]+(?:\.\d+)?\s?₪/g) || []).map((s) => s.replace(/\s/g, ''));
}

/** An inner tab of the open screen by its exact label (never a side-menu item with a similar name). */
async function clickTab(page: Page, label: string) {
  await page.locator('button:visible:not(nav button)').getByText(label, { exact: true }).first().click({ timeout: 15_000 });
  await settle(page, 800);
}

async function main() {
  requireEmulators();
  const label = process.env.PERF_LABEL || 'run';
  const { seedVolume } = await import('../scripts/seed-volume');
  const counts = await seedVolume();
  await startServer();
  const results: StepResult[] = [];
  const step = async (page: Page, who: string, name: string, action: () => Promise<void>) => {
    let error: string | undefined;
    const m = await measureReads(page, async () => {
      try {
        await action();
        await settle(page, 1200);
      } catch (e: any) {
        error = String(e?.message || e).split('\n')[0];
      }
    });
    const amounts = error ? [] : await amountsOnScreen(page);
    const r: StepResult = { who, step: name, serverReads: m.serverReads, clientReads: m.clientReads, total: m.serverReads + m.clientReads, byEndpoint: m.byEndpoint, amounts, ...(error ? { error } : {}) };
    results.push(r);
    console.log(`${who.padEnd(6)} ${String(r.total).padStart(6)}  ${name}${error ? `  [ERROR ${error}]` : ''}`);
  };

  try {
    // --- Admin -------------------------------------------------------------------------------
    const admin = await newWatchedPage({ viewport: { width: 1366, height: 900 } });
    const a = admin.page;
    a.setDefaultTimeout(30_000);
    await step(a, 'admin', 'כניסה (לוח בקרה)', () => signIn(a, ADMIN_EMAIL));
    for (const screen of ADMIN_SCREENS.filter((s) => s !== 'לוח בקרה')) {
      await step(a, 'admin', screen, () => openAdminScreen(a, screen));
      if (screen === 'לוח שנה ותשלומים') {
        await step(a, 'admin', `${screen} › כרטיסי חודשים`, () => clickTab(a, 'כרטיסי חודשים'));
        await step(a, 'admin', `${screen} › טבלת תשלומים`, () => clickTab(a, 'טבלת תשלומים'));
        await step(a, 'admin', `${screen} › שנה קודמת`, async () => {
          await a.locator('button[title="שנה קודמת"]').click();
        });
      }
      if (screen === 'הוצאות ותקציב') {
        for (const t of ['הוצאות קבועות והתראות', 'תקציב שנתי']) await step(a, 'admin', `${screen} › ${t}`, () => clickTab(a, t));
      }
      if (screen === 'בעלי דירות') {
        await step(a, 'admin', `${screen} › כרטיס בעלים`, async () => {
          await a.locator('[data-owner-card]', { hasText: 'כהן' }).first().getByRole('button', { name: 'כרטיס בעלים' }).click();
        });
        for (const t of ['תשלומים וקבלות', 'הודעות', 'הרשאות כניסה', 'היסטוריה']) await step(a, 'admin', `${screen} › כרטיס בעלים › ${t}`, () => clickTab(a, t));
        await openAdminScreen(a, screen);
        await step(a, 'admin', `${screen} › העברת בעלות`, () => clickTab(a, 'העברת בעלות'));
      }
      if (screen === 'מבנה ואכלוס') {
        for (const t of ['דירות מפוצלות ותפוסה', 'רנטגן דירה מלא (X-Ray)']) await step(a, 'admin', `${screen} › ${t}`, () => clickTab(a, t));
      }
      if (screen === 'דוחות') {
        // The detail tabs belong to the default report (income and expenses).
        for (const t of ['הוצאות', 'תשלומים והחזרים']) await step(a, 'admin', `${screen} › פירוט ${t}`, () => clickTab(a, t));
        for (const t of ['הוצאות לפי סוג', 'רשימת חייבים', 'חיובים מיוחדים', 'תקציב מול ביצוע', 'התאמת בנק']) {
          await step(a, 'admin', `${screen} › ${t}`, async () => {
            await a.locator('label', { hasText: 'סוג דוח' }).locator('select').selectOption({ label: t });
          });
        }
        for (const t of ['דוח חודשי לדיירים', 'יתרת פתיחה בבנק']) await step(a, 'admin', `${screen} › ${t}`, () => clickTab(a, t));
      }
      if (screen === 'מסמכים וקבלות') {
        for (const t of ['אישורי היעדר חובות', 'מסמכי מצב חובות']) {
          await step(a, 'admin', `${screen} › ${t}`, async () => {
            await a.locator('button:visible:not(nav button)', { hasText: t }).first().click();
          });
        }
        await step(a, 'admin', `${screen} › תיקיות מסמכי בניין`, async () => {
          await a.getByRole('button', { name: /תיקיות מסמכי בניין/ }).first().click();
        });
      }
    }
    await step(a, 'admin', 'לוח בקרה (חזרה)', () => openAdminScreen(a, 'לוח בקרה'));
    await step(a, 'admin', 'תצוגת דייר (תצוגה מקדימה)', async () => {
      await a.getByRole('button', { name: /תצוגת דייר/ }).first().click();
    });
    await step(a, 'admin', 'תצוגת דייר › החלפת דייר', async () => {
      const select = a.locator('select').filter({ has: a.locator('option') }).first();
      const options = await select.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
      await select.selectOption(options[Math.min(3, options.length - 1)]);
    });
    await a.getByRole('button', { name: 'חזרה לניהול ועד' }).click();
    await settle(a);
    // Second visit of every screen in the same session.
    for (const screen of ADMIN_SCREENS) await step(a, 'admin', `${screen} (פתיחה שנייה)`, () => openAdminScreen(a, screen));
    await admin.context.close();

    // --- Owners ------------------------------------------------------------------------------
    for (const owner of OWNERS) {
      const w = await newWatchedPage({ viewport: { width: 1366, height: 900 } });
      w.page.setDefaultTimeout(30_000);
      await step(w.page, 'owner', `${owner.label}: כניסה (בית)`, () => signIn(w.page, owner.email));
      for (const screen of OWNER_SCREENS.filter((s) => s !== 'בית')) await step(w.page, 'owner', `${owner.label}: ${screen}`, () => openOwnerScreen(w.page, screen));
      await step(w.page, 'owner', `${owner.label}: בית (חזרה)`, () => openOwnerScreen(w.page, 'בית'));
      await w.context.close();
    }
  } finally {
    await closeBrowser();
    await stopServer();
  }

  const dir = path.resolve('e2e/.output/perf');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `reads-${label}.json`);
  fs.writeFileSync(file, JSON.stringify({ label, at: new Date().toISOString(), historyStart: process.env.VAAD_HISTORY_START_OVERRIDE, counts, results }, null, 2));
  console.log(`\n${results.length} steps -> ${file}`);
  const errors = results.filter((r) => r.error);
  if (errors.length) console.log(`${errors.length} step(s) could not run: ${errors.map((r) => r.step).join(', ')}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
