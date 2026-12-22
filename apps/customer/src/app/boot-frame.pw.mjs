import { expect, test } from '@playwright/test';
import { trpc } from '../shared/wire.fixtures.mjs';

const TOLERANCE = 4;
const USER = '11111111-1111-4111-8111-111111111111';

const PHONE_BLOCKS = [
  ['top bar', '.bf-top', 'header:is(.app-topbar-l, .app-topbar-p)', true],
  ['tabs', '.bf-doors', '.app-tabbar', true],
  ['hero', '.app-wealth', '[data-testid="home-hero"]'],
  ['label', '.app-balance__label', '[data-testid="home-label"]'],
  ['figure', '.app-balance > .app-hero', '[data-testid="home-total"]'],
  ['ranges', '.app-wealth > .app-chips', '[data-testid="home-hero"] > .app-chips'],
  ['range', '.app-wealth > .app-chips > *', '[data-testid="home-hero"] > .app-chips > *', true],
  ['chart', '.app-wealth .app-chart', '[data-testid="home-hero"] .app-chart'],
  ['keys tray', '.app-actionbar', '[data-testid="home-actions"] > .app-actionbar'],
  ['key', '.app-actionbar > :is(button, a)', '[data-testid="home-actions"] .app-actionbar > :is(button, a)', true],
  ['next step', '.bf-next', '[data-testid="home-next"]'],
  ['next step row', '.bf-next .app-skel > li', '[data-testid="home-next"] .app-skel > li', true],
  ['markets', '.bf-markets', '[data-testid="hp-markets"]'],
  ['markets head', '.bf-markets > .app-panel__head', '[data-testid="hp-markets"] > .app-panel__head'],
  ['markets view', '.bf-markets .app-chips', '[data-testid="hp-markets"] .app-chips'],
  ['markets row', '.bf-markets .app-skel > li', '[data-testid="hp-markets"] .app-skel > li', true],
  ['positions', '.bf-open', '[data-testid="home-open"]'],
  ['positions head', '.bf-open > .app-panel__head', '[data-testid="home-open"] > .app-panel__head'],
  ['positions row', '.bf-open .app-skel > li', '[data-testid="home-open"] .app-skel > li', true],
  ['activity', '.bf-activity', 'section[aria-labelledby="home-activity-title"]'],
  ['activity head', '.bf-activity > .app-panel__head', 'section[aria-labelledby="home-activity-title"] > .app-panel__head'],
  ['activity row', '.bf-activity .app-skel > li', '[data-testid="home-activity"] .app-skel > li', true],
];

// Home's desktop room (project-state decision PR #5070): the frame draws its panes where Home draws them while it reads.
const DESKTOP_BLOCKS = [
  ['top bar', '.bf-top', 'header.app-topbar-l'],
  ...[
    ['workspace', '.ws'],
    ['top', '.hd-top'],
    ['value', '.hd-value'],
    ['statement', '.hd-statement'],
    ['allocation', '.hd-alloc'],
    ['tabs', '.hd-tabs'],
    ['table start', '.hd-assets'],
    ['side', '.ws-side'],
    ['asset', '.hd-asset'],
  ].map(([name, css]) => [name, css, css]),
];

async function boxes(browser, { width, height, frame, blocks }) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: width < 600 });
  const page = await context.newPage();
  await page.addInitScript(
    ([user]) => {
      localStorage.setItem(`intafaced.customer.home.started.open.v1:${user}`, 'closed');
    },
    [USER],
  );
  await page.route('**/api/**', async (route) => {
    if (route.request().url().includes('auth.refresh'))
      return route.fulfill({ status: 200, json: trpc({ accessToken: 'test-token', expiresAt: '2030-01-01T00:00:00.000Z', userId: USER }) });
  });
  if (frame) {
    await page.route(/\/assets\/index-[^/]+\.js$/, () => {});
    await page.goto('/home', { waitUntil: 'commit' });
    await expect(page.locator('#boot-frame')).toBeVisible();
    await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--if-space-4').trim() !== '');
    await page.waitForFunction(
      () => getComputedStyle(document.querySelector('#boot-frame [data-system]')).getPropertyValue('--app-pad').trim() !== '',
    );
  } else {
    await page.goto('/home');
    await expect(page.getByTestId('home-total')).toBeVisible();
    if (width < 1024) await expect(page.getByTestId('home-next')).toBeVisible();
    else await expect(page.locator('#root .hd-assets .app-skel')).toBeVisible();
    await expect(page.getByTestId('home-value-loading')).toBeVisible();
    await page.evaluate(() => document.fonts.load('400 1rem Inter'));
  }
  const found = await page.evaluate(
    ([blocks, frame]) =>
      blocks.map(([, f, h, all]) => {
        const selector = frame ? `#boot-frame ${f}` : `#root ${h}`;
        const els = all ? [...document.querySelectorAll(selector)] : [document.querySelector(selector)].filter(Boolean);
        return els
          .map((el) => el.getBoundingClientRect())
          .filter((r) => r.height > 0)
          .map((r) => [r.x, r.y, r.width, r.height].map(Math.round));
      }),
    [blocks, frame],
  );
  await context.close();
  return found;
}

for (const [width, height] of [
  [390, 844],
  [1280, 720],
  [1440, 900],
  [2560, 1440],
]) {
  test(`at ${width}, the frame's blocks sit on Home's loading boxes`, async ({ browser }) => {
    const blocks = width < 1024 ? PHONE_BLOCKS : DESKTOP_BLOCKS;
    const frame = await boxes(browser, { width, height, frame: true, blocks });
    const home = await boxes(browser, { width, height, frame: false, blocks });
    const off = [];
    blocks.forEach(([name], i) => {
      if (width >= 1024) expect(frame[i], name).toHaveLength(1);
      const count = Math.max(frame[i].length, home[i].length);
      for (let k = 0; k < count; k++) {
        const a = frame[i][k];
        const b = home[i][k];
        if (!a && b && b[1] >= height) continue;
        const sides = /head|label/.test(name) ? [1, 3] : /start/.test(name) ? [0, 1, 2] : [0, 1, 2, 3];
        if (!a || !b || sides.some((j) => Math.abs(a[j] - b[j]) > TOLERANCE))
          off.push(`${name} ${k}: frame ${a?.join(',') ?? 'missing'}, Home ${b?.join(',') ?? 'missing'}`);
      }
    });
    expect(off).toEqual([]);
  });
}
