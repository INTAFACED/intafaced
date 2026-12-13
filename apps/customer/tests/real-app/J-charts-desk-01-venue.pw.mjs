// World: book, gates, restart, stack
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { approverSessions, makeContext } from '../../../../tooling/scripts/local-test-gates.mjs';
import { EDGE, journeyState, toUnits } from './stack.mjs';
import { closedMinute, MINUTE, minuteStart } from './clock.mjs';
import { STEP_MS, drawnOf, drawsAs, heikinAshiOf, near, settledViewOf, viewOf } from './charts-desk-01.mjs';
import { drawnChart, mainSeries, spyOnCharts } from './chart-drawn.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { ownSpotMarket, venueListingWrite } from './own-market.mjs';
import { otherTraderKey, otherTraderRun, testDeposit, testVenue, venueForThisFile, venueRecord } from './venue.mjs';

// J-charts-desk-01 on the launch model, in the running app against the stack's TEST venue simulator
// (docs/roadmap/journeys.json): a person opens `/charts/BTC-PERP` on the TEST venue (signed out), switches
// interval and chart style, scrolls back through venue candle history, jumps to a date, changes colours and price
// source, reads the venue's plotted numbers and tick-size axis formatting, and sees an unoffered interval refused; #9 and
// #10 read a market whose feed the venue reports stopped (Down) and a halted one (order entry off), on XDEV-PERP.
// Every candle and market rule is compared straight against the TEST venue's own record (venueRecord), never from our
// own engine's book or `/ohlcv`. J-charts-desk-01-custodial.pw.mjs keeps the engine-path checks on `/charts/BTC-USDT` as
// "part of #<n>", run custody on, beside this file (judged on main by tooling/ci/journey-verdict.mjs).
// BTC-PERP is a perpetual, so it has no spot desk of its own: #1's "the same chart body sits on the spot desk" is read on
// the spot desk of the venue's BTC spot market, BTC-USDC, its chart checked against that market's own venue candles.
const J = 'J-charts-desk-01';
const SYMBOL = 'BTC-PERP';
const CHART = `/charts/${SYMBOL}`;
const SPOT = 'BTC-USDC';
// #9 and #10 run on XDEV-PERP, a TEST perpetual no other journey in the running app switches: it is priced by the
// venue's TEST oracle, so its feed can be stopped through the venue's own TEST switch (/test/feed), and its halt
// (/test/market-status) stops nothing another file trades. Each step puts the market back as it found it.
const STOPPED = 'XDEV-PERP';
const DESK = `/trade/spot/${SPOT}`;
const VENUE_READER = otherTraderKey('charts01-live-btc').address.toLowerCase();
const run = journeyState(`${J}-venue-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const trpcData = (res) => res.json?.result?.data?.json ?? res.json?.result?.data;

test.describe.configure({ mode: 'default' });
venueForThisFile(test);

const title = (page) => page.getByTestId('chart-title').first();
const canvas = (page, symbol = SYMBOL) => page.getByRole('application', { name: `Price chart of ${symbol}`, exact: true }).first();
const pressedInterval = (page) =>
  page.getByRole('group', { name: 'Chart intervals', exact: true }).first().locator('button[aria-pressed="true"]');

const drawn = (page, symbol = SYMBOL) => drawnOf(canvas(page, symbol));

async function openChart(page, path = CHART, symbol = SYMBOL) {
  await page.goto(path);
  await expect(canvas(page, symbol)).toBeVisible();
  await expect.poll(async () => Number(await canvas(page, symbol).getAttribute('data-bars'))).toBeGreaterThan(0);
}

/** Parse a formatted price text ("60,010", "1.2345") as exact scaled bigint units. */
function shownUnits(text) {
  const clean = String(text ?? '').replace(/[,\s]/g, '');
  if (!/^\d+(?:\.\d+)?$/.test(clean)) return null;
  return toUnits(clean);
}

/** Read candles straight from the TEST venue's own record (loopback), never through our door. */
async function venueCandles(symbol, interval, limit, since) {
  return venueRecord(VENUE_READER, '/candles', {
    symbol,
    interval,
    limit,
    ...(since ? { since: new Date(since).toISOString() } : {}),
  });
}

/**
 * The bars the chart should open with at an interval: the last 240 buckets up to the venue's current bucket, starting
 * at the first bucket that traded when history is younger than 240 buckets.
 */
async function expectedWindow(interval, symbol = SYMBOL) {
  const step = STEP_MS[interval];
  const body = await venueCandles(symbol, interval, 240);
  const rows = body.value;
  expect(rows.length, `TEST venue serves ${symbol} ${interval} candles`).toBeGreaterThan(0);
  const now = Math.floor(Date.parse(body.asOf) / step) * step;
  const first = Math.max(Math.floor(Date.parse(rows[0].openAt) / step) * step, now - 239 * step);
  return { first, last: now, bars: (now - first) / step + 1 };
}

/** A market as the TEST venue publishes it in its own record (its tick size is `tickSize`). */
async function venueMarketOf(symbol) {
  const body = await venueRecord(VENUE_READER, '/markets', {});
  const market = body.value.find((m) => m.symbol === symbol);
  expect(market, `${symbol} is published on the TEST venue`).toBeTruthy();
  return market;
}

/** The newest candle the TEST venue serves for `symbol` at `interval`. */
async function lastVenueCandle(interval, symbol = SYMBOL) {
  const body = await venueCandles(symbol, interval, 1);
  expect(body.value.length).toBeGreaterThan(0);
  return body.value[body.value.length - 1];
}

/** Read the spot desk PriceChart's main Candlestick series points directly from Lightweight Charts via React fiber. */
async function deskLibraryPoints(host) {
  return host.evaluate((el) => {
    const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
    for (let fiber = key ? el[key] : null; fiber; fiber = fiber.return) {
      for (let hook = fiber.memoizedState; hook && typeof hook === 'object' && 'next' in hook; hook = hook.next) {
        const series = hook.memoizedState?.current;
        if (
          series &&
          typeof series.seriesType === 'function' &&
          typeof series.data === 'function' &&
          series.seriesType() === 'Candlestick'
        ) {
          const points = series.data().map((p) => ({ time: p.time, open: p.open, high: p.high, low: p.low, close: p.close }));
          return { type: series.seriesType(), points };
        }
      }
    }
    return null;
  });
}

/** `symbol` as the TEST venue lists it, and our listing of it open: listed once per stack (as J-copy-bots-otc-20 does). */
async function venueListed(symbol) {
  const venueMarkets = await venueRecord(VENUE_READER, '/markets', {});
  expect(
    venueMarkets.value.some((m) => m.symbol === symbol),
    `${symbol} is published on the TEST venue`,
  ).toBe(true);
  const ctx = await makeContext({ log: () => undefined });
  const sessions = await approverSessions(ctx);
  const listed = await ctx.edge.query('trade', 'admin.venueMarkets.list', undefined, await sessions.a.tradeOpsToken());
  const row = trpcData(listed)?.markets.find((m) => m.symbol === symbol);
  if (row?.listing?.open) return;
  await venueListingWrite(
    J,
    symbol,
    'trade.venue_listing_set',
    'listingSet',
    { opensAt: new Date(Date.now() - 60_000).toISOString() },
    String(row?.listing?.version ?? 0),
  );
}

/** Execute one real signed TEST trade on the TEST venue against a resting maker ask so a live print lands now. */
async function executeLiveVenueTrade(symbol, price, amount, tag) {
  const sellerName = `charts01-seller-${tag}`;
  const buyerName = `charts01-buyer-${tag}`;
  const seller = otherTraderKey(sellerName).address.toLowerCase();
  const buyer = otherTraderKey(buyerName).address.toLowerCase();
  const market = await venueMarketOf(symbol);
  if (market.kind === 'perpetual') {
    // A perpetual is margined in its quote asset: both sides post TEST USDC and set an isolated leverage first.
    for (const [name, owner] of [
      [sellerName, seller],
      [buyerName, buyer],
    ]) {
      expect(await testDeposit(owner, market.quoteAsset, '100000', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
      const leverage = await otherTraderRun(name, { kind: 'update_leverage', symbol, leverageBps: 50_000, marginMode: 'isolated' });
      expect(leverage.accepted, JSON.stringify(leverage)).toBe(true);
    }
  } else {
    expect(await testDeposit(seller, market.baseAsset, '100', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
    expect(await testDeposit(buyer, market.quoteAsset, '100000', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  }
  const suffix = randomBytes(4).toString('hex');
  const sell = await otherTraderRun(sellerName, {
    kind: 'place_order',
    symbol,
    side: 'sell',
    type: 'limit',
    amount,
    price,
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: `order:jcd01:sell:${tag}:${suffix}`,
    builderFee: null,
  });
  expect(sell.accepted, JSON.stringify(sell)).toBe(true);
  const buy = await otherTraderRun(buyerName, {
    kind: 'place_order',
    symbol,
    side: 'buy',
    type: 'limit',
    amount,
    price,
    timeInForce: 'IOC',
    reduceOnly: false,
    clientOrderKey: `order:jcd01:buy:${tag}:${suffix}`,
    builderFee: null,
  });
  expect(buy.accepted, JSON.stringify(buy)).toBe(true);
}

/**
 * TEST setup (not a step): open our listing of BTC-PERP (if not already open), seed past TEST prints spanning
 * 90 hours (for 15m history > 240 bars and an earlier empty region inside the 7.5-day 720-bar 15m window) plus 320
 * consecutive 1m prints (for 1m scroll-back > 240 bars) and one live signed trade, plus a few recent 1m prints and one
 * live signed trade on BTC-USDC and one verified account for #1's spot-desk check, and one 4-decimal own TEST venue spot
 * market for #7's tick-size check. Every price sits inside the TEST makers' ladder's spread (60000 ± 10) or in the past.
 */
test.beforeAll(async ({ browser }) => {
  if (process.env.JOURNEY_RUN_ID && run.read().seeded && run.read().account && run.read().smallMarket) return;
  test.setTimeout(300_000);
  await venueListed(SYMBOL);
  await venueListed(SPOT);
  await venueListed(STOPPED);
  const nowMin = minuteStart(Date.now());
  const entries = [];
  // 100 prints spaced every 30 min from 90 h ago to 40.5 h ago (inside 7.5 d 15m depth, older than 240 15m bars = 60 h).
  for (let i = 0; i < 100; i += 1) {
    const t = nowMin - (90 * 60 - i * 30) * MINUTE;
    const price = 59500 + ((i * 19) % 420);
    entries.push({ tradedAt: new Date(t).toISOString(), price: String(price), amount: '0.02', takerSide: i % 2 === 0 ? 'buy' : 'sell' });
  }
  // 320 prints spaced every 1 min from 325 min ago to 6 min ago (older than 240 1m bars, inside 720 1m depth), with two
  // prints in several buckets so open/high/low/close vary and Heikin Ashi differs from plain candles.
  for (let i = 0; i < 320; i += 1) {
    const t = nowMin - (325 - i) * MINUTE;
    const base = 59800 + ((i * 23) % 350);
    entries.push({ tradedAt: new Date(t + 5_000).toISOString(), price: String(base), amount: '0.01', takerSide: 'buy' });
    if (i % 3 === 0) {
      entries.push({ tradedAt: new Date(t + 25_000).toISOString(), price: String(base + 37), amount: '0.01', takerSide: 'sell' });
    }
  }
  const seeded = await testVenue('/test/seed-prints', { symbol: SYMBOL, entries });
  expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
  // One live signed TEST trade on BTC-PERP so the current 1m/15m bucket has a live print.
  await executeLiveVenueTrade(SYMBOL, '60005', '0.001', 'init');

  // The spot desk's market: TEST prints on the five closed minutes before now and one live signed trade.
  const spotEntries = [];
  for (let i = 1; i <= 5; i += 1) {
    const price = String(59990 + i * 2);
    spotEntries.push({ tradedAt: new Date(nowMin - i * MINUTE + 10_000).toISOString(), price, amount: '0.01', takerSide: 'buy' });
  }
  const spotSeeded = await testVenue('/test/seed-prints', { symbol: SPOT, entries: spotEntries });
  expect(spotSeeded.status, JSON.stringify(spotSeeded.body)).toBe(200);
  await executeLiveVenueTrade(SPOT, '60005', '0.001', 'spot');

  // A second TEST venue spot market with a 4-decimal tick size (0.0001) and one real signed trade for #7.
  const small = await ownSpotMarket(J, 'JCD', 'A', { tickSize: '0.0001', lotSize: '1' });
  await executeLiveVenueTrade(small.symbol, '1.2345', '10', 'small');

  // One verified TEST account for #1's spot-desk verification.
  const page = await browser.newPage();
  try {
    const account = await signUp(page, 'jcd1');
    await verify(page, account);
    run.reset({ seeded: true, account, smallMarket: small.symbol });
  } finally {
    await page.close();
  }
});

test(`${J} #1 opens /charts/BTC-PERP on the launch model and sees the last bars at the saved interval with a header naming both`, async ({
  page,
  stepPicture,
}) => {
  await spyOnCharts(page);
  // Signed out on /charts/BTC-PERP: draws the TEST venue's own bars (never our engine's).
  await openChart(page);
  await expect(title(page)).toHaveText(`${SYMBOL} · 15m`);
  await expect(pressedInterval(page)).toHaveText('15m');
  await expect(page.getByTestId('chart-test').first()).toBeVisible();
  await expect
    .poll(
      async () => {
        const [want, got] = [await expectedWindow('15m'), await drawn(page)];
        return [got.heldFirst === want.first, got.heldLast === want.last, got.held === want.bars, got.bars === got.held];
      },
      { timeout: 30_000 },
    )
    .toEqual([true, true, true, true]);
  await expect(canvas(page).locator('canvas').first()).toBeVisible();

  // The saved interval: picking 1h persists across reloads, header and bars both.
  await page.getByRole('group', { name: 'Chart intervals', exact: true }).first().getByRole('button', { name: '1h', exact: true }).click();
  await expect(title(page)).toHaveText(`${SYMBOL} · 1h`);
  await page.goto(CHART);
  await expect(title(page)).toHaveText(`${SYMBOL} · 1h`);
  await expect(pressedInterval(page)).toHaveText('1h');
  await expect.poll(async () => (await drawn(page)).heldLast, { timeout: 30_000 }).toBe((await expectedWindow('1h')).last);
  await stepPicture();

  // One workspace (issue 13043): the same checks on the desk's Chart focus layout, the place `/charts/:symbol` is to
  // forward to (`chartFocusHref`, places.ts) once the room's other journeys have moved; until then the room above keeps
  // its own checks. Here with no `&interval=`, so the chart opens at the interval this device saved; what is drawn is
  // read back from the drawing library's own chart (chart-drawn.mjs), checked against the TEST venue's own candles.
  const { account } = run.read();
  await signIn(page, account);
  const focus = async (path, symbol) => {
    await page.goto(path);
    await expect(page.getByTestId('perps-layouts').getByRole('button', { name: 'Chart focus', exact: true })).toHaveAttribute(
      'aria-current',
      'true',
    );
    const desk = page.getByTestId('perps-chart').first();
    await expect(desk.getByTestId('venue-market')).toHaveAttribute('data-market', symbol);
    await expect
      .poll(async () => Number(await desk.getByTestId('pc-host').getAttribute('data-bars')), { timeout: 30_000 })
      .toBeGreaterThan(0);
    return desk;
  };
  /** The chart panel's header names the market and the interval it draws, both visible there. */
  const namesBoth = async (desk, symbol, interval) => {
    const header = desk.locator('header').first();
    await expect(header.getByRole('combobox').first()).toBeVisible();
    await expect(header.getByRole('combobox').first()).toHaveValue(symbol);
    await expect(header.getByTestId('perps-chart-head-interval')).toBeVisible();
    await expect(header.getByTestId('perps-chart-head-interval')).toHaveText(interval);
    await expect.poll(async () => ((await desk.getByTestId('perps-chart-interval').textContent()) ?? '').trim()).toBe(interval);
  };
  /** The library draws exactly the venue's last bars at `interval`: the last 240 buckets up to its current one. */
  const drawsLastBars = async (host, interval, symbol = SYMBOL) => {
    let want = null;
    let plotted = [];
    await expect
      .poll(
        async () => {
          want = await expectedWindow(interval, symbol);
          const series = mainSeries(await drawnChart(host));
          plotted = series?.bars ?? [];
          return [
            series?.type === 'Candlestick',
            plotted.length === want.bars,
            plotted[0]?.time * 1000 === want.first,
            plotted[plotted.length - 1]?.time * 1000 === want.last,
            Number(await host.getAttribute('data-bars')) === want.bars,
          ];
        },
        { timeout: 30_000, message: `the library draws the venue's last ${interval} bars of ${symbol}` },
      )
      .toEqual([true, true, true, true, true]);
    const rows = (await venueCandles(symbol, interval, 240)).value;
    const byTime = new Map(rows.map((row) => [Math.floor(Date.parse(row.openAt) / 1000), row]));
    const shared = plotted.slice(0, -1).filter((b) => byTime.has(b.time));
    expect(shared.length, `TEST venue serves ${symbol} ${interval} candles among the bars drawn`).toBeGreaterThan(0);
    for (const b of shared) {
      const row = byTime.get(b.time);
      expect([b.open, b.high, b.low, b.close], `${symbol} ${interval} candle at ${b.time}`).toEqual([
        Number(row.openPrice),
        Number(row.highPrice),
        Number(row.lowPrice),
        Number(row.closePrice),
      ]);
    }
    return want;
  };
  const pick = async (desk, interval) => {
    await desk.getByTestId('perps-chart-interval').click();
    await page.getByTestId(`perps-chart-interval-${interval}`).click();
    await expect.poll(async () => ((await desk.getByTestId('perps-chart-interval').textContent()) ?? '').trim()).toBe(interval);
  };
  const FOCUS = '/trade/futures?symbol=BTC-PERP&open=chart';

  // The saved interval is what this device last picked: 15m picked, then the address opened again with no interval.
  let focused = await focus(FOCUS, SYMBOL);
  await pick(focused, '15m');
  focused = await focus(FOCUS, SYMBOL);
  await namesBoth(focused, SYMBOL, '15m');
  await expect(focused.getByTestId('venue-test').first()).toBeVisible();
  // The seeded history is 90 hours deep, so 15m draws the full last 240 bars.
  expect((await drawsLastBars(focused.getByTestId('pc-host'), '15m')).bars).toBe(240);
  await expect(focused.getByTestId('pc-host').locator('canvas').first()).toBeVisible();

  // A new pick is the saved one next time: 1h, header and bars both, after the address is opened again.
  await pick(focused, '1h');
  focused = await focus(FOCUS, SYMBOL);
  await namesBoth(focused, SYMBOL, '1h');
  await drawsLastBars(focused.getByTestId('pc-host'), '1h');

  // The spot desk shows the same chart body, for the venue's BTC spot market: real canvas, 1m library bars matching the
  // TEST venue's own BTC-USDC 1m candle window and OHLC, and newest close matching its newest 1m close.
  await page.goto(DESK);
  const venueChart = page.getByTestId('venue-chart').first();
  const desk = venueChart.getByRole('img', { name: `Price chart of ${SPOT}`, exact: true }).first();
  await expect(desk).toBeVisible({ timeout: 30_000 });
  await expect(venueChart.locator('canvas').first()).toBeVisible();
  const deskIntervals = venueChart.getByRole('group', { name: 'Chart intervals', exact: true });
  await deskIntervals.getByRole('button', { name: '1m', exact: true }).click();
  await expect(deskIntervals.getByRole('button', { name: '1m', exact: true })).toHaveAttribute('aria-pressed', 'true');
  let deskBars = [];
  await expect
    .poll(
      async () => {
        const [want, latest, series] = [
          await expectedWindow('1m', SPOT),
          await lastVenueCandle('1m', SPOT),
          await deskLibraryPoints(venueChart.getByTestId('pc-host').first()),
        ];
        deskBars = series?.points ?? [];
        const legendClose = shownUnits(await desk.getByTestId('pc-legend').locator('b').nth(3).textContent());
        return [
          series?.type === 'Candlestick',
          deskBars.length === want.bars,
          deskBars[0]?.time * 1000 === want.first,
          deskBars[deskBars.length - 1]?.time * 1000 === want.last,
          legendClose !== null && legendClose === toUnits(latest.closePrice),
        ];
      },
      { timeout: 30_000 },
    )
    .toEqual([true, true, true, true, true]);
  const venue1m = (await venueCandles(SPOT, '1m', 240)).value;
  const byTime = new Map(venue1m.map((row) => [Math.floor(Date.parse(row.openAt) / 1000), row]));
  const shared = deskBars.slice(0, -1).filter((b) => byTime.has(b.time));
  expect(shared.length, 'TEST venue serves 1m candles among the bars the spot desk chart draws').toBeGreaterThan(0);
  for (const b of shared) {
    const row = byTime.get(b.time);
    expect([b.open, b.high, b.low, b.close], `desk 1m candle at ${b.time}`).toEqual([
      Number(row.openPrice),
      Number(row.highPrice),
      Number(row.lowPrice),
      Number(row.closePrice),
    ]);
  }
});

test(`${J} #2 picks 1h on the launch model, then another interval from More, and the pressed one is marked`, async ({
  page,
  stepPicture,
}) => {
  // One workspace (issue 13043): a market's chart is the desk's Chart focus layout, the address `/charts/:symbol` is to
  // forward to (`chartFocusHref`, places.ts). On the desk the interval chips are the person's favourite intervals and
  // every other interval is in the interval menu, the room's More. The desk reads the venue door only for a signed-in
  // person, so this file's account signs in, and stars 1h so it is a chip (the menu's star, kept with the account).
  await signIn(page, run.read().account);
  await page.goto('/trade/futures?symbol=BTC-PERP&open=chart');
  await expect(page.getByTestId('perps-layouts').getByRole('button', { name: 'Chart focus', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  const desk = page.getByTestId('perps-chart').first();
  await expect(desk.getByTestId('venue-market')).toHaveAttribute('data-market', SYMBOL);
  const host = desk.getByTestId('pc-host');
  await expect.poll(async () => Number(await host.getAttribute('data-bars')), { timeout: 30_000 }).toBeGreaterThan(0);
  const chip = desk.getByTestId('perps-chart-favourite-1h');
  if ((await chip.count()) === 0) {
    await desk.getByTestId('perps-chart-favourites-edit').click();
    await page.getByTestId('perps-chart-favourite-edit-1h').click();
    await expect(page.getByTestId('perps-chart-favourite-edit-1h')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
  }
  const shownInterval = async () => ((await desk.getByTestId('perps-chart-interval').textContent()) ?? '').trim();
  /** The chart redrew at `interval`: its newest bar is the venue's current bucket, and that bar stays at the right edge. */
  const keepsDeskRightEdge = async (interval) => {
    await expect
      .poll(async () => Number(await host.getAttribute('data-last')), { timeout: 30_000 })
      .toBe((await expectedWindow(interval)).last);
    await expect
      .poll(async () => Number(await host.getAttribute('data-first')) % STEP_MS[interval], { message: `bars open on ${interval} buckets` })
      .toBe(0);
    // What the drawing library itself holds is the bars the chart holds at this interval, newest last: never the previous
    // interval's drawing left in place.
    let bars = 0;
    await expect
      .poll(
        async () => {
          const series = await deskLibraryPoints(host);
          const points = series?.points ?? [];
          const held = {
            bars: Number(await host.getAttribute('data-bars')),
            first: Number(await host.getAttribute('data-first')),
            last: Number(await host.getAttribute('data-last')),
          };
          bars = held.bars;
          return [
            series?.type === 'Candlestick',
            points.length === held.bars,
            points[0]?.time * 1000 === held.first,
            points[points.length - 1]?.time * 1000 === held.last,
            points.length > 1 && (points[1].time - points[0].time) * 1000 === STEP_MS[interval],
          ];
        },
        { timeout: 30_000, message: `the library draws the ${interval} bars the chart holds` },
      )
      .toEqual([true, true, true, true, true]);
    const v = await settledViewOf(host);
    expect(v.to).toBeGreaterThanOrEqual(bars - 1);
    expect(v.from).toBeLessThan(bars - 1);
  };

  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(shownInterval).toBe('1h');
  await keepsDeskRightEdge('1h');

  await desk.getByTestId('perps-chart-interval').click();
  await page.getByTestId('perps-chart-interval-30m').click();
  await expect.poll(shownInterval).toBe('30m');
  await keepsDeskRightEdge('30m');
  // The pressed one is marked: 30m is the menu's chosen interval and the trigger names it; no chip is pressed.
  await expect(desk.getByRole('group', { name: 'Favourite intervals', exact: true }).locator('button[aria-pressed="true"]')).toHaveCount(0);
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await desk.getByTestId('perps-chart-interval').click();
  await expect(page.getByTestId('perps-chart-interval-30m')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('perps-chart-interval-1h')).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  await stepPicture();
});

test(`${J} #3 switches between candles, bars, line, area, columns and Heikin Ashi on the launch model, and the choice is kept`, async ({
  page,
  stepPicture,
}) => {
  // One workspace (issue 13043): a market's chart is the desk's Chart focus layout (`chartFocusHref`, places.ts). On the
  // desk the chart type is the chart settings' Display page's Chart type, kept with the account's desk settings, so it
  // is kept on this device across a reload. The desk reads the venue door only for a signed-in person, so this file's
  // account signs in. What is drawn is read back from the drawing library's own chart (chart-drawn.mjs).
  await spyOnCharts(page);
  await signIn(page, run.read().account);
  await page.goto('/trade/futures?symbol=BTC-PERP&open=chart&interval=15m');
  await expect(page.getByTestId('perps-layouts').getByRole('button', { name: 'Chart focus', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  const desk = page.getByTestId('perps-chart').first();
  await expect(desk.getByTestId('venue-market')).toHaveAttribute('data-market', SYMBOL);
  const host = desk.getByTestId('pc-host');
  await expect.poll(async () => Number(await host.getAttribute('data-bars')), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect.poll(async () => Number(await host.getAttribute('data-first')) % STEP_MS['15m']).toBe(0);
  /** The chart's main series as the library holds it: pane 0's one series that is not the volume columns. */
  const main = async () => {
    const drawnNow = await drawnChart(host);
    const found = drawnNow.series.filter((s) => s.pane === 0 && s.options?.priceFormat?.type !== 'volume');
    expect(found.length, 'one main series on the price pane').toBe(1);
    return found[0];
  };
  const held = async () => ({
    bars: Number(await host.getAttribute('data-bars')),
    first: Number(await host.getAttribute('data-first')),
  });
  const pick = async (id) => {
    const key = page.getByTestId('perps-settings-key');
    if (!(await key.isVisible())) await page.getByTestId('perps-bar-more').click();
    await key.click();
    await page.getByTestId('perps-menu-settings').click();
    await page.getByTestId('perps-settings-tab-chart-display').click();
    const choice = page.getByTestId(`perps-settings-chart-mode-${id}`);
    await choice.click();
    await expect(choice).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('perps-settings')).toHaveCount(0);
  };

  // The plain bars match the TEST venue's own 15m candles, open, high, low and close.
  await pick('candles');
  let bars = [];
  await expect
    .poll(
      async () => {
        const [series, h] = [await main(), await held()];
        bars = series.bars;
        return [series.type, bars.length === h.bars, bars[0]?.time * 1000 === h.first];
      },
      { timeout: 30_000 },
    )
    .toEqual(['Candlestick', true, true]);
  const venueRows = (await venueCandles(SYMBOL, '15m', 240)).value;
  const byTime = new Map(venueRows.map((row) => [Math.floor(Date.parse(row.openAt) / 1000), row]));
  const shared = bars.slice(0, -1).filter((b) => byTime.has(b.time));
  expect(shared.length, 'TEST venue serves candles among the bars the chart draws').toBeGreaterThan(0);
  for (const b of shared) {
    const row = byTime.get(b.time);
    expect([b.open, b.high, b.low, b.close], `the venue candle at ${b.time}`).toEqual([
      Number(row.openPrice),
      Number(row.highPrice),
      Number(row.lowPrice),
      Number(row.closePrice),
    ]);
  }
  expect(
    heikinAshiOf(bars)
      .slice(0, -1)
      .some((ha, i) => !near(ha.close, bars[i].close) || !near(ha.open, bars[i].open)),
  ).toBe(true);

  /** The same bars re-drawn with the glyph of `id`: the library's series of `kind`, point by point over the plain bars. */
  const drawsWith = async (id, kind) =>
    expect
      .poll(
        async () => {
          const [series, h] = [await main(), await held()];
          return [series.type, series.bars.length === h.bars, series.bars[0]?.time * 1000 === h.first, drawsAs(id, series.bars, bars)];
        },
        { timeout: 30_000, message: `drawn as ${id}` },
      )
      .toEqual([kind, true, true, 'ok']);

  for (const [id, kind] of [
    ['bars', 'Bar'],
    ['line', 'Line'],
    ['area', 'Area'],
    ['columns', 'Histogram'],
    ['heikin-ashi', 'Candlestick'],
    ['candles', 'Candlestick'],
  ]) {
    await pick(id);
    await drawsWith(id, kind);
  }

  // The choice is kept on this device across a reload.
  await pick('heikin-ashi');
  await drawsWith('heikin-ashi', 'Candlestick');
  await page.reload();
  await expect.poll(async () => Number(await host.getAttribute('data-bars')), { timeout: 30_000 }).toBeGreaterThan(0);
  await drawsWith('heikin-ashi', 'Candlestick');
  const key = page.getByTestId('perps-settings-key');
  if (!(await key.isVisible())) await page.getByTestId('perps-bar-more').click();
  await key.click();
  await page.getByTestId('perps-menu-settings').click();
  await page.getByTestId('perps-settings-tab-chart-display').click();
  await expect(page.getByTestId('perps-settings-chart-mode-heikin-ashi')).toBeChecked();
  await page.keyboard.press('Escape');
  await stepPicture();
  // TEST clean-up (not a step): the account's chart goes back to candles for this file's other steps.
  await pick('candles');
});

test(`${J} #4 scrolls back to the oldest bar on the launch model, more history loads with a stated depth, and keys zoom and pan`, async ({
  page,
  stepPicture,
}) => {
  // One workspace (issue 13043): a market's chart is the desk's Chart focus layout (`chartFocusHref`, places.ts). The desk
  // chart opens on the venue's newest 240 bars and, once the person moves it back to its oldest bar, reads the page before
  // from the venue (older-candles.ts); at its oldest bar it states its depth: how many bars it holds and from when. Its
  // plot takes focus and moves by keys as the Charts room's did (chart-keys.ts). The desk reads the venue door only for a
  // signed-in person, so this file's account signs in.
  test.setTimeout(240_000);
  await signIn(page, run.read().account);
  await page.goto('/trade/futures?symbol=BTC-PERP&open=chart&interval=1m');
  await expect(page.getByTestId('perps-layouts').getByRole('button', { name: 'Chart focus', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  const desk = page.getByTestId('perps-chart').first();
  await expect(desk.getByTestId('venue-market')).toHaveAttribute('data-market', SYMBOL);
  const plot = desk.getByRole('application', { name: `Price chart of ${SYMBOL}`, exact: true });
  const host = desk.getByTestId('pc-host');
  await expect(plot).toHaveAttribute('data-testid', 'pc-host');
  const step = STEP_MS['1m'];
  await expect.poll(async () => Number(await host.getAttribute('data-bars')), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect.poll(async () => Number(await host.getAttribute('data-first')) % step).toBe(0);
  const before = Number(await host.getAttribute('data-bars'));
  const firstBefore = Number(await host.getAttribute('data-first'));
  // The venue holds 1m candles older than the window the desk opened on (this file's TEST prints from 325 minutes back).
  const older = (await venueCandles(SYMBOL, '1m', 720, firstBefore - 120 * step)).value.filter(
    (row) => Date.parse(row.openAt) < firstBefore,
  );
  expect(older.length, 'TEST venue serves 1m candles older than the desk chart opened on').toBeGreaterThan(0);

  // Keys: + twice zooms in at the right edge, ← pans ten bars back, and the mouse wheel zooms too.
  await plot.focus();
  const v0 = await settledViewOf(host);
  await page.keyboard.press('+');
  await page.keyboard.press('+');
  await expect
    .poll(async () => {
      const v = await viewOf(host);
      return v.to - v.from;
    })
    .toBeLessThan(v0.to - v0.from);
  const v1 = await settledViewOf(host);
  expect(Math.abs(v1.to - v0.to)).toBeLessThan(1);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await viewOf(host)).to).toBeCloseTo(v1.to - 10, 0);
  const panned = await settledViewOf(host);
  expect(panned.from).toBeCloseTo(v1.from - 10, 0);
  const plotBox = await host.boundingBox();
  await page.mouse.move(plotBox.x + plotBox.width / 2, plotBox.y + plotBox.height / 2);
  await page.mouse.wheel(0, -400);
  await expect
    .poll(async () => {
      const v = await viewOf(host);
      return v.to - v.from;
    })
    .toBeLessThan(panned.to - panned.from - 1);
  await settledViewOf(host);

  // Back to the oldest bar by keys: zoom out and pan left until the chart stands at its oldest bar and has read older ones.
  const note = desk.getByTestId('perps-chart-older');
  await plot.focus();
  /** At the oldest bar, with older bars read and the read settled: the depth is stated. */
  const atOldest = async () =>
    (await note.isVisible()) &&
    Number(await host.getAttribute('data-bars')) > before &&
    ['idle', 'ended'].includes(await note.getAttribute('data-state'));
  // Each round zooms out three steps and pans thirty bars back, then lets the chart settle before reading it again.
  for (let round = 0; round < 120 && !(await atOldest()); round += 1) {
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('-');
    for (let i = 0; i < 30; i += 1) await page.keyboard.press('ArrowLeft');
    await settledViewOf(host);
  }
  expect(await atOldest(), 'panned back to the oldest bar, the desk read older candles and states its depth').toBe(true);
  // More history loaded: the chart holds more bars, from further back, one per minute, starting on a candle the venue served.
  const after = Number(await host.getAttribute('data-bars'));
  const first = Number(await host.getAttribute('data-first'));
  const last = Number(await host.getAttribute('data-last'));
  expect(after).toBeGreaterThan(before);
  expect(first).toBeLessThan(firstBefore);
  expect(after).toBe((last - first) / step + 1);
  const fromFirst = (await venueCandles(SYMBOL, '1m', 720, first)).value;
  expect(fromFirst.length, 'every TEST candle from the oldest bar on is in one read').toBeLessThan(720);
  expect(Math.floor(Date.parse(fromFirst[0]?.openAt ?? '') / step) * step, 'the oldest bar drawn is a candle the TEST venue served').toBe(
    first,
  );
  // The stated depth is what the chart holds: its count and its first bar.
  await expect(note).toHaveAttribute('data-bars', String(after));
  await expect(note).toHaveAttribute('data-from', String(first));
  await expect(note).toContainText(`${after.toLocaleString('en-GB')} bars loaded, from `);
  await expect(note).toContainText(/Drag back for more\.|The venue has no older candles\./);

  // The mouse pans too: zoomed in at the newest bars (Home, then +), a drag right moves the view back by the same width.
  const box = await host.boundingBox();
  await plot.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('+');
  await page.keyboard.press('+');
  const v2 = await settledViewOf(host);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 200, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await viewOf(host)).from).toBeLessThan(v2.from - 1);
  const v3 = await settledViewOf(host);
  expect(v3.to - v3.from).toBeCloseTo(v2.to - v2.from, 0);
  await stepPicture();
});

test(`${J} #5 jumps to a date on the launch model and sees it, or is told there is no data that far back`, async ({
  page,
  stepPicture,
}) => {
  // One workspace (issue 13043): a market's chart is the desk's Chart focus layout (`chartFocusHref`, places.ts), and
  // Go to date is the desk chart's menu item (DeskGoToDate.tsx). The desk reads older candles back from the venue page
  // by page until it holds the date or the venue answers none: it keeps no 720-bar cap of its own, as the room did, so a
  // date before the venue's first candle is told there is no data that far back and names that candle. The desk reads
  // the venue door only for a signed-in person, so this file's account signs in.
  await spyOnCharts(page);
  await signIn(page, run.read().account);
  await page.goto('/trade/futures?symbol=BTC-PERP&open=chart&interval=15m');
  await expect(page.getByTestId('perps-layouts').getByRole('button', { name: 'Chart focus', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  const desk = page.getByTestId('perps-chart').first();
  await expect(desk.getByTestId('venue-market')).toHaveAttribute('data-market', SYMBOL);
  const host = desk.getByTestId('pc-host');
  const step = STEP_MS['15m'];
  await expect.poll(async () => Number(await host.getAttribute('data-bars')), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect.poll(async () => Number(await host.getAttribute('data-first')) % step).toBe(0);

  const form = desk.getByRole('form', { name: 'Go to date', exact: true });
  const open = async () => {
    if (await form.isVisible()) return;
    await desk.getByRole('button', { name: 'Panel menu', exact: true }).click();
    await page.getByTestId('perps-chart-go-to-date').click();
    await expect(form).toBeVisible();
  };
  // The date as the person's own clock writes it in the field.
  const local = (ms) =>
    page.evaluate((at) => {
      const d = new Date(at);
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
    }, ms);
  const go = async (ms) => {
    await open();
    await form.getByRole('textbox', { name: 'Go to date', exact: true }).fill(await local(ms));
    await form.getByRole('button', { name: 'Go', exact: true }).click();
  };
  const note = desk.getByTestId('perps-chart-date-note');

  // The TEST venue's first 15m candle, read straight from its own record: its history starts inside the last 7.5 days.
  const since = (Math.floor(Date.now() / step) - 719) * step;
  await closedMinute(page, since);
  const deep = (await venueCandles(SYMBOL, '15m', 720, since)).value;
  const earliest = Math.min(...deep.map((row) => Math.floor(Date.parse(row.openAt) / step) * step));
  expect(earliest - 2 * 3_600_000, 'TEST venue history starts inside the 7.5-day 15m window').toBeGreaterThan(since);

  // Two years back: the chart reads back to the venue's first candle and says there is no data that far back, naming it.
  await go(Date.now() - 730 * 86_400_000);
  await expect(note).toContainText('There’s no data that far back', { timeout: 30_000 });
  await expect(note).toContainText(String(new Date(earliest).getFullYear()));
  await expect.poll(async () => Number(await host.getAttribute('data-first')), { timeout: 30_000 }).toBe(earliest);
  // Two hours before the venue's first trade: no data that far back either, and nothing older is drawn. Closing Go to date
  // first clears the last answer, so the note read is this date's own.
  await form.getByRole('button', { name: 'Close go to date', exact: true }).click();
  await expect(note).toHaveCount(0);
  await go(earliest - 2 * 3_600_000);
  await expect(note).toContainText('There’s no data that far back');
  await expect(host).toHaveAttribute('data-first', String(earliest));

  // A time that has bars, in the middle of what is held: zoomed in, the chart centres the candle open then and clears the note.
  const box = await host.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 4; i += 1) await page.mouse.wheel(0, -400);
  const held = { first: Number(await host.getAttribute('data-first')), last: Number(await host.getAttribute('data-last')) };
  const bars = (held.last - held.first) / step + 1;
  expect(bars, 'the venue holds more than 40 15m bars for BTC-PERP').toBeGreaterThan(40);
  await expect
    .poll(async () => {
      const range = (await drawnChart(host)).range;
      return range !== null && range.to - range.from < bars / 2;
    })
    .toBe(true);
  const target = held.first + Math.floor(bars / 2) * step;
  await go(target + 7 * 60_000);
  await expect(desk.getByTestId('perps-chart-date')).toHaveAttribute('data-centred', String(target));
  await expect(note).toHaveCount(0);
  await expect
    .poll(async () => {
      const drawn = await drawnChart(host);
      const index = mainSeries(drawn).bars.findIndex((bar) => bar.time * 1000 === target);
      const middle = (drawn.range.from + drawn.range.to) / 2;
      return index >= 0 && Math.abs(middle - index) <= 1 && drawn.range.to < mainSeries(drawn).bars.length - 1;
    })
    .toBe(true);
  await stepPicture();
});

test(`${J} #6 changes the colour scheme and the price source on the launch model; a source the market does not serve is refused`, async ({
  page,
  stepPicture,
}) => {
  // One workspace (issue 13043): a market's chart is the desk's Chart focus layout (`chartFocusHref`, places.ts). On the
  // desk the colour scheme is the chart settings' Display page's Chart colours, an up and a down colour for each candle
  // part, kept with the account's desk settings: the room's "Red up, green down" is each part's up and down swapped. The
  // price source is the desk chart's panel menu (Price from last trade, best bid or mark price, desk-price-source.ts).
  // The desk reads the venue door only for a signed-in person, so this file's account signs in. What is drawn is read
  // back from the drawing library's own chart (chart-drawn.mjs).
  await spyOnCharts(page);
  await signIn(page, run.read().account);
  const focus = async (path, symbol) => {
    await page.goto(path);
    await expect(page.getByTestId('perps-layouts').getByRole('button', { name: 'Chart focus', exact: true })).toHaveAttribute(
      'aria-current',
      'true',
    );
    const desk = page.getByTestId('perps-chart').first();
    await expect(desk.getByTestId('venue-market')).toHaveAttribute('data-market', symbol);
    await expect
      .poll(async () => Number(await desk.getByTestId('pc-host').getAttribute('data-bars')), { timeout: 30_000 })
      .toBeGreaterThan(0);
    return desk;
  };
  let desk = await focus('/trade/futures?symbol=BTC-PERP&open=chart&interval=15m', SYMBOL);
  const host = () => desk.getByTestId('pc-host');
  const PARTS = [
    ['body', 'upColor', 'downColor'],
    ['border', 'borderUpColor', 'borderDownColor'],
    ['wick', 'wickUpColor', 'wickDownColor'],
  ];
  /** Each candle part's up and down colour as the library draws the main series now. */
  const drawnColours = async () => {
    const series = mainSeries(await drawnChart(host()));
    return PARTS.map(([, up, down]) => [series?.options?.[up] ?? null, series?.options?.[down] ?? null]);
  };
  const openSettings = async () => {
    const key = page.getByTestId('perps-settings-key');
    if (!(await key.isVisible())) await page.getByTestId('perps-bar-more').click();
    await key.click();
    await page.getByTestId('perps-menu-settings').click();
    await page.getByTestId('perps-settings-tab-chart-display').click();
    await expect(page.getByTestId('perps-settings-chart-colours')).toBeVisible();
  };
  const closeSettings = async () => {
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('perps-settings')).toHaveCount(0);
  };
  const swatch = (part, side) => page.getByTestId(`perps-settings-colour-${part}-${side}`);
  const paint = async (part, side, colour) => {
    await swatch(part, side).click();
    await page.getByTestId('perps-settings-colour-grid').getByTestId(`perps-settings-colour-${colour}`).click();
    await expect(swatch(part, side)).toHaveAttribute('data-colour', colour);
  };
  /** Swap every candle part's up and down colour, through a third colour since a part's up and down may never match. */
  const swapScheme = async () => {
    await openSettings();
    for (const [part] of PARTS) {
      const up = await swatch(part, 'up').getAttribute('data-colour');
      const down = await swatch(part, 'down').getAttribute('data-colour');
      const spare = ['amber', 'cyan', 'pink'].find((c) => c !== up && c !== down);
      await paint(part, 'up', spare);
      await paint(part, 'down', up);
      await paint(part, 'up', down);
    }
    await closeSettings();
  };

  // The theme: the chart's ground is the app's own ground token.
  const ground = await host().evaluate((el) => {
    const css = getComputedStyle(el);
    return css.getPropertyValue('--lt-ground').trim() || css.getPropertyValue('--lit-page').trim();
  });
  expect(ground).not.toBe('');
  await expect.poll(async () => (await drawnChart(host())).options.layout.background.color).toBe(ground);
  await expect.poll(async () => (await drawnColours()).every(([up, down]) => up !== null && down !== null)).toBe(true);
  const standard = await drawnColours();
  expect(standard[0][0], 'the body is drawn up and down in two colours').not.toBe(standard[0][1]);
  const inverted = standard.map(([up, down]) => [down, up]);

  // The scheme inverted: every part's up is drawn in what was its down colour, and the other way round, and kept.
  await swapScheme();
  await expect.poll(drawnColours).toEqual(inverted);
  await page.reload();
  await expect.poll(async () => Number(await host().getAttribute('data-bars')), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect.poll(drawnColours, { timeout: 30_000 }).toEqual(inverted);

  // BTC-PERP is a perpetual: the venue publishes its mark (served) and no bid series (not served).
  const market = await venueMarketOf(SYMBOL);
  expect(market.kind).toBe('perpetual');
  expect(market.mark.known).toBe(true);
  const note = () => desk.getByTestId('perps-chart-source-note');
  // A pick or Escape closes the panel menu, which leaves the page only once it has faded out: each one waits for that,
  // so the next press opens a fresh menu, never the closing one's item (in CI it pressed the closing menu's Mark).
  const item = (source) => page.getByTestId(`perps-chart-source-${source}`);
  const closed = () => expect(item('last')).toHaveCount(0);
  const pickSource = async (source) => {
    await desk.getByRole('button', { name: 'Panel menu', exact: true }).click();
    await item(source).click();
    await closed();
  };
  const sourceChecked = async (source) => {
    await desk.getByRole('button', { name: 'Panel menu', exact: true }).click();
    await expect(item(source)).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await closed();
  };
  await pickSource('bid');
  await expect(note()).toContainText('Best bid is unavailable here');
  await expect(note()).toContainText('last trade prices');
  await sourceChecked('last');
  await expect
    .poll(
      async () => {
        const latest = await lastVenueCandle('15m');
        const newest = mainSeries(await drawnChart(host()))?.last;
        return newest !== null && newest !== undefined && newest.close === Number(latest.closePrice);
      },
      { timeout: 30_000 },
    )
    .toBe(true);

  // The mark is served: picking it draws the venue's own published marks, the newest last, and refuses nothing.
  await pickSource('mark');
  await sourceChecked('mark');
  await expect(note()).toHaveCount(0);
  const marks = async () => {
    const { status, body: got } = await testVenue('/price-history', { symbol: SYMBOL, kind: 'mark', since: new Date(0).toISOString() });
    expect(status, JSON.stringify(got)).toBe(200);
    expect(got.value.known).toBe(true);
    return got.value.value;
  };
  await expect
    .poll(
      async () => {
        const published = await marks();
        const prices = new Set(published.map((sample) => Number(sample.price)));
        const newest = published[published.length - 1];
        const bars = mainSeries(await drawnChart(host()))?.bars ?? [];
        return [
          published.length > 0,
          bars.length > 0,
          bars.every((p) => [p.open, p.high, p.low, p.close].every((v) => prices.has(v))),
          newest !== undefined && bars.at(-1)?.close === Number(newest.price),
        ];
      },
      { timeout: 30_000 },
    )
    .toEqual([true, true, true, true]);

  // A cash spot market has no mark: the venue refuses its mark history, and the chart refuses Mark with its reason.
  const { smallMarket } = run.read();
  const spotMarks = await testVenue('/price-history', { symbol: smallMarket, kind: 'mark', since: new Date(0).toISOString() });
  expect(spotMarks.status, JSON.stringify(spotMarks.body)).not.toBe(200);
  expect((await venueMarketOf(smallMarket)).kind).toBe('spot');
  desk = await focus(`/trade/spot/${smallMarket}?open=chart`, smallMarket);
  await pickSource('mark');
  await expect(note()).toContainText('Mark price is unavailable here');
  await expect(note()).toContainText('last trade prices');
  await sourceChecked('last');
  await stepPicture();
  // TEST clean-up (not a step): the account's chart colours go back to how they were for this file's other steps.
  await swapScheme();
});

test(`${J} #7 reads the numbers the chart plots on the launch model: the venue's bars in seconds, the axis format from the tick size`, async ({
  page,
  stepPicture,
}) => {
  // One workspace (issue 13043): a market's chart is the desk's Chart focus layout, the address `/charts/:symbol` is to
  // forward to (`chartFocusHref`, places.ts), at `&interval=`. The desk reads the venue door only for a signed-in person,
  // so this file's account signs in. What is plotted, and the axis's price format, are read back from the drawing
  // library's own chart (chart-drawn.mjs), never from the app's props.
  await spyOnCharts(page);
  // Place a fresh live signed trade on BTC-PERP at a distinct price so the newest 1m bar updates from the venue.
  await executeLiveVenueTrade(SYMBOL, '60003', '0.002', 'step7');
  await signIn(page, run.read().account);
  const focus = async (path, symbol) => {
    await page.goto(path);
    await expect(page.getByTestId('perps-layouts').getByRole('button', { name: 'Chart focus', exact: true })).toHaveAttribute(
      'aria-current',
      'true',
    );
    const desk = page.getByTestId('perps-chart').first();
    await expect(desk.getByTestId('venue-market')).toHaveAttribute('data-market', symbol);
    await expect
      .poll(async () => Number(await desk.getByTestId('pc-host').getAttribute('data-bars')), { timeout: 30_000 })
      .toBeGreaterThan(0);
    return desk;
  };
  /** The main series' own price format as the library holds it: what 0 is written as, and its smallest move. */
  const drawnFormat = (host) =>
    host.evaluate((element) => {
      const entry = window.__drawnCharts.findLast((one) => one.element === element);
      const main = entry?.chart
        .panes()[0]
        ?.getSeries()
        .find((one) => ['Candlestick', 'Bar', 'Line', 'Area'].includes(one.seriesType()));
      if (!main) return null;
      const format = main.options().priceFormat;
      return { zero: typeof format?.formatter === 'function' ? format.formatter(0) : null, minMove: format?.minMove ?? null };
    });

  let desk = await focus('/trade/futures?symbol=BTC-PERP&open=chart&interval=1m', SYMBOL);
  await expect.poll(async () => ((await desk.getByTestId('perps-chart-interval').textContent()) ?? '').trim()).toBe('1m');
  let host = desk.getByTestId('pc-host');
  const legend = () => desk.getByTestId('pc-legend').first().locator('b');
  await expect
    .poll(
      async () => {
        const latest = await lastVenueCandle('1m');
        const shown = shownUnits(await legend().nth(3).textContent());
        return shown !== null && shown === toUnits(latest.closePrice);
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  // Plotted library bars are built from the TEST venue's own 1m candles with epoch-second bar times (not ms).
  let plotted = [];
  await expect
    .poll(
      async () => {
        const series = mainSeries(await drawnChart(host));
        const held = {
          bars: Number(await host.getAttribute('data-bars')),
          first: Number(await host.getAttribute('data-first')),
          last: Number(await host.getAttribute('data-last')),
        };
        const latest = Date.parse((await lastVenueCandle('1m')).openAt);
        plotted = series?.bars ?? [];
        return [
          series?.type === 'Candlestick',
          plotted.length === held.bars,
          plotted[0]?.time * 1000 === held.first,
          plotted[plotted.length - 1]?.time * 1000 === held.last,
          minuteStart(held.last) === held.last,
          minuteStart(latest) === latest,
          latest <= held.last,
        ];
      },
      { timeout: 30_000 },
    )
    .toEqual([true, true, true, true, true, true, true]);
  for (const b of plotted) {
    expect(b.time, 'bar time is in epoch seconds, not milliseconds').toBeGreaterThan(1_000_000_000);
    expect(b.time, 'bar time is in epoch seconds, not milliseconds').toBeLessThan(10_000_000_000);
    expect(b.time % 60, '1m bar time sits on a whole minute in seconds').toBe(0);
  }
  const venueRows = (await venueCandles(SYMBOL, '1m', 240)).value;
  const byTime = new Map(venueRows.map((row) => [Math.floor(Date.parse(row.openAt) / 1000), row]));
  const shared = plotted.slice(0, -1).filter((b) => byTime.has(b.time));
  expect(shared.length, 'TEST venue serves 1m candles among the bars the chart plots').toBeGreaterThan(0);
  for (const b of shared) {
    const row = byTime.get(b.time);
    expect([b.open, b.high, b.low, b.close], `plotted 1m candle at ${b.time}`).toEqual([
      Number(row.openPrice),
      Number(row.highPrice),
      Number(row.lowPrice),
      Number(row.closePrice),
    ]);
  }

  // Axis format comes from each venue market's published tick size: BTC-PERP (1 -> no decimals) and our 0.0001 spot
  // market (4 decimals), each on its own desk's Chart focus.
  const { smallMarket } = run.read();
  for (const [symbol, expectedTick, expectedFormat, pattern] of [
    [SYMBOL, '1', '0', /^[\d,]+$/],
    [smallMarket, '0.0001', '0.0000', /^[\d,]+\.\d{4}$/],
  ]) {
    const tick = (await venueMarketOf(symbol)).tickSize;
    expect(tick).toBe(expectedTick);
    if (symbol !== SYMBOL) {
      desk = await focus(`/trade/spot/${symbol}?open=chart&interval=1m`, symbol);
      host = desk.getByTestId('pc-host');
    }
    await expect.poll(() => drawnFormat(host), { timeout: 30_000 }).toEqual({ zero: expectedFormat, minMove: Number(tick) });
    for (let i = 0; i < 4; i += 1) await expect(legend().nth(i)).toHaveText(pattern);
  }
  await stepPicture();
});

test(`${J} #8 opens a symbol at an interval the feed does not offer on the launch model and is told so by name`, async ({
  page,
  stepPicture,
}) => {
  const market = await venueMarketOf(SYMBOL);
  expect(market.symbol).toBe(SYMBOL);
  // One workspace (issue 13043): a market's chart is the desk's Chart focus layout, the address `/charts/:symbol` is to
  // forward to (`chartFocusHref`, places.ts), and it takes `&interval=` as `/charts/:symbol?interval=` did. The desk
  // reads the venue door only for a signed-in person (signed out it draws its Off refusal), so this file's account signs in.
  await signIn(page, run.read().account);
  await page.goto('/trade/futures?symbol=BTC-PERP&open=chart&interval=3d');
  await expect(page.getByTestId('perps-layouts').getByRole('button', { name: 'Chart focus', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  const desk = page.getByTestId('perps-chart').first();
  await expect(desk.getByTestId('venue-market')).toHaveAttribute('data-market', SYMBOL);
  const host = desk.getByTestId('pc-host');
  await expect.poll(async () => Number(await host.getAttribute('data-bars')), { timeout: 30_000 }).toBeGreaterThan(0);
  // The chart stays at its own interval, which the refusal names.
  const shown = ((await desk.getByTestId('perps-chart-interval').textContent()) ?? '').trim();
  const interval = shown.toLowerCase();
  expect(Object.keys(STEP_MS), `the chart shows an interval it offers (${shown})`).toContain(interval);
  const note = desk.locator('[data-code="trade.datafeed.interval_unsupported"]');
  await expect(note).toHaveCount(1);
  await expect(note).toContainText('doesn’t offer the 3d interval');
  await expect(note).toContainText(`The chart stays at ${shown}.`);
  // The interval is not offered: the chart's interval menu has no 3d.
  await desk.getByTestId('perps-chart-interval').click();
  await expect(page.getByTestId(`perps-chart-interval-${interval}`)).toBeVisible();
  await expect(page.getByTestId('perps-chart-interval-3d')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // It draws the venue's own bars at that interval, up to the venue's current bucket.
  await expect
    .poll(async () => Number(await host.getAttribute('data-last')), { timeout: 30_000 })
    .toBe((await expectedWindow(interval)).last);
  // The public venue candles route itself refuses the unoffered interval with a typed code.
  const refused = await fetch(`${EDGE}/api/v1/venue/chart-candles?symbol=${encodeURIComponent(SYMBOL)}&interval=3d`);
  expect(refused.status).toBe(400);
  expect((await refused.json()).intafacedCode).toBe('trade.venue_request_invalid');
  await stepPicture();
});

/** A time as the chart writes it in its banners, in the viewer's clock (MarketChartWidget's and PerpsChart's format). */
const bannerTime = (page, ms) =>
  page.evaluate(
    (at) =>
      new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(at),
    ms,
  );

/** TEST prints on XDEV-PERP's five closed minutes before now, so its chart has bars to draw (listed in beforeAll). */
async function stoppedMarketWithBars() {
  const nowMin = minuteStart(Date.now());
  const entries = [1, 2, 3, 4, 5].map((i) => ({
    tradedAt: new Date(nowMin - i * MINUTE + 10_000).toISOString(),
    price: String(100 + i),
    amount: '0.1',
    takerSide: i % 2 === 0 ? 'buy' : 'sell',
  }));
  const seeded = await testVenue('/test/seed-prints', { symbol: STOPPED, entries });
  expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
}

/** Opens XDEV-PERP's chart as a person does: the Charts room, then the market from the chart's own Market control. */
async function openStoppedChart(page) {
  await page.goto('/charts');
  await page.getByTestId('cw-market').first().selectOption(STOPPED);
  await expect(page).toHaveURL(/\/charts\/XDEV-PERP/);
}

/** XDEV-PERP as our public chart read names it, with the time the venue's read was taken. */
async function chartMarketRead() {
  const res = await fetch(`${EDGE}/api/v1/venue/chart-markets`);
  expect(res.status).toBe(200);
  const body = await res.json();
  const market = body.value.find((m) => m.symbol === STOPPED);
  expect(market, `${STOPPED} is on our chart read`).toBeTruthy();
  return { market, asOf: Date.parse(body.asOf) };
}

test(`${J} #9 opens a market whose feed has stopped (TEST switch): Down with the last tick time on the chart and the price header, never shown as live`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  await stoppedMarketWithBars();
  const switched = await testVenue('/test/feed', { symbol: STOPPED, state: 'stale' });
  expect(switched.status, JSON.stringify(switched.body)).toBe(200);
  try {
    // The venue's own record: the feed is stopped, and when its last tick was.
    const { feed } = await venueMarketOf(STOPPED);
    expect(feed.known && feed.value.state).toBe('stale');
    const tickMs = Date.parse(feed.value.lastOracleUpdateAt);
    expect(Number.isFinite(tickMs)).toBe(true);
    // Our public chart read carries the venue's word as it is.
    expect((await chartMarketRead()).market.feed).toEqual({ state: 'stale', lastUpdateAt: feed.value.lastOracleUpdateAt });
    const tickAge = async (chip) =>
      Math.abs(Number(((await chip.textContent()) ?? '').match(/Last tick (\d+) s ago/)?.[1]) - (Date.now() - tickMs) / 1000);

    // On the chart (signed out): Down, its age that of the last tick, and a banner naming the tick's time.
    await openStoppedChart(page);
    const chip = page.getByTestId('chart-status').first();
    await expect(chip).toHaveAttribute('data-status', 'down', { timeout: 60_000 });
    await expect(chip).toHaveText(/^Down · Last tick \d+ s ago$/);
    await expect.poll(() => tickAge(chip), { timeout: 10_000 }).toBeLessThanOrEqual(15);
    const banner = page.getByTestId('chart-banner').first();
    await expect(banner).toHaveAttribute('data-kind', 'down');
    await expect(banner).toContainText(`Its last tick: ${await bannerTime(page, tickMs)}.`);
    await expect(banner).toContainText('The prices shown are not live.');
    await expect(page.getByRole('application', { name: `Price chart of ${STOPPED}`, exact: true }).first()).toBeVisible();
    await stepPicture();

    // On the price header: the desk's chart panel names the last price beside the same Down and the last tick's age.
    await signIn(page, run.read().account);
    await page.goto('/trade/futures?symbol=XDEV-PERP&open=chart');
    const desk = page.getByTestId('perps-chart').first();
    await expect(desk.getByTestId('venue-market')).toHaveAttribute('data-market', STOPPED);
    const header = desk.locator('header').first();
    await expect(header.getByTestId('perps-chart-last')).toBeVisible();
    const headChip = header.getByTestId('chart-status');
    await expect(headChip).toHaveAttribute('data-status', 'down', { timeout: 60_000 });
    await expect(headChip).toHaveText(/^Down · Last tick \d+ s ago$/);
    await expect.poll(() => tickAge(headChip), { timeout: 10_000 }).toBeLessThanOrEqual(15);
    await expect(desk.getByTestId('chart-banner')).toContainText(`Its last tick: ${await bannerTime(page, tickMs)}.`);
    await expect(headChip).not.toContainText('Real-time');
    await stepPicture();
  } finally {
    await testVenue('/test/feed', { symbol: STOPPED, state: 'live' });
  }
});

test(`${J} #10 opens a halted market: a banner with the halted state and its as-of time; order entry on the chart is off, the refusal naming the halt`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  await stoppedMarketWithBars();
  const halted = await testVenue('/test/market-status', { symbol: STOPPED, status: 'halted' });
  expect(halted.status, JSON.stringify(halted.body)).toBe(200);
  try {
    // A signed-in person: the chart offers its own order entry only to one, so only one can be shown it switched off.
    await signIn(page, run.read().account);
    const orderWrites = [];
    page.on('request', (req) => {
      if (req.method() !== 'GET' && /\/api\/v1\/(venue\/|orders)/.test(req.url())) orderWrites.push(`${req.method()} ${req.url()}`);
    });
    const before = await chartMarketRead();
    expect(before.market.status).toBe('halted');
    await openStoppedChart(page);
    await expect(page.getByTestId('chart-status').first()).toHaveAttribute('data-status', 'halted', { timeout: 60_000 });
    const banner = page.getByTestId('chart-banner').first();
    await expect(banner).toHaveAttribute('data-kind', 'halted');
    const after = await chartMarketRead();
    // The halt is told as of the venue's read of it: a time between the reads taken before and after the page's own.
    const shown = ((await banner.textContent()) ?? '').match(
      /^Halted as of (.+)\. Trading on this market is stopped, so order entry is off\.$/,
    );
    expect(shown, 'the banner names the halt and its as-of time').not.toBeNull();
    const allowed = [];
    for (let at = minuteStart(before.asOf); at <= after.asOf; at += MINUTE) allowed.push(await bannerTime(page, at));
    expect(allowed).toContain(shown[1]);
    // The chart's way to the desk is off, with the reason.
    await expect(page.locator('button[data-testid="cw-link"]').first()).toBeDisabled();
    await expect(page.locator('#cw-trade-refusal')).toHaveText('Order entry is off: this market is halted.');
    // Order entry on the chart itself is off: its bar is locked and its refusal names the halt.
    const trading = page.getByTestId('cw').first().getByTestId('chart-trading');
    await expect(trading).toHaveAttribute('data-locked', 'true');
    const refusal = trading.getByTestId('chart-trading-refusal');
    await expect(refusal).toHaveText('Order entry is off: this market is halted.');
    await expect(refusal).toHaveAttribute('data-code', 'trade.chart.order_entry_refused');
    await expect(trading.getByRole('button', { name: 'Order on chart', exact: true })).toBeDisabled();
    await expect(trading.getByRole('form', { name: 'Order from the chart', exact: true })).toHaveCount(0);
    await stepPicture();
    expect(orderWrites).toEqual([]);
  } finally {
    await testVenue('/test/market-status', { symbol: STOPPED, status: 'trading' });
  }
});
