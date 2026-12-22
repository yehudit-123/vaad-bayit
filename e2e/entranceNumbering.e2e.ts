/**
 * Browser test: apartment numbering per entrance (SPEC A3), on the emulators with the demo data.
 * The calendar shows a divider per entrance and the labels "א׳-1"; split units render as "3a"
 * (never "a3") next to Hebrew; an owner document carries the label of the apartment.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Locator } from 'playwright-core';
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

const SPLIT_OWNER_EMAIL = 'israel.cohen.demo@example.com'; // owns ב׳-3 and ג׳-8 (both split)

/**
 * Page-side script (a plain string, so the test transpiler adds no helpers to it): the glyph
 * rectangle of the first character matching a pattern inside the element.
 */
const LABEL_GEOMETRY_SCRIPT = `
  const text = (el.textContent || '').trim();
  const charRect = (ch) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const s = node.textContent || '';
      for (let i = 0; i < s.length; i++) {
        if (ch.test(s[i])) {
          const r = document.createRange();
          r.setStart(node, i);
          r.setEnd(node, i + 1);
          return r.getBoundingClientRect();
        }
      }
    }
    return null;
  };
  const digit = charRect(/[0-9]/);
  const letter = charRect(/[ab]/);
  const hyphen = charRect(/-/);
  const entrance = charRect(/[אבג]/);
  const numberLeft = Math.min(digit ? digit.x : Infinity, letter ? letter.x : Infinity);
  const numberRight = Math.max(digit ? digit.x + digit.width : -Infinity, letter ? letter.x + letter.width : -Infinity);
  return {
    text,
    letterLeftOfDigit: digit && letter ? letter.x < digit.x : null,
    entranceRightOfHyphen: Boolean(entrance && hyphen && entrance.x > hyphen.x),
    hyphenBetween: Boolean(entrance && hyphen && digit && hyphen.x >= numberRight - 0.5 && hyphen.x + hyphen.width <= entrance.x + 0.5 && hyphen.x > numberLeft)
  };
`;
const labelGeometryFn = new Function('el', LABEL_GEOMETRY_SCRIPT) as (el: Element) => LabelGeometry;

interface LabelGeometry {
  text: string;
  /** "a1": the unit letter is drawn to the left of the number. */
  letterLeftOfDigit: boolean | null;
  entranceRightOfHyphen: boolean;
  /** The hyphen sits between the number part (left) and the entrance (right), not at an edge. */
  hyphenBetween: boolean;
}

/**
 * Visual order of a rendered label, measured from the glyph positions. Read right to left:
 * entrance, hyphen, then the number part ("a1" drawn left to right).
 */
async function labelGeometry(label: Locator): Promise<LabelGeometry> {
  return label.evaluate(labelGeometryFn);
}

describe('Apartment numbering per entrance (browser, emulators)', () => {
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

  it('calendar: a divider row per entrance, rows labelled "א׳-1", sorted by entrance then number', async () => {
    await withShot(admin.page, 'entrance-numbering-calendar', async () => {
      await openAdminTab(admin.page, 'לוח שנה ותשלומים');
      await admin.page.locator('tr[data-entrance-divider]').first().waitFor();
      const dividers = await admin.page.locator('tr[data-entrance-divider]').evaluateAll((els) =>
        els.map((e) => `${e.getAttribute('data-entrance-divider')}|${(e.textContent || '').trim()}`)
      );
      assert.deepEqual(
        dividers.map((d) => d.split('|')[0]),
        ['א', 'ב', 'ג'],
        `entrance dividers: ${dividers.join(' / ')}`
      );
      assert.match(dividers[0], /כניסה א׳ \(6 דירות\)/);
      assert.match(dividers[1], /כניסה ב׳ \(6 דירות\)/);
      assert.match(dividers[2], /כניסה ג׳ \(9 דירות\)/);

      const labels = await admin.page
        .locator('tr[data-apartment-row] [data-apt-label]')
        .evaluateAll((els) => els.map((e) => (e.textContent || '').trim()));
      const expected = [
        ...[1, 2, 3, 4, 5, 6].map((n) => `א׳-${n}`),
        ...[1, 2, 3, 4, 5, 6].map((n) => `ב׳-${n}`),
        ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `ג׳-${n}`)
      ];
      assert.deepEqual(labels, expected);

      const first = await labelGeometry(admin.page.locator('tr[data-apartment-row="apt-1"] [data-apt-label]').first());
      assert.ok(first.entranceRightOfHyphen && first.hyphenBetween, `right to left: "א׳", "-", "1": ${JSON.stringify(first)}`);
    });
  });

  it('building screen: one section per entrance; split units read right to left "ב׳", "-", "a3" (never "3a")', async () => {
    await withShot(admin.page, 'entrance-numbering-building', async () => {
      await openAdminTab(admin.page, 'מבנה ואכלוס');
      await admin.page.locator('[data-entrance-divider]').first().waitFor();
      const groups = await admin.page.locator('[data-entrance-divider]').evaluateAll((els) =>
        els.map((e) => e.getAttribute('data-entrance-divider'))
      );
      assert.deepEqual(groups.filter(Boolean).slice(0, 3), ['א', 'ב', 'ג'], 'a heading per entrance');

      const sections = await admin.page.locator('section[data-entrance-group]').evaluateAll((els) => els.map((e) => e.getAttribute('data-entrance-group')));
      assert.deepEqual(sections, ['א', 'ב', 'ג'], 'apartment cards in three entrance sections');

      const unitLabels = admin.page.locator('[data-apt-label]').filter({ hasText: /-[ab][0-9]+$/ });
      const n = await unitLabels.count();
      assert.ok(n >= 8, `split unit labels shown (${n})`);
      for (let i = 0; i < n; i++) {
        const g = await labelGeometry(unitLabels.nth(i));
        assert.match(g.text, /^[אבג]׳-[ab]\d$/, g.text);
        assert.equal(g.letterLeftOfDigit, true, `"${g.text}" is drawn as "a3", not "3a"`);
        assert.ok(g.entranceRightOfHyphen, `"${g.text}": entrance on the right of the hyphen`);
        assert.ok(g.hyphenBetween, `"${g.text}": the hyphen stays between the entrance and the number: ${JSON.stringify(g)}`);
      }
    });
  });

  it('owners screen: one section per entrance; an owner in two entrances appears in each, with a note', async () => {
    await withShot(admin.page, 'entrance-numbering-owners', async () => {
      await openAdminTab(admin.page, 'בעלי דירות');
      await admin.page.locator('section[data-entrance-group]').first().waitFor();
      const sections = await admin.page.locator('section[data-entrance-group]').evaluateAll((els) =>
        els.map((e) => `${e.getAttribute('data-entrance-group')}|${(e.querySelector('[data-entrance-divider]')?.textContent || '').trim()}`)
      );
      assert.deepEqual(sections.map((x) => x.split('|')[0]).slice(0, 3), ['א', 'ב', 'ג'], sections.join(' / '));
      assert.match(sections[0], /כניסה א׳/);
      for (const entrance of ['ב', 'ג']) {
        const card = admin.page.locator(`section[data-entrance-group="${entrance}"] [data-owner-card="owner-cohen-split-multi"]`);
        assert.equal(await card.count(), 1, `the two-entrance owner is listed in entrance ${entrance}`);
        const note = (await card.locator('[data-owner-other-entrances]').textContent())?.trim();
        assert.equal(note, entrance === 'ב' ? 'גם בכניסה ג׳' : 'גם בכניסה ב׳');
      }
      const inA = admin.page.locator('section[data-entrance-group="א"] [data-owner-card="owner-cohen-split-multi"]');
      assert.equal(await inA.count(), 0, 'not listed in an entrance where the owner has no apartment');
    });
  });

  it('owner document: the owner of a split apartment issues a document labelled "ב׳-3"', async () => {
    const w = await newWatchedPage();
    try {
      await withShot(w.page, 'entrance-numbering-owner-document', async () => {
        await signIn(w.page, SPLIT_OWNER_EMAIL);
        const section = w.page.getByTestId('owner-debt-document');
        await section.waitFor();
        const options = await section.locator('select option').evaluateAll((els) => els.map((e) => (e.textContent || '').trim()));
        assert.deepEqual(options, ['דירה ב׳-3', 'דירה ג׳-8'], 'apartments in entrance order, by label');

        await section.getByRole('button', { name: 'הפקת אישור מצב חוב' }).click();
        const result = w.page.getByTestId('owner-debt-document-result');
        await result.waitFor({ timeout: 60_000 });
        const label = result.locator('[data-apt-label]').first();
        assert.equal((await label.textContent())?.trim(), 'ב׳-3');
        const g = await labelGeometry(label);
        assert.ok(g.entranceRightOfHyphen && g.hyphenBetween, `owner document label order: ${JSON.stringify(g)}`);
        await w.page.getByRole('button', { name: 'סגור' }).last().click();
        await settle(w.page);

        // The stored document keeps the label and the unit labels used in its PDF.
        const { adminDb } = await import('../server/lib/firebase');
        const kind = await result.getAttribute('data-kind');
        const collection = kind === 'NO_DEBT_CERTIFICATE' ? 'no_debt_certificates' : 'debt_statements';
        const snap = await adminDb.collection(collection).where('apartmentId', '==', 'apt-9').get();
        assert.ok(snap.size >= 1, 'document stored');
        const doc = snap.docs[0].data();
        assert.equal(doc.apartmentLabel, 'ב׳-3');
        assert.equal(doc.entranceNumber, 3);
        assert.match(String(doc.unitsLabel || ''), /ב׳-a3, ב׳-b3/);
      });
      assert.deepEqual(w.pageErrors, [], 'no page errors');
    } finally {
      await w.context.close();
    }
  });
});
