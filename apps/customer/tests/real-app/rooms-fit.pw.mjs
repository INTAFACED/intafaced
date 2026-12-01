// World: none
import { test, expect } from './journey.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { overlapsInPage } from '../overlaps.mjs';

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

/**
 * Colours that are no kit role token's value, each once drawn in these rooms on the running stack. Each
 * visible element in the room is read for every colour it paints (text, background, borders, outline, shadow, SVG fill
 * and stroke); a match is named with the element and the property.
 */
const OFF_TOKEN = [
  'rgb(184, 184, 184)',
  'rgb(240, 90, 104)',
  'oklab(0.788664 0.0402195 0.157251 / 0.15)',
  'rgb(59, 59, 59)',
  'rgb(107, 107, 107)',
  'rgb(38, 38, 38)',
  'rgb(32, 32, 32)',
];
function offTokenColours(wanted) {
  const props = [
    'color',
    'background-color',
    'background-image',
    'border-top-color',
    'border-right-color',
    'border-bottom-color',
    'border-left-color',
    'outline-color',
    'box-shadow',
    'text-decoration-color',
    'fill',
    'stroke',
  ];
  const found = [];
  for (const el of document.querySelectorAll('main, main *')) {
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const c = getComputedStyle(el);
    for (const p of props) {
      const v = c.getPropertyValue(p);
      const hit = wanted.find((w) => v.includes(w));
      if (!hit) continue;
      // A border or outline of no width paints nothing.
      if (p.startsWith('border-') && parseFloat(c.getPropertyValue(p.replace('-color', '-width'))) === 0) continue;
      if (p === 'outline-color' && (c.outlineStyle === 'none' || parseFloat(c.outlineWidth) === 0)) continue;
      const cls = typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).join('.')}` : '';
      found.push(`${el.tagName.toLowerCase()}${cls} ${p}: ${hit}`);
    }
  }
  return found;
}

for (const path of [
  '/bank/loans',
  '/bank/ramps',
  '/blueprint/crew',
  '/help/official-channels',
  '/market/strategy',
  '/uc',
  '/uc/account',
  '/uc/safe',
  '/bank/account',
  '/bank/limits',
  '/uc/safe/compromised',
  '/bots',
  '/trade/bots',
  '/exchange',
  '/trade',
  '/appeal',
  '/developers',
  '/academy',
]) {
  test(`rooms fit: ${path} paints only the kit's colours`, async ({ page }) => {
    await page.setViewportSize(COMPUTER);
    await signIn(page, who);
    await open(page, path);
    expect(await page.evaluate(offTokenColours, OFF_TOKEN), `${path} paints a colour that is no kit token`).toEqual([]);
  });
}
