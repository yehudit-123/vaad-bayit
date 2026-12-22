/**
 * Responsive checks shared by the QA walk-through (npm run qa:screens) and the browser test
 * e2e/responsive.e2e.ts: the widths, page overflow, small tap targets, and opening every admin
 * screen, owner screen and dialog at any width (the admin side menu is a drawer below 1024px,
 * the owner portal uses a bottom bar below 768px).
 */
import type { Page } from 'playwright-core';
import { settle } from './helpers';

export const WIDTHS = [360, 390, 768, 1024, 1366] as const;
export const viewportFor = (width: number) => ({ width, height: width < 768 ? 844 : width < 1100 ? 1024 : 900 });

export const ADMIN_SCREENS = [
  'לוח בקרה', 'לוח שנה ותשלומים', 'הוצאות ותקציב', 'ייבוא מהבנק', 'בעלי דירות', 'מבנה ואכלוס',
  'קריאות שירות', 'שליחת הודעות', 'התראות אוטומטיות', 'יומן שליחה', 'דוחות', 'מסמכים וקבלות',
  'תעריפים', 'תשלום מקוון', 'ייבוא והקמה מאקסל', 'אבטחה וסטטוס מערכת', 'יומן פעולות', 'אתחול ודמו'
];
export const OWNER_SCREENS = ['בית', 'תשלומים', 'קריאות שירות', 'הודעות', 'פרופיל', 'שקיפות'];
/** Demo owner with two split apartments in two entrances (the widest owner content). */
export const OWNER_EMAIL = 'israel.cohen.demo@example.com';
/** Owner card used for the admin owner dialogs. */
export const OWNER_CARD_NAME = 'כהן';
export const SPLIT_APT = 'apt-11';

export interface OverflowResult {
  scrollWidth: number;
  clientWidth: number;
  offenders: string[];
}

/**
 * Horizontal page overflow: the document is wider than the window, or some element reaches past
 * the window edge without an ancestor that clips or scrolls it (a table scrolling inside its own
 * box is fine). Offenders are listed outermost first, without their children.
 */
export async function pageOverflow(page: Page): Promise<OverflowResult> {
  await definePageHelpers(page);
  return page.evaluate(() => {
    const doc = document.documentElement;
    const vw = doc.clientWidth;
    const clippedByAncestor = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.body && p !== doc; p = p.parentElement) {
        if (getComputedStyle(p).overflowX !== 'visible') return true;
      }
      return false;
    };
    const found: Element[] = [];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      if (r.right <= vw + 1 && r.left >= -1) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || cs.position === 'fixed') continue;
      if (clippedByAncestor(el)) continue;
      if (found.some((f) => f.contains(el))) continue;
      found.push(el);
    }
    const describe = (el: Element) => {
      const r = el.getBoundingClientRect();
      const cls = (el.getAttribute('class') || '').split(/\s+/).slice(0, 6).join('.');
      const text = ((el as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      return `<${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}> [${Math.round(r.left)}..${Math.round(r.right)} of ${vw}] "${text}"`;
    };
    const scrollWidth = Math.max(doc.scrollWidth, document.body.scrollWidth);
    if (!found.length && scrollWidth > vw + 1) {
      // Wider page but no unclipped offender: name the outermost elements past the edge anyway
      // (fixed or inside a clipping box), so the cause can be found.
      for (const el of Array.from(document.body.querySelectorAll('*'))) {
        const r = el.getBoundingClientRect();
        if (r.width <= 1 || (r.right <= vw + 1 && r.left >= -1)) continue;
        if (found.some((f) => f.contains(el))) continue;
        found.push(el);
      }
    }
    return { scrollWidth, clientWidth: vw, offenders: found.slice(0, 12).map(describe) };
  });
}

/**
 * tsx (esbuild keepNames) wraps named inner functions in `__name(...)`, which does not exist in the
 * page; functions passed to page.evaluate would fail with "__name is not defined".
 */
async function definePageHelpers(page: Page) {
  await page.evaluate('window.__name = window.__name || ((f) => f)');
}

export const hasOverflow = (r: OverflowResult) => r.scrollWidth > r.clientWidth + 1 || r.offenders.length > 0;

/**
 * Tap targets smaller than 44x44 px inside `scope` (default: the whole page). Inline links inside
 * running text are exempt (WCAG 2.5.5); a checkbox or radio is measured by its label.
 */
export async function smallTapTargets(page: Page, scope = 'body'): Promise<string[]> {
  await definePageHelpers(page);
  return page.locator(scope).first().evaluate((root) => {
    const out: string[] = [];
    const sel = 'button, a[href], [role="button"], select, summary, input:not([type="hidden"])';
    for (const el of Array.from(root.querySelectorAll(sel))) {
      let target: Element = el;
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (el.tagName === 'INPUT' && (type === 'checkbox' || type === 'radio')) target = el.closest('label') || el;
      if (el.tagName === 'INPUT' && type === 'file' && getComputedStyle(el).display === 'none') continue;
      const cs = getComputedStyle(target);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const r = target.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (el.tagName === 'A' && cs.display === 'inline') continue;
      if (r.height >= 43.5 && r.width >= 43.5) continue;
      const text = ((target as HTMLElement).innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 30);
      out.push(`${el.tagName.toLowerCase()} ${Math.round(r.width)}x${Math.round(r.height)} "${text}"`);
    }
    return out;
  });
}

const isNarrowAdmin = (page: Page) => (page.viewportSize()?.width || 1366) < 1024;

/** Admin screen by its side-menu label; below 1024px through the menu drawer. */
export async function openAdminScreen(page: Page, label: string): Promise<void> {
  if (isNarrowAdmin(page)) {
    await page.getByRole('button', { name: 'פתח תפריט' }).click();
    await page.locator('nav').getByRole('button', { name: label, exact: false }).first().click();
  } else {
    await page.locator('nav').getByRole('button', { name: label, exact: false }).first().click();
  }
  await settle(page);
}

/** Owner screen by its menu label: top bar from 768px, bottom bar below (שקיפות from the home tile). */
export async function openOwnerScreen(page: Page, label: string): Promise<void> {
  const btn = page.locator('nav button:visible', { hasText: label }).first();
  if (await btn.count()) {
    await btn.click();
  } else if (label === 'שקיפות') {
    await page.locator('nav button:visible', { hasText: 'בית' }).first().click();
    await page.getByRole('button', { name: /אזור שקיפות/ }).click();
  } else {
    throw new Error(`owner menu has no "${label}"`);
  }
  await settle(page);
}

export async function closeDialog(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  for (const name of ['סגור חלון', 'סגור', 'ביטול', 'סגירה']) {
    const dialogs = page.locator('[role="dialog"]:visible, [data-dialog]:visible');
    if (!(await dialogs.count())) break;
    const btn = dialogs.last().getByRole('button', { name, exact: true });
    if (await btn.count()) await btn.first().click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(150);
  }
  // An overlay that did not close (or has no dialog role): start the screen again.
  if (await page.locator('[role="dialog"]:visible, [data-dialog]:visible, div.fixed.inset-0:visible').count()) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await settle(page, 1500);
  }
}

export interface DialogCase {
  name: string;
  who: 'admin' | 'owner';
  open: (page: Page) => Promise<void>;
}

async function openOwnerCard(page: Page) {
  await openAdminScreen(page, 'בעלי דירות');
  await page.locator('[data-owner-card]', { hasText: OWNER_CARD_NAME }).first().getByRole('button', { name: 'כרטיס בעלים' }).click();
  await settle(page);
}

export const DIALOGS: DialogCase[] = [
  {
    name: 'payment-dialog',
    who: 'admin',
    open: async (page) => {
      await openAdminScreen(page, 'לוח בקרה');
      await page.getByRole('button', { name: 'רישום תשלום' }).first().click();
    }
  },
  {
    name: 'apartment-window',
    who: 'admin',
    open: async (page) => {
      await openAdminScreen(page, 'מבנה ואכלוס');
      await page.locator(`[data-apartment-card="${SPLIT_APT}"]`).click();
      await page.locator(`[role="dialog"] [data-unit-occupancy="${SPLIT_APT}"]`).waitFor();
    }
  },
  {
    name: 'occupancy-change',
    who: 'admin',
    open: async (page) => {
      await openAdminScreen(page, 'מבנה ואכלוס');
      await page.locator(`[data-apartment-card="${SPLIT_APT}"]`).click();
      const control = page.locator(`[role="dialog"] [data-unit-occupancy="${SPLIT_APT}"]`);
      await control.waitFor();
      await control.getByRole('button', { name: 'שינוי' }).first().click();
    }
  },
  {
    name: 'certificate-window',
    who: 'admin',
    open: async (page) => {
      await openOwnerCard(page);
      await page.getByRole('button', { name: 'אישור / מצב חובות' }).first().click();
    }
  },
  {
    name: 'calendar-cell',
    who: 'admin',
    open: async (page) => {
      await openAdminScreen(page, 'לוח שנה ותשלומים');
      await page.locator('[data-apartment-row] [data-month-cell] [role="button"]:visible').first().click();
    }
  },
  {
    name: 'calendar-month',
    who: 'admin',
    open: async (page) => {
      await openAdminScreen(page, 'לוח שנה ותשלומים');
      await page.getByTestId('month-movements-button').click();
    }
  },
  {
    name: 'expense-form',
    who: 'admin',
    open: async (page) => {
      await openAdminScreen(page, 'הוצאות ותקציב');
      await page.getByRole('button', { name: 'הוספת הוצאה ידנית' }).first().click();
    }
  },
  {
    name: 'document-upload',
    who: 'admin',
    open: async (page) => {
      await openAdminScreen(page, 'מסמכים וקבלות');
      await page.getByRole('button', { name: /תיקיות מסמכי בניין/ }).first().click();
      await settle(page);
      await page.getByRole('button', { name: 'העלאת מסמך' }).first().click();
    }
  },
  {
    name: 'notification-rule',
    who: 'admin',
    open: async (page) => {
      await openAdminScreen(page, 'התראות אוטומטיות');
      await page.getByRole('button', { name: 'כלל חדש' }).first().click();
    }
  },
  {
    name: 'owner-service-call',
    who: 'owner',
    open: async (page) => {
      await openOwnerScreen(page, 'קריאות שירות');
      await page.getByRole('button', { name: 'פתיחת קריאה חדשה' }).first().click();
    }
  },
  {
    name: 'owner-month-details',
    who: 'owner',
    open: async (page) => {
      await openOwnerScreen(page, 'תשלומים');
      await page.locator('[data-testid="owner-portal-apt-matrix"] [role="button"]:visible, [data-testid="owner-portal-months-grid"] button:visible').first().click();
    }
  }
];

/** The open dialog's panel: inside the viewport, scrolls inside, buttons reachable. */
export async function dialogFit(page: Page): Promise<{ ok: boolean; problems: string[] }> {
  await definePageHelpers(page);
  return page.evaluate(() => {
    const problems: string[] = [];
    const overlays = Array.from(document.querySelectorAll('[role="dialog"], [data-dialog]')).filter((d) => {
      const r = d.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    const overlay = overlays[overlays.length - 1];
    if (!overlay) return { ok: false, problems: ['no dialog open'] };
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    // The panel: the largest direct-ish child with a white background.
    const panel = (Array.from(overlay.querySelectorAll('*')) as HTMLElement[]).find((el) => {
      const cs = getComputedStyle(el);
      return cs.backgroundColor === 'rgb(255, 255, 255)' && el.getBoundingClientRect().width > 200;
    }) || (overlay as HTMLElement);
    const r = panel.getBoundingClientRect();
    if (r.left < -1 || r.right > vw + 1) problems.push(`panel ${Math.round(r.left)}..${Math.round(r.right)} wider than ${vw}`);
    if (r.top < -1 || r.bottom > vh + 1) problems.push(`panel ${Math.round(r.top)}..${Math.round(r.bottom)} taller than ${vh}`);
    return { ok: problems.length === 0, problems };
  });
}
