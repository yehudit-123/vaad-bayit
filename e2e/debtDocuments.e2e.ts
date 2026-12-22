/**
 * Browser test: owners issue their own debt-status document from the owner portal (emulators, demo data).
 * Apartment 5 (paid one month ahead) gets a no-debt certificate; apartment 2 (in arrears) gets a
 * debt statement. Each PDF downloads, and the QR verification page for it opens.
 * The admin then sees both documents in the documents screen and the audit log.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Page } from 'playwright-core';
import {
  ADMIN_EMAIL,
  BASE_URL,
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

const CASES = [
  {
    label: 'owner with no debt (apartment 5)',
    email: 'resident5@example.com',
    kind: 'NO_DEBT_CERTIFICATE',
    numberPattern: /CERT-\d{4}-\d{5}/,
    collection: 'no_debt_certificates',
    numberField: 'certificateNumber',
    verifyLabel: 'אישור היעדר חובות'
  },
  {
    label: 'owner with debt (apartment 2)',
    email: 'goldstein2@example.com',
    kind: 'DEBT_STATEMENT',
    numberPattern: /DEBT-\d{4}-\d{5}/,
    collection: 'debt_statements',
    numberField: 'statementNumber',
    verifyLabel: 'מסמך מצב חובות'
  }
] as const;

async function download(page: Page, click: () => Promise<void>): Promise<{ name: string; bytes: Buffer }> {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), click()]);
  return { name: dl.suggestedFilename(), bytes: fs.readFileSync((await dl.path())!) };
}

function assertClean(w: Watched, label: string) {
  assert.deepEqual(
    { console: w.consoleErrors, page: w.pageErrors, server: w.serverErrors },
    { console: [], page: [], server: [] },
    `${label}: errors in the browser`
  );
}

describe('Owner debt-status documents (browser, emulators)', () => {
  const issuedNumbers: string[] = [];

  before(startServer);
  after(async () => {
    await closeBrowser();
    await stopServer();
  });

  for (const c of CASES) {
    it(`${c.label}: "הפקת אישור מצב חוב" gives the right document, PDF downloads, QR page opens`, async () => {
      const w = await newWatchedPage();
      try {
        await withShot(w.page, `owner-document-${c.kind}`, async () => {
          await signIn(w.page, c.email);
          await w.page.getByRole('button', { name: 'הפקת אישור מצב חוב' }).click();

          const result = w.page.getByTestId('owner-debt-document-result');
          await result.waitFor({ timeout: 60_000 });
          assert.equal(await result.getAttribute('data-kind'), c.kind);
          const number = c.numberPattern.exec(await result.innerText())?.[0];
          assert.ok(number, `document number shown: ${await result.innerText()}`);
          issuedNumbers.push(number!);
          if (c.kind === 'DEBT_STATEMENT') assert.match(await result.innerText(), /קיים חוב פתוח/);

          // The preview opens by itself; download the PDF from it.
          const file = await download(w.page, () => w.page.getByRole('link', { name: 'הורדת קובץ' }).click());
          // Headless Chromium has no PDF viewer: the preview frame may download the same PDF first
          // (named after its blob URL), so only the content is checked here, not the file name.
          assert.equal(file.bytes.subarray(0, 5).toString(), '%PDF-', 'a real PDF');
          await w.page.getByRole('button', { name: 'סגור' }).last().click();
          assertClean(w, c.label);

          // The QR in the PDF encodes /verify/<the document's token>.
          const { adminDb } = await import('../server/lib/firebase');
          const snap = await adminDb.collection(c.collection).where(c.numberField, '==', number).limit(1).get();
          assert.equal(snap.size, 1, 'document stored');
          const doc = snap.docs[0].data();
          assert.equal(doc.issuedByRole, 'OWNER');
          assert.equal(doc.asOfDate, doc.issueDate, 'dated today');

          await w.page.goto(`${BASE_URL}/verify/${doc.verificationToken}`);
          await w.page.getByText('מסמך תקף ומאומת').waitFor({ timeout: 30_000 });
          const verify = await bodyText(w.page);
          assert.ok(verify.includes(c.verifyLabel), `verify page shows the type: ${c.verifyLabel}`);
          assert.ok(verify.includes(number!), 'verify page shows the number');
          for (const pii of [c.email, 'גולדשטיין', 'דהן', 'א׳-2', 'א׳-5', 'דירה 2', 'דירה 5']) {
            assert.ok(!verify.includes(pii), `verify page reveals "${pii}"`);
          }
          if (c.kind === 'DEBT_STATEMENT') {
            await w.page.getByTestId('verify-debt-note').waitFor();
          }
        });
      } finally {
        await w.context.close();
      }
    });
  }

  it('the admin sees both owner-issued documents in the documents screen and the audit log', async () => {
    assert.equal(issuedNumbers.length, 2, 'both documents were issued');
    const admin = await newWatchedPage();
    try {
      await withShot(admin.page, 'admin-owner-documents', async () => {
        await signIn(admin.page, ADMIN_EMAIL);
        await openAdminTab(admin.page, 'מסמכים וקבלות');

        // The list tabs carry a count, e.g. "אישורי היעדר חובות (1)" (not the sample-PDF button above them).
        await admin.page.getByRole('button', { name: /^אישורי היעדר חובות \(\d+\)$/ }).click();
        await admin.page.getByText(issuedNumbers[0], { exact: true }).waitFor({ timeout: 30_000 });
        const certRow = admin.page.locator('tr', { hasText: issuedNumbers[0] });
        assert.match(await certRow.innerText(), /בעל הדירה \(פורטל\)/);

        await admin.page.getByRole('button', { name: /^מסמכי מצב חובות \(\d+\)$/ }).click();
        const stRow = admin.page.getByTestId('debt-statements-table').locator('tr', { hasText: issuedNumbers[1] });
        await stRow.waitFor({ timeout: 30_000 });
        assert.match(await stRow.innerText(), /בעל הדירה \(פורטל\)/);

        await openAdminTab(admin.page, 'יומן פעולות');
        await settle(admin.page, 800);
        const log = await bodyText(admin.page);
        for (const n of issuedNumbers) assert.ok(log.includes(n), `audit log lists ${n}`);
        assert.ok(log.includes('הפקת מסמך מצב חובות'), 'debt statement action label');
      });
      assertClean(admin, 'admin documents');
    } finally {
      await admin.context.close();
    }
  });
});
