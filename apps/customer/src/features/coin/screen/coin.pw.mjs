import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from './coin.mock.mjs';
import {
  fills,
  venueChartCandles,
  venueChartMarkets,
  venueBalances,
  venueFills,
  venueMarketStates,
  venuePositions,
  venueTickers,
  venueWallets,
  wireTicker,
} from './coin.fixtures.mjs';
import { refusal } from '../../../shared/trade.mock.mjs';

const shots = process.env.COIN_SHOTS ?? join(tmpdir(), 'intafaced-coin-shots');
mkdirSync(shots, { recursive: true });
const PREFERENCES_KEY = 'intafaced.customer.view.v1';

const forbidden = /unavailable|not connected|restricted|fixture|lifecycle|undefined|NaN|\[object|ledger|room\b/i;

const shot = async (page, name) => {
  for (const [width, height] of [
    [1440, 900],
    [1280, 800],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(shots, `${name}-${width}x${height}.png`) });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
};
const open = async (page, path = '/coin/BTC') => {
  await page.goto(path);
  await page.getByTestId('if-coin').waitFor();
};
const ready = async (page) => {
  await expect(page.getByTestId('price')).toBeVisible();
  await expect(page.getByTestId('coin-chart').locator('[data-chart]').first()).toBeAttached();
};
const box = async (locator) => await locator.first().boundingBox();
const tokenPx = (page, token) =>
  page.evaluate((name) => {
    const probe = document.createElement('div');
    probe.style.blockSize = `var(${name})`;
    (document.querySelector('[data-testid="if-coin"] [data-system="app"]') ?? document.querySelector('[data-look]')).append(probe);
    const height = probe.getBoundingClientRect().height;
    probe.remove();
    if (!(height > 0)) throw new Error(`${name} is not set on this page`);
    return height;
  }, token);
const texts = (locator) => locator.evaluateAll((nodes) => nodes.map((node) => node.textContent.trim()));
const priceText = (page) =>
  page.getByTestId('price').evaluate((node) => node.querySelector('[role="img"]')?.getAttribute('aria-label') ?? node.textContent.trim());
const expectPrice = (page, text) => expect.poll(() => priceText(page).catch(() => null), { timeout: 7000 }).toBe(text);
const pickQuote = async (page, quote) => {
  await page.getByTestId('coin-details-open').click();
  await page.getByTestId('coin-details').getByTestId('quote-pill').locator('select').selectOption(quote);
  await page
    .getByRole('dialog', { name: /details$/ })
    .getByRole('button', { name: 'Close' })
    .click();
};
const noForbidden = async (page) => expect(await page.getByTestId('if-coin').innerText()).not.toMatch(forbidden);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
});

test('loaded, 1440x900: the desk: the price with its keys, the day and the chart; your holding, scenarios, activity, orders and about under it; the ticket and the jump list beside it', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const notify = (url) => url.includes('/api/notify/');
  page.on('console', (message) => message.type() === 'error' && !/404 \(Not Found\)/.test(message.text()) && errors.push(message.text()));
  const venueOff = (url) => /\/api\/v1\/venue\/(market-states|tickers)(\?|$)/.test(new URL(url).pathname + '?');
  page.on(
    'response',
    (response) => response.status() === 404 && !notify(response.url()) && !venueOff(response.url()) && errors.push(`404 ${response.url()}`),
  );
  await mock(page);
  await open(page);
  await ready(page);

  await expect(page.getByTestId('coin-head').getByTestId('coin-name')).toHaveText('Bitcoin');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bitcoin price');
  await expect(page.getByTestId('pair')).toHaveText('BTC/USDT, spot');
  expect(await page.locator('[data-testid="coin-bar"], [data-testid="coin-bar__tabs"], .coin-star').count()).toBe(0);
  const star = page.getByTestId('coin-price-card').getByRole('button', { name: 'Add BTC to the watchlist' });
  await expect(star).toHaveAttribute('aria-pressed', 'false');
  expect(await page.getByRole('button', { name: 'Recurring buy', exact: true }).count()).toBe(0);
  expect(await page.locator('[data-testid="if-coin"] a[href^="#"]').count()).toBe(0);

  const panes = (side) =>
    page
      .getByTestId('coin-desk')
      .locator(`${side} .ws-pane[data-testid]`)
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')));
  expect(await panes('.ws-main')).toEqual(['coin-price-card', 'your-coin', 'coin-scenarios', 'recent', 'coin-orders', 'about']);
  expect(await panes('.ws-side')).toEqual(['coin-ticket']);
  await expect(page.locator('.ws-side').getByTestId('coin-movers')).toBeVisible();
  const hero = await box(page.getByTestId('coin-price-card'));
  const ticket = await box(page.getByTestId('coin-ticket'));
  const yours = await box(page.getByTestId('your-coin'));
  const recent = await box(page.getByTestId('recent'));
  expect(ticket.x).toBeGreaterThanOrEqual(hero.x + hero.width);
  expect(Math.round(ticket.y)).toBe(Math.round(hero.y));
  expect(Math.round(yours.width)).toBe(Math.round(hero.width));
  expect(yours.y).toBeGreaterThanOrEqual(hero.y + hero.height);
  expect(recent.y).toBeGreaterThan(yours.y + yours.height);

  await expectPrice(page, '67,812.40 USDT');
  const heroType = await page.getByTestId('price').evaluate((node) => {
    const probe = document.createElement('span');
    probe.style.fontSize = 'var(--app-t-hero)';
    probe.style.lineHeight = 'var(--app-lh-hero)';
    node.parentElement.append(probe);
    const role = getComputedStyle(probe).fontSize + '/' + getComputedStyle(probe).lineHeight;
    probe.remove();
    return { figure: getComputedStyle(node).fontSize + '/' + getComputedStyle(node).lineHeight, role };
  });
  expect(heroType.role).toMatch(/^\d+(\.\d+)?px\/\d+(\.\d+)?px$/);
  expect(heroType.figure).toBe(heroType.role);
  await expect(page.getByTestId('change')).toContainText('492.40 (0.73%)');
  await expect(page.getByTestId('change')).toContainText('past 24 h');
  await expect(page.getByTestId('change').locator('[data-arrow="up"]')).toHaveCount(1);
  await expect(page.getByTestId('price-label')).toHaveText('Last trade price');
  await expect(page.getByTestId('price-label')).toHaveClass(/coin-said/);
  await expect(page.getByTestId('coin-price-card')).not.toContainText(/Last updated/);
  const quotes = page.getByTestId('coin-price-card').getByRole('group', { name: 'Price in' });
  expect(await texts(quotes.getByRole('button'))).toEqual(['USDT', 'USDC']);
  await expect(quotes.getByRole('button', { name: 'USDT' })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.getByTestId('updated').count()).toBe(0);

  expect(await texts(page.getByTestId('coin-ranges').locator('button'))).toEqual(['1D', '1W', '1M', '3M', '1Y']);
  await expect(page.getByTestId('coin-ranges').locator('button', { hasText: '1D' })).toHaveAttribute('aria-pressed', 'true');
  expect(Math.round((await box(page.getByTestId('chart-area').locator('[data-chart]'))).height)).toBeGreaterThanOrEqual(
    Math.round(await tokenPx(page, '--app-chart-h-l')),
  );

  await expect(page.getByTestId('buy-button')).toHaveText('Buy or sell');
  await expect(page.getByTestId('buy-button')).toHaveAttribute('href', '/trade/buy?asset=BTC');
  await expect(page.getByTestId('trade-button')).toHaveText('Pro Desk');
  await expect(page.getByTestId('trade-button')).toHaveAttribute('href', '/trade/spot/BTC-USDT');

  const strip = page.getByTestId('coin-price-card').getByTestId('coin-stats');
  expect(await texts(strip.locator('.cn-fact > span:first-child'))).toEqual(['24 h range', '24 h volume']);
  await expect(page.getByTestId('stat-high')).toHaveText('68,100.50');
  await expect(page.getByTestId('stat-low')).toHaveText('65,800.25');
  await expect(page.getByTestId('stat-volume')).toHaveText('83.7 mn USDT');
  expect((await box(strip)).y).toBeLessThan((await box(page.getByTestId('chart-area'))).y);

  const position = page.getByTestId('your-coin');
  await expect(position.getByTestId('coin-h2')).toHaveText('Your position');
  const lines = position.locator('tbody tr');
  expect(await texts(lines.locator('th'))).toEqual(['Spot', 'Long 5×', 'Combined']);
  await expect(lines.nth(1)).toContainText('+$185.10');
  expect((await texts(lines.nth(1).locator('td'))).slice(0, 2)).toEqual(['+0.15', '$90,000.00']);
  await expect(position.getByTestId('coin-yours__value')).toHaveText('$16,953.10');
  await expect(position.locator('[data-figure="quantity"]')).toHaveText('0.25 BTC');

  const scenarios = page.getByTestId('coin-scenarios');
  await expect(scenarios.locator('tbody tr')).toHaveCount(4);
  await expect(scenarios.locator('tbody [aria-pressed="true"]')).toHaveCount(1);
  await expect(page.getByTestId('coin-ticket')).toContainText('the one review shows each one before it is sent');
  await expect(page.getByTestId('coin-orders')).toContainText('No open BTC orders.');

  await expect(page.locator('#coin-about h2')).toHaveText('About Bitcoin');
  expect(await page.locator('#coin-about p').count()).toBe(1);

  const movers = page.getByTestId('coin-movers').locator('li');
  await expect(movers.first()).toBeVisible();
  expect((await texts(movers.locator('a > span:first-child b'))).some((name) => /BTC/.test(name))).toBe(false);
  await expect(movers.first().locator('svg.app-spark')).toHaveCount(1);

  await expect(page.locator('#coin-recent-title')).toHaveText('Your Bitcoin activity');
  const rows = page.getByTestId('recent').locator('[data-row="fill"]');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Bought on BTC-PERP');
  await expect(rows.first()).toContainText('0.15 BTC at 90,000.00');
  await expect(rows.first()).toContainText('−6.08 USDC');
  await expect(rows.first()).toContainText('Fee paid');
  await expect(page.getByTestId('coin-recent__all')).toHaveAttribute('href', '/money/activity?asset=BTC');

  await page.getByTestId('coin-details-open').click();
  const details = page.getByRole('dialog', { name: 'Bitcoin details' });
  await expect(details.getByTestId('stat-balance')).toContainText('0.25 BTC');
  await expect(details.getByTestId('stat-balance')).toContainText('$16,953.10');
  await expect(details).toContainText('People use it to hold value and to send money to anyone, anywhere, at any hour.');
  expect(await details.getByTestId('coin-term').count()).toBe(3);
  await expect(details.getByTestId('stat-market-cap')).toContainText('not published');
  await expect(details.getByTestId('coin-network')).toContainText('Bitcoin');
  await expect(details.getByRole('button', { name: 'Recurring buy', exact: true })).toBeVisible();
  await details.getByRole('button', { name: 'Close' }).click();
  await expect(details).toHaveCount(0);

  await star.click();
  await expect(page.getByTestId('coin-price-card').getByRole('button', { name: 'Remove BTC from the watchlist' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await noForbidden(page);
  await shot(page, 'simple-loaded');
  expect(errors, errors.join('\n')).toEqual([]);
});

test('the day change holds on a 5-minute edge: the page and its candles keep one clock (#14953)', async ({ page }) => {
  const edge = Math.ceil(Date.now() / 300_000) * 300_000 + 300_000;
  await mock(page, {}, { now: edge - 1 });
  await open(page);
  await ready(page);
  await expect(page.getByTestId('change')).toContainText('492.40 (0.73%)');
});

test('your activity: none of this coin says so; a failed read says it failed, never none', async ({ page }) => {
  const others = { ...venueFills(), value: venueFills().value.filter((fill) => !fill.symbol.startsWith('BTC')) };
  await mock(page, { venueFills: () => others });
  await open(page, '/coin/BTC');
  await expect(page.getByTestId('coin-recent__empty')).toContainText('No BTC activity yet');
  await mock(page, { venueFills: 'error' });
  await open(page, '/coin/BTC');
  await expect(page.getByTestId('recent')).toContainText('Couldn’t load your trades.');
  await expect(page.getByTestId('coin-recent__empty')).toHaveCount(0);
  await expect(page.getByTestId('recent').locator('.app-skel')).toHaveCount(0);
});

test('your activity with no venue trading wallet: the own desk’s fills of this coin, newest first; a full page of other coins says so, never none (#15529)', async ({
  page,
}) => {
  const noWallet = venueWallets([]);
  await mock(page, { venueWallets: noWallet });
  await open(page, '/coin/BTC');
  const rows = page.getByTestId('recent').locator('[data-row="fill"]');
  await expect(rows).toHaveCount(5);
  expect(await rows.evaluateAll((items) => items.map((item) => item.getAttribute('data-fill')))).toEqual(['f1', 'f3', 'f4', 'f5', 'f6']);
  await expect(rows.first()).toContainText('Bought on BTC/USDT');
  await expect(rows.first()).toContainText('0.00015 BTC at 67,700.10');
  await expect(rows.first().locator('[data-figure="fee"]')).toHaveText('−<0.000001 BTC');
  await expect(rows.nth(1)).toContainText('Sold on BTC/USDT');
  await expect(rows.nth(1).locator('[data-figure="fee"]')).toHaveText('−0.01 USDT');

  const eth = fills().find((fill) => fill.symbol === 'ETH/USDT');
  const page100 = Array.from({ length: 100 }, (_, i) => ({ ...eth, id: `e${i}` }));
  await mock(page, { venueWallets: noWallet, fills: () => page100 });
  await open(page, '/coin/BTC');
  const empty = page.getByTestId('coin-recent__empty');
  await expect(empty).toContainText('No BTC trades in your latest 100');
  await expect(empty).toContainText('Older BTC activity may be under All.');
  await mock(page, { venueWallets: noWallet, fills: () => page100.slice(0, 3) });
  await open(page, '/coin/BTC');
  await expect(page.getByTestId('coin-recent__empty')).toContainText('No BTC activity yet');
});

test('your activity on a 390 px phone: each fill is one row inside the screen, its fee on its own line; the position shows its size and entry', async ({
  page,
}) => {
  await mock(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const row = page.getByTestId('recent').locator('[data-row="fill"]').first();
  await expect(row).toContainText('Bought on BTC-PERP');
  const r = await box(row);
  expect(r.x).toBeGreaterThanOrEqual(0);
  expect(r.x + r.width).toBeLessThanOrEqual(390);
  await expect(row.locator('.app-row__value')).toHaveText('−6.08 USDC');
  await expect(row.locator('.app-row__note')).toHaveText('Fee paid');
  await page.getByTestId('recent').screenshot({ path: join(shots, 'recent-phone-390.png') });

  const position = page.getByTestId('your-coin');
  await expect(position.locator('[data-figure="size"]')).toHaveText('0.15 BTC');
  await expect(position.locator('[data-figure="entry"]')).toHaveText('90,000.00');
});

test('More’s Recurring buy tile (?open=repeat-buy) opens the details with the recurring buy in them', async ({ page }) => {
  await mock(page);
  await open(page, '/coin/BTC?open=repeat-buy');
  await expect(page.getByRole('dialog', { name: 'Bitcoin details' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Recurring buy' })).toBeVisible();
});

test('Buy or sell opens the trade sheet for this coin', async ({ page }) => {
  await mock(page);
  await open(page);
  await ready(page);
  await page.getByTestId('buy-button').click();
  await expect(page).toHaveURL(/\/trade\/buy\?asset=BTC$/);
});

test('the desktop menu lights Trade; on a phone the bar holds Back beside the search field', async ({ page }) => {
  await mock(page);
  await open(page);
  await ready(page);
  await expect(page.locator('header.app-topbar-l [aria-current="page"]')).toHaveText('Trade');
  await page.setViewportSize({ width: 390, height: 844 });
  const bar = page.locator('header.app-topbar-p');
  await expect(bar.getByRole('link', { name: 'Back to Home' })).toHaveAttribute('href', '/home');
  await expect(
    bar
      .getByRole('button', { name: /Search/ })
      .or(bar.locator('.app-search, [role="search"], input'))
      .first(),
  ).toBeVisible();
  await expect(page.locator('.app-tabbar [aria-current="page"]')).toContainText('Home');
  await page.screenshot({ path: join(shots, 'phone-bar-390.png') });
});

test('scrubbing the chart writes the hovered price into the header, leaving restores the live one', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mock(page);
  await open(page);
  await ready(page);
  await expectPrice(page, '67,812.40 USDT');
  const host = await box(page.getByTestId('coin-chart__host'));
  await page.mouse.move(host.x + 80, host.y + host.height / 2);
  await page.mouse.move(host.x + 90, host.y + host.height / 2, { steps: 4 });
  const scrub = page.getByTestId('scrub-price');
  await expect(scrub).toBeVisible();
  const scrubbed = await scrub.locator('[role="img"]').getAttribute('aria-label');
  expect(scrubbed).toMatch(/^[\d,]+\.\d{2} USDT$/);
  expect(scrubbed).not.toBe('67,812.40 USDT');
  await expect(page.getByTestId('change')).toContainText(/(?:Today|Yesterday|\d{1,2} [A-Z][a-z]{2}(?: \d{4})?), \d{2}:\d{2}/);
  await expect(page.getByTestId('change')).not.toContainText('past 24 h');
  await page.waitForTimeout(150);
  await shot(page, 'simple-scrubbing');
  await page.mouse.move(host.x + host.width / 2, 10);
  await expect(page.getByTestId('scrub-price')).toHaveCount(0);
  await expectPrice(page, '67,812.40 USDT');
  await expect(page.getByTestId('change')).toContainText('past 24 h');
  expect(errors).toEqual([]);
});

test('range pills are a ToggleGroup: arrow keys move between them, Enter picks, each range reads its own candles', async ({ page }) => {
  const api = await mock(page);
  await open(page);
  await ready(page);
  const pill = (label) => page.getByTestId('coin-ranges').locator('button', { hasText: new RegExp(`^${label}$`) });
  // Catches: the top and the chosen button giving two changes for one span, each worked out from its own source (#16842).
  const agrees = async (label) => {
    const beside = (await pill(label).locator('xpath=following-sibling::span').innerText()).replace(/^[+−-]/, '');
    expect(beside).toMatch(/^[\d.]+%$/);
    await expect(page.getByTestId('change')).toContainText(`(${beside})`);
  };
  await agrees('1D');
  await pill('1D').focus();
  await page.keyboard.press('ArrowRight');
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('1W');
  await page.keyboard.press('Enter');
  await expect(pill('1W')).toHaveAttribute('aria-pressed', 'true');
  await expect(pill('1D')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('change')).toContainText('past week');
  await agrees('1W');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('change')).toContainText('past month');
  await agrees('1M');
  await pill('3M').click();
  await expect(page.getByTestId('change')).toContainText('past 3 months');
  await agrees('3M');
  await pill('1Y').click();
  await expect(page.getByTestId('change')).toContainText('past year');
  await agrees('1Y');
  const asked = api.seen('ohlcv').filter((call) => call.symbol === 'BTC/USDT');
  const has = (timeframe, limit) => asked.some((call) => call.timeframe === timeframe && call.limit === limit);
  expect(has('5m', 288)).toBe(true);
  expect(has('1h', 168)).toBe(true);
  expect(has('4h', 180)).toBe(true);
  expect(has('1d', 90)).toBe(true);
  expect(has('1d', 365)).toBe(true);
  expect(asked.some((call) => call.timeframe === '1w')).toBe(false);
  await shot(page, 'simple-range-1y');
});

/** Trades in one interval of five, at only two prices, and the first interval opens at the other price than it closes at. */
const quietCandles = ({ timeframe, limit }) => {
  const step = { '5m': 300_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 }[timeframe];
  const end = Math.floor(Date.now() / step) * step;
  return Array.from({ length: limit }, (_, i) => i)
    .filter((i) => i % 5 === 2)
    .map((i, n) => {
      const [open, close] = n % 2 ? ['60000.00', '60600.00'] : ['60600.00', '60000.00'];
      return [end - (limit - 1 - i) * step, open, '60600.00', '60000.00', i + 5 >= limit ? '60600.00' : close, '1'];
    });
};
for (const [kind, world] of [
  ['hardly trades', () => ({ ohlcv: quietCandles })],
  [
    'trades all the time, its mark price a little off the last trade',
    () => {
      const prices = venueTickers();
      prices.value['BTC-PERP'].mark = '91300';
      return { venueMarketStates: venueMarketStates(), venueTickers: prices, venueChartMarkets: venueChartMarkets(), venueChartCandles };
    },
  ],
]) {
  // Catches: the top or a span's button counting from or to a price the line doesn't draw, and the line's end coloured from another start (#16842).
  test(`a coin that ${kind}: on every span the top, its button and the line's first and last price agree`, async ({ page }) => {
    await mock(page, world());
    await open(page, '/coin/BTC');
    await ready(page);
    const chart = page.getByTestId('coin-chart');
    for (const span of ['1D', '1W', '1M', '3M', '1Y']) {
      const beside = page.getByTestId('coin-ranges').locator('.cn-return').filter({ hasText: span });
      await beside.getByRole('button').click();
      await expect(chart.getByRole('slider')).toBeVisible();
      const closes = await chart
        .locator('.app-scale__tables tbody tr')
        .evaluateAll((rows) => rows.map((row) => row.cells[1].textContent.replaceAll(',', '').match(/\d+(?:\.\d+)?/)?.[0]).filter(Boolean));
      const [first, last] = [Number(closes[0]), Number(closes.at(-1))];
      expect(last).toBeGreaterThan(first);
      const share = `${((last / first - 1) * 100).toFixed(2)}%`;
      await expect(beside.locator('.app-num'), `${span} on its button`).toHaveText(`+${share}`);
      const change = (last - first).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      await expect(page.getByTestId('change'), `${span} at the top`).toContainText(`${change} (${share})`);
      await expect(chart.locator('.app-scale__wedge'), `the end of the line on ${span}`).toHaveClass(/app-gain/);
    }
  });
}

test('tooltips in the details open on keyboard focus', async ({ page }) => {
  await mock(page);
  await open(page);
  await ready(page);
  await page.getByTestId('coin-details-open').click();
  const details = page.getByTestId('coin-details');
  await details.getByTestId('coin-term').first().focus();
  const tip = details.getByRole('tooltip');
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('What you hold now, with its value at the last price.');
  await shot(page, 'simple-tooltip');
});

test('a coin with USDT and USDC markets picks its quote in the details, and the price follows it', async ({ page }) => {
  await mock(page);
  await open(page);
  await ready(page);
  await expectPrice(page, '67,812.40 USDT');
  await pickQuote(page, 'USDC');
  await expect(page.getByTestId('pair')).toHaveText('BTC/USDC, spot');
  await expectPrice(page, '67,790.10 USDC');
  await open(page, '/coin/IFC');
  await ready(page);
  await page.getByTestId('coin-details-open').click();
  expect(await page.getByTestId('quote-pill').count()).toBe(0);
});

test('the keys are the drawn keys, the desk follows the quote, and the day comes under them', async ({ page }) => {
  await mock(page);
  await open(page);
  await ready(page);
  expect(await page.getByTestId('buy-card').count()).toBe(0);
  const desk = page.getByTestId('coin-price-card').getByRole('link', { name: 'Pro Desk', exact: true });
  await expect(desk).toHaveAttribute('href', '/trade/spot/BTC-USDT');
  expect(Math.round((await box(desk)).height)).toBe(Math.round(await tokenPx(page, '--app-key-h')));
  await pickQuote(page, 'USDC');
  await expect(desk).toHaveAttribute('href', '/trade/spot/BTC-USDC');
  const keys = await box(desk);
  expect((await box(page.getByTestId('coin-stats'))).y).toBeGreaterThan(keys.y + keys.height - 1);
});

test('USDT: counted at 1 USD, no chart, no range pills, no keys', async ({ page }) => {
  await mock(page);
  await open(page, '/coin/USDT');
  await expect(page.getByTestId('dollar-price')).toHaveText('$1.00 (counted at 1 USD)');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tether price');
  expect(await page.locator('[data-testid="coin-chart"], [data-testid="coin-ranges"], [data-testid="buy-button"]').count()).toBe(0);
  await expect(page.getByTestId('your-coin')).toContainText('9,993 USDT');
  await expect(page.locator('#coin-about h2')).toHaveText('About Tether');
  await expect(page.locator('#coin-recent-title')).toHaveText('Your Tether activity');
  await noForbidden(page);
  await shot(page, 'usdt');
  await open(page, '/coin/USDC');
  await expect(page.getByTestId('dollar-price')).toHaveText('$1.00 (counted at 1 USD)');
  await expect(page.locator('#coin-about h2')).toHaveText('About USD Coin');
});

test('IFC: no About words until its wording is approved, and no position', async ({ page }) => {
  await mock(page);
  await open(page, '/coin/IFC');
  await ready(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('IFC price');
  expect(await page.locator('#coin-about .coin-words').count()).toBe(0);
  await expect(page.locator('#coin-about')).toContainText('INTAFACED publishes no description of IFC.');
  await expect(page.getByTestId('your-coin')).toContainText('No IFC position');
  await page.getByTestId('coin-details-open').click();
  await expect(page.getByTestId('stat-balance')).toContainText('0 IFC');
  await shot(page, 'ifc');
});

test('an unknown asset goes back to the markets list; a lower-case address works', async ({ page }) => {
  await mock(page);
  await page.goto('/coin/ZZZ');
  await expect(page).toHaveURL(/\/trade$/);
  await expect(page.getByTestId('elsewhere')).toBeVisible();
  await open(page, '/coin/btc');
  await ready(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bitcoin price');
});

test('loading: the final shape in skeletons, then the page', async ({ page }) => {
  const api = await mock(page, { markets: 'hang' });
  await open(page);
  await expect(page.getByTestId('coin-loading')).toBeVisible();
  await expect(page.getByTestId('coin-loading').locator('[data-region="chart"] .app-skel').first()).toBeVisible();
  const waiting = Math.round((await box(page.getByTestId('coin-loading').locator('[data-region="chart"]'))).y);
  await expect(page.getByTestId('coin-loading').getByTestId('coin-name')).toHaveText('Bitcoin');
  await shot(page, 'loading-page');
  await api.release();
  await ready(page);
  expect(Math.round((await box(page.getByTestId('coin-price-card'))).y)).toBe(waiting);
});

test('loading: price card skeleton while the ticker and candles load', async ({ page }) => {
  const api = await mock(page, { ticker: 'hang', ohlcv: 'hang' });
  await open(page);
  await expect(
    page.locator('[data-testid="coin-price-card"] [data-testid="chart-area"] .app-skel, [data-testid="coin-price-card"] .app-skel').first(),
  ).toBeVisible();
  await expect(page.getByTestId('price')).toHaveCount(0);
  await shot(page, 'loading-card');
  await api.release();
  await ready(page);
});

test('empty: a market that has never traded says so, with the pills still usable', async ({ page }) => {
  await mock(page, {}, { history: 'none' });
  await open(page);
  await expect(page.getByTestId('chart-empty')).toHaveText('No trades yet in this period.');
  await expectPrice(page, '67,812.40 USDT');
  await expect(page.getByTestId('change')).toContainText('—');
  await page.getByTestId('coin-ranges').locator('button', { hasText: '1W' }).click();
  await expect(page.getByTestId('coin-ranges').locator('button', { hasText: '1W' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('chart-empty')).toBeVisible();
  await shot(page, 'empty-chart');
});

test('a market younger than a day: the change says since when, the stats say their window, long ranges show what there is', async ({
  page,
}) => {
  const api = await mock(page, {}, { history: 'young', young: true });
  await open(page);
  await expect(page.getByTestId('change')).toContainText(/Since (Today|Yesterday), \d{2}:\d{2}/);
  await page.getByTestId('coin-ranges').locator('button', { hasText: '1Y' }).click();
  await expect(page.getByTestId('coin-chart').locator('[data-chart]').first()).toBeAttached();
  expect(await page.getByTestId('chart-empty').count()).toBe(0);
  const asked = api.seen('ohlcv').filter((call) => call.symbol === 'BTC/USDT');
  for (const [timeframe, limit] of [
    ['1d', 365],
    ['4h', 180],
    ['1h', 168],
  ])
    expect(
      asked.some((call) => call.timeframe === timeframe && call.limit === limit),
      `${timeframe}x${limit}`,
    ).toBe(true);
  await expect(page.getByTestId('change')).toContainText(/Since (Today|Yesterday), \d{2}:\d{2}/);
  await page.getByTestId('coin-details-open').click();
  await expect(page.getByTestId('stat-young')).toContainText('This market is less than a day old, so these figures start at');
  await shot(page, 'young-market');
});

test('error: the chart fails alone, the price and the keys stay', async ({ page }) => {
  await mock(page, { ohlcv: 'error' });
  await open(page);
  await expect(page.getByRole('button', { name: 'Try again' }).first()).toBeVisible();
  await expect(page.getByTestId('coin-price-card')).toContainText('Couldn’t load the chart.');
  await expectPrice(page, '67,812.40 USDT');
  await expect(page.getByTestId('buy-button')).toBeVisible();
  await noForbidden(page);
  await shot(page, 'error-chart');
});

test('error: the markets list fails, one retry, no raw codes', async ({ page }) => {
  await mock(page, { markets: 'error' });
  await open(page);
  await expect(page.getByTestId('if-coin')).toContainText('Couldn’t load the price.');
  await noForbidden(page);
  await shot(page, 'error-page');
});

test('refused: a typed refusal reads as words, with its reference, never the raw code', async ({ page }) => {
  await mock(page, { markets: refusal('trade.account_restricted', 'held', 403) });
  await open(page);
  await expect(page.getByTestId('if-coin').locator('[data-kind="refused"]')).toBeVisible();
  expect(await page.getByTestId('if-coin').innerText()).not.toMatch(/trade\.account_restricted|\btrade\./);
  await shot(page, 'refused-page');
});

test('refused: the price is refused, the page says why in plain words', async ({ page }) => {
  await mock(page, { ticker: refusal('trade.market_closed', 'closed', 403) });
  await open(page);
  await expect(page.getByTestId('coin-price-card')).toBeVisible();
  expect(await page.getByTestId('coin-price-card').innerText()).not.toMatch(/trade\.market_closed/);
  await shot(page, 'refused-price');
});

test('hide balances masks the holding, never the price', async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, JSON.stringify({ hideBalances: true })), PREFERENCES_KEY);
  await mock(page);
  await open(page);
  await ready(page);
  await expectPrice(page, '67,812.40 USDT');
  await expect(page.getByTestId('stat-high')).toHaveText('68,100.50');
  await expect(page.getByTestId('your-coin')).not.toContainText('13,685');
  await expect(page.getByTestId('your-coin')).not.toContainText('185.10');
  await expect(page.getByTestId('recent')).not.toContainText('6.08');
  await page.getByTestId('coin-details-open').click();
  await expect(page.getByTestId('stat-balance')).toContainText('••••');
  await expect(page.getByTestId('stat-balance')).not.toContainText('0.25');
});

test('phase2: loading and503 remain distinct from empty success', async ({ page }) => {
  const api = await mock(page, { markets: 'hang' });
  await open(page);
  await expect(page.getByTestId('coin-loading')).toBeVisible();
  await expect(page.getByTestId('coin-nomarket')).toHaveCount(0);
  await api.release();
  await expectPrice(page, '67,812.40 USDT');
  await mock(page, { markets: { status: 503, json: { error: { message: 'Test catalogue unavailable' } } } });
  await open(page);
  await expect(page.getByTestId('coin-problem')).toContainText('Couldn’t load the price');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.getByTestId('coin-nomarket')).toHaveCount(0);
  await expect(page.getByTestId('coin-loading')).toHaveCount(0);
});

test('phase2: successful empty catalogue keeps the held asset and settles', async ({ page }) => {
  await mock(page, { markets: () => [], venuePositions: () => venuePositions([]) });
  await open(page);
  await expect(page.getByTestId('coin-nomarket')).toContainText('BTC');
  await expect(page.getByTestId('coin-loading')).toHaveCount(0);
  await expect(page.getByTestId('your-coin')).toContainText('0.25 BTC');
  await expect(page.getByTestId('price')).toHaveCount(0);
  await expect(page.getByTestId('buy-button')).toHaveCount(0);
  await expect(page.getByTestId('trade-button')).toHaveCount(0);
  await page.screenshot({ path: join(shots, 'phase2-empty.png') });
  await open(page, '/coin/ZZZ');
  await expect(page).toHaveURL(/\/trade$/);
});

test('phase2: phone exact price stays inside its figure at any text size, and the quote picked in the details follows', async ({
  page,
}) => {
  test.setTimeout(20000);
  const api = await mock(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expectPrice(page, '67,812.40 USDT');
  for (const enlarged of [false, true]) {
    await page.evaluate((large) => {
      document.documentElement.style.fontSize = large ? '24px' : '';
      const price = document.querySelector('[data-testid=price]');
      price.style.fontSize = large ? `${parseFloat(getComputedStyle(price).fontSize) * 1.5}px` : '';
    }, enlarged);
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    await expectPrice(page, '67,812.40 USDT');
    const figure = await box(page.getByTestId('coin-price-card__figure'));
    const number = page.getByTestId('price').locator('[role="img"]');
    await expect.poll(async () => (await number.boundingBox())?.width ?? 0).toBeGreaterThan(100);
    const price = await box(number);
    expect(price.x + price.width).toBeLessThanOrEqual(figure.x + figure.width + 1);
    await page.screenshot({ path: join(shots, `phase2-phone-${enlarged ? 'large' : 'normal'}.png`) });
  }
  await pickQuote(page, 'USDC');
  await expectPrice(page, '67,790.10 USDC');
  await expect(page.getByTestId('pair')).toHaveText('BTC/USDC, spot');
  api.set('ticker', ({ symbol }) => ({ ...wireTicker(symbol, {}), last: '67.40' }));
  await open(page);
  await expectPrice(page, '67.40 USDT');
  await pickQuote(page, 'USDC');
  await expectPrice(page, '67.40 USDC');
  await page.screenshot({ path: join(shots, 'phase2-phone-short.png') });
});

const venueOn = (page) =>
  mock(page, {
    venueMarketStates: venueMarketStates(),
    venueTickers: venueTickers(),
    venueChartMarkets: venueChartMarkets(),
    venueChartCandles: venueChartCandles,
  });
for (const [asset, symbol, price] of [
  ['BTC', 'BTC-PERP', '91,234.00 USDC'],
  ['ETH', 'ETH-PERP', '3,012.50 USDC'],
]) {
  test(`venue on: ${asset} trades as ${symbol}, so the page shows its price, the day from its candles and the way to its desk`, async ({
    page,
  }) => {
    const api = await venueOn(page);
    await open(page, `/coin/${asset}`);
    await expect(page.getByTestId('coin-nomarket')).toHaveCount(0);
    await expectPrice(page, price);
    await expect(page.getByTestId('price-label')).toHaveText('Mark price');
    await expect(page.getByTestId('price-label')).toHaveClass(/coin-said/);
    await expect(page.getByTestId('coin-chart').locator('[data-chart]').first()).toBeAttached();
    await expect(page.getByTestId('pair')).toHaveText(`${symbol}, perpetual`);
    await expect(page.getByTestId('stat-high')).toHaveText(/^[\d,]+\.\d{2}$/);
    await expect(page.getByTestId('stat-low')).toHaveText(/^[\d,]+\.\d{2}$/);
    expect(api.seen('venueChartCandles').some((call) => call.timeframe === '5m' && call.limit === 288)).toBe(true);
    await expect(page.getByTestId('buy-button')).toHaveCount(0);
    const trade = page.getByTestId('trade-button');
    await expect(trade).toHaveText('Pro Desk');
    await expect(trade).toHaveAttribute('href', `/trade/futures/${symbol}`);
    const sparkRead = (call) => call.timeframe === '1h' && call.limit === 24 && call.symbol !== symbol;
    expect(
      api
        .seen('venueChartCandles')
        .filter((call) => !sparkRead(call))
        .every((call) => call.symbol === symbol),
    ).toBe(true);
    await expect(page.getByTestId('coin-movers').locator('svg.app-spark').first()).toBeVisible();
    expect(api.seen('venueChartCandles').some(sparkRead)).toBe(true);
    expect(api.seen('venueChartCandles').length).toBeGreaterThan(0);
    expect(api.seen('ticker').filter((call) => call.symbol === symbol)).toEqual([]);
    expect(api.seen('ohlcv')).toEqual([]);
    await noForbidden(page);
    await page.screenshot({ path: join(shots, `venue-${asset}.png`) });
    await page.setViewportSize({ width: 390, height: 844 });
    await expectPrice(page, price);
    await expect(trade).toBeVisible();
    await page.screenshot({ path: join(shots, `venue-${asset}-390.png`), fullPage: true });
  });
}

test('venue on: a listed coin whose price read came back with no prices says the price failed, never "no market" (#15391)', async ({
  page,
}) => {
  const api = await mock(page, {
    venueMarketStates: venueMarketStates(),
    venueTickers: { ...venueTickers(), value: {} },
    venueChartMarkets: venueChartMarkets(),
    venueChartCandles: venueChartCandles,
  });
  await open(page, '/coin/BTC');
  await expect(page.getByTestId('coin-price-failed')).toContainText('Couldn’t load the price.');
  await expect(page.getByTestId('coin-nomarket')).toHaveCount(0);
  await expect(page.getByTestId('price')).toHaveCount(0);
  api.set('venueTickers', venueTickers());
  await page.getByTestId('coin-price-failed').getByRole('button', { name: 'Try again' }).click();
  await expectPrice(page, '91,234.00 USDC');
});

test('venue on: a coin the venue lists with no price among its others still says there is no market', async ({ page }) => {
  const prices = venueTickers();
  delete prices.value['BTC-PERP'];
  await mock(page, {
    venueMarketStates: venueMarketStates(),
    venueTickers: prices,
    venueChartMarkets: venueChartMarkets(),
    venueChartCandles: venueChartCandles,
  });
  await open(page, '/coin/BTC');
  await expect(page.getByTestId('coin-nomarket')).toContainText('No market for BTC on this exchange');
  await expect(page.getByTestId('price')).toHaveCount(0);
  await expect(page.getByTestId('trade-button')).toHaveCount(0);
});

test('your position: none open and none held says so, a failed read says it failed; with only coins held, the holding and its lot-book cost', async ({
  page,
}) => {
  await mock(page, { venuePositions: () => venuePositions([]) });
  await open(page, '/coin/IFC');
  await ready(page);
  await expect(page.getByTestId('your-coin')).toContainText('No IFC position');
  await open(page, '/coin/BTC');
  await ready(page);
  const spot = page.getByTestId('your-coin').getByTestId('coin-position');
  await expect(spot).toContainText('0.25 BTC');
  await expect(spot.locator('[data-figure="average-price"]')).toHaveText('$60,000.00');
  await expect(spot.locator('[data-figure="cost-basis"]')).toHaveText('$15,000.00');
  await expect(spot.locator('[data-figure="result"]')).toHaveText('+$1,953.10');
  await mock(page, { venuePositions: 'error' });
  await open(page, '/coin/IFC');
  await expect(page.getByTestId('your-coin')).toContainText('Your position couldn’t be read.');
  // Catches: a known spot balance masking a failed position read on an asset the person holds.
  await open(page, '/coin/BTC');
  await expect(page.getByTestId('your-coin')).toContainText('Your position couldn’t be read.');
  await expect(spot).toHaveCount(0);
});

test('your position: coins held on the venue count with the ledger’s, so a desk buy at launch shows as held (#15527)', async ({ page }) => {
  await mock(page, {
    venuePositions: () => venuePositions([]),
    venueBalances: () => venueBalances([{ asset: 'BTC', free: '0.05', locked: '0.05', total: '0.1' }]),
  });
  await open(page, '/coin/BTC');
  await ready(page);
  const spot = page.getByTestId('your-coin').getByTestId('coin-position');
  await expect(spot.locator('[data-figure="quantity"]')).toHaveText('0.35 BTC');
  await expect(spot.locator('[data-figure="available"]')).toHaveText('0.3 BTC');
});

test('venue on: where the venue chart cannot be read, the card says so and never reads our own book (intafaced issue 13383)', async ({
  page,
}) => {
  const api = await mock(page, {
    venueMarketStates: venueMarketStates(),
    venueTickers: venueTickers(),
    venueChartMarkets: 'error',
    venueChartCandles: venueChartCandles,
  });
  await open(page, '/coin/BTC');
  await expect(page.getByTestId('coin-chart-problem')).toContainText('Couldn’t load the chart');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.getByTestId('coin-nomarket')).toHaveCount(0);
  expect(api.seen('ohlcv')).toEqual([]);
  expect(api.seen('ticker').filter((call) => call.symbol === 'BTC-PERP')).toEqual([]);
});
