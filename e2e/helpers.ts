/**
 * End-to-end harness: the real server (tsx server.ts, Vite dev middleware) on the Firebase
 * emulators, driven by headless Chromium (playwright-core). Started by `npm run test:e2e`, which
 * wraps everything in `firebase emulators:exec` (fresh, empty emulators: the server seeds the
 * demo data). The live database is never used: the server refuses to start without the
 * emulator hosts, and the browser connects to the emulators (development build on emulators).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { E2E_ADMIN_SECRET_KEY, enrollE2eAdmin, passAdminTotp } from './adminTotp';

export const PORT = Number(process.env.E2E_PORT || 3300);
export const BASE_URL = `http://localhost:${PORT}`;
export const ADMIN_EMAIL = 'e2e-admin@example.com';
/** A second admin that is never pre-enrolled (the enrollment test). */
export const ENROLL_ADMIN_EMAIL = 'e2e-new-admin@example.com';
const config = JSON.parse(fs.readFileSync(path.resolve('firebase-applet-config.json'), 'utf8'));
export const PROJECT_ID: string = config.projectId;
const API_KEY: string = config.apiKey;
export const screenshotDir = () => path.resolve(process.env.E2E_SCREENSHOT_DIR || 'e2e/.output');

export function requireEmulators() {
  for (const v of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST']) {
    if (!process.env[v]) throw new Error(`${v} is not set: run the browser tests with \`npm run test:e2e\` (emulators only).`);
  }
}

let server: ChildProcess | null = null;
let serverLog = '';

/** Starts the app server once per test file and waits until the demo data is seeded. */
export async function startServer(): Promise<void> {
  requireEmulators();
  if (server) return;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(PORT),
    NODE_ENV: 'development',
    ADMIN_EMAILS: `${ADMIN_EMAIL},${ENROLL_ADMIN_EMAIL}`,
    ADMIN_SECRET_KEY: E2E_ADMIN_SECRET_KEY, // test-only
    DOCUMENT_VERIFY_SECRET: 'e2e1'.repeat(16), // test-only
    SCHEDULER_SECRET: 'e2e-scheduler-secret',
    PUBLIC_APP_URL: BASE_URL,
    VAAD_ALLOW_LIVE_DB: '',
    VAAD_READ_METER_PERSIST: 'false' // test reads stay out of the developer's daily read meter
  };
  // The admin signs in with the real TOTP step: enrolled with a known test-only secret.
  await enrollE2eAdmin(ADMIN_EMAIL);
  const tsxCli = path.resolve('node_modules/tsx/dist/cli.mjs');
  server = spawn(process.execPath, [tsxCli, 'server.ts'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout!.on('data', (d) => (serverLog += String(d)));
  server.stderr!.on('data', (d) => (serverLog += String(d)));
  const start = Date.now();
  while (Date.now() - start < 180_000) {
    if (/Refusing to start/.test(serverLog)) throw new Error(`server refused to start:\n${serverLog}`);
    if (/demo data seeded|\[Seed\].*existing/.test(serverLog) || (await seeded())) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`server did not become ready:\n${serverLog.slice(-4000)}`);
}

async function seeded(): Promise<boolean> {
  try {
    const health = await fetch(`${BASE_URL}/api/health`);
    if (!health.ok) return false;
    return /demo data seeded/.test(serverLog);
  } catch {
    return false;
  }
}

export async function stopServer(): Promise<void> {
  if (!server) return;
  const s = server;
  server = null;
  await new Promise<void>((resolve) => {
    s.once('exit', () => resolve());
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(s.pid), '/T', '/F']);
    else s.kill('SIGTERM');
    setTimeout(resolve, 5000);
  });
}

export function serverOutput(): string {
  return serverLog;
}

let browser: Browser | null = null;
export async function launchBrowser(): Promise<Browser> {
  if (!browser) {
    // One-time setup: `npx playwright-core install chromium-headless-shell` (matches the installed
    // playwright-core). E2E_CHROMIUM can point to another Chromium executable instead.
    try {
      browser = await chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM || undefined });
    } catch (err: any) {
      throw new Error(`Cannot start headless Chromium. Run once: npx playwright-core install chromium-headless-shell\n${err.message}`);
    }
  }
  return browser;
}
export async function closeBrowser(): Promise<void> {
  await browser?.close();
  browser = null;
}

export interface Watched {
  context: BrowserContext;
  page: Page;
  consoleErrors: string[];
  pageErrors: string[];
  serverErrors: string[];
}

/** Console messages that are expected in development and not app errors. */
const IGNORED_CONSOLE = [
  /Download the React DevTools/i,
  /\[vite\]/i,
  /favicon/i,
  /WARNING: You are using the Auth Emulator/i
];

/** A fresh browser context (own cookies/storage) that records console errors, page errors and 5xx. */
export async function newWatchedPage(options: { viewport?: { width: number; height: number } } = {}): Promise<Watched> {
  const b = await launchBrowser();
  const context = await b.newContext({ locale: 'he-IL', acceptDownloads: true, viewport: options.viewport || { width: 1366, height: 900 } });
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const serverErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (IGNORED_CONSOLE.some((r) => r.test(text))) return;
    consoleErrors.push(text);
  });
  page.on('pageerror', (err) => pageErrors.push(String(err?.message || err)));
  page.on('response', (resp) => {
    if (resp.status() >= 500 && resp.url().startsWith(BASE_URL)) serverErrors.push(`${resp.status()} ${resp.request().method()} ${resp.url()}`);
  });
  return { context, page, consoleErrors, pageErrors, serverErrors };
}

/**
 * Real email-link sign-in: the login screen sends the link, the Auth emulator holds it, the app opens it.
 * The test admin then passes the real TOTP step (e2e/adminTotp.ts); `skipTotp` stops at that screen.
 */
export async function signIn(page: Page, email: string, options: { skipTotp?: boolean } = {}): Promise<void> {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  const input = page.locator('input[type="email"]');
  await input.waitFor({ timeout: 60_000 });
  await input.fill(email);
  await page.locator('form button[type="submit"]').click(); // "שליחת קישור כניסה לדוא״ל"
  await page.getByText('קישור התחברות נשלח בהצלחה').waitFor({ timeout: 30_000 });
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const codes = (await (await fetch(`http://${authHost}/emulator/v1/projects/${PROJECT_ID}/oobCodes`)).json()) as any;
  const code = (codes.oobCodes || []).filter((c: any) => c.email === email && c.requestType === 'EMAIL_SIGNIN').pop();
  if (!code) throw new Error(`no sign-in link for ${email} in the Auth emulator`);
  await page.goto(`${BASE_URL}/?mode=signIn&oobCode=${encodeURIComponent(code.oobCode)}&apiKey=${encodeURIComponent(API_KEY)}&lang=he`, { waitUntil: 'domcontentloaded' });
  await page.locator('input[type="email"]').waitFor({ state: 'detached', timeout: 60_000 });
  if (email === ADMIN_EMAIL && !options.skipTotp) await passAdminTotp(page);
  await settle(page);
}

/** Waits for network to quiet down and loading skeletons to disappear. */
export async function settle(page: Page, extraMs = 400): Promise<void> {
  // Short: the Firestore client keeps a connection open, so "network idle" may never come.
  await page.waitForLoadState('networkidle', { timeout: 2_500 }).catch(() => {});
  // Loading skeletons only: small round pulsing dots (live indicators) never go away.
  await page.locator('.animate-pulse:not(.rounded-full)').first().waitFor({ state: 'detached', timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(extraMs);
}

/** Visible text of the page body (empty => blank screen). */
export async function bodyText(page: Page): Promise<string> {
  return ((await page.locator('body').innerText().catch(() => '')) || '').trim();
}

export async function screenshot(page: Page, name: string): Promise<string> {
  fs.mkdirSync(screenshotDir(), { recursive: true });
  const file = path.join(screenshotDir(), `${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  return file;
}

/** Admin side navigation by its Hebrew label (desktop layout). */
export async function openAdminTab(page: Page, label: string): Promise<void> {
  await page.locator('nav').getByRole('button', { name: label, exact: false }).first().click();
  await settle(page);
}

/** Runs a test step; on failure saves a screenshot (e2e/.output/failures) before rethrowing. */
export async function withShot<T>(page: Page, name: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    process.env.E2E_SCREENSHOT_DIR = path.resolve('e2e/.output/failures');
    await screenshot(page, name).catch(() => {});
    delete process.env.E2E_SCREENSHOT_DIR;
    throw err;
  }
}

export interface ReadMeasurement {
  serverReads: number; // sum of X-Firestore-Reads over every API response (server read meter)
  clientReads: number; // direct client-SDK reads counted by the browser (src/utils/devReadCounter.ts)
  byEndpoint: Record<string, number>;
}

/** Firestore reads caused by `action` (a page load): server reads per API call plus client-SDK reads. */
export async function measureReads(page: Page, action: () => Promise<void>): Promise<ReadMeasurement> {
  const byEndpoint: Record<string, number> = {};
  let serverReads = 0;
  const onResponse = (resp: any) => {
    const url: string = resp.url();
    if (!url.startsWith(`${BASE_URL}/api/`)) return;
    const n = Number(resp.headers()['x-firestore-reads'] || 0);
    if (!n) return;
    serverReads += n;
    const key = `${resp.request().method()} ${new URL(url).pathname}`;
    byEndpoint[key] = (byEndpoint[key] || 0) + n;
  };
  const clientCount = () =>
    page.evaluate(() => {
      try {
        return Number(JSON.parse(localStorage.getItem('vaad_dev_client_reads_v1') || '{}').clientReadsToday || 0);
      } catch {
        return 0;
      }
    }).catch(() => 0);
  const clientBefore = await clientCount();
  page.on('response', onResponse);
  try {
    await action();
  } finally {
    page.off('response', onResponse);
  }
  return { serverReads, clientReads: Math.max(0, (await clientCount()) - clientBefore), byEndpoint };
}
