// World: none
import { test, expect } from './journey.mjs';
import { signIn, signUp, verify } from './desk.mjs';

// Rooms whose live data can draw them wider than a phone, or with text a person can't read, where the look gate's
// fixtures show neither. One test per room, signed in as a verified TEST person, so each room is measured as that person
// sees it on the running stack.
const PHONE = { width: 390, height: 844 };
const COMPUTER = { width: 1440, height: 900 };

/** A room drawn and done loading: its main landmark is visible, nothing in it says it is still busy, and its reads are in. */
async function open(page, path) {
  await page.goto(path);
  const main = page.getByRole('main');
  await expect(main).toBeVisible();
  await expect(main.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.waitForLoadState('networkidle');
}

/** How many pixels the page runs past the screen's width; 0 when it fits. */
const overflowX = (page) => page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth));

/** axe's colour-contrast findings, each as `selector: summary`. */
async function contrast(page) {
  const { default: AxeBuilder } = await import('@axe-core/playwright');
  const { violations } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
  return violations.flatMap((v) => v.nodes.map((n) => `${n.target.join(' ')}: ${n.failureSummary?.split('\n').pop()?.trim()}`));
}

// Each room is its own check: one room's failure leaves the others measured.
test.describe.configure({ mode: 'default' });
let who;

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  who = await signUp(page, 'fit');
  await verify(page, who);
  await page.close();
});

for (const path of ['/uc/assets', '/bank/cards']) {
  test(`rooms fit: ${path} stays inside a phone's width`, async ({ page }) => {
    await page.setViewportSize(PHONE);
    await signIn(page, who);
    await open(page, path);
    expect(await overflowX(page), `${path} runs past a 390px screen`).toBe(0);
  });
}

for (const path of ['/bots', '/trade/bots', '/copy/lead/apply']) {
  for (const [name, size] of [
    ['phone', PHONE],
    ['computer', COMPUTER],
  ]) {
    test(`rooms fit: ${path} text keeps its contrast on a ${name}`, async ({ page }) => {
      await page.setViewportSize(size);
      await signIn(page, who);
      await open(page, path);
      expect(await contrast(page), `${path} text below WCAG AA contrast`).toEqual([]);
    });
  }
}

/**
 * Text a person sees drawn over other text: pairs of visible text boxes, neither inside the other, that cross by more
 * than a fifth of the smaller one. "Visible" is what the browser paints: `checkVisibility` leaves out the body of a
 * closed `<details>` and anything hidden, and each box is cut to its scrolling or clipping ancestors, so text scrolled out
 * of a table is not counted. A fixed or sticky bar drawn over the page is layering, not an overlap, so it is measured
 * only against text in the same bar.
 */
function overlapsInPage() {
  const layer = (el) => {
    for (let a = el; a; a = a.parentElement) {
      const p = getComputedStyle(a).position;
      if (p === 'fixed' || p === 'sticky') return a;
    }
    return null;
  };
  const shown = (el) => {
    let r = el.getBoundingClientRect();
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const c = getComputedStyle(a);
      if (c.overflowX === 'visible' && c.overflowY === 'visible') continue;
      const b = a.getBoundingClientRect();
      const left = Math.max(r.left, b.left),
        top = Math.max(r.top, b.top),
        right = Math.min(r.right, b.right),
        bottom = Math.min(r.bottom, b.bottom);
      if (right - left < 1 || bottom - top < 1) return null;
      r = { left, top, right, bottom, width: right - left, height: bottom - top };
    }
    return r.width >= 1 && r.height >= 1 ? r : null;
  };
  const texts = [];
  for (const el of document.querySelectorAll('main *')) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true })) continue;
    const r = shown(el);
    if (r) texts.push({ el, r, layer: layer(el) });
  }
  const name = (el) =>
    `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/)[0]}` : ''}`;
  const at = (r) => `@${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`;
  // Each box's ancestors up to the room, with their width and wrapping, so a failure says which one holds it wide.
  const chain = (el) => {
    const out = [];
    for (let a = el; a && a.tagName !== 'MAIN' && out.length < 8; a = a.parentElement) {
      const c = getComputedStyle(a);
      out.push(`${name(a)} w${Math.round(a.getBoundingClientRect().width)} ${c.display} ws:${c.whiteSpace}`);
    }
    return out.join(' < ');
  };
  const found = [];
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const [a, b] = [texts[i], texts[j]];
      if (a.layer !== b.layer || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 2 && h > 2 && w * h > 0.2 * Math.min(a.r.width * a.r.height, b.r.width * b.r.height))
        found.push(
          `${name(a.el)} "${a.el.textContent.trim().slice(0, 30)}" ${at(a.r)} × ${name(b.el)} "${b.el.textContent.trim().slice(0, 30)}" ${at(b.r)} [${chain(a.el)}]`,
        );
    }
  }
  return found;
}

// The ten rooms that drew the most overlapping text on a phone, signed in, on the running stack.
for (const path of [
  '/support',
  '/trade/spot/BTC-USDT',
  '/charts',
  '/money/pnl',
  '/trade/screener',
  '/uc/safe/compromised',
  '/uc/ad',
  '/uc/promotion/points',
  '/bank/cards',
  '/bots',
]) {
  test(`rooms fit: ${path} draws no text over other text on a phone`, async ({ page }) => {
    await page.setViewportSize(PHONE);
    await signIn(page, who);
    await open(page, path);
    expect(await page.evaluate(overlapsInPage), `${path} text drawn over other text at 390px`).toEqual([]);
  });
}
