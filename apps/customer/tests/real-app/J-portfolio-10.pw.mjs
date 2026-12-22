// World: book
import { test, expect } from './journey.mjs';
import { confirm, fundedTrader, openDesk, previewed, reviewSheet, signIn } from './desk.mjs';
import { api, EDGE, ORIGIN, toUnits } from './stack.mjs';

// J-portfolio-10, in the running app (docs/roadmap/journeys.json): I open a coin and see my own position in it. One test
// per step, titled "J-portfolio-10 #<n>". One TEST trader, verified and funded with TEST USDT through the real ledger,
// buys BTC twice at market on the desk, so the coin page has a holding, a lot book and fills of its own to show.
// The page is the drawn coin screen: the hero (name, market, price, ranges, keys, the day's figures and the chart), Your
// position, About and Also moving beside it, and Your activity under it. #3's market cap and networks are in the coin's
// details, one press on the About heading: the asset registry's networks (svc-bank `assets.list`) and, where the
// registry knows them, each network's contract and links (BTC knows none; USDC's TEST row does); no circulating supply
// is published, so market cap reads "not published".
const J = 'J-portfolio-10';

test.describe.configure({ mode: 'serial' });

let who;

/** The coin page for BTC, after its price card and holding have drawn. */
async function openCoin(page) {
  await page.goto('/coin/BTC');
  await expect(page.getByTestId('coin-name')).toHaveText('Bitcoin');
  await expect(page.getByTestId('coin-price-card')).toBeVisible();
}

const units = (value) => toUnits(String(value).replace(/[^0-9.]/g, ''));
/** One whole unit in toUnits' scale, and a scaled value rounded half up to the cent. */
const ONE = toUnits('1');
const CENT = toUnits('0.01');
const cents = (scaled) => ((scaled + CENT / 2n) / CENT) * CENT;
/** A signed dollar figure as the page writes it ("+$1.23", "−$0.40", "$0.00"), scaled; the minus may be U+2212. */
const signedUnits = (text) => (/^\s*[−-]/.test(text) ? -1n : 1n) * units(text);
const RANGES = ['1D', '1W', '1M', '3M', '1Y'];
const DAY_MS = 86_400_000;
/** The candles a range's request brought back, as the page read them: [time ms, open, high, low, close, volume]. */
const candlesOf = async (response) => {
  expect(response.status(), response.url()).toBe(200);
  return response.json();
};
/** BTC/USDT's 24h ticker as the stack publishes it. */
const tickerNow = async () => {
  const res = await fetch(`${EDGE}/api/v1/ticker/${encodeURIComponent('BTC/USDT')}`, { headers: { origin: ORIGIN } });
  expect(res.status).toBe(200);
  return res.json();
};
const dollars = (text) => Number(String(text).replace(/[^0-9.]/g, ''));
/** The coin's details sheet, opened from the About heading. */
async function openDetails(page, name) {
  await page.getByTestId('coin-details-open').click();
  const details = page.getByRole('dialog', { name: `${name} details` });
  await expect(details).toBeVisible();
  return details;
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await browser.newPage({ baseURL: ORIGIN });
  who = await fundedTrader(page, 'pf10', '1000');
  await openDesk(page, who);
  for (const amount of ['0.001', '0.002']) {
    await page.locator('[role=tab]', { hasText: /^Market$/ }).click();
    await previewed(page, () => page.getByRole('textbox', { name: 'Amount' }).first().fill(amount));
    await page.getByRole('button', { name: 'Buy BTC' }).click();
    await expect(reviewSheet(page)).toBeVisible();
    await confirm(page, 'buy');
  }
  // Two BTC fills, each net of its trading fee in BTC.
  await expect
    .poll(
      async () => (await (await api(who)).get('/api/v1/account/trades?limit=100')).body.filter((fill) => fill.symbol === 'BTC/USDT').length,
      {
        timeout: 20_000,
      },
    )
    .toBe(2);
  await page.close();
});

test(`${J} #1 opens /coin/BTC: price chart, range pills, stats, holding, about and activity; the coin's name and market head the price card`, async ({
  page,
  stepPicture,
}) => {
  await signIn(page, who);
  // The price chart draws the default range's candles (1D: 5-minute candles), as the page asked the stack for them.
  const firstCandles = page.waitForResponse((res) => res.url().includes('/ohlcv/') && /timeframe=5m/.test(res.url()));
  await openCoin(page);
  const drawn = await candlesOf(await firstCandles);
  expect(drawn.length, 'the stack has 5-minute BTC candles to draw').toBeGreaterThanOrEqual(2);
  await expect(page.getByTestId('chart-area').getByTestId('coin-chart')).toBeVisible();
  await expect(page.getByTestId('chart-empty')).toHaveCount(0);
  // The coin's name, ticker and market head the price card.
  const head = page.getByTestId('coin-price-card').getByTestId('coin-head');
  await expect(head.getByTestId('coin-name')).toHaveText('Bitcoin');
  await expect(head.getByTestId('coin-bar__ticker')).toHaveText('BTC');
  await expect(head.getByTestId('pair')).toHaveText('BTC/USDT, spot');
  // The live price, as its picture names it, with its quote (the digits roll, so the text holds every reel).
  await expect
    .poll(() => page.getByTestId('price').evaluate((node) => node.querySelector('[role="img"]')?.getAttribute('aria-label') ?? null))
    .toMatch(/^[\d,]+\.\d{2} USDT$/);
  // The big number says which price it is: the last trade, not a buy or sell quote.
  await expect(page.getByTestId('price-label')).toHaveText('Last trade price');
  // The range pills: all five, in order, the default 1D the one pressed.
  const pills = page.getByTestId('coin-ranges').locator('button');
  await expect(pills).toHaveText(RANGES);
  await expect(pills.filter({ hasText: /^1D$/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('coin-ranges').locator('button[aria-pressed="true"]')).toHaveCount(1);
  // The stats: the day's 24h high and low are the stack's own 24h ticker (read again until both sides agree, as the
  // price moves), the high not under the low, and the day's volume beside them.
  const stats = page.getByTestId('coin-stats');
  await expect
    .poll(async () => {
      const t = await tickerNow();
      const high = dollars(await stats.getByTestId('stat-high').innerText());
      const low = dollars(await stats.getByTestId('stat-low').innerText());
      return Math.abs(high - Number(t.high)) <= 0.005 && Math.abs(low - Number(t.low)) <= 0.005 && high >= low;
    })
    .toBe(true);
  await expect(stats.getByTestId('stat-volume')).toHaveText(/ USDT$/);
  // The holding is the ledger's: what svc-ledger holds for this person, free and in orders.
  const btc = (await (await api(who)).balances()).BTC;
  const yours = page.getByTestId('your-coin');
  await expect(yours.getByTestId('coin-h2')).toHaveText('Your position');
  await expect(yours.getByTestId('coin-position')).toContainText(`${Number(btc.free) + Number(btc.used)} BTC`);
  await expect(page.locator('#coin-about h2')).toHaveText('About Bitcoin');
  await expect(page.locator('#coin-recent-title')).toHaveText('Your Bitcoin activity');
  // The activity is this person's own: the two BTC buys from the start.
  await expect(page.getByTestId('recent').locator('[data-row="fill"]')).toHaveCount(2);

  // The step's picture: the room as it opens, before the scroll below (a whole-page picture of a scrolled page draws
  // the fixed top bar part-way down it).
  await stepPicture();
  // The top bar stays on screen while the page scrolls: on a window shorter than the page, the page moves under
  // it and the bar stays whole in view.
  await page.setViewportSize({ width: 1440, height: 560 });
  const topBar = page.locator('header').first();
  const heroBefore = (await page.getByTestId('coin-price-card').boundingBox()).y;
  await page.mouse.move(720, 400);
  await page.mouse.wheel(0, 600);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect.poll(async () => (await page.getByTestId('coin-price-card').boundingBox()).y).toBeLessThan(heroBefore);
  await expect(topBar).toBeInViewport({ ratio: 1 });
});

test(`${J} #2 picks the 3M range: about three months of daily candles, the pills keep their order and arrow keys move between them`, async ({
  page,
}) => {
  await signIn(page, who);
  await openCoin(page);
  const pills = page.getByTestId('coin-ranges').locator('button');
  await expect(pills.filter({ hasText: /^3M$/ })).toBeVisible();
  await expect.poll(async () => await pills.allTextContents()).toEqual(RANGES);
  // Three months of daily candles: the chart asks for daily candles, 90 of them, and draws what came back.
  const asked = page.waitForResponse(
    (res) => res.url().includes('/ohlcv/') && /timeframe=1d/.test(res.url()) && /limit=90\b/.test(res.url()),
  );
  await pills.filter({ hasText: /^3M$/ }).click();
  const daily = await candlesOf(await asked);
  await expect(pills.filter({ hasText: /^3M$/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('coin-ranges').locator('button[aria-pressed="true"]')).toHaveCount(1);
  // Daily candles, oldest first, each a whole day after the one before, at most 90 of them, and none older than three
  // months of days.
  expect(daily.length, 'BTC has daily candles').toBeGreaterThanOrEqual(1);
  expect(daily.length).toBeLessThanOrEqual(90);
  for (const [i, candle] of daily.entries()) {
    expect(candle[0] % DAY_MS, `candle ${i} opens at a day's start`).toBe(0);
    if (i > 0) expect(candle[0] - daily[i - 1][0], `candle ${i} is a day after ${i - 1}`).toBeGreaterThanOrEqual(DAY_MS);
  }
  expect(Date.now() - daily[0][0]).toBeLessThanOrEqual(91 * DAY_MS);
  // The change line names the range: "past 3 months", or, when the market is younger than that, the time it starts.
  const change = page.getByTestId('change');
  if (daily.length >= 90) await expect(change).toContainText('past 3 months');
  else await expect(change).toContainText(/Since /);
  // Drawn: two or more candles draw the chart (fewer fall back to finer candles, which the page then draws).
  await expect(page.getByTestId('coin-chart')).toBeVisible();
  await expect(page.getByTestId('chart-empty')).toHaveCount(0);
  await expect.poll(async () => await pills.allTextContents()).toEqual(RANGES);
  // Arrow keys move between the pills.
  await pills.filter({ hasText: /^3M$/ }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(pills.filter({ hasText: /^1Y$/ })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(pills.filter({ hasText: /^3M$/ })).toBeFocused();
});

test(`${J} #3 reads stats and network details in the coin's details: market cap reads "not published" with no supply figure; network, contract and links where known`, async ({
  page,
}) => {
  await signIn(page, who);
  await openCoin(page);
  // The coin's facts are in its details, one press on the About heading.
  const stats = (await openDetails(page, 'Bitcoin')).getByTestId('coin-details').locator('dl');
  // No supply figure: neither the stack's BTC/USDT market nor its 24h ticker publishes a supply or market cap, so the
  // market cap row's value is exactly "not published", never a figure.
  const markets = await (await fetch(`${EDGE}/api/v1/markets?limit=500`, { headers: { origin: ORIGIN } })).json();
  const market = markets.find((row) => row.symbol === 'BTC/USDT');
  expect(market, 'BTC/USDT is a market on the stack').toBeDefined();
  const SUPPLY = /supply|market.?cap|circulating/i;
  expect(
    Object.keys(market).filter((key) => SUPPLY.test(key)),
    'the market publishes no supply figure',
  ).toEqual([]);
  expect(
    Object.keys(await tickerNow()).filter((key) => SUPPLY.test(key)),
    'the ticker publishes no supply figure',
  ).toEqual([]);
  const cap = stats.getByTestId('stat-market-cap');
  await expect(cap).toBeVisible();
  await expect(cap).toContainText('Market cap');
  await expect(cap.getByTestId('coin-stats__value')).toHaveText('not published');
  // The networks are the platform's asset registry's, read back from svc-bank: the networks of BTC's row when it is
  // active and a customer may deposit or withdraw it, joined in the registry's order; a coin with none says "not listed".
  const registry = (await (await api(who)).get('/api/bank/trpc/assets.list')).body.result.data.assets;
  const btc = registry.find(
    (row) =>
      row.assetId === 'BTC' &&
      row.state === 'active' &&
      (row.allowedActions.includes('deposit') || row.allowedActions.includes('withdraw')),
  );
  const network = page.getByTestId('coin-network');
  await expect(network).toContainText('Networks');
  await expect(network.getByTestId('coin-stats__value')).toHaveText(
    btc && btc.networks.length > 0 ? btc.networks.map((row) => row.label).join(', ') : 'not listed',
  );
  // Contract and links "where known": the registry is where the page knows them. BTC's row (when it has one) knows no
  // contract and no link on any network, so its stats show no contract, no address and no link at all.
  for (const row of registry.filter((entry) => entry.assetId === 'BTC'))
    for (const net of row.networks) {
      expect(net.contract, `BTC on ${net.label}`).toBeNull();
      expect(net.links, `BTC on ${net.label}`).toEqual([]);
    }
  await expect(stats.getByTestId('coin-network-detail')).toHaveCount(0);
  await expect(stats.locator('a')).toHaveCount(0);
  await expect(stats).not.toContainText(/contract|explorer|website/i);
  await expect(stats).not.toContainText(/0x[0-9a-f]{6,}/i);

  // Where they are known: a coin whose registry row names a contract and links on a network shows exactly those, one row
  // per such network, and no row for a network that knows neither. USDC's TEST row is the stack's one with both.
  const usdc = registry.find((row) => row.assetId === 'USDC' && row.state === 'active');
  expect(usdc, 'USDC is in the registry').toBeDefined();
  const known = usdc.networks.filter((net) => net.contract !== null || net.links.length > 0);
  expect(known.length, 'the registry knows a contract or link for USDC on some network').toBeGreaterThan(0);
  expect(known.length, 'and not on every network, so the page must leave one out').toBeLessThan(usdc.networks.length);
  await page.goto('/coin/USDC');
  await expect(page.getByTestId('coin-name')).toHaveText('USD Coin');
  const usdcStats = (await openDetails(page, 'USD Coin')).getByTestId('coin-details').locator('dl');
  await expect(usdcStats.getByTestId('coin-network').getByTestId('coin-stats__value')).toHaveText(
    usdc.networks.map((net) => net.label).join(', '),
  );
  const details = usdcStats.getByTestId('coin-network-detail');
  await expect(details).toHaveCount(known.length);
  for (const [i, net] of known.entries()) {
    const detail = details.nth(i);
    await expect(detail).toHaveAttribute('data-network', net.networkId);
    await expect(detail).toContainText(`On ${net.label}`);
    if (net.contract === null) await expect(detail.getByTestId('coin-contract')).toHaveCount(0);
    else await expect(detail.getByTestId('coin-contract')).toHaveText(net.contract);
    const links = detail.getByTestId('coin-link');
    await expect(links).toHaveCount(net.links.length);
    for (const [k, link] of net.links.entries()) {
      await expect(links.nth(k)).toHaveText(link.label);
      await expect(links.nth(k)).toHaveAttribute('href', link.url);
      await expect(links.nth(k)).toHaveAttribute('rel', 'noopener noreferrer');
    }
  }
  // Nothing beyond what the registry knows: every link and address in the stats is one of those.
  expect(await usdcStats.locator('a').evaluateAll((as) => as.map((a) => a.getAttribute('href')))).toEqual(
    known.flatMap((net) => net.links.map((link) => link.url)),
  );
});

test(`${J} #4 reads "Your position": quantity, average price, cost basis and result from the lot book`, async ({ page }) => {
  await signIn(page, who);
  await openCoin(page);
  const position = page.getByTestId('coin-position');
  await expect(position).toBeVisible();
  // The lot book as svc-tax works it out for this person (the same book Profit and loss reads).
  const book = (await (await api(who)).get('/api/tax/trpc/lotBook')).body.result.data;
  const asset = book.assets.find((row) => row.assetId === 'BTC');
  expect(asset, 'BTC in the lot book').toBeDefined();
  // Every BTC this person holds came from those two buys, so the open lots count exactly the ledger's holding.
  const btc = (await (await api(who)).balances()).BTC;
  expect(toUnits(asset.openQty)).toBe(toUnits(btc.free) + toUnits(btc.used));
  expect(asset.openCostUsd).not.toBeNull();
  // The quantity is the holding's figure, "Your balance".
  const quantity = position
    .getByRole('term')
    .filter({ hasText: /^Your balance$/ })
    .locator('xpath=following-sibling::dd[1]');
  await expect(quantity).toContainText(`${Number(asset.openQty)} BTC`);
  // To the cent, half up, from the book's exact figures.
  await expect
    .poll(async () => units(await position.locator('[data-figure="cost-basis"]').innerText()))
    .toBe(cents(toUnits(asset.openCostUsd)));
  // Divided as the app divides: half up at the 18th place, then to the cent.
  const average = (2n * toUnits(asset.openCostUsd) * ONE + toUnits(asset.openQty)) / (2n * toUnits(asset.openQty));
  await expect.poll(async () => units(await position.locator('[data-figure="average-price"]').innerText())).toBe(cents(average));
  // The result is those open lots at the live price less their cost: the same price values the holding shown above it
  // (every BTC held is in those lots), so the result is that value less the cost basis, to the cent (each side is
  // rounded to the cent on the page, so they may differ by one cent).
  await expect(position.locator('[data-figure="result"]')).toHaveText(/^[+−-]?\$[\d,]+\.\d{2}$/);
  await expect
    .poll(async () => {
      const [value, result] = await Promise.all([
        page.getByTestId('your-coin').getByTestId('coin-yours__value').first().innerText(),
        position.locator('[data-figure="result"]').innerText(),
      ]);
      const expected = units(value) - cents(toUnits(asset.openCostUsd));
      const diff = signedUnits(result) - expected;
      return diff >= -CENT && diff <= CENT;
    })
    .toBe(true);
});

test(`${J} #5 reads recent activity for the coin: this person's BTC fills, newest first, and All to the rest of its activity`, async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  await signIn(page, who);
  await openCoin(page);
  const fills = (await (await api(who)).get('/api/v1/account/trades?limit=100')).body.filter((fill) => fill.symbol.startsWith('BTC/'));
  expect(fills).toHaveLength(2);
  const newestFirst = [...fills].sort((a, b) => b.timestamp - a.timestamp);
  const rows = page.getByTestId('recent').locator('[data-row="fill"]');
  await expect(rows).toHaveCount(2);
  expect(await rows.evaluateAll((items) => items.map((item) => item.getAttribute('data-fill')))).toEqual(
    newestFirst.map((fill) => fill.id),
  );
  await expect(rows.first()).toContainText('Bought on BTC/USDT');
  await expect(rows.first()).toContainText(`${Number(newestFirst[0].amount)} BTC at`);
  await expect(rows.first()).toContainText('Fee paid');
  await expect(page.getByTestId('coin-recent__all')).toHaveText('All');
  await expect(page.getByTestId('coin-recent__all')).toHaveAttribute('href', '/money/activity?asset=BTC');
  // Every row is this coin's.
  for (const row of await rows.allInnerTexts()) expect(row).toMatch(/\bBTC\b/);

  // A full page holding other coins: a second TEST trader whose latest page of fills (the 100 the page reads) holds only ETH fills, no BTC.
  const setup = await browser.newPage({ baseURL: ORIGIN });
  const other = await fundedTrader(setup, 'pf10b', '2000');
  await setup.close();
  const a = await api(other);
  for (let i = 0; i < 100; i++) {
    const res = await a.post('/api/v1/orders', {
      symbol: 'ETH/USDT',
      type: 'market',
      side: 'buy',
      amount: '0.002',
      clientOrderId: `${J}-full-page-${other.email}-${i}`,
    });
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBeLessThan(300);
  }
  await expect.poll(async () => (await a.get('/api/v1/account/trades?limit=100')).body.length, { timeout: 60_000 }).toBe(100);
  const latest = (await a.get('/api/v1/account/trades?limit=100')).body;
  expect(latest.filter((fill) => fill.symbol.startsWith('BTC/'))).toEqual([]);

  const context = await browser.newContext({ baseURL: ORIGIN });
  try {
    const page = await context.newPage();
    await signIn(page, other);
    await page.goto('/coin/BTC');
    await expect(page.getByTestId('coin-name')).toHaveText('Bitcoin');
    const recent = page.getByTestId('recent');
    const empty = recent.getByTestId('coin-recent__empty');
    await expect(empty).toContainText('No BTC trades in your latest 100');
    await expect(empty).toContainText('Older BTC activity may be under All.');
    await expect(recent.locator('[data-row="fill"]')).toHaveCount(0);
    await expect(recent.getByTestId('coin-recent__all')).toHaveAttribute('href', '/money/activity?asset=BTC');
    await expect(recent.getByRole('link', { name: 'All', exact: true })).toHaveAttribute('href', '/money/activity?asset=BTC');
  } finally {
    await context.close();
  }
});

test(`${J} #6 presses Buy, then Trade on the desk: the Buy card with the coin chosen, then the spot desk for the pair`, async ({
  browser,
  stepPicture,
}) => {
  const context = await browser.newContext({ baseURL: ORIGIN });
  try {
    const page = await context.newPage();
    await signIn(page, who);
    await openCoin(page);
    // Buy ("Buy or sell") opens the Buy card on the buy screen for this coin: BTC chosen, and its Buy reaches the review of
    // a BTC buy.
    await page.getByTestId('buy-button').click();
    await expect(page).toHaveURL((url) => url.pathname === '/trade/buy' && url.searchParams.get('asset') === 'BTC');
    const buy = page.getByTestId('buy-card');
    await expect(buy).toBeVisible();
    // BTC is the chosen coin: the coin row reads Buy, BTC.
    const coinRow = buy.getByTestId('buy-row').first();
    await expect(coinRow).toContainText('Buy');
    await expect(coinRow.getByTestId('coin-row')).toHaveText(/^\s*(Bitcoin · )?BTC\s*$/);
    const fillsBefore = (await (await api(who)).get('/api/v1/account/trades?limit=100')).body.length;
    await buy.getByLabel('Amount in USD').fill('10');
    await buy.getByRole('button', { name: 'Review buy' }).click();
    const review = page.getByRole('alertdialog');
    await expect(review).toContainText('Review your buy');
    await expect(review.getByTestId('review-get')).toContainText(/BTC/);
    await expect(review).toContainText(/per BTC/);
    // The review shows the book's best bid and best ask, the spread between them, and the fee in its own unit with its
    // dollars beside it. A buy is priced at the ask, so the price per BTC is the ask shown.
    const bidText = await review.getByTestId('review-bid').innerText();
    const askText = await review.getByTestId('review-ask').innerText();
    expect(bidText).toMatch(/^\$[\d,]+\.\d{2,}$/);
    expect(askText).toMatch(/^\$[\d,]+\.\d{2,}$/);
    expect(dollars(askText)).toBeGreaterThanOrEqual(dollars(bidText));
    await expect(review).toContainText(`${askText} per BTC`);
    const spreadText = await review.getByTestId('review-spread').innerText();
    expect(spreadText).toMatch(/^\$[\d,]+\.\d{2,} \(<?\d+(\.\d+)?%\)$/);
    // The spread is the ask less the bid, to the cent.
    expect(Math.round(dollars(spreadText.split(' ')[0]) * 100)).toBe(Math.round((dollars(askText) - dollars(bidText)) * 100));
    await expect(review.getByTestId('review-fee')).toHaveText(/^[\d.]+ (BTC|USDT)$/);
    await expect(review.getByTestId('review-fee-usd')).toHaveText(/^ ?\(about \$[\d,.]+\)$/);
    // The step's picture: the Buy card with BTC chosen, at its review (the half below ends on the desk).
    await stepPicture(page);
    // Leaving the review places nothing.
    await review.getByRole('button', { name: 'Cancel' }).click();
    await expect(review).toHaveCount(0);
    expect((await (await api(who)).get('/api/v1/account/trades?limit=100')).body.length).toBe(fillsBefore);
    // Back on the coin page, Pro Desk opens the spot desk for BTC/USDT.
    await openCoin(page);
    await page.getByTestId('coin-price-card').getByRole('link', { name: 'Pro Desk', exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === '/trade/spot/BTC-USDT');
    // The spot desk drew for that pair: its pair reads BTC/USDT and its ticket buys BTC.
    await expect(page.getByTestId('dk-pair')).toHaveText('BTC/USDT');
    await expect(page.getByRole('button', { name: 'Buy BTC' })).toBeVisible();
  } finally {
    await context.close();
  }
});
