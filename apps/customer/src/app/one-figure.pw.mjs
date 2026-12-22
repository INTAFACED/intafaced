import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../tests/demo-world/index.mjs';
import { connectDemoWallet, prepareDemoPage, startDemoNode } from '../../tests/demo-world/page.mjs';
import { walletAnswer } from '../../tests/demo-world/wallet.mjs';

const REFUSAL = { code: 'one_figure.unanswered', message: 'The demo world has no answer for this call.' };
const NUMBER = /[-+−]?\$?\d[\d,]*(?:\.\d+)?/;

const venueRow = (cells, column) => ({
  press: '[data-testid="standing-worked-out"] > summary',
  within: '[data-testid="source-venue"]',
  row: cells,
  column,
});
const SUMMIT_RESULT_COLUMN = 'Open P&L';
const deskPosition = (market, column) => ({ within: '[data-testid="venue-positions"]', row: [market], column });
const allPositions = (market, column) => ({ within: '[data-testid="positions-all"]', row: [market], column });
const homePosition = (market, column) => ({
  press: '[data-testid="portfolio-positions"]',
  within: '[data-testid="home-open"]',
  row: [market],
  column,
});

const FIGURES = [
  {
    name: 'margin the venue holds',
    rooms: {
      '/home': { press: '[data-testid="home-spendable"]', within: '[data-testid="home-spendable-sheet"]', css: '[data-locked-amount]' },
      '/money': { label: 'Locked' },
      '/trade/futures': { label: 'Margin in use' },
      '/trade/positions': { css: '[data-metric="used"]' },
    },
  },
  {
    name: 'free margin on the perp account',
    rooms: {
      '/money': venueRow(['USDC', 'Perp account'], 'Free'),
      '/trade/futures': { label: 'Free to trade' },
      '/trade/positions': { css: '[data-metric="free"]' },
    },
  },
  {
    name: 'perp account equity',
    rooms: {
      '/money': venueRow(['USDC', 'Perp account'], 'Total'),
      '/trade/futures': { css: '[data-testid="perps-account-equity"]' },
      '/trade/positions': { css: '[data-metric="equity"]' },
    },
  },
  {
    name: 'net worth',
    rooms: { '/home': { label: 'Total balance' }, '/money': { css: '[data-testid="assets-total"] [data-testid="standing-figure"]' } },
  },
  {
    name: 'spot USDC free',
    rooms: {
      '/money': venueRow(['USDC', 'USD Coin'], 'Free'),
      '/trade/futures': { within: '[data-testid="venue-balances"]', row: ['USDC'], column: 'Free' },
      '/trade/spot/PURR-USDC': { label: 'Free' },
    },
  },
  ...['BTC-PERP', 'ETH-PERP'].flatMap((market) => [
    {
      name: `${market} position value`,
      rooms: {
        '/trade/futures': deskPosition(market, 'Mkt val'),
        '/trade/positions': allPositions(market, 'Notional'),
      },
    },
    {
      name: `${market} open result`,
      rooms: {
        '/home': homePosition(market, 'Unrealised P&L'),
        '/trade/futures': deskPosition(market, SUMMIT_RESULT_COLUMN),
        '/trade/positions': allPositions(market, 'Unrealised P&L'),
      },
    },
    {
      name: `${market} mark`,
      rooms: {
        '/home': homePosition(market, 'Mark'),
        '/trade/futures': deskPosition(market, 'Mark'),
        '/trade/positions': allPositions(market, 'Mark'),
      },
    },
  ]),
];

function shown(page, how) {
  return page.evaluate(
    ({ how, number }) => {
      const seen = (el) => el?.checkVisibility() === true;
      const scope = how.within ? [...document.querySelectorAll(how.within)].find(seen) : document.querySelector('main');
      if (!seen(scope)) return null;
      if (how.css) return [...scope.querySelectorAll(how.css)].find(seen)?.innerText ?? null;
      if (how.column) {
        const table = scope.matches('table') ? scope : scope.querySelector('table');
        const at = [...(table?.querySelectorAll('thead th') ?? [])].findIndex((th) => th.textContent.trim() === how.column);
        const lines = (cell) => cell.innerText.split('\n').map((s) => s.trim());
        const row = [...(table?.querySelectorAll('tbody tr') ?? [])].find(
          (tr) => tr.cells[0] && how.row.every((word) => lines(tr.cells[0]).includes(word)),
        );
        return at < 0 || !row ? null : (row.cells[at]?.innerText ?? null);
      }
      const lines = scope.innerText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const at = lines.indexOf(how.label);
      if (at < 0) return null;
      const pick = new RegExp(how.pick ?? number);
      return lines.slice(at + 1, at + 4).find((line) => pick.test(line)) ?? null;
    },
    { how, number: NUMBER.source },
  );
}

function amount(text, pick) {
  const found = text === null ? null : new RegExp(pick ?? NUMBER.source).exec(text);
  if (!found) return null;
  const digits = (found[1] ?? found[0]).replace(/[$,]/g, '').replace('\u2212', '-');
  return { text, value: Number(digits), decimals: digits.split('.')[1]?.length ?? 0 };
}

function disagree(read) {
  const values = Object.values(read);
  if (values.some((v) => v === null)) return true;
  const unit = 10 ** -Math.min(...values.map((v) => v.decimals));
  const spread = Math.max(...values.map((v) => v.value)) - Math.min(...values.map((v) => v.value));
  return spread > unit / 2 + 1e-9;
}

let node;
test.beforeAll(async () => {
  node = await startDemoNode();
});
test.afterAll(async () => node?.close());

for (const figure of FIGURES) {
  // Catches: one figure (margin held, free margin, equity, net worth, a balance, a position's value, result or mark)
  // shown with one value in one room and another value, or none, in another room that names the same figure, as when
  // Home's Locked in trades read 0 while Money and the desk showed the perp account's margin.
  test(`${figure.name} is one value in every room that shows it`, async ({ page }) => {
    test.setTimeout(150000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await prepareDemoPage(page, { signedIn: true, node: node.url, refusal: REFUSAL });
    const read = {};
    for (const [path, how] of Object.entries(figure.rooms)) {
      const t0 = Date.now();
      await page.goto(path);
      const t1 = Date.now();
      await page.waitForLoadState('networkidle').catch(() => {});
      const t2 = Date.now();
      await connectDemoWallet(page, { signedIn: true });
      console.log(`STEP ${path} goto=${t1 - t0} idle=${t2 - t1} wallet=${Date.now() - t2}`);
      const key = how.press && page.locator(how.press);
      if (key && !(await key.evaluate((node) => node.closest('details')?.open === true))) await key.click();
      let last = null;
      const settled = async () => {
        const now = amount(await shown(page, how), how.pick);
        const same = now !== null && now.text === last?.text;
        last = now;
        return same;
      };
      await expect
        .poll(settled, { timeout: 20000, intervals: [1000] })
        .toBe(true)
        .catch(() => {});
      read[path] = last;
    }
    const said = Object.fromEntries(Object.entries(read).map(([path, v]) => [path, v?.text ?? 'not shown']));
    expect(disagree(read) ? said : 'one value', `${figure.name} as each room shows it`).toBe('one value');
  });
}

async function demoBuy(page) {
  const now = await page.evaluate(() => Date.now());
  const calls = [];
  await page.route('**/venue/convert/quote*', async (route) => {
    const { owner, from, to, amount, quoteKey } = route.request().postDataJSON();
    calls.push({ from, to, amount });
    expect({ from, to, amount }).toEqual({ from: 'USDC', to: 'PURR', amount: '100' });
    const stamp = new Date(now).toISOString();
    await route.fulfill({
      json: {
        quoteId: quoteKey,
        venueId: 'hyperliquid-testnet',
        test: true,
        owner,
        market: 'PURR-USDC',
        side: 'buy',
        from,
        to,
        spend: amount,
        size: '21',
        maxCost: '96.6483',
        bestPrice: { price: '4.58', asOf: stamp },
        limitPrice: '4.6023',
        slippageBps: 50,
        builderFee: { kind: 'none', reason: 'buy' },
        venueFee: { known: true, asset: 'PURR', amount: '0.02' },
        fill: { known: true, amount: '21', averagePrice: '4.58' },
        held: false,
        freshUntil: new Date(now + 15000).toISOString(),
        createdAt: stamp,
        cashLeg: null,
      },
    });
  });
  return calls;
}

async function openPortfolio(page) {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, { signedIn: true, node: node.url, refusal: REFUSAL });
  await page.goto('/home');
  await page.getByRole('button', { name: 'Connect Demo Wallet' }).first().waitFor({ timeout: 30000 });
  await connectDemoWallet(page, { signedIn: true });
  const ticket = page.getByTestId('portfolio-order');
  const order = ticket.locator('input').first();
  const holding = page.locator('#root .hd-table tbody tr');
  await expect(holding.first()).toBeVisible();
  await expect(page.locator('#boot-frame')).toBeHidden();
  await expect(page.getByTestId('home-statement')).toBeVisible();
  await expect(order).toBeVisible();
  return { ticket, order, holding };
}

// Catches: the desktop Home losing the approved chart colour, its panes that touch and fill the window, or the chart, the
// first holding and the order falling out of sight at a laptop, desktop or very wide window.
test('desktop Home fills the window with touching panes and keeps the chart, holdings and order in sight', async ({ page }) => {
  const { order, holding } = await openPortfolio(page);
  const chart = page.getByTestId('home-value-chart').locator('.app-foil');
  await expect(page.locator('#root .hd-plot .app-foil > svg').first()).toHaveCSS('color', 'rgb(77, 224, 172)');
  await expect(page.locator('#root .app-canvas[data-palette="trace"]').getByTestId('home-desk')).toBeVisible();
  for (const [width, height, rail] of [
    [1440, 900, 1040],
    [2560, 1440, 2054],
    [5120, 1440, 4614],
    [1024, 768, 678],
    [1280, 720, 924],
  ]) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(
        async () => {
          const desk = await page.getByTestId('home-desk').boundingBox();
          const top = await page.locator('#root .hd-top').boundingBox();
          const side = await page.locator('#root .ws-side').boundingBox();
          const tabs = await page.locator('#root .hd-tabs').boundingBox();
          if (!desk || !top || !side || !tabs) return Infinity;
          return Math.max(
            Math.abs(desk.x),
            Math.abs(desk.y - 52),
            Math.abs(desk.y + desk.height - height),
            Math.abs(side.x - rail),
            Math.abs(side.y - desk.y),
            Math.abs(side.y + side.height - height),
            Math.abs(top.x),
            Math.abs(top.y - desk.y),
            Math.abs(top.x + top.width - rail),
            Math.max(0, tabs.y + tabs.height - height * 0.62),
          );
        },
        { message: 'Home panes at ' + width },
      )
      .toBeLessThanOrEqual(2);
    await expect(chart).toBeInViewport({ ratio: 0.99 });
    await expect(order).toBeInViewport({ ratio: 1 });
    await expect(holding.first()).toBeInViewport({ ratio: 0.99 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(await page.locator('#root .ws-main').evaluate((main) => main.scrollWidth - main.clientWidth)).toBeLessThanOrEqual(0);
    expect((await chart.boundingBox()).height).toBeGreaterThan(75);
    if (width === 5120) {
      const activity = page.locator('[data-portfolio-panel=activity]');
      const markets = page.locator('[data-portfolio-panel=markets]');
      for (const wing of [markets, activity]) {
        await expect(wing).toBeInViewport();
        await expect(wing).not.toBeEmpty();
      }
      const [left, right] = [await activity.boundingBox(), await markets.boundingBox()].sort((a, b) => a.x - b.x);
      expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
    }
    const orders = page.locator('.trace-orders ul');
    await expect(orders.locator('li')).toHaveCount(3);
    expect(await orders.evaluate((list) => list.scrollWidth - list.clientWidth)).toBe(0);
  }
});

// Catches: a position's result, or a coin's 24h impact, cut off at the table's edge beside the open side panel on a small laptop; only a laid-out page has widths, and the test above measures the page, never these tables.
test('Positions, Exposure and the Markets grid show their last column whole at 1024x900 with the side panel open, seven-figure sums included', async ({
  page,
}) => {
  await openPortfolio(page);
  await page.route(/\/venue\/positions(\?|\/|$)/, async (route) => {
    const request = route.request();
    const { status, json } = demoAnswer(request.url(), request.method(), request.postData(), { signedIn: true, now: DEMO_NOW });
    const value = json.value.map((position) => ({
      ...position,
      size: '123.45678',
      entryPrice: '118234.5',
      markPrice: '121345.5',
      liquidationPrice: { known: true, value: '132456.5' },
      margin: '1498765.43',
      unrealisedPnl: '-384567.89',
    }));
    await route.fulfill({ status, json: { ...json, value } });
  });
  await page.setViewportSize({ width: 1024, height: 900 });
  const past = (table, heading) =>
    table.evaluate((node, heading) => {
      const box = node.closest('.hd-assets, .hd-block, .app-gridscroll');
      const edge = box.getBoundingClientRect().left + box.clientWidth;
      const at = [...node.tHead.rows[0].cells].findIndex((cell) => cell.textContent.trim() === heading);
      const cells = [...node.rows].map((row) => row.cells[at]);
      return {
        read: cells.length > 2,
        sideways: box.scrollWidth - box.clientWidth,
        cut: cells.filter((cell) => !cell || cell.getBoundingClientRect().right > edge + 1).map((cell) => cell?.textContent),
      };
    }, heading);
  const whole = { read: true, sideways: 0, cut: [] };
  const positions = page.getByTestId('home-open').getByRole('table', { name: 'Positions', exact: true });
  for (const room of ['/home', '/trade']) {
    await page.goto(room);
    await connectDemoWallet(page, { signedIn: true });
    await expect(page.locator('#root .ws-side')).toBeVisible();
    if (room === '/home') {
      const exposure = page.locator('#root .hd-table');
      await expect(exposure).toContainText('$14,980,');
      await expect.poll(() => past(exposure, 'Spot 24h impact'), { message: 'Exposure on Home' }).toEqual(whole);
      await page.getByTestId('portfolio-positions').click();
      await expect(positions).toContainText('−$384,567.89');
      await expect.poll(() => past(positions, 'Unrealised P&L'), { message: 'Positions on Home' }).toEqual(whole);
      continue;
    }
    const markets = page.getByRole('grid', { name: 'Markets', exact: true });
    await expect(markets.locator('[data-symbol="BTC-PERP"] [data-cell="impact"]')).toContainText(/\$\d{3},\d{3}\.\d\d/);
    await expect.poll(() => past(markets, 'Your 24h'), { message: 'Your 24h on Markets' }).toEqual(whole);
  }
});

// Catches: selection, order review or privacy breaking even when the desktop layout is changing.
test('portfolio selection, review, cancellation and privacy stay linked', async ({ page }) => {
  const { ticket, order, holding } = await openPortfolio(page);
  const purr = holding.filter({ hasText: 'PURR' }).getByRole('button');
  await purr.click();
  await expect(ticket).toContainText('Buy PURR');
  const accepts = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/venue/convert/accept')) accepts.push(request.method());
  });
  const quotes = await demoBuy(page);
  await order.fill('100');
  await expect(order).toHaveValue('100');
  await expect(ticket).toContainText('0.02 PURR');
  const stress = ticket.locator('.trace-stress');
  await expect(stress).toContainText('4.76');
  await stress.getByRole('button', { name: '+5%', exact: true }).click();
  await expect(stress.locator('bdi').last()).toHaveAttribute('data-trend', 'gain');
  const ethNet = holding.filter({ hasText: 'Ethereum' }).locator('td').nth(6);
  await expect(ethNet).toHaveText(/4,281.76/);
  const beforeNet = await ethNet.innerText();
  await page.locator('#root .hd-asset-tools a[href="/trade"]').click();
  await expect(page.getByTestId('if-markets')).toBeVisible();
  await expect(page.locator('.mk-quote')).toContainText('PURR');
  await expect(page.locator('[data-symbol="ETH-USDC"] [data-cell="hold"]')).toHaveText('$696.74');
  await expect(page.locator('[data-symbol="ETH-PERP"] [data-cell="hold"]')).toContainText('−$4,978.50');
  await expect(page.locator('[data-symbol="ETH-PERP"] [data-cell="impact"]')).not.toHaveText(/9\.66/);
  await expect(order).toHaveValue('100');
  await expect(stress.getByRole('button', { name: '+5%', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Home', exact: true }).click();
  await expect(order).toHaveValue('100');
  await expect(ticket).toContainText('0.02 PURR');
  const review = ticket.getByRole('button', { name: 'Review buy', exact: true });
  await expect(review).toBeInViewport({ ratio: 0.99 });
  await review.click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toContainText('Review your buy');
  await expect(dialog).toContainText('20.98 PURR after the fee');
  await expect(dialog).toContainText('4.6023');
  expect(quotes.length).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(accepts).toEqual([]);
  await holding.filter({ hasText: 'Ethereum' }).getByRole('button').click();
  await expect(page.locator('#root .hd-asset-head')).toContainText('ETH');
  await expect(page.getByRole('button', { name: 'Buy PURR' })).toHaveCount(0);
  await page.locator('#root .hd-asset-tools a[href="/trade"]').click();
  await expect(page.locator('.mk-quote')).toContainText('ETH');
  await expect(page.locator('.mk-yours tr[data-kind="total"]')).toContainText(beforeNet);
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Home', exact: true }).click();
  await purr.click();
  await expect(order).toHaveValue('');
  await purr.press('ArrowDown');
  await expect(holding.locator('button[aria-pressed=true]')).toBeFocused();
  await page.getByTestId('portfolio-positions').click();
  await expect(page.getByTestId('home-open')).toBeVisible();
  await page.getByRole('button', { name: /^Holdings/ }).click();
  const held = await holding.count();
  const whichHavePrices = async () => (await holding.locator('td:nth-of-type(1)').allTextContents()).map((price) => /\d/.test(price));
  const before = await whichHavePrices();
  expect(before).toContain(true);
  await page.getByRole('button', { name: 'Hide balances' }).click();
  await expect(ticket).toHaveCount(0);
  await expect(page.locator('.trace-orders, .trace-split svg')).toHaveCount(0);
  await expect(holding).toHaveCount(held);
  await expect.poll(whichHavePrices).toEqual(before);
  for (const cell of await holding.locator('td:nth-of-type(n+4)').all()) await expect(cell).toHaveText(/^•+$/);
  await expect(page.locator('#root .hd-asset-price strong')).toHaveText(/\d/);
  const owned = page.locator('#root .hd-asset-own [data-slot]');
  await expect(owned).not.toHaveCount(0);
  for (const figure of await owned.all()) await expect(figure).toHaveText(/^•+$/);
  for (const part of ['[data-testid="home-statement"]', '.hd-alloc', '.hd-movers', '.hd-table tfoot'])
    for (const figure of await page.locator(`#root ${part} [data-slot]`).all()) await expect(figure, part).toHaveText(/^•+$/);
  await expect(page.locator('#root :is(.hd-alloc, .hd-movers, .hd-weight) svg')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#root .ws')).toHaveCount(0);
  await expect(page.locator('#root [data-portfolio]')).toHaveCount(0);
});

// Catches: a first visit falling back to a different Home without market details. The other cases connect a funded wallet first.
test('a new account can inspect a market and keep the panel choice before connecting a wallet', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await prepareDemoPage(page, { signedIn: true, node: node.url, refusal: REFUSAL });
  const emptyRead = (path, data) => page.route('**/api/' + path + '**', (route) => route.fulfill({ json: { result: { data } } }));
  await emptyRead('bank/trpc/spaces.list', []);
  await emptyRead('protocol/trpc/venueWallet.status', { connections: [], made: null });
  await emptyRead('protocol/trpc/embeddedWallet.status', {
    provider: { id: 'test', displayName: 'TEST wallet provider', test: true, capabilities: { export: true, recovery: true } },
    wallet: null,
    gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
  });
  await page.goto('/home');
  await expect(page.getByTestId('home-new-line')).toBeVisible();
  await expect(page.getByTestId('home-standing-connect')).toBeVisible();
  await expect(page.getByTestId('home-actions').getByRole('button', { name: 'Deposit' })).toBeVisible();
  await expect(page.getByTestId('home-value-chart')).toHaveCount(0);
  await expect(page.getByTestId('portfolio-order')).toHaveCount(0);
  await page.getByRole('button', { name: 'Hide details' }).click();
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('link', { name: 'Trade', exact: true }).click();
  await expect(page.getByTestId('mkt-tabs')).toBeVisible();
  await page.getByRole('button', { name: 'Show details' }).click();
  await nav.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page.getByTestId('home-new-line')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hide details' })).toBeVisible();
  await expect(page.getByTestId('home-standing-connect')).toHaveCount(1);
});

// Catches: leaving Favorites making the header shortcut inert, or a route change losing the details preference.
test('desktop portfolio preserves the details choice and reopens the watchlist', async ({ page }) => {
  await openPortfolio(page);
  await page.getByRole('button', { name: 'Hide details' }).click();
  const watch = page.locator('.trace-watch-link');
  await watch.click();
  const favorites = page.getByTestId('mkt-tabs').getByRole('button', { name: /^Favorites/ });
  await expect(favorites).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#root .ws-side')).toBeHidden();
  await page.getByRole('button', { name: 'Show details' }).click();
  await expect(page.locator('#root .ws-side')).toBeVisible();
  await page.getByRole('button', { name: /^All 10$/ }).click();
  await expect(page.locator('[data-symbol="PURR-USDC"]')).toBeVisible();
  await watch.click();
  await expect(favorites).toHaveAttribute('aria-pressed', 'true');
});

// Catches: a portfolio that tucks what waits for the person (here the backup after a first trade) behind More.
test('the wallet backup stays in sight above the portfolio, and the order stays on screen', async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, { signedIn: true, node: node.url, refusal: REFUSAL });
  await page.route('**/api/protocol/trpc/embeddedWallet.status*', async (route) => {
    const now = await page.evaluate(() => Date.now());
    const { status, json } = walletAnswer(route.request().url(), 'GET', { now });
    await route.fulfill({ status, json });
  });
  await page.goto('/home');
  await connectDemoWallet(page, { signedIn: true });
  const reminder = page.getByTestId('home-backup');
  const order = page.getByTestId('portfolio-order').locator('input').first();
  await expect(order).toBeVisible({ timeout: 30000 });
  await demoBuy(page);
  await order.fill('100');
  const review = page.getByTestId('portfolio-order').getByRole('button', { name: 'Review buy', exact: true });
  await expect(review).toBeEnabled();
  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
    [2560, 1440],
    [5120, 1440],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(reminder, 'the reminder at ' + width).toBeInViewport({ ratio: 1 });
    await expect(reminder.getByRole('link', { name: 'Back up', exact: true })).toBeInViewport({ ratio: 1 });
    await expect(order, 'the order at ' + width).toBeInViewport({ ratio: 1 });
    await expect(review, 'the review at ' + width).toBeInViewport({ ratio: 0.99 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});
