import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from './coin.mock.mjs';
import { venueChartCandles, venueChartMarkets, venueMarketStates, venueTickers, wireTicker } from './coin.fixtures.mjs';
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
const pro = (page) => page.addInitScript((key) => localStorage.setItem(key, JSON.stringify({ layoutMode: 'pro' })), PREFERENCES_KEY);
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
const columns = (page) =>
  page
    .getByTestId('if-coin')
    .locator('.app-grid')
    .first()
    .evaluate((grid) => {
      const gap = parseFloat(getComputedStyle(grid).columnGap);
      const column = (grid.getBoundingClientRect().width - gap * 11) / 12;
      const scope = grid.closest('[data-system="app"]');
      const css = getComputedStyle(scope);
      return {
        gap,
        width: grid.getBoundingClientRect().width,
        room: scope.clientWidth - parseFloat(css.paddingInlineStart) - parseFloat(css.paddingInlineEnd),
        mainCol: column * 8 + gap * 7,
        sideCol: column * 4 + gap * 3,
        mainBox: grid.querySelector(':scope > .app-c8').getBoundingClientRect(),
        sideBox: grid.querySelector(':scope > .app-c4').getBoundingClientRect(),
      };
    });
const texts = (locator) => locator.evaluateAll((nodes) => nodes.map((node) => node.textContent.trim()));
const priceText = (page) =>
  page.getByTestId('price').evaluate((node) => node.querySelector('[role="img"]')?.getAttribute('aria-label') ?? node.textContent.trim());
const expectPrice = (page, text) => expect.poll(() => priceText(page).catch(() => null), { timeout: 7000 }).toBe(text);
const noForbidden = async (page) => expect(await page.getByTestId('if-coin').innerText()).not.toMatch(forbidden);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
});

test('Simple, loaded, 1440x900: grid, header, chart, range pills, stats, holding, about, activity', async ({ page }) => {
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

  expect(Math.round((await box(page.getByTestId('coin-bar'))).height)).toBe(Math.round(await tokenPx(page, '--app-row-1')));
  await expect(page.getByTestId('coin-name')).toHaveText('Bitcoin');
  await expect(page.getByTestId('coin-bar__ticker')).toHaveText('BTC');
  expect(await texts(page.getByTestId('coin-bar__tabs').locator('button'))).toEqual(['Overview', 'About']);
  expect(await page.locator('[data-testid="coin-bar"] a[href^="#"], [data-testid="if-coin"] a[href^="#"]').count()).toBe(0);

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bitcoin price');
  await expect(page.getByTestId('pair')).toHaveText('BTC/USDT');

  const cols = await columns(page);
  expect(Math.round(cols.width)).toBe(Math.round(Math.min(cols.room, await tokenPx(page, '--app-content-max'))));
  const left = await box(page.getByTestId('coin-price-card'));
  const buy = await box(page.getByTestId('buy-card'));
  const stats = await box(page.getByTestId('coin-stats'));
  expect(Math.round(cols.mainBox.width)).toBe(Math.round(cols.mainCol));
  expect(Math.round(cols.sideBox.width)).toBe(Math.round(cols.sideCol));
  expect(Math.round(cols.sideBox.x - (cols.mainBox.x + cols.mainBox.width))).toBe(Math.round(cols.gap));
  expect(Math.round(left.width)).toBe(Math.round(cols.mainCol));
  expect(Math.round(buy.width)).toBe(Math.round(cols.sideCol));
  expect(buy.x).toBeGreaterThan(left.x + left.width);
  expect(Math.round(buy.y)).toBe(Math.round(left.y));
  expect(Math.round(stats.width)).toBe(Math.round(cols.mainCol));
  expect(stats.y).toBeGreaterThan(left.y + left.height);
  const payRowLoc = page
    .getByTestId('buy-card')
    .getByTestId('buy-row')
    .filter({ has: page.getByTestId('available') });
  const payRow = await box(payRowLoc);
  const available = await box(page.getByTestId('available'));
  const payLabel = await box(payRowLoc.getByTestId('buy-row__text'));
  expect(available.x).toBeGreaterThanOrEqual(payLabel.x + payLabel.width - 1);
  expect(available.y).toBeGreaterThanOrEqual(payRow.y);
  expect(available.y + available.height).toBeLessThanOrEqual(payRow.y + payRow.height + 0.5);
  expect(available.x + available.width).toBeLessThanOrEqual(payRow.x + payRow.width + 0.5);

  await expectPrice(page, '$67,812.40');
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
  await expect(page.getByTestId('change')).toContainText('+$1,812.40 (+2.75%)');
  await expect(page.getByTestId('change')).toContainText('Past day');
  await expect(page.getByTestId('change').locator('[data-arrow="up"]')).toHaveCount(1);

  expect(await texts(page.getByTestId('coin-ranges').locator('button'))).toEqual(['1D', '1W', '1M', '6M', '1Y', 'All']);
  await expect(page.getByTestId('coin-ranges').locator('button', { hasText: '1D' })).toHaveAttribute('aria-pressed', 'true');

  expect(Math.round((await box(page.getByTestId('chart-area').locator('[data-chart]'))).height)).toBe(
    Math.round(await tokenPx(page, '--app-chart-h-l')),
  );

  await expect(page.getByTestId('updated')).toHaveText(/^Last updated \d{1,2} \w{3} 2026, \d{2}:\d{2} \(UTC\)$/);

  await expect(page.getByTestId('stat-high')).toContainText('$68,100.50');
  await expect(page.getByTestId('stat-low')).toContainText('$65,800.25');
  await expect(page.getByTestId('stat-volume')).toContainText('1,234.5678');
  await expect(page.getByTestId('stat-volume')).toContainText('24h volume (BTC)');
  await expect(page.getByTestId('stat-balance')).toContainText('0.25 BTC');
  await expect(page.getByTestId('stat-balance')).toContainText('$16,953.10');
  expect(await page.getByTestId('coin-stats').getByTestId('coin-term').count()).toBe(6);
  expect(Math.round((await box(page.getByTestId('stat-high'))).height)).toBe(Math.round(await tokenPx(page, '--app-row-receipt')));
  await expect(page.getByTestId('stat-market-cap')).toContainText('Market cap');
  await expect(page.getByTestId('stat-market-cap')).toContainText('not published');
  await expect(page.getByTestId('coin-network')).toContainText('Bitcoin');
  await expect(page.getByTestId('coin-stats')).not.toContainText(/rating|rank/i);

  const yours = page.getByTestId('your-coin');
  await expect(yours.getByTestId('coin-h2')).toHaveText('Your BTC');
  await expect(yours).toContainText('0.25 BTC');
  await expect(yours).toContainText('$16,953.10');
  await expect(yours).toContainText('Available');
  await expect(yours).toContainText('In orders');
  await expect(yours.locator('a', { hasText: 'Send' })).toHaveAttribute('href', '/pay/send');
  await expect(yours.locator('a', { hasText: 'Convert' })).toHaveAttribute('href', '/trade/convert?from=BTC');
  const position = yours.getByTestId('coin-position');
  await expect(position.locator('[data-figure="quantity"]')).toContainText('0.25 BTC');
  await expect(position.locator('[data-figure="average-price"]')).toHaveText('$60,000.00');
  await expect(position.locator('[data-figure="cost-basis"]')).toHaveText('$15,000.00');
  await expect(position.locator('[data-figure="result"]')).toHaveText('+$1,953.10');

  await expect(page.locator('#coin-about h2')).toHaveText('About Bitcoin');
  expect(await page.locator('#coin-about p').count()).toBe(3);

  await expect(page.locator('#coin-recent-title')).toHaveText('Recent BTC activity');
  const rows = page.getByTestId('recent').locator('tbody tr');
  expect(await rows.count()).toBe(5);
  const recent = await texts(page.getByTestId('recent').getByTestId('dk-trade-what'));
  expect(recent).toEqual(['Bought 0.00015 BTC', 'Sold 0.0002 BTC', 'Bought 0.001 BTC', 'Bought 0.0004 BTC', 'Bought 0.002 BTC']);
  await expect(page.getByTestId('coin-recent__all')).toHaveAttribute('href', '/money/activity?tab=trades&asset=BTC');

  await expect(page.getByTestId('buy-card')).toHaveAttribute('data-compact', 'true');
  await expect(page.getByTestId('buy-card')).toContainText('Enter an amount');
  expect(await page.getByTestId('buy-card').locator('[aria-label="Change coin"]').count()).toBe(0);

  await noForbidden(page);
  await shot(page, 'simple-loaded');
  expect(errors, errors.join('\n')).toEqual([]);
});

test('the day change holds on a 5-minute edge: the page and its candles keep one clock (#14953)', async ({ page }) => {
  const edge = Math.ceil(Date.now() / 300_000) * 300_000 + 300_000;
  await mock(page, {}, { now: edge - 1 });
  await open(page);
  await ready(page);
  await expect(page.getByTestId('change')).toContainText('+$1,812.40 (+2.75%)');
});

test('recent activity: no BTC fill in a short list says none; in a full page of other fills it points to View all instead of claiming none', async ({
  page,
}) => {
  const fill = (index, symbol) => ({
    id: `x${index}`,
    order: `order-x${index}`,
    timestamp: Date.now() - index * 60_000,
    datetime: new Date(Date.now() - index * 60_000).toISOString(),
    symbol,
    type: null,
    side: 'buy',
    takerOrMaker: 'taker',
    price: '2600.00',
    amount: '0.5',
    cost: '1300.000000',
    fee: { cost: '0.00050000', currency: 'ETH', rate: '0.001' },
  });
  await mock(page, { fills: () => [fill(1, 'ETH/USDT'), fill(2, 'ETH/USDT')] });
  await open(page, '/coin/BTC');
  await expect(page.getByTestId('coin-recent__empty')).toContainText('No BTC activity yet');
  await mock(page, { fills: () => Array.from({ length: 100 }, (_, index) => fill(index + 1, 'ETH/USDT')) });
  await open(page, '/coin/BTC');
  const empty = page.getByTestId('coin-recent__empty');
  await expect(empty).toContainText('No BTC trades in your latest 100');
  await expect(empty).not.toContainText('No BTC activity yet');
  await expect(empty.locator('a')).toHaveText('View all');
  await expect(empty.locator('a')).toHaveAttribute('href', '/money/activity?tab=all&asset=BTC');
});

test('recent activity on a 390 px phone: each fill stacks, every value under its own label, no figure broken mid-token (#11448)', async ({
  page,
}) => {
  await mock(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const table = page.getByTestId('recent').locator('table');
  await expect(table.locator('tbody tr')).toHaveCount(5);
  const read = await table.evaluate((node) => {
    const heads = [...node.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    const width = node.getBoundingClientRect().width;
    const rows = [...node.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => ({
        label: td.getAttribute('data-label'),
        display: getComputedStyle(td).display,
        share: td.getBoundingClientRect().width / width,
      })),
    );
    return { heads, width, rows };
  });
  expect(read.heads).toEqual(['Time', 'Trade', 'Price', 'Total', 'Fee']);
  expect(read.width).toBeLessThanOrEqual(390);
  for (const cells of read.rows) {
    expect(cells.map((cell) => cell.label)).toEqual(read.heads);
    for (const cell of cells) {
      expect(cell.display).not.toBe('table-cell');
      expect(cell.share).toBeGreaterThan(0.9);
    }
  }
  const first = table.locator('tbody tr').first();
  for (const [label, text] of [
    ['Price', '67,700.10'],
    ['Total', 'USDT'],
    ['Fee', '0.00000015 BTC'],
  ]) {
    const cell = first.locator(`td[data-label="${label}"]`);
    await expect(cell).toContainText(text);
    const lines = await cell.evaluate((td) => {
      const range = document.createRange();
      range.selectNodeContents(td);
      return range.getBoundingClientRect().height / parseFloat(getComputedStyle(td).lineHeight);
    });
    expect(lines, `${label} on one line`).toBeLessThan(1.5);
  }
  await page.getByTestId('recent').screenshot({ path: join(shots, 'recent-phone-390.png') });
});

test('the Buy card on the page is the working one: $10 of BTC reaches the review', async ({ page }) => {
  const api = await mock(page);
  await open(page);
  await ready(page);
  await page.getByLabel('Amount in USD').fill('10');
  const review = page.getByRole('button', { name: 'Review buy' });
  await expect(review).toBeEnabled();
  await review.click();
  await expect(page.getByRole('alertdialog')).toContainText('BTC');
  const previews = api.of('preview').map((call) => call.body?.clientOrderId ?? '');
  expect(previews.filter((id) => id.startsWith('buy:'))).toHaveLength(1);
  expect(previews.filter((id) => !id.startsWith('buy:') && !id.startsWith('est:'))).toEqual([]);
  expect(api.of('place').length).toBe(0);
  await shot(page, 'simple-buy-review');
});

test('the coin bar stays under the top bar when the page scrolls, and About scrolls to its section', async ({ page }) => {
  await mock(page);
  await open(page);
  await ready(page);
  await page.mouse.wheel(0, 700);
  await page.waitForTimeout(300);
  const topBar = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.blockSize = 'var(--a11y-obscured-top, var(--lit-topbar-h))';
    document.querySelector('[data-look]')?.append(probe);
    const height = probe.getBoundingClientRect().height;
    probe.remove();
    return height;
  });
  expect(Math.round((await box(page.getByTestId('coin-bar'))).y)).toBe(Math.round(topBar));
  await page.getByTestId('coin-bar__tabs').locator('button', { hasText: 'About' }).click();
  await expect(page.getByTestId('coin-bar__tabs').locator('button', { hasText: 'About' })).toHaveAttribute('aria-pressed', 'true');
  await shot(page, 'simple-scrolled-about');
  await page.getByTestId('coin-bar__tabs').locator('button', { hasText: 'Overview' }).click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(5);
});

test('scrubbing the chart writes the hovered price into the header, leaving restores the live one', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mock(page);
  await open(page);
  await ready(page);
  await expectPrice(page, '$67,812.40');
  const host = await box(page.getByTestId('coin-chart__host'));
  await page.mouse.move(host.x + 80, host.y + host.height / 2);
  await page.mouse.move(host.x + 90, host.y + host.height / 2, { steps: 4 });
  const scrub = page.getByTestId('scrub-price');
  await expect(scrub).toBeVisible();
  const scrubbed = await scrub.innerText();
  expect(scrubbed).toMatch(/^\$[\d,]+\.\d{2}$/);
  expect(scrubbed).not.toBe('$67,812.40');
  await expect(page.getByTestId('change')).toContainText(/\d{1,2} \w{3}, \d{2}:\d{2}/);
  await expect(page.getByTestId('change')).not.toContainText('Past day');
  await page.waitForTimeout(150);
  await shot(page, 'simple-scrubbing');
  await page.mouse.move(host.x + host.width / 2, 10);
  await expect(page.getByTestId('scrub-price')).toHaveCount(0);
  await expectPrice(page, '$67,812.40');
  await expect(page.getByTestId('change')).toContainText('Past day');
  expect(errors).toEqual([]);
});

test('range pills are a ToggleGroup: arrow keys move between them, Enter picks, each range reads its own candles', async ({ page }) => {
  const api = await mock(page);
  await open(page);
  await ready(page);
  const pill = (label) => page.getByTestId('coin-ranges').locator('button', { hasText: new RegExp(`^${label}$`) });
  await pill('1D').focus();
  await page.keyboard.press('ArrowRight');
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('1W');
  await page.keyboard.press('Enter');
  await expect(pill('1W')).toHaveAttribute('aria-pressed', 'true');
  await expect(pill('1D')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('change')).toContainText('Past week');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('change')).toContainText('Past month');
  await pill('6M').click();
  await expect(page.getByTestId('change')).toContainText('Past six months');
  await pill('1Y').click();
  await expect(page.getByTestId('change')).toContainText('Past year');
  await pill('All').click();
  await expect(page.getByTestId('change')).toContainText('All time');
  const asked = api.seen('ohlcv').filter((call) => call.symbol === 'BTC/USDT');
  const has = (timeframe, limit) => asked.some((call) => call.timeframe === timeframe && call.limit === limit);
  expect(has('5m', 288)).toBe(true);
  expect(has('1h', 168)).toBe(true);
  expect(has('4h', 180)).toBe(true);
  expect(has('1d', 180)).toBe(true);
  expect(has('1d', 365)).toBe(true);
  expect(has('1w', 260)).toBe(true);
  await shot(page, 'simple-range-all');
});

test('tooltips open on keyboard focus', async ({ page }) => {
  await mock(page);
  await open(page);
  await ready(page);
  await page.getByTestId('coin-stats').getByTestId('coin-term').first().focus();
  const tip = page.getByTestId('coin-stats').getByRole('tooltip');
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('The highest price traded in the last 24 hours.');
  await shot(page, 'simple-tooltip');
});

test('the star adds the market to the same watchlist Home uses', async ({ page }) => {
  await mock(page);
  await open(page);
  await ready(page);
  const star = page.getByRole('button', { name: 'Add BTC to watchlist' });
  await star.click();
  await expect(page.getByRole('button', { name: 'Remove BTC from watchlist' })).toHaveAttribute('aria-pressed', 'true');
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('trade-favorites:00000000-0000-4000-8000-000000000001') ?? '[]'),
  );
  expect(stored).toEqual(['BTC/USDT']);
  await page.getByRole('button', { name: 'Remove BTC from watchlist' }).click();
  await expect(page.getByRole('button', { name: 'Add BTC to watchlist' })).toHaveAttribute('aria-pressed', 'false');
});

test('a coin with USDT and USDC markets has a quote pill, and the price follows it', async ({ page }) => {
  await mock(page);
  await open(page);
  await ready(page);
  await expectPrice(page, '$67,812.40');
  await page.getByTestId('quote-pill').locator('select').selectOption('USDC');
  await expect(page.getByTestId('pair')).toHaveText('BTC/USDC');
  await expectPrice(page, '$67,790.10');
  await open(page, '/coin/IFC');
  await ready(page);
  expect(await page.getByTestId('quote-pill').count()).toBe(0);
});

test('Pro: a Trade button to the desk replaces the Buy card, and the stats come first', async ({ page }) => {
  await pro(page);
  await mock(page);
  await open(page);
  await ready(page);
  expect(await page.getByTestId('buy-card').count()).toBe(0);
  const trade = page.getByTestId('trade-button');
  await expect(trade).toHaveText('Trade BTC/USDT');
  await expect(trade).toHaveAttribute('href', '/trade/spot/BTC-USDT');
  const keyHeight = await tokenPx(page, '--app-key-h');
  expect(Math.round((await box(trade)).height)).toBe(Math.round(keyHeight));
  await expect(page.getByTestId('coin-price-card').getByTestId('trade-button')).toHaveCount(1);
  const card = await box(page.getByTestId('coin-price-card'));
  expect((await box(page.getByTestId('coin-stats'))).y).toBeGreaterThan(card.y + card.height);
  await shot(page, 'pro-loaded');
});

test('USDT: counted at 1 USD, no chart, no range pills, no buy card', async ({ page }) => {
  await mock(page);
  await open(page, '/coin/USDT');
  await expect(page.getByTestId('dollar-price')).toHaveText('$1.00 (counted at 1 USD)');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tether price');
  expect(await page.locator('[data-testid="coin-chart"], [data-testid="coin-ranges"], [data-testid="buy-card"]').count()).toBe(0);
  await expect(page.getByTestId('your-coin')).toContainText('9,993 USDT');
  await expect(page.locator('#coin-about h2')).toHaveText('About Tether');
  await expect(page.locator('#coin-recent-title')).toHaveText('Recent USDT activity');
  await noForbidden(page);
  await shot(page, 'usdt');
  await open(page, '/coin/USDC');
  await expect(page.getByTestId('dollar-price')).toHaveText('$1.00 (counted at 1 USD)');
  await expect(page.locator('#coin-about h2')).toHaveText('About USD Coin');
});

test('IFC: no About section until its wording is approved', async ({ page }) => {
  await mock(page);
  await open(page, '/coin/IFC');
  await ready(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('IFC price');
  expect(await page.locator('#coin-about').count()).toBe(0);
  expect(await page.getByTestId('coin-bar__tabs').count()).toBe(0);
  expect(await page.getByTestId('your-coin').count()).toBe(0);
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
  await expect(page.getByTestId('coin-loading').locator('[data-region="chart"] .app-skel')).toBeVisible();
  expect(Math.round((await box(page.getByTestId('coin-loading').locator('[data-region="chart"]'))).y)).toBeGreaterThan(100);
  await shot(page, 'loading-page');
  await api.release();
  await ready(page);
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
  await expectPrice(page, '$67,812.40');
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
  await expect(page.getByTestId('stat-young')).toContainText('This market is less than a day old, so these figures start at');
  await expect(page.getByTestId('change')).toContainText(/Since \d{1,2} \w{3}, \d{2}:\d{2}/);
  await page.getByTestId('coin-ranges').locator('button', { hasText: 'All' }).click();
  await expect(page.getByTestId('coin-chart').locator('[data-chart]').first()).toBeAttached();
  expect(await page.getByTestId('chart-empty').count()).toBe(0);
  await expect(page.getByTestId('change')).toContainText('All time');
  const asked = api.seen('ohlcv').filter((call) => call.symbol === 'BTC/USDT');
  for (const [timeframe, limit] of [
    ['1w', 260],
    ['1d', 365],
    ['4h', 180],
    ['1h', 168],
  ])
    expect(
      asked.some((call) => call.timeframe === timeframe && call.limit === limit),
      `${timeframe}x${limit}`,
    ).toBe(true);
  await page.getByTestId('coin-ranges').locator('button', { hasText: '1Y' }).click();
  await expect(page.getByTestId('change')).toContainText(/Since \d{1,2} \w{3}, \d{2}:\d{2}/);
  await shot(page, 'young-market');
});

test('error: the chart fails alone, the price and the Buy card stay', async ({ page }) => {
  await mock(page, { ohlcv: 'error' });
  await open(page);
  await expect(page.getByRole('button', { name: 'Try again' }).first()).toBeVisible();
  await expect(page.getByTestId('coin-price-card')).toContainText('Couldn’t load the chart.');
  await expectPrice(page, '$67,812.40');
  await expect(page.getByTestId('buy-card')).toBeVisible();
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
  await expectPrice(page, '$67,812.40');
  await expect(page.getByTestId('stat-balance')).toContainText('••••');
  await expect(page.getByTestId('stat-balance')).not.toContainText('0.25');
  await expect(page.getByTestId('your-coin')).not.toContainText('16,953');
  await expect(page.getByTestId('stat-high')).toContainText('$68,100.50');
});

for (const mode of ['simple', 'pro']) {
  test(`phase2 ${mode}: loading and503 remain distinct from empty success`, async ({ page }) => {
    if (mode === 'pro') await pro(page);
    const api = await mock(page, { markets: 'hang' });
    await open(page);
    await expect(page.getByTestId('coin-loading')).toBeVisible();
    await expect(page.getByTestId('coin-nomarket')).toHaveCount(0);
    await api.release();
    await expectPrice(page, '$67,812.40');
    await mock(page, { markets: { status: 503, json: { error: { message: 'Test catalogue unavailable' } } } });
    await open(page);
    await expect(page.getByTestId('coin-problem')).toContainText('Couldn’t load the price');
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByTestId('coin-nomarket')).toHaveCount(0);
    await expect(page.getByTestId('coin-loading')).toHaveCount(0);
  });

  test(`phase2 ${mode}: successful empty catalogue keeps the held asset and settles`, async ({ page }) => {
    if (mode === 'pro') await pro(page);
    await mock(page, { markets: () => [] });
    await open(page);
    await expect(page.getByTestId('coin-nomarket')).toContainText('BTC');
    await expect(page.getByTestId('coin-loading')).toHaveCount(0);
    await expect(page.getByTestId('your-coin')).toContainText('0.25 BTC');
    await expect(page.getByTestId('your-coin')).toContainText('—');
    await expect(page.getByTestId('price')).toHaveCount(0);
    await expect(page.getByTestId('buy-card')).toHaveCount(0);
    await expect(page.getByTestId('trade-button')).toHaveCount(0);
    await page.screenshot({ path: join(shots, `phase2-empty-${mode}.png`) });
    await open(page, '/coin/ZZZ');
    await expect(page).toHaveURL(/\/trade$/);
  });

  test(`phase2 ${mode}: phone exact price and quote do not collide`, async ({ page }) => {
    test.setTimeout(20000);
    if (mode === 'pro') await pro(page);
    const api = await mock(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    await expectPrice(page, '$67,812.40');
    for (const enlarged of [false, true]) {
      await page.evaluate((large) => {
        document.documentElement.style.fontSize = large ? '24px' : '';
        const price = document.querySelector('[data-testid=price]');
        price.style.fontSize = large ? `${parseFloat(getComputedStyle(price).fontSize) * 1.5}px` : '';
      }, enlarged);
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      await expectPrice(page, '$67,812.40');
      const figure = await box(page.getByTestId('coin-price-card__figure'));
      const number = page.getByTestId('price').locator('[role="img"]');
      await expect.poll(async () => (await number.boundingBox())?.width ?? 0).toBeGreaterThan(100);
      const price = await box(number);
      const quote = await box(page.getByTestId('quote-pill'));
      expect(price.x + price.width).toBeLessThanOrEqual(figure.x + figure.width + 1);
      expect(price.y + price.height <= quote.y || quote.x >= price.x + price.width).toBe(true);
      await page.screenshot({ path: join(shots, `phase2-phone-${mode}-${enlarged ? 'large' : 'normal'}.png`) });
    }
    await page.getByTestId('quote-pill').locator('select').selectOption('USDC');
    await expectPrice(page, '$67,790.10');
    await expect(page.getByTestId('pair')).toHaveText('BTC/USDC');
    api.set('ticker', ({ symbol }) => ({ ...wireTicker(symbol, {}), last: '67.40' }));
    await open(page);
    await expectPrice(page, '$67.40');
    await page.getByTestId('quote-pill').locator('select').selectOption('USDC');
    await expectPrice(page, '$67.40');
    await page.screenshot({ path: join(shots, `phase2-phone-${mode}-short.png`) });
  });
}

const venueOn = (page) =>
  mock(page, {
    venueMarketStates: venueMarketStates(),
    venueTickers: venueTickers(),
    venueChartMarkets: venueChartMarkets(),
    venueChartCandles: venueChartCandles,
  });
for (const mode of ['simple', 'pro']) {
  for (const [asset, symbol, price] of [
    ['BTC', 'BTC-PERP', '$91,234'],
    ['ETH', 'ETH-PERP', '$3,012.5'],
  ]) {
    test(`venue on, ${mode}: ${asset} trades as ${symbol}, so the page shows its price and a Trade button to its desk`, async ({
      page,
    }) => {
      if (mode === 'pro') await pro(page);
      const api = await venueOn(page);
      await open(page, `/coin/${asset}`);
      await expect(page.getByTestId('coin-nomarket')).toHaveCount(0);
      await expectPrice(page, price);
      await expect(page.getByTestId('coin-price-card__figure')).toContainText('Mark price');
      await expect(page.getByTestId('coin-price-card__figure')).not.toContainText('Last trade price');
      await expect(page.getByTestId('coin-chart').locator('[data-chart]').first()).toBeAttached();
      await expect(page.getByTestId('pair')).toHaveText(symbol);
      const trade = page.getByTestId('trade-button');
      await expect(trade).toHaveText(`Trade ${symbol}`);
      await expect(trade).toHaveAttribute('href', `/trade/futures/${symbol}`);
      expect(api.seen('venueChartCandles').every((call) => call.symbol === symbol)).toBe(true);
      expect(api.seen('venueChartCandles').length).toBeGreaterThan(0);
      expect(api.seen('ticker').filter((call) => call.symbol === symbol)).toEqual([]);
      expect(api.seen('ohlcv')).toEqual([]);
      await noForbidden(page);
      await page.screenshot({ path: join(shots, `venue-${mode}-${asset}.png`) });
      await page.setViewportSize({ width: 390, height: 844 });
      await expectPrice(page, price);
      await expect(trade).toBeVisible();
      await page.screenshot({ path: join(shots, `venue-${mode}-${asset}-390.png`), fullPage: true });
    });
  }

  test(`venue on, ${mode}: a coin the venue lists with no price still says there is no market`, async ({ page }) => {
    if (mode === 'pro') await pro(page);
    await mock(page, {
      venueMarketStates: venueMarketStates(),
      venueTickers: { ...venueTickers(), value: {} },
      venueChartMarkets: venueChartMarkets(),
      venueChartCandles: venueChartCandles,
    });
    await open(page, '/coin/BTC');
    await expect(page.getByTestId('coin-nomarket')).toContainText('No market for BTC on this exchange');
    await expect(page.getByTestId('price')).toHaveCount(0);
    await expect(page.getByTestId('trade-button')).toHaveCount(0);
  });
}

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
