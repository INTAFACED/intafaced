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
 * closed `<details>` and anything hidden. Each box is a line of the element's own text as painted (a range over its
 * text nodes), so an element's padding, which paints no text, is never counted: a row name padded down to a 44px tap
 * target is not drawn over the line below it. Inline text that wraps is one box per line it paints: one box round all
 * its lines would also cover the words beside it on the first or last line. Each box is cut to its scrolling or clipping
 * ancestors, so text scrolled out of a table is not counted. A fixed or sticky bar drawn over the page is layering, not
 * an overlap, so it is measured only against text in the same bar.
 */
function overlapsInPage() {
  const layer = (el) => {
    for (let a = el; a; a = a.parentElement) {
      const p = getComputedStyle(a).position;
      if (p === 'fixed' || p === 'sticky') return a;
    }
    return null;
  };
  const shown = (el, box) => {
    let r = box;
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
    const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own.length) continue;
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true })) continue;
    for (const node of own) {
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const box of range.getClientRects()) {
        const r = shown(el, box);
        if (r) texts.push({ el, r, layer: layer(el) });
      }
    }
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

test('rooms fit: the account menu Sign out stays clear of the phone bottom dock at 390x844', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await signIn(page, who);
  await open(page, '/home');
  const dock = page.getByRole('navigation', { name: 'Main', exact: true });
  await expect(dock).toBeVisible();
  await page.getByRole('button', { name: 'Account menu', exact: true }).click();
  const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
  await expect(signOut).toBeVisible();
  await signOut.scrollIntoViewIfNeeded();
  const dockBox = await dock.boundingBox();
  const signOutBox = await signOut.boundingBox();
  const menuBox = await page.getByTestId('account-summary').locator('xpath=ancestor::div[1]').boundingBox();
  expect(dockBox, 'phone dock is drawn').not.toBeNull();
  expect(signOutBox, 'Sign out is drawn').not.toBeNull();
  expect(menuBox, 'account menu is drawn').not.toBeNull();
  const hit = await signOut.evaluate((button) => {
    const b = button.getBoundingClientRect();
    const target = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return {
      hitsSignOut: target === button || button.contains(target),
      hitBy: target?.closest('nav')?.getAttribute('aria-label') ?? target?.tagName ?? null,
    };
  });
  const detail = JSON.stringify({
    menuBottom: Math.round(menuBox.y + menuBox.height),
    dockTop: Math.round(dockBox.y),
    signOutBottom: Math.round(signOutBox.y + signOutBox.height),
    ...hit,
  });
  expect(menuBox.y + menuBox.height, `account menu overlaps phone dock: ${detail}`).toBeLessThanOrEqual(dockBox.y);
  expect(signOutBox.y + signOutBox.height, `Sign out sits under phone dock: ${detail}`).toBeLessThanOrEqual(dockBox.y);
  expect(hit.hitsSignOut, `Sign out pointer target intercepted: ${detail}`).toBe(true);
  await signOut.click();
  await expect(page).toHaveURL(/\/trade\/futures/);
});

// The Web3 bar's status labels take a line of their own below a wide desktop: the bar grows to hold them, whole, and the
// room's title starts under it.
for (const width of [390, 768, 1440]) {
  test(`rooms fit: /wallet/embedded keeps the Web3 bar's labels inside the bar, above the title, at ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, who);
    await open(page, '/wallet/embedded');
    const title = page.getByRole('main').getByRole('heading', { level: 1 });
    await expect(title).toBeVisible();
    const labels = page.getByTestId('tb').locator('[data-chip]');
    await expect(labels).toHaveCount(3);
    const bar = await page.getByTestId('tb').boundingBox();
    for (const label of await labels.all()) {
      const box = await label.boundingBox();
      const text = await label.textContent();
      expect(box.y, `"${text}" starts inside the bar`).toBeGreaterThanOrEqual(bar.y);
      expect(box.y + box.height, `"${text}" ends inside the bar`).toBeLessThanOrEqual(bar.y + bar.height);
      expect(box.x + box.width, `"${text}" ends on the screen`).toBeLessThanOrEqual(width);
      expect(await label.evaluate((el) => el.scrollWidth - el.clientWidth), `"${text}" is cut short`).toBeLessThanOrEqual(0);
    }
    expect(bar.y + bar.height, 'the bar ends above the title').toBeLessThanOrEqual((await title.boundingBox()).y);
  });
}
