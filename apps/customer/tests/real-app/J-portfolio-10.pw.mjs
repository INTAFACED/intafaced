// World: book, gates, restart
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { api, fromUnits, journeyState, toUnits } from './stack.mjs';
import { signUp, verify } from './desk.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { connectWhenAsked } from './dex.mjs';
import { minuteStart } from './clock.mjs';
import { signInWithWallet, walletPerson } from './sources.mjs';
import {
  connectVenueWallet,
  otherTraderKey,
  otherTraderRun,
  sameDecimal,
  testDeposit,
  testVenue,
  venueAccount,
  venueBalance,
  venueForThisFile,
  venueRecord,
  walletDoorAct,
} from './venue.mjs';

// J-portfolio-10, in the running app (docs/roadmap/journeys.json): I open a coin and see my own position in it. One test
// per step, titled "J-portfolio-10 #<n>". On the launch model (docs/adr/2026-11-10-launch-money-model.md): the desk
// trades on the person's own venue account, so svc-trade's user-venue door is on for this file (venueForThisFile) and
// the coin page reads that account, checked here against the TEST venue's own record, never against the page.
//
// TEST setup (beforeAll, not a step), the journey's start: one verified TEST person with one TEST browser wallet, its
// venue connection opened as /wallet/venue opens it, TEST USDC in its venue account by the TEST venue's deposit control,
// and two TEST buys of BTC there, each filled against a sell another TEST trader rests first, so the coin page has a
// holding, a lot book and fills of its own to show. #3 shows the asset registry's networks (svc-bank `assets.list`) and,
// where the registry knows them, each network's contract and links (BTC knows none; USDC's TEST row does); no
// circulating supply is published, so market cap reads "not published". Every figure is TEST.
const J = 'J-portfolio-10';
const SYMBOL = 'BTC-USDC';
const VENUE_USDC = '1000';
/** The two TEST buys, oldest first, at two TEST prices. */
const BUYS = [
  { amount: '0.001', price: '60100' },
  { amount: '0.002', price: '60200' },
];
const RANGES = ['1D', '1W', '1M', '3M', '1Y'];
const DAY_MS = 86_400_000;
const ONE = toUnits('1');
const CENT = toUnits('0.01');
const cents = (scaled) => ((scaled + CENT / 2n) / CENT) * CENT;
const units = (value) => toUnits(String(value).replace(/[^0-9.]/g, ''));
/** A signed dollar figure as the page writes it ("+$1.23", "−$0.40", "$0.00"), scaled; the minus may be U+2212. */
const signedUnits = (text) => (/^\s*[−-]/.test(text) ? -1n : 1n) * units(text);
/** A coin amount as the page writes it: cut (never rounded up) to six places, no trailing zeros. */
const coinText = (decimal) => {
  const cut = (toUnits(String(decimal)) / 10n ** 12n) * 10n ** 12n;
  const [whole, frac = ''] = fromUnits(cut).split('.');
  const kept = frac.slice(0, 6).replace(/0+$/, '');
  return `${whole}${kept ? `.${kept}` : ''} BTC`;
};
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'default' });
venueForThisFile(test);

const state = () => walletPerson(run, J);

const order = (owner, side, timeInForce, { amount, price }, tag) => ({
  kind: 'place_order',
  symbol: SYMBOL,
  side,
  type: 'limit',
  amount,
  price,
  timeInForce,
  reduceOnly: false,
  clientOrderKey: `order:${owner}:btc-usdc:pf10${tag}${randomBytes(4).toString('hex')}`,
  builderFee: null,
});

/** The person's fills of BTC on their venue account, newest first, as the venue records them. */
async function btcFills(owner) {
  const fills = (await venueRecord(owner, '/fills', { since: new Date(0).toISOString() })).value;
  return fills.filter((fill) => fill.symbol === SYMBOL).sort((a, b) => Date.parse(b.filledAt) - Date.parse(a.filledAt));
}

test.beforeAll(async ({ browser }) => {
  if (process.env.JOURNEY_RUN_ID && run.read().account) return;
  test.setTimeout(300_000);
  const page = await browser.newPage();
  try {
    const who = await signUp(page, 'pf10');
    await verify(page, who);
    const walletKey = testWalletKey();
    run.reset({ account: who, walletKey });
    const owner = privateKeyToAccount(walletKey).address.toLowerCase();
    await connectVenueWallet(who, walletKey);
    const session = await api(who);
    expect(await testDeposit(owner, 'USDC', VENUE_USDC, `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
    const seller = `${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}-${owner.slice(2, 10)}`;
    await testVenue('/test/deposit', {
      account: await venueAccount(otherTraderKey(seller).address),
      asset: 'BTC',
      amount: '1',
      depositRef: `seed:${seller}:BTC`,
    });
    // TEST price history on BTC-USDC, so the chart has a past to draw: one print a day for 100 days, and one every half
    // hour over the past day.
    const minute = minuteStart(Date.now());
    const prints = [];
    for (let day = 100; day >= 1; day -= 1)
      prints.push({ tradedAt: new Date(minute - day * DAY_MS).toISOString(), price: String(59000 + ((day * 37) % 2000)), amount: '0.001' });
    for (let half = 46; half >= 1; half -= 1)
      prints.push({
        tradedAt: new Date(minute - half * 1_800_000).toISOString(),
        price: String(59800 + ((half * 23) % 400)),
        amount: '0.001',
      });
    const seeded = await testVenue('/test/seed-prints', { symbol: SYMBOL, entries: prints });
    expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
    for (const [i, buy] of BUYS.entries()) {
      const rested = await otherTraderRun(seller, order(otherTraderKey(seller).address.toLowerCase(), 'sell', 'GTC', buy, `ask${i}`));
      expect(rested.definite && rested.accepted, JSON.stringify(rested)).toBe(true);
      await walletDoorAct(session, privateKeyToAccount(walletKey), { intent: order(owner, 'buy', 'IOC', buy, `buy${i}`) });
      await expect.poll(async () => (await btcFills(owner)).length).toBe(i + 1);
    }
  } finally {
    await page.close();
  }
});

/** A candle the venue door answered, as [open time ms, high, low]. */
const candleOf = (c) => [Date.parse(c.openAt), c.highPrice, c.lowPrice];
const candlesIn = async (response) => {
  expect(response.status(), response.url()).toBe(200);
  const body = await response.json();
  return body.value.map(candleOf);
};
const isCandles = (res, interval) => res.url().includes('/venue/chart-candles') && res.url().includes(`interval=${interval}&`);

/** The coin page for BTC, signed in with the wallet, once its price card and its venue reads have drawn. */
async function openCoin(page) {
  await signInWithWallet(page, state());
  await page.goto('/coin/BTC');
  await expect(page.getByTestId('coin-name')).toHaveText('Bitcoin');
  await expect(page.getByTestId('coin-price-card')).toBeVisible();
  await expect(page.getByTestId('pair')).toHaveText('BTC/USDC, spot');
  await expect(page.getByTestId('recent').locator('[data-row="fill"]').first()).toBeVisible({ timeout: 30_000 });
}

test(`${J} #1 opens /coin/BTC: price chart, range pills, stats, holding, about and activity, with the coin's name and market heading the price card`, async ({
  page,
  stepPicture,
}) => {
  const { owner } = state();
  const fiveMinute = page.waitForResponse((res) => isCandles(res, '5m'));
  await openCoin(page);
  const day = (await candlesIn(await fiveMinute)).filter(([at]) => at >= Date.now() - DAY_MS);
  expect(day.length, 'the venue has 5-minute BTC candles of the past day').toBeGreaterThanOrEqual(2);
  // The head of the price card: the coin, its ticker and the market the page prices it on.
  const head = page.getByTestId('coin-price-card').getByTestId('coin-head');
  await expect(head.getByRole('heading', { level: 1 })).toHaveText('Bitcoin price');
  await expect(head.getByTestId('coin-bar__ticker')).toHaveText('BTC');
  await expect(head.getByTestId('pair')).toHaveText('BTC/USDC, spot');
  await expect(page.getByTestId('coin-bar')).toHaveCount(0);
  // The price: the last trade, as its picture names it.
  await expect(page.getByTestId('price-label')).toHaveText('Last trade price');
  await expect
    .poll(() => page.getByTestId('price').evaluate((node) => node.querySelector('[role="img"]')?.getAttribute('aria-label') ?? null))
    .toMatch(/^[\d,]+\.\d{2} USDC$/);
  // The chart, drawn from candles.
  await expect(page.getByTestId('chart-area').getByTestId('coin-chart')).toBeVisible();
  await expect(page.getByTestId('chart-empty')).toHaveCount(0);
  // The range pills: all five, in order, the default 1D the one pressed.
  const pills = page.getByTestId('coin-ranges').locator('button');
  await expect.poll(() => pills.allTextContents()).toEqual(RANGES);
  await expect(pills.filter({ hasText: /^1D$/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('coin-ranges').locator('button[aria-pressed="true"]')).toHaveCount(1);
  // The stats: the day's high, low and volume, the high not under the low.
  const stats = page.getByTestId('coin-price-card').getByTestId('coin-stats');
  await expect(stats.locator('dt')).toHaveText(['24 h high', '24 h low', '24 h volume']);
  // The TEST venue publishes no 24 h high or low, so the page takes them from the past day's 5-minute candles it drew:
  // the highest high and the lowest low, to the cent.
  const high = day.reduce((top, [, h]) => (toUnits(String(h)) > top ? toUnits(String(h)) : top), 0n);
  const low = day.reduce((bottom, [, , l]) => (bottom === null || toUnits(String(l)) < bottom ? toUnits(String(l)) : bottom), null);
  await expect.poll(async () => units(await stats.getByTestId('stat-high').innerText())).toBe(cents(high));
  await expect.poll(async () => units(await stats.getByTestId('stat-low').innerText())).toBe(cents(low));
  await expect(stats.getByTestId('stat-volume')).toHaveText(/ USDC$/);
  // The holding is the venue account's: what the TEST venue holds for this person.
  const btc = await venueBalance(owner, 'BTC');
  const yours = page.getByTestId('your-coin');
  await expect(yours.getByTestId('coin-h2')).toHaveText('Your position');
  await expect(yours.locator('[data-figure="quantity"]')).toHaveText(coinText(btc.total));
  await expect(page.locator('#coin-about h2')).toHaveText('About Bitcoin');
  await expect(page.locator('#coin-recent-title')).toHaveText('Your Bitcoin activity');
  // The activity is this person's own: the two BTC buys from the start.
  await expect(page.getByTestId('recent').locator('[data-row="fill"]')).toHaveCount(BUYS.length);
  await stepPicture();
});

test(`${J} #2 picks the 3M range: about three months of daily candles, the pills keep their order and arrow keys move between them`, async ({
  page,
}) => {
  await openCoin(page);
  const pills = page.getByTestId('coin-ranges').locator('button');
  await expect.poll(() => pills.allTextContents()).toEqual(RANGES);
  // Three months of daily candles: the chart asks for daily candles, 90 of them, and draws what came back.
  const asked = page.waitForResponse((res) => isCandles(res, '1d') && /limit=90\b/.test(res.url()));
  await pills.filter({ hasText: /^3M$/ }).click();
  const response = await asked;
  await expect(pills.filter({ hasText: /^3M$/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('coin-ranges').locator('button[aria-pressed="true"]')).toHaveCount(1);
  const daily = (await candlesIn(response)).map(([at]) => at);
  expect(daily.length, 'BTC has daily candles').toBeGreaterThanOrEqual(1);
  expect(daily.length).toBeLessThanOrEqual(90);
  for (const [i, at] of daily.entries()) {
    expect(at % DAY_MS, `candle ${i} opens at a day's start`).toBe(0);
    if (i > 0) expect(at - daily[i - 1], `candle ${i} is a day after ${i - 1}`).toBeGreaterThanOrEqual(DAY_MS);
  }
  expect(Date.now() - daily[0]).toBeLessThanOrEqual(91 * DAY_MS);
  // The change line names the range: "past 3 months", or, when the market is younger than that, the time it starts.
  const change = page.getByTestId('change');
  if (daily.length >= 90) await expect(change).toContainText('past 3 months');
  else await expect(change).toContainText(/Since /);
  await expect.poll(() => pills.allTextContents()).toEqual(RANGES);
  // Arrow keys move between the pills.
  await pills.filter({ hasText: /^3M$/ }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(pills.filter({ hasText: /^1Y$/ })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(pills.filter({ hasText: /^3M$/ })).toBeFocused();
});

test(`${J} #3 reads stats and network details: market cap reads "not published" with no supply figure; network, contract and links where known`, async ({
  page,
}) => {
  const { account, owner } = state();
  await openCoin(page);
  // No supply figure: neither the venue's BTC-USDC market nor what the page reads of its price publishes a supply or
  // market cap.
  const SUPPLY = /supply|market.?cap|circulating/i;
  const market = (await venueRecord(owner, '/markets')).value.find((row) => row.symbol === SYMBOL);
  expect(market, 'BTC-USDC is a market on the TEST venue').toBeDefined();
  expect(
    Object.keys(market).filter((key) => SUPPLY.test(key)),
    'the market publishes no supply figure',
  ).toEqual([]);
  // The details open from the About heading, as drawn.
  await page.getByTestId('coin-details-open').click();
  const details = page.getByRole('dialog', { name: 'Bitcoin details' });
  await expect(details).toBeVisible();
  // No supply figure is published anywhere the page reads, so the market cap row reads exactly "not published".
  const cap = details.getByTestId('stat-market-cap');
  await expect(cap).toContainText('Market cap');
  await expect(cap.getByTestId('coin-stats__value')).toHaveText('not published');
  // The networks are the platform's asset registry's, read back from svc-bank: the networks of BTC's row when it is
  // active and a customer may deposit or withdraw it, joined in the registry's order; a coin with none says "not listed".
  const registry = (await (await api(account)).get('/api/bank/trpc/assets.list')).body.result.data.assets;
  const btc = registry.find(
    (row) =>
      row.assetId === 'BTC' &&
      row.state === 'active' &&
      (row.allowedActions.includes('deposit') || row.allowedActions.includes('withdraw')),
  );
  const network = details.getByTestId('coin-network');
  await expect(network).toContainText('Networks');
  await expect(network.getByTestId('coin-stats__value')).toHaveText(
    btc && btc.networks.length > 0 ? btc.networks.map((row) => row.label).join(', ') : 'not listed',
  );
  // BTC's row knows no contract and no link on any network, so its details show none at all.
  for (const row of registry.filter((entry) => entry.assetId === 'BTC'))
    for (const net of row.networks) {
      expect(net.contract, `BTC on ${net.label}`).toBeNull();
      expect(net.links, `BTC on ${net.label}`).toEqual([]);
    }
  const figures = details.locator('dl');
  await expect(figures.getByTestId('coin-network-detail')).toHaveCount(0);
  await expect(figures.locator('a')).toHaveCount(0);
  await expect(figures).not.toContainText(/explorer|website/i);
  await expect(figures).not.toContainText(/0x[0-9a-f]{6,}/i);

  // Where they are known: USDC's TEST row names a contract and links on some networks and not others; its details show
  // exactly those, one row per such network.
  const usdc = registry.find((row) => row.assetId === 'USDC' && row.state === 'active');
  expect(usdc, 'USDC is in the registry').toBeDefined();
  const known = usdc.networks.filter((net) => net.contract !== null || net.links.length > 0);
  expect(known.length, 'the registry knows a contract or link for USDC on some network').toBeGreaterThan(0);
  expect(known.length, 'and not on every network, so the page must leave one out').toBeLessThan(usdc.networks.length);
  await page.goto('/coin/USDC');
  await page.getByTestId('coin-details-open').click();
  const usdcDetails = page.getByRole('dialog', { name: /details$/ });
  await expect(usdcDetails.getByTestId('coin-network').getByTestId('coin-stats__value')).toHaveText(
    usdc.networks.map((net) => net.label).join(', '),
  );
  const rows = usdcDetails.getByTestId('coin-network-detail');
  await expect(rows).toHaveCount(known.length);
  for (const [i, net] of known.entries()) {
    const detail = rows.nth(i);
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
  expect(await usdcDetails.locator('dl a').evaluateAll((as) => as.map((a) => a.getAttribute('href')))).toEqual(
    known.flatMap((net) => net.links.map((link) => link.url)),
  );
});

test(`${J} #4 reads "Your position": quantity, average price, cost basis and result from the lot book`, async ({ page }) => {
  const { account, owner } = state();
  await openCoin(page);
  const position = page.getByTestId('your-coin').getByTestId('coin-position');
  await expect(position).toBeVisible();
  // The lot book as svc-tax works it out for this person (the same book Profit and loss reads), from the venue's fills.
  await expect
    .poll(
      async () => (await (await api(account)).get('/api/tax/trpc/lotBook')).body.result?.data?.assets?.some((row) => row.assetId === 'BTC'),
      {
        timeout: 30_000,
      },
    )
    .toBe(true);
  const book = (await (await api(account)).get('/api/tax/trpc/lotBook')).body.result.data;
  const asset = book.assets.find((row) => row.assetId === 'BTC');
  // Every BTC this person holds came from those two buys, so the open lots count exactly the venue's holding.
  const btc = await venueBalance(owner, 'BTC');
  expect(sameDecimal(asset.openQty, btc.total), `lot book ${asset.openQty}, venue ${btc.total}`).toBe(true);
  expect(asset.openCostUsd).not.toBeNull();
  await expect(position.locator('[data-figure="quantity"]')).toHaveText(coinText(asset.openQty));
  // To the cent, half up, from the book's exact figures.
  await expect
    .poll(async () => units(await position.locator('[data-figure="cost-basis"]').innerText()))
    .toBe(cents(toUnits(asset.openCostUsd)));
  // Divided as the app divides: half up at the 18th place, then to the cent.
  const average = (2n * toUnits(asset.openCostUsd) * ONE + toUnits(asset.openQty)) / (2n * toUnits(asset.openQty));
  await expect.poll(async () => units(await position.locator('[data-figure="average-price"]').innerText())).toBe(cents(average));
  // The result is those open lots at the live price less their cost: the same price values the holding shown above it,
  // so the result is that value less the cost basis, to the cent (each side is rounded on the page: one cent either way).
  await expect(position.locator('[data-figure="result"]')).toHaveText(/^[+−-]?\$[\d,]+\.\d{2}$/);
  await expect
    .poll(async () => {
      const [value, result] = await Promise.all([
        position.getByTestId('coin-yours__value').innerText(),
        position.locator('[data-figure="result"]').innerText(),
      ]);
      const diff = signedUnits(result) - (units(value) - cents(toUnits(asset.openCostUsd)));
      return diff >= -CENT && diff <= CENT;
    })
    .toBe(true);
});

test(`${J} #5 reads recent activity for the coin: this person's BTC fills, newest first, and All to the rest of its activity`, async ({
  page,
}) => {
  const { owner } = state();
  await openCoin(page);
  const fills = await btcFills(owner);
  expect(fills).toHaveLength(BUYS.length);
  const rows = page.getByTestId('recent').locator('[data-row="fill"]');
  await expect(rows).toHaveCount(fills.length);
  // Newest first: the rows are the venue's own fills, in the order it filled them, latest at the top.
  await expect
    .poll(() => rows.evaluateAll((lis) => lis.map((li) => li.getAttribute('data-fill'))))
    .toEqual(fills.map((fill) => fill.fillId));
  for (const [i, fill] of fills.entries()) {
    await expect(rows.nth(i)).toContainText(/^Bought on BTC/);
    await expect(rows.nth(i)).toContainText(`${coinText(fill.amount)} at `);
    await expect(rows.nth(i)).toContainText('Fee paid');
  }
  // Every row is this coin's, and All opens Activity for this coin.
  for (const text of await rows.allInnerTexts()) expect(text).toMatch(/\bBTC\b/);
  await expect(page.getByTestId('coin-recent__all')).toHaveAttribute('href', '/money/activity?asset=BTC');

  // Fills of other coins never show: on ETH, which this person has never traded, the panel says there is none and All
  // still opens Activity for that coin.
  await page.goto('/coin/ETH');
  await expect(page.getByTestId('coin-name')).toHaveText('Ethereum');
  const recent = page.getByTestId('recent');
  await expect(recent.getByTestId('coin-recent__empty')).toContainText('No ETH activity yet');
  await expect(recent.locator('[data-row="fill"]')).toHaveCount(0);
  await expect(page.getByTestId('coin-recent__all')).toHaveAttribute('href', '/money/activity?asset=ETH');
});

test(`${J} #6 presses Buy, then Trade on the desk: the Buy card with the coin chosen, then the spot desk for the pair`, async ({
  page,
  stepPicture,
}) => {
  const { owner } = state();
  await openCoin(page);
  // Buy or sell opens the Trade sheet at its Buy card with this coin chosen. The drawn sheet keeps one coin row a person
  // may change, so what this step holds is that BTC is the one chosen on arrival.
  await page.getByTestId('buy-button').click();
  await expect(page).toHaveURL((url) => url.pathname === '/trade/buy' && url.searchParams.get('asset') === 'BTC');
  const sheet = page.getByRole('dialog', { name: 'Trade' });
  await expect(sheet.getByRole('tab', { name: 'Buy' })).toHaveAttribute('aria-selected', 'true');
  const coinRow = sheet.getByTestId('buy-row').first();
  await connectWhenAsked(page, coinRow, sheet);
  await expect(coinRow.getByTestId('buy-row__text')).toHaveText(/^\s*Buy\s*Bitcoin · BTC\s*$/);
  // Its review: what the buy gets, in BTC, priced by the venue's own quote.
  const fillsBefore = (await btcFills(owner)).length;
  await sheet.getByLabel('Amount in USD').fill('10');
  await sheet.getByRole('button', { name: 'Review buy' }).click();
  const review = page.getByRole('dialog', { name: 'Review your buy' });
  await expect(review).toBeVisible();
  // The review names the coin and market, what the buy gets in BTC, its price per BTC, its fee and its price protection.
  await expect(review).toContainText('Buy on BTC/USDC, spot');
  await expect(review.getByTestId('review-get')).toContainText(/BTC/);
  await expect(review).toContainText(/[\d,]+\.\d{2} per BTC/);
  await expect
    .poll(() =>
      review.evaluate(
        (node) =>
          [...node.querySelectorAll('dt')].find((dt) => dt.textContent?.trim() === 'Fee')?.nextElementSibling?.textContent?.trim() ?? null,
      ),
    )
    .toMatch(/^[\d.]+ (BTC|USDC)$/);
  await expect(review).toContainText(/We won’t buy above [\d,]+\.\d{2}/);
  // Leaving the review places nothing on the venue.
  await review.getByRole('button', { name: 'Back' }).click();
  await expect(review).toHaveCount(0);
  expect((await btcFills(owner)).length).toBe(fillsBefore);
  await page.goBack();
  await expect(page.getByTestId('pair')).toHaveText('BTC/USDC, spot');
  // Trade on the desk opens the spot desk for the pair the coin page priced.
  await page.getByTestId('trade-button').click();
  await expect(page).toHaveURL((url) => url.pathname === '/trade/spot/BTC-USDC');
  await expect(page.getByTestId('dk-pair')).toHaveText('BTC/USDC');
  await stepPicture(page);
});
