import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { balances, emptyBalances, hourlyCandles, markets, tickers } from '../../../shared/wire.fixtures.mjs';

const shots = process.env.HOME_PRO_SHOTS ?? join(tmpdir(), 'intafaced-home-pro-shots');
mkdirSync(shots, { recursive: true });
const reference = process.env.HOME_PRO_REFERENCE;

const forbidden = /unavailable|not connected|restricted|fixture|lifecycle/i;
const moneyShape = /^[−+]?[$]?[\d,]+(\.\d+)?[%A-Z ]*$|^—$|^••••$/;
const PREFERENCES_KEY = 'intafaced.customer.view.v1';

const order = (id) => ({
  id,
  clientOrderId: null,
  timestamp: Date.now(),
  datetime: new Date().toISOString(),
  lastTradeTimestamp: null,
  symbol: 'BTC/USDT',
  type: 'limit',
  side: 'buy',
  timeInForce: 'GTC',
  postOnly: false,
  reduceOnly: false,
  price: '60000.00',
  stopPrice: null,
  average: null,
  amount: '0.01',
  filled: '0',
  remaining: '0.01',
  cost: '0',
  status: 'open',
  fee: null,
  trades: [],
  recoveryRequired: false,
  recoveryReason: null,
  reconciliationKey: null,
});

const VENUE_OFF = { status: 404, json: { code: 'NotFound', message: 'the user-venue door is off', intafacedCode: 'trade.user_venue_off' } };
const defaults = {
  'venue/market-states': VENUE_OFF,
  'venue/tickers': VENUE_OFF,
  markets: () => markets,
  tickers: () => tickers(),
  balance: () => balances(),
  ohlcv: (symbol) => hourlyCandles(symbol),
  'orders/open': () => [order('o1'), order('o2')],
};
async function mock(page, overrides = {}) {
  const served = { ...defaults, ...overrides };
  const held = [];
  const seen = [];
  const answer = (route, value, arg) => {
    if (value === 'error') return route.fulfill({ status: 500, body: 'no' });
    if (value && typeof value === 'object' && 'status' in value && 'json' in value)
      return route.fulfill({ status: value.status, json: value.json });
    return route.fulfill({ status: 200, json: typeof value === 'function' ? value(arg) : value });
  };
  await page.route('**/api/*/trpc/**', (route) => route.fulfill({ status: 404, json: { error: { message: 'not mocked' } } }));
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1\//, '');
    const name = path.startsWith('ohlcv/') ? 'ohlcv' : path === 'account/balance' ? 'balance' : path;
    const arg = name === 'ohlcv' ? decodeURIComponent(path.slice('ohlcv/'.length)) : undefined;
    seen.push(path);
    if (!(name in served)) return route.fulfill({ status: 404, json: { error: { message: 'not mocked' } } });
    if (served[name] === null) return void held.push({ route, name, arg });
    return answer(route, served[name], arg);
  });
  return {
    seen,
    release: async () => {
      for (const name of Object.keys(served)) if (served[name] === null) served[name] = defaults[name];
      for (const { route, name, arg } of held.splice(0)) await answer(route, defaults[name], arg);
    },
  };
}
const pro = (page) => page.addInitScript((key) => localStorage.setItem(key, JSON.stringify({ layoutMode: 'pro' })), PREFERENCES_KEY);
const simple = (page) =>
  page.addInitScript(
    (key) => localStorage.getItem(key) ?? localStorage.setItem(key, JSON.stringify({ layoutMode: 'simple' })),
    PREFERENCES_KEY,
  );
const open = async (page, query = '') => {
  await page.goto(`/pro.html${query}`);
  await page.getByTestId('tb').waitFor();
};
const openPro = async (page) => {
  await pro(page);
  await open(page);
  await page.getByTestId('if-home-pro').waitFor();
};
const texts = (locator) => locator.evaluateAll((nodes) => nodes.map((node) => node.textContent.trim()));
const box = async (page, selector) => await page.locator(selector).first().boundingBox();
const heroText = (page) =>
  page.locator('[data-slot="hero-number"]').evaluate((node) => {
    const figure = node.querySelector('[role="img"]')?.getAttribute('aria-label') ?? node.firstElementChild?.textContent ?? '';
    return figure.trim();
  });
const expectHero = (page, text) => expect.poll(() => heroText(page).catch(() => null), { timeout: 7000 }).toBe(text);
const ready = (page) => expect(page.getByTestId('hp-markets').locator('tr[data-symbol]').first()).toBeVisible();
const token = (page, name) =>
  page.evaluate((n) => parseFloat(getComputedStyle(document.querySelector('.lt-room')).getPropertyValue(n)), name);
const tokenColour = (page, name, property = 'color') =>
  page.evaluate(
    ([n, p]) => {
      const probe = document.createElement('span');
      probe.style[p] = `var(${n})`;
      document.querySelector('.lt-room').append(probe);
      const colour = getComputedStyle(probe)[p];
      probe.remove();
      return colour;
    },
    [name, property],
  );
const marketTab = (page, name) => page.getByRole('group', { name: 'Market filters' }).getByRole('button', { name, exact: true });
const noOverflow = async (page, label) => {
  const wide = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="if-home-pro"], [data-testid="if-home-pro"] *')]
      .filter((node) => node.getBoundingClientRect().right > innerWidth + 1)
      .slice(0, 4)
      .map((node) => `${node.tagName}.${typeof node.className === 'string' ? node.className : ''}`),
  );
  expect(wide, `${label}, too wide`).toEqual([]);
};
const shotBoth = async (page, name) => {
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: join(shots, `${name}-${size.width}x${size.height}.png`) });
  }
};

test('ready state at 1440x900: summary, assets, markets, words, numbers', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && !/404|not mocked/.test(message.text()) && errors.push(message.text()));
  await mock(page);
  await openPro(page);
  await ready(page);
  const home = page.getByTestId('if-home-pro');
  await expect(page.getByTestId('if-home')).toHaveCount(0);

  await expectHero(page, '$12,481.29');
  const summary = page.getByTestId('hp-summary');
  await expect(summary).toContainText('Est. total value');
  await expect(summary.locator('[data-slot="change-text"]')).toContainText('+$206.29');
  await expect(summary.locator('[data-slot="change-text"]')).toContainText('+1.68%');
  await expect(summary).toContainText('Today, from price moves');
  expect(await texts(page.getByTestId('hp-stat__label'))).toEqual(['Cash', 'Crypto', 'Open orders']);
  expect(await texts(page.getByTestId('hp-stat__value'))).toEqual(['$4,100.00', '$8,381.29', '2']);
  await expect(page.getByTestId('hp-stat__link')).toHaveAttribute('href', '/money/activity?tab=orders');
  expect(await texts(page.locator('[data-testid="hp-actions"] > *'))).toEqual(['Buy', 'Sell', 'Convert', 'Send', 'Receive']);
  expect(await page.getByTestId('hp-actions').locator('a.lt-button-primary').count()).toBe(1);
  await expect(page.getByTestId('hp-actions').locator('a').nth(0)).toHaveAttribute('href', '/trade/spot/BTC-USDT');
  expect(
    await page
      .locator('[data-testid="hp-actions"] > *')
      .first()
      .evaluate((node) => getComputedStyle(node).color),
  ).toBe(await tokenColour(page, '--lit-primary-fg'));
  expect(Math.round((await box(page, '[data-testid="hp-actions"] a')).height)).toBe(await token(page, '--lit-control-h'));
  const reserved = Math.round(
    (await token(page, '--lit-control-h')) +
      (await token(page, '--lit-type-hero-size')) * 1.6 +
      2 * (await token(page, '--lit-type-body-line')) +
      3 * (await token(page, '--lit-gap-item')),
  );
  expect(Math.round((await box(page, '[data-testid="hp-summary"]')).height)).toBeGreaterThanOrEqual(reserved);
  expect(Math.round((await box(page, '[data-testid="hp-summary"]')).height)).toBeLessThanOrEqual(reserved + 1);
  const strip = await box(page, '[data-region="hero"]');
  const actions = await box(page, '[data-testid="hp-actions"]');
  expect(Math.round(actions.x - strip.x)).toBe(0);
  expect(actions.y).toBeGreaterThanOrEqual(strip.y + strip.height);

  const assets = page.getByTestId('hp-assets');
  expect(await texts(assets.locator('th'))).toEqual(['Asset', 'Amount', 'Value', 'Today', 'Trade']);
  const rows = assets.locator('tr[data-asset]');
  expect(await rows.evaluateAll((nodes) => nodes.map((node) => node.dataset.asset))).toEqual(['BTC', 'USDT', 'ETH']);
  const cells = async (asset) => texts(assets.locator(`[data-asset="${asset}"] td`));
  expect(await cells('BTC')).toEqual(['BTCBitcoin', '0.1', '$6,781.24', '+2.75%', 'Trade']);
  expect(await cells('ETH')).toEqual(['ETHEthereum', '0.5', '$1,600.05', '+1.59%', 'Trade']);
  expect((await cells('USDT'))[0]).toBe('USDTTether');
  expect((await cells('USDT'))[4]).toBe('');
  await expect(assets.locator('[data-asset="BTC"] a').first()).toHaveAttribute('href', '/trade/spot/BTC-USDT');
  await expect(assets.locator('[data-asset="BTC"] a.lt-button')).toHaveAttribute('href', '/trade/spot/BTC-USDT');
  await expect(assets.locator('[data-asset="ETH"] a.lt-button')).toHaveAttribute('href', '/trade/spot/ETH-USDT');
  expect(Math.round((await box(page, '[data-testid="hp-assets__row"]')).height)).toBe(await token(page, '--lit-row-h'));
  const rights = await assets
    .locator('td:nth-child(3)')
    .evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().right)));
  expect(new Set(rights).size).toBe(1);

  const table = page.getByTestId('hp-markets').locator('table');
  expect(await texts(table.locator('th'))).toEqual(['Name', 'Price', '24h change', 'Last 24h', '24h range', 'Action']);
  const filters = page.getByRole('group', { name: 'Market filters' });
  expect(await texts(filters.locator('button.lt-tab'))).toEqual(['Favorites', 'All', 'Gainers', 'Losers']);
  await expect(filters.locator('button.lt-tab[aria-pressed="true"]')).toHaveText('All');
  const symbols = await page
    .getByTestId('hp-markets')
    .locator('tr[data-symbol]')
    .evaluateAll((nodes) => nodes.map((node) => node.dataset.symbol));
  expect(symbols.length).toBeGreaterThan(3);
  expect(symbols.length).toBeLessThanOrEqual(10);
  await expect(page.getByTestId('hp-markets').locator('tr[data-symbol]').first()).toContainText('Trade');
  await expect(page.getByTestId('hp-markets').locator('.lt-spark .lt-chart-line').first()).toBeVisible();
  await expect(page.getByTestId('hp-markets').getByTestId('hp-link')).toHaveAttribute('href', '/trade');
  expect(await texts(page.getByTestId('hp-markets').locator('[data-slot="pct"]'))).toContain('+2.75%');
  await expect(
    page.getByTestId('hp-markets').locator('[data-slot="pct"]').filter({ hasText: '+2.75%' }).first().locator('.lt-arrow-up'),
  ).toHaveCount(1);

  const ys = await page.evaluate(() =>
    ['[data-testid="hp-summary"]', '[data-testid="hp-assets"]', '[data-testid="hp-markets"] table'].map(
      (selector) => document.querySelector(selector).getBoundingClientRect().top,
    ),
  );
  expect([...ys].sort((a, b) => a - b)).toEqual(ys);
  const frame = await box(page, '.lt-room');
  const page_ = await page.locator('main').evaluate((node) => node.clientWidth);
  expect([Math.round(frame.x), Math.round(frame.width)]).toEqual([Math.round((page_ - 1224) / 2), 1224]);

  expect(await home.innerText()).not.toMatch(forbidden);
  for (const value of await texts(
    page.locator('[data-testid="if-home-pro"] [data-slot="money"], [data-testid="if-home-pro"] [data-money]'),
  ))
    expect(value, `money shape: ${value}`).toMatch(moneyShape);

  await page.locator('[data-testid="tb-right"] button').last().focus();
  const ring = await tokenColour(page, '--lit-focus');
  const path = [];
  for (let step = 0; step < 40; step++) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const node = document.activeElement;
      const style = getComputedStyle(node);
      return {
        name: node.getAttribute('aria-label') ?? node.textContent.trim().replace(/\s+/g, ' ').slice(0, 24),
        href: node.getAttribute('href'),
        outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
        inside: Boolean(node.closest('.lt-room')),
      };
    });
    if (!stop.inside) continue;
    expect(stop.outline, `focus ring on ${stop.name}`).toBe(`solid 2px ${ring}`);
    path.push(stop);
    if (path.length >= 12) break;
  }
  expect(path.map((stop) => stop.name).slice(0, 12)).toEqual([
    'Customise Home',
    'Hide balances',
    'How the total is worked out',
    'Assets',
    'About this change',
    'Named spaces not included',
    'Buy',
    'Sell',
    'Convert',
    'Send',
    'Receive',
    '2 open orders',
  ]);

  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    document.activeElement?.blur();
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(shots, 'home-pro-1440x900.png') });
  await page.screenshot({ path: join(shots, 'home-pro-1440-full.png'), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({ path: join(shots, 'home-pro-1280x800.png') });
  await noOverflow(page, '1280');
  expect(errors).toEqual([]);

  if (reference) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: join(shots, 'home-pro-1440x900.png') });
    const ours = readFileSync(join(shots, 'home-pro-1440x900.png')).toString('base64');
    const theirs = readFileSync(reference).toString('base64');
    const compare = await page.context().newPage();
    await compare.setViewportSize({ width: 2900, height: 940 });
    await compare.setContent(`<body style="margin:0;background:rgb(0 0 0);color:rgb(144 144 144);font:12px sans-serif;display:flex;gap:16px;padding:16px">
      <figure style="margin:0"><img src="data:image/png;base64,${ours}" style="width:1440px;display:block;border:1px solid rgb(46 46 46)"><figcaption style="padding-top:6px">INTAFACED (local test, mocked data)</figcaption></figure>
      <figure style="margin:0"><img src="data:image/png;base64,${theirs}" style="width:1440px;display:block;border:1px solid rgb(46 46 46)"><figcaption style="padding-top:6px">Reference: OKX markets list, captured 2026-10-13</figcaption></figure></body>`);
    await compare.screenshot({ path: join(shots, 'side-by-side-okx-markets.png') });
    await compare.close();
  }
});

test('the Simple / Pro switch changes Home at once, is remembered, and says what changes', async ({ page }) => {
  await mock(page);
  await simple(page);
  await open(page);
  await expect(page.getByTestId('if-home')).toBeVisible();
  await expect(page.getByTestId('if-home-pro')).toHaveCount(0);

  const group = page.getByRole('group', { name: 'Simple or Pro layout' });
  await expect(group).toBeVisible();
  await expect(group).toContainText('Simple');
  await expect(group).toContainText('Pro');
  expect(Math.round((await group.boundingBox()).height)).toBe(28);
  await expect(group.getByRole('button', { name: 'Simple' })).toHaveAttribute('aria-pressed', 'true');

  await group.hover();
  const tip = page.locator('[data-slot="tooltip-content"][data-open]');
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('Simple keeps things calm');
  await expect(tip).toContainText('Pro is denser');
  expect((await tip.boundingBox()).y).toBeGreaterThanOrEqual(38);
  await page.screenshot({ path: join(shots, 'switch-tooltip-1440x900.png'), clip: { x: 800, y: 0, width: 640, height: 200 } });

  await group.getByRole('button', { name: 'Pro' }).click();
  await expect(page.getByTestId('if-home-pro')).toBeVisible();
  await expect(page.getByTestId('if-home')).toHaveCount(0);
  await expect(group.getByRole('button', { name: 'Pro' })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).layoutMode, PREFERENCES_KEY)).toBe('pro');

  await page.reload();
  await page.getByTestId('if-home-pro').waitFor();
  await expect(page.getByRole('group', { name: 'Simple or Pro layout' }).getByRole('button', { name: 'Pro' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await page.getByRole('group', { name: 'Simple or Pro layout' }).getByRole('button', { name: 'Simple' }).click();
  await expect(page.getByTestId('if-home')).toBeVisible();
  await expect(page.getByTestId('if-home-pro')).toHaveCount(0);

  await page.getByRole('group', { name: 'Simple or Pro layout' }).getByRole('button', { name: 'Simple' }).focus();
  await page.keyboard.press('ArrowRight');
  const ring = await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement);
    return { name: document.activeElement.textContent, ring: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}` };
  });
  await page.waitForTimeout(400);
  const settled = await page.evaluate(() => getComputedStyle(document.activeElement).outlineColor);
  expect(ring.name).toBe('Pro');
  expect(settled).toBe(await tokenColour(page, '--lit-focus'));
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('if-home-pro')).toBeVisible();
});

test('the switch also changes the Trade list: Buy in Simple, Trade in Pro', async ({ page }) => {
  await mock(page);
  await simple(page);
  await open(page, '?screen=trade');
  const row = page
    .getByRole('grid', { name: 'Markets' })
    .getByRole('row', { name: /BTC\/USDT/ })
    .first();
  await expect(row.getByRole('button', { name: 'Buy BTC' })).toBeVisible();
  await page.getByRole('group', { name: 'Simple or Pro layout' }).getByRole('button', { name: 'Pro' }).click();
  await expect(row.getByRole('button', { name: 'Trade BTC/USDT' })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Buy BTC' })).toHaveCount(0);
  await page.mouse.move(0, 300);
  await page.screenshot({ path: join(shots, 'trade-list-pro-1440x900.png') });
  await page.getByRole('group', { name: 'Simple or Pro layout' }).getByRole('button', { name: 'Simple' }).click();
  await expect(row.getByRole('button', { name: 'Buy BTC' })).toBeVisible();
});

test('the switch is hidden below 1000px, where the top bar has no room for it', async ({ page }) => {
  await mock(page);
  for (const width of [390, 768, 999]) {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    await expect(page.getByRole('group', { name: 'Simple or Pro layout' })).toBeHidden();
  }
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(page.getByRole('group', { name: 'Simple or Pro layout' })).toBeVisible();
});

test('below 1000px the same switch is in the account menu, so Pro can always be left (review M2)', async ({ page }) => {
  await mock(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await pro(page);
  await open(page);
  await expect(page.getByTestId('if-home-pro')).toBeVisible();
  await page.getByRole('button', { name: 'Account menu' }).click();
  const group = page.getByRole('group', { name: 'Simple or Pro layout' });
  await expect(group).toBeVisible();
  await expect(group.getByRole('button', { name: 'Pro' })).toHaveAttribute('aria-pressed', 'true');
  await group.getByRole('button', { name: 'Simple' }).click();
  await expect(page.getByTestId('if-home')).toBeVisible();
  await group.getByRole('button', { name: 'Pro' }).click();
  await expect(page.getByTestId('if-home-pro')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: 'Account menu' }).click();
  await expect(page.getByRole('group', { name: 'Simple or Pro layout' })).toHaveCount(1);
});

test('hidden balances show bullets and prices stay', async ({ page }) => {
  await mock(page);
  await openPro(page);
  await ready(page);
  await page.getByRole('button', { name: 'Hide balances' }).click();
  await expectHero(page, '$••••');
  expect(await texts(page.getByTestId('hp-stat__value').locator('[data-slot="money"]'))).toEqual(['••••', '••••']);
  await expect(page.getByTestId('hp-assets')).not.toContainText('6,781');
  await expect(page.getByTestId('hp-assets')).not.toContainText('0.5');
  await expect(page.getByTestId('hp-summary').locator('[data-slot="change-text"]')).not.toContainText('206');
  await expect(page.getByTestId('hp-markets').locator('tr[data-symbol]').first()).toContainText('$');
  for (const value of await texts(
    page.locator('[data-testid="if-home-pro"] [data-slot="money"], [data-testid="if-home-pro"] [data-slot="amount"]'),
  ))
    expect(value).toMatch(moneyShape);
  await page.getByRole('button', { name: 'Show balances' }).click();
  await expectHero(page, '$12,481.29');
});

test('loading shows final-size skeletons and nothing moves when data arrives', async ({ page }) => {
  const api = await mock(page, { balance: null, markets: null, tickers: null, ohlcv: null, 'orders/open': null });
  await openPro(page);
  await expect(page.locator('.lt-ghost[data-busy] .lt-ghost-item').first()).toBeVisible();
  const hero = await page.getByTestId('hp-total__figure').locator('.lt-ghost[data-ghost="figure"] .lt-ghost-item').boundingBox();
  const heroLine = await box(page, '[data-testid="hp-total__figure"]');
  expect([Math.round(hero.width), Math.round(hero.height)]).toEqual([
    Math.round(heroLine.width * 0.6),
    Math.round((await token(page, '--lit-type-hero-size')) * 1.6),
  ]);
  expect(await page.getByTestId('hp-assets').locator('.lt-ghost-item').count()).toBeGreaterThan(5);
  expect(await page.getByTestId('hp-markets').locator('table[aria-busy="true"] .lt-ghost-item').count()).toBeGreaterThan(8);
  for (const width of await page
    .locator('[data-testid="if-home-pro"] .lt-ghost-item, [data-region="actions"] .lt-ghost-item, [data-region="pro"] .lt-ghost-item')
    .evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().width))))
    expect(width).toBeGreaterThan(0);
  const panelColour = await page.locator('[data-region="sections"]').evaluate((node) => getComputedStyle(node).backgroundColor);
  const raised = await tokenColour(page, '--lit-solid-bg-raised', 'backgroundColor');
  for (const selector of ['[data-testid="hp-summary"]', '[data-testid="hp-assets"]', '[data-testid="hp-markets"] table']) {
    const colour = await page
      .locator(`${selector} .lt-ghost-item`)
      .first()
      .evaluate((node) => getComputedStyle(node).backgroundColor);
    expect(colour, selector).not.toBe(panelColour);
    expect(colour, selector).toBe(raised);
  }
  const layout = () =>
    page.evaluate(() =>
      [
        '[data-testid="hp-summary"]',
        '[data-testid="hp-actions"]',
        '[data-region="pro"]',
        '[data-testid="hp-assets"]',
        '[data-testid="hp-markets"]',
        '[data-testid="hp-markets"] [data-testid="mkt-header"]',
      ].map((selector) => Math.round(document.querySelector(selector).getBoundingClientRect().top)),
    );
  const before = await layout();
  const sizes = () =>
    page.evaluate(() =>
      ['[data-testid="hp-summary"]', '[data-testid="hp-assets__row"]'].map((s) =>
        Math.round(document.querySelector(s).getBoundingClientRect().height),
      ),
    );
  const beforeSizes = await sizes();
  await shotBoth(page, 'home-pro-loading');
  await page.setViewportSize({ width: 1440, height: 900 });
  await api.release();
  await ready(page);
  await expectHero(page, '$12,481.29');
  await expect(page.getByTestId('hp-stat__value').last()).toHaveText('2');
  expect(await layout()).toEqual(before);
  expect(await sizes()).toEqual(beforeSizes);
});

test('empty account: zero is shown once, with one plain line and only Add money, Receive and Buy', async ({ page }) => {
  await mock(page, { balance: () => emptyBalances(), 'orders/open': () => [] });
  await openPro(page);
  await expectHero(page, '$0.00');
  await expect(page.getByTestId('hp-total__note')).toHaveText(/Your account is empty/);
  expect(await texts(page.locator('[data-testid="hp-actions"] > *'))).toEqual(['Add money', 'Receive', 'Buy']);
  await expect(page.getByTestId('hp-assets')).toHaveCount(0);
  await ready(page);
  expect(await page.getByTestId('if-home-pro').innerText()).not.toMatch(forbidden);
  await shotBoth(page, 'home-pro-empty');
});

test('refused balance: plain panel with its words, no raw code, markets still render', async ({ page }) => {
  await mock(page, {
    balance: { status: 403, json: { error: { message: 'denied', data: { intafacedCode: 'denied.screening_fixture' } } } },
  });
  await openPro(page);
  const block = page.getByTestId('hp-summary').locator('[data-slot="state-block"]');
  await expect(block).toContainText('Paused for account checks');
  await expect(block).not.toContainText('denied.screening_fixture');
  await expect(block).not.toContainText(forbidden);
  expect(await texts(page.locator('[data-testid="hp-actions"] > *'))).toEqual(['Receive']);
  await expect(page.getByTestId('hp-assets')).toHaveCount(0);
  await ready(page);
  await shotBoth(page, 'home-pro-refused');
});

test('failed balance call offers "Try again", which works', async ({ page }) => {
  let fail = true;
  await mock(page, { balance: () => (fail ? { __fail: true } : balances()) });
  await page.route('**/api/v1/account/balance', (route) =>
    fail ? route.fulfill({ status: 500, body: 'no' }) : route.fulfill({ status: 200, json: balances() }),
  );
  await openPro(page);
  const block = page.getByTestId('hp-summary').locator('[data-slot="state-block"]');
  await expect(block).toContainText('Couldn’t load your balance');
  await shotBoth(page, 'home-pro-error');
  fail = false;
  await block.getByRole('button', { name: 'Try again' }).click();
  await expectHero(page, '$12,481.29');
});

test('a failed orders call just leaves the open orders count out', async ({ page }) => {
  await mock(page, { 'orders/open': 'error' });
  await openPro(page);
  await expectHero(page, '$12,481.29');
  expect(await texts(page.getByTestId('hp-stat__label'))).toEqual(['Cash', 'Crypto']);
  await expect(page.getByTestId('hp-assets').locator('tr[data-asset="BTC"]')).toBeVisible();
  await ready(page);
});

test('failed markets call: the markets panel says so with "Try again"; the page does not go blank', async ({ page }) => {
  await mock(page, { markets: 'error' });
  await openPro(page);
  await expect(page.getByTestId('hp-markets').locator('[data-slot="state-block"]')).toContainText('Couldn’t load markets');
  await expect(
    page.getByTestId('hp-markets').locator('[data-slot="state-block"]').getByRole('button', { name: 'Try again' }),
  ).toBeVisible();
  await expect(page.getByTestId('hp-summary')).toBeVisible();
  await shotBoth(page, 'home-pro-markets-error');
});

test('markets tabs filter the table; Favorites is empty until a star is added', async ({ page }) => {
  await mock(page);
  await openPro(page);
  await ready(page);
  const symbolsOf = () =>
    page
      .getByTestId('hp-markets')
      .locator('tr[data-symbol]')
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.symbol));
  const all = await symbolsOf();
  await marketTab(page, 'Favorites').click();
  await expect(page.getByTestId('hp-markets').locator('[data-slot="state-block"]')).toContainText('Star a market to keep it here.');
  await marketTab(page, 'Gainers').click();
  const gainers = await symbolsOf();
  expect(gainers.length).toBeGreaterThan(0);
  expect(gainers.length).toBeLessThan(all.length);
  expect(gainers[0]).toBe('BTC-USDT');
  await marketTab(page, 'Losers').click();
  expect(await symbolsOf()).toEqual(['DOGE-USDT', 'IFC-USDT']);
  await marketTab(page, 'All').click();
  await page.getByTestId('hp-markets').locator('tr[data-symbol="ETH-USDT"] [aria-label^="Add"]').click();
  await marketTab(page, 'Favorites').click();
  expect(await symbolsOf()).toEqual(['ETH-USDT']);
  await shotBoth(page, 'home-pro-favorites');
});

test('responsive: no horizontal page scroll from 1280 down to 390', async ({ page }) => {
  await mock(page);
  await pro(page);
  for (const size of [
    { width: 1280, height: 800 },
    { width: 1180, height: 800 },
    { width: 1024, height: 800 },
    { width: 768, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await open(page);
    await ready(page);
    await noOverflow(page, `${size.width}px`);
    await page.screenshot({ path: join(shots, `home-pro-${size.width}x${size.height}.png`), fullPage: size.width < 800 });
  }
});
