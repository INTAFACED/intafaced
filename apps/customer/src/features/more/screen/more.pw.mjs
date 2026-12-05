import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shots = process.env.MORE_SHOTS ?? join(tmpdir(), 'intafaced-more-shots');
mkdirSync(shots, { recursive: true });
const forbidden = /unavailable|not connected|restricted|fixture|lifecycle|\broom\b|\bledger\b|\btier\b/i;

const tiles = [
  ['markets', '/trade', 'Markets', 'Prices for every market'],
  ['spot', '/trade/spot/BTC-USDT', 'Spot', 'Charts, order book and orders'],
  ['buy', '/trade/buy', 'Buy and sell', 'Buy crypto in a few steps'],
  ['convert', '/trade/convert', 'Convert', 'Swap one asset for another'],
  ['futures', '/trade/futures', 'Futures', 'Perpetual and dated contracts'],
  ['trading-account', '/trade/futures?open=account', 'Trading account', 'Your trading funds and venue transfers'],
  ['activity', '/money/activity', 'Activity', 'Trades, orders and transfers'],
  ['pnl', '/money/pnl', 'Profit and loss', 'What your trades have made or lost'],
  ['orders', '/trade/orders', 'Order history', 'Past orders with their fills and fees'],
  ['positions', '/trade/positions', 'Positions', 'Your open futures positions'],
  ['journal', '/trade/journal', 'Journal', 'Your closed futures trades'],
  ['risk', '/trade/risk/rules', 'Risk rules', 'A daily loss limit on your venue account'],
  ['downloads', '/trade/markets/downloads', 'Data downloads', 'Historical tick, book and trade files'],
  ['academy', '/academy', 'Academy', 'Learning paths and certificates'],
  ['agents', '/agents', 'Agents', 'Your agent fleet'],
  ['quant', '/quant', 'Algo dev', 'Build, backtest and paper-run strategies'],
  ['blueprint', '/blueprint', 'Blueprint', 'Your profile and connected intelligence'],
  ['market', '/market', 'Market', 'Browse available listings'],
  ['launch', '/launch', 'Launch', 'Issue and list an asset'],
  ['token', '/token', 'Token', 'Access and staking'],
  ['mining', '/mining', 'Mining', 'Pool activity and payouts'],
  ['bank', '/bank', 'Bank', 'Spaces, transfers, earn, loans and cards'],
  ['spaces', '/bank/spaces', 'Spaces', 'Organise funds for your goals'],
  ['merchant', '/pay/merchant', 'Merchant', 'Accept payments and run your business'],
  ['p2p', '/p2p', 'Person-to-person', 'Offers, orders and counterparties'],
  ['promotions', '/uc/promotion', 'Promotions', 'Referrals, invitations and dividends'],
  ['campaigns', '/campaigns', 'Campaigns', 'Activities you can join'],
  ['dex', '/dex', 'DEX', 'Blocked: nothing submits trades · not audited'],
  ['chain', '/chain', 'Chain', 'Blocked: no chain service · not audited'],
  ['protocol', '/protocol', 'Protocol', 'Blocked: not audited · no bridge service'],
  ['predict', '/predict', 'Predict', 'Browse and trade predictions'],
  ['help', '/support', 'Help', 'Answers and support'],
  ['account', '/uc/account', 'Account', 'Your account ID and details'],
  ['security', '/uc/safe', 'Security', 'Sign-in, devices and API keys'],
  ['verification', '/verification', 'Verification', 'Confirm who you are'],
  ['display', '/view', 'Display and language', 'Language, time zone and how numbers look'],
  ['notifications', '/notifications', 'Notifications', 'Updates about your orders and account'],
];

test('More at 1440x900 and 1280x800: sections, tile sizes, words, no dead links', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // The harness has no identity service: the session's boot refresh is answered as signed out, the browser's own log of
  // that 401 is expected, and any other error still fails.
  const refresh = '**/api/identity/trpc/auth.refresh';
  await page.route(refresh, (route) => route.fulfill({ status: 401, json: { error: { message: 'signed out' } } }));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (message.location().url.endsWith('/api/identity/trpc/auth.refresh')) return;
    errors.push(message.text());
  });
  await page.goto('/more');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('More');
  expect(await page.getByTestId('more-h2').allTextContents()).toEqual([
    'Your trading',
    'Learn and build',
    'Markets and assets',
    'Money and pay',
    'Rewards',
    'Web3',
    'Help',
    'Account',
    'All services',
  ]);
  expect(await page.getByTestId('more-tile').count()).toBe(tiles.length);

  for (const [id, href, title, line] of tiles) {
    const tile = page.locator(`[data-tile="${id}"]`);
    await expect(tile).toHaveAttribute('href', href);
    await expect(tile.getByTestId('more-tile__title')).toHaveText(title);
    await expect(tile.getByTestId('more-tile__line')).toHaveText(line);
  }
  expect(await page.getByTestId('more-tile').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')))).not.toContain('#');

  for (const size of [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(120);
    // Two columns of panels on a computer: each tile as wide as its panel's list and a whole tap target; down each
    // column the tiles run in order.
    const rows = await page.getByTestId('more-tile').evaluateAll((nodes) =>
      nodes.map((node) => {
        const box = node.getBoundingClientRect();
        const list = node.closest('ul').getBoundingClientRect();
        const [left, top, width, height] = [box.left, box.top, box.width, box.height].map(Math.round);
        return { left, top, width, height, list: Math.round(list.width) };
      }),
    );
    for (const row of rows) expect(row.width).toBe(row.list);
    for (const row of rows) expect(row.height).toBeGreaterThanOrEqual(44); // each row is a whole tap target
    const edges = [...new Set(rows.map((row) => row.left))].sort((a, b) => a - b);
    expect(edges).toHaveLength(2); // two columns of panels
    for (const edge of edges) {
      const column = rows.filter((row) => row.left === edge);
      for (let i = 1; i < column.length; i += 1) expect(column[i].top).toBeGreaterThan(column[i - 1].top);
    }
    expect(rows.findIndex((row) => row.left === edges[1])).toBeGreaterThan(rows.findLastIndex((row) => row.left === edges[0]));
    // The Web3 tiles' blocker lines are read whole, never cut off with an ellipsis.
    for (const id of ['dex', 'chain', 'protocol']) {
      const fits = await page
        .locator(`[data-tile="${id}"]`)
        .getByTestId('more-tile__line')
        .evaluate((node) => node.scrollWidth <= node.clientWidth);
      expect(fits, `${id} line fits at ${size.width}`).toBe(true);
    }
    expect(
      await page
        .getByTestId('more-tile__icon')
        .locator('svg')
        .first()
        .evaluate((node) => node.getAttribute('width')),
    ).toBe('18');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: join(shots, `more-loaded-${size.width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  // A phone: one column of panels, so every tile starts on one edge.
  await expect
    .poll(() =>
      page
        .getByTestId('more-tile')
        .evaluateAll((nodes) => new Set(nodes.map((node) => Math.round(node.getBoundingClientRect().left))).size),
    )
    .toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: join(shots, 'more-loaded-390.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });

  // More's own words: the tiles. All services below lists each page by its own title from the route table ("My fee tier").
  for (const text of await page.getByTestId('more-tile').allInnerTexts()) expect(text).not.toMatch(forbidden);
  expect(errors).toEqual([]);
});

test('every tile opens its screen (click each)', async ({ page }) => {
  for (const [id, href] of tiles) {
    await page.goto('/more');
    await page.locator(`[data-tile="${id}"]`).click();
    await expect(page.getByTestId('standin')).toHaveText(`Stand-in page ${href}`);
    expect(new URL(page.url()).pathname).toBe(href);
  }
});

test('keyboard: Tab moves through the tiles in order with a visible outline, Enter opens', async ({ page }) => {
  await page.goto('/more');
  await page.locator('[data-testid="harness-bar"] a[aria-current="page"]').focus();
  for (const [id] of tiles) {
    await page.keyboard.press('Tab');
    await expect(page.locator(`[data-tile="${id}"]`)).toBeFocused();
  }
  // Back from the last tile to Security, one Shift+Tab per tile between them.
  const back = tiles.length - 1 - tiles.findIndex(([id]) => id === 'security');
  for (let i = 0; i < back; i += 1) await page.keyboard.press('Shift+Tab');
  await expect(page.locator('[data-tile="security"]')).toBeFocused();
  expect(await page.locator('[data-tile="security"]').evaluate((node) => getComputedStyle(node).outlineStyle)).toBe('solid');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('standin')).toHaveText('Stand-in page /uc/safe');
});
