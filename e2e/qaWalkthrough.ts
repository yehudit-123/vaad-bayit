/**
 * QA walk-through (not a test): signs in as the admin and as a demo owner, opens every screen,
 * takes a full-page screenshot and records console errors, page errors and server 5xx.
 * Then the responsive pass: every admin and owner screen and every dialog at 360, 390, 768, 1024
 * and 1366px (e2e/responsive.ts), with a screenshot each and a report of horizontal page overflow,
 * dialogs that do not fit and tap targets under 44px (responsive.json).
 * Run: npm run qa:screens  (emulators only; output in e2e/.output/qa, git-ignored).
 * QA_WIDTHS=390,1366 limits the widths; QA_ONLY=responsive skips the first (1366px) pass.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ADMIN_EMAIL,
  BASE_URL,
  bodyText,
  closeBrowser,
  newWatchedPage,
  openAdminTab,
  screenshot,
  settle,
  signIn,
  startServer,
  stopServer
} from './helpers';
import {
  ADMIN_SCREENS,
  DIALOGS,
  OWNER_EMAIL as WIDE_OWNER_EMAIL,
  OWNER_SCREENS,
  WIDTHS,
  closeDialog,
  dialogFit,
  hasOverflow,
  openAdminScreen,
  openOwnerScreen,
  pageOverflow,
  smallTapTargets,
  viewportFor
} from './responsive';

const ADMIN_TABS = [
  'לוח בקרה', 'לוח שנה ותשלומים', 'הוצאות ותקציב', 'ייבוא מהבנק', 'בעלי דירות', 'מבנה ואכלוס',
  'קריאות שירות', 'שליחת הודעות', 'התראות אוטומטיות', 'יומן שליחה', 'דוחות', 'מסמכים וקבלות',
  'תעריפים', 'תשלום מקוון', 'ייבוא והקמה מאקסל', 'אבטחה וסטטוס מערכת', 'יומן פעולות', 'אתחול ודמו'
];
const OWNER_EMAIL = 'resident5@example.com';

async function main() {
  process.env.E2E_SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR || path.resolve('e2e/.output/qa');
  await startServer();
  const report: any[] = [];
  try {
    if (process.env.QA_ONLY !== 'responsive') await firstPass(report);
    await responsivePass();
  } finally {
    await closeBrowser();
    await stopServer();
  }
  fs.mkdirSync(process.env.E2E_SCREENSHOT_DIR!, { recursive: true });
  const out = path.join(process.env.E2E_SCREENSHOT_DIR!, 'report.json');
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(`QA walk-through: ${report.length} entries -> ${out}`);
}

async function firstPass(report: any[]) {
  {
    // Sign-in screen, desktop and phone width (logo and contrast check).
    for (const [name, viewport] of [['login', undefined], ['login-phone', { width: 390, height: 844 }]] as const) {
      const guest = await newWatchedPage(viewport ? { viewport } : {});
      await guest.page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
      await guest.page.locator('input[type="email"]').waitFor({ timeout: 60_000 });
      await settle(guest.page);
      await screenshot(guest.page, name);
      await guest.context.close();
    }

    const admin = await newWatchedPage();
    await signIn(admin.page, ADMIN_EMAIL);
    let i = 0;
    for (const tab of ADMIN_TABS) {
      const before = { c: admin.consoleErrors.length, p: admin.pageErrors.length, s: admin.serverErrors.length };
      try {
        await openAdminTab(admin.page, tab);
      } catch (e: any) {
        report.push({ who: 'admin', screen: tab, error: `could not open: ${e.message.split('\n')[0]}` });
        continue;
      }
      const shot = await screenshot(admin.page, `admin-${String(++i).padStart(2, '0')}-${tab}`);
      const text = await bodyText(admin.page);
      report.push({
        who: 'admin', screen: tab, shot: path.basename(shot), textLength: text.length,
        snippet: text.replace(/\s+/g, ' ').slice(0, 300),
        consoleErrors: admin.consoleErrors.slice(before.c), pageErrors: admin.pageErrors.slice(before.p), serverErrors: admin.serverErrors.slice(before.s)
      });
    }
    // Payments calendar for next year (the last viewable year: the arrows stop there, QA #6).
    await openAdminTab(admin.page, 'לוח שנה ותשלומים');
    for (const year of [String(new Date().getFullYear() + 1)]) {
      await admin.page.locator('button[title="שנה הבאה"]').click();
      await settle(admin.page);
      await screenshot(admin.page, `admin-calendar-${year}`);
      const cells = admin.page.locator('table');
      const count = async (t: string) => (await cells.getByText(t, { exact: true }).count());
      report.push({
        who: 'admin', screen: `calendar ${year}`,
        counts: { paid: await count('שולם'), prepaid: await count('מראש'), debt: await count('חוב'), open: await count('פתוח'), closed: await count('סגור'), notRelevant: await count('—') }
      });
    }
    // Every report, switched quickly.
    await openAdminTab(admin.page, 'דוחות');
    for (const label of ['הכנסות והוצאות', 'הוצאות לפי סוג', 'רשימת חייבים', 'חיובים מיוחדים', 'תקציב מול ביצוע', 'התאמת בנק']) {
      const before = { c: admin.consoleErrors.length, p: admin.pageErrors.length, s: admin.serverErrors.length };
      await admin.page.locator('label', { hasText: 'סוג דוח' }).locator('select').selectOption({ label });
      await settle(admin.page);
      await screenshot(admin.page, `admin-report-${label}`);
      report.push({
        who: 'admin', screen: `report ${label}`, snippet: (await bodyText(admin.page)).replace(/\s+/g, ' ').slice(0, 200),
        consoleErrors: admin.consoleErrors.slice(before.c), pageErrors: admin.pageErrors.slice(before.p), serverErrors: admin.serverErrors.slice(before.s)
      });
    }
    await admin.context.close();

    const owner = await newWatchedPage();
    await signIn(owner.page, OWNER_EMAIL);
    await screenshot(owner.page, 'owner-01-home');
    report.push({ who: 'owner', screen: 'home', snippet: (await bodyText(owner.page)).replace(/\s+/g, ' ').slice(0, 300), consoleErrors: [...owner.consoleErrors], pageErrors: [...owner.pageErrors] });
    const buttons = await owner.page.locator('nav button').allInnerTexts();
    report.push({ who: 'owner', screen: 'nav-buttons', snippet: buttons.join(' | ') });
    // Badge counts ("2קריאות שירות") are not part of the label; each screen once.
    const labels = [...new Set(buttons.map((b) => b.replace(/\d+/g, '').trim()).filter(Boolean))];
    let j = 1;
    for (const label of labels) {
      const btn = owner.page.locator('nav button', { hasText: label }).first();
      if (!(await btn.count())) continue;
      const before = { c: owner.consoleErrors.length, p: owner.pageErrors.length };
      await btn.click().catch(() => {});
      await settle(owner.page);
      await screenshot(owner.page, `owner-${String(++j).padStart(2, '0')}-${label.slice(0, 20)}`);
      report.push({ who: 'owner', screen: label, snippet: (await bodyText(owner.page)).replace(/\s+/g, ' ').slice(0, 300), consoleErrors: owner.consoleErrors.slice(before.c), pageErrors: owner.pageErrors.slice(before.p) });
    }
    // Owner document: the result card, the verify page (QR target) and the PDF itself.
    await openOwnerHome(owner.page);
    await owner.page.getByRole('button', { name: 'הפקת אישור מצב חוב' }).click();
    const result = owner.page.getByTestId('owner-debt-document-result');
    await result.waitFor({ timeout: 60_000 });
    const pdfLink = owner.page.getByRole('link', { name: 'הורדת קובץ' });
    await pdfLink.waitFor({ timeout: 30_000 });
    const pdfUrl = await pdfLink.getAttribute('href');
    if (pdfUrl) {
      const bytes = await owner.page.evaluate(async (u) => Array.from(new Uint8Array(await (await fetch(u)).arrayBuffer())), pdfUrl);
      fs.mkdirSync(process.env.E2E_SCREENSHOT_DIR!, { recursive: true });
      fs.writeFileSync(path.join(process.env.E2E_SCREENSHOT_DIR!, 'owner-document.pdf'), Buffer.from(bytes));
    }
    await owner.page.getByRole('button', { name: 'סגור' }).last().click();
    await settle(owner.page);
    await screenshot(owner.page, 'owner-document-result');
    const kind = await result.getAttribute('data-kind');
    const number = /(?:CERT|DEBT)-\d{4}-\d{5}/.exec(await result.innerText())?.[0];
    if (number) {
      const { adminDb } = await import('../server/lib/firebase');
      const [collection, field] = kind === 'DEBT_STATEMENT' ? ['debt_statements', 'statementNumber'] : ['no_debt_certificates', 'certificateNumber'];
      const snap = await adminDb.collection(collection).where(field, '==', number).limit(1).get();
      const token = snap.docs[0]?.data().verificationToken;
      if (token) {
        await owner.page.goto(`${BASE_URL}/verify/${token}`);
        await owner.page.getByText('מסמך תקף ומאומת').waitFor({ timeout: 30_000 }).catch(() => {});
        await settle(owner.page);
        await screenshot(owner.page, 'verify-page');
      }
    }
    report.push({ who: 'owner', screen: 'document', snippet: `${kind} ${number ?? '(number not found)'}` });
    await owner.context.close();

    // Phone width: the owner portal header and home.
    const phone = await newWatchedPage({ viewport: { width: 390, height: 844 } });
    await signIn(phone.page, OWNER_EMAIL);
    await screenshot(phone.page, 'owner-phone-home');
    await phone.context.close();
  }
}

/** Every screen and dialog at every width: screenshot + overflow, dialog fit and tap targets. */
async function responsivePass() {
  const widths = (process.env.QA_WIDTHS ? process.env.QA_WIDTHS.split(',').map(Number) : [...WIDTHS]);
  const rows: any[] = [];
  const base = process.env.E2E_SCREENSHOT_DIR!;
  const shoot = async (page: import('playwright-core').Page, width: number, name: string) => {
    process.env.E2E_SCREENSHOT_DIR = path.join(base, `w${width}`);
    try {
      await screenshot(page, name);
    } finally {
      process.env.E2E_SCREENSHOT_DIR = base;
    }
  };
  const measure = async (page: import('playwright-core').Page, who: string, width: number, screen: string, scope?: string) => {
    const overflow = await pageOverflow(page);
    const fit = scope ? await dialogFit(page) : null;
    const small = await smallTapTargets(page, scope);
    rows.push({ who, width, screen, overflow: hasOverflow(overflow), scrollWidth: overflow.scrollWidth, offenders: overflow.offenders, dialog: fit, smallTargets: small.length, smallTargetList: small.slice(0, 15) });
  };
  const whoList = (process.env.QA_WHO ? process.env.QA_WHO.split(',') : ['admin', 'owner']) as Array<'admin' | 'owner'>;
  for (const who of whoList) {
    const w = await newWatchedPage({ viewport: viewportFor(widths[0]) });
    await signIn(w.page, who === 'admin' ? ADMIN_EMAIL : WIDE_OWNER_EMAIL);
    w.page.setDefaultTimeout(20_000); // a stuck click fails the check instead of hanging the run
    for (const width of widths) {
      await w.page.setViewportSize(viewportFor(width));
      await settle(w.page);
      let n = 0;
      for (const screen of who === 'admin' ? ADMIN_SCREENS : OWNER_SCREENS) {
        const name = `${who}-${String(++n).padStart(2, '0')}-${screen}`;
        try {
          await (who === 'admin' ? openAdminScreen(w.page, screen) : openOwnerScreen(w.page, screen));
          await shoot(w.page, width, name);
          await measure(w.page, who, width, screen);
        } catch (e: any) {
          rows.push({ who, width, screen, error: String(e.message).split('\n')[0] });
        }
      }
      for (const d of DIALOGS.filter((x) => x.who === who)) {
        try {
          await d.open(w.page);
          await settle(w.page);
          await shoot(w.page, width, `dialog-${d.name}`);
          await measure(w.page, who, width, `dialog ${d.name}`, '[role="dialog"]:visible, [data-dialog]:visible');
        } catch (e: any) {
          rows.push({ who, width, screen: `dialog ${d.name}`, error: String(e.message).split('\n')[0] });
          await shoot(w.page, width, `error-dialog-${d.name}`).catch(() => {});
        }
        await closeDialog(w.page).catch(() => {});
        await closeDialog(w.page).catch(() => {});
      }
      fs.mkdirSync(base, { recursive: true });
      fs.writeFileSync(path.join(base, 'responsive.json'), JSON.stringify(rows, null, 2)); // partial results survive a stopped run
    }
    await w.context.close();
  }
  fs.mkdirSync(base, { recursive: true });
  fs.writeFileSync(path.join(base, 'responsive.json'), JSON.stringify(rows, null, 2));
  const bad = rows.filter((r) => r.overflow || r.error || (r.dialog && !r.dialog.ok));
  console.log(`Responsive pass: ${rows.length} checks, ${bad.length} with overflow / dialog / open problems, ${rows.reduce((s, r) => s + (r.smallTargets || 0), 0)} small tap targets`);
  for (const r of bad) console.log(` - ${r.who} ${r.width}px ${r.screen}: ${r.error || (r.overflow ? 'overflow ' + r.scrollWidth : '') + ' ' + (r.dialog && !r.dialog.ok ? r.dialog.problems.join('; ') : '')}`);
}

async function openOwnerHome(page: import('playwright-core').Page) {
  const home = page.locator('nav button', { hasText: 'בית' }).first();
  if (await home.count()) {
    await home.click().catch(() => {});
    await settle(page);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
