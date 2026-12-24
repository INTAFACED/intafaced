// TEST prices for a walk of the spot desk that has no exchange behind it. We run no order book, so on a stack without the
// TEST venue no market has a price and the desk opens nothing. A walk about the desk itself, with no money and no order in
// it (J-charts-desk-07: widgets, saved layouts, templates), or about how the Charts page is drawn (charts-leave,
// rooms-fit), gets the market reads answered here, in the browser. Everything it checks still goes to the running app: the
// desk, the account's saved layouts and templates, the person's language. Never use it in a walk that shows a price, sends
// an order or moves money.
const MARKETS = { 'BTC/USDT': 65_000, 'ETH/USDT': 3_200 };
const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
const STEPS = { '1m': 1, '3m': 3, '5m': 5, '15m': 15, '30m': 30, '1h': 60, '2h': 120, '4h': 240, '6h': 360, '12h': 720, '1d': 1_440 };
const WIDEST = 1_000;

const text = (n) => n.toFixed(2);
/** The TEST price at a moment: always the same for the same moment, so a reload draws the same bars. */
const priceAt = (symbol, at) => MARKETS[symbol] * (1 + 0.01 * Math.sin(at / (360 * MINUTE)) + 0.002 * Math.sin(at / (17 * MINUTE)));

function barsOf(symbol, query, now) {
  const step = (STEPS[query.get('timeframe') ?? '1h'] ?? 7 * 1_440) * MINUTE;
  const limit = Math.min(Number(query.get('limit') ?? 100), WIDEST);
  const last = Math.floor(now / step) * step;
  const since = Number(query.get('since') ?? 0);
  const first = Math.max(last - (WIDEST - 1) * step, since > 0 ? Math.ceil(since / step) * step : last - (limit - 1) * step);
  const bars = [];
  for (let at = first; at <= last && bars.length < limit; at += step) {
    const open = priceAt(symbol, at);
    const close = priceAt(symbol, Math.min(at + step, now));
    bars.push([at, text(open), text(Math.max(open, close) * 1.001), text(Math.min(open, close) * 0.999), text(close), '1.5']);
  }
  return bars;
}

function tickerOf(symbol, now) {
  const last = priceAt(symbol, now);
  const open = priceAt(symbol, now - DAY);
  return {
    symbol,
    timestamp: now,
    datetime: new Date(now).toISOString(),
    high: text(Math.max(last, open) * 1.01),
    low: text(Math.min(last, open) * 0.99),
    bid: text(last * 0.9999),
    bidVolume: '1',
    ask: text(last * 1.0001),
    askVolume: '1',
    vwap: null,
    open: text(open),
    close: text(last),
    last: text(last),
    previousClose: null,
    change: text(last - open),
    percentage: text(((last - open) / open) * 100),
    average: null,
    baseVolume: '100',
    quoteVolume: text(last * 100),
  };
}

const tradesOf = (symbol, query, now) =>
  Array.from({ length: Math.min(Number(query.get('limit') ?? 40), 40) }, (_, i) => {
    const at = now - i * 5_000;
    const price = text(priceAt(symbol, at));
    return {
      id: `test-${at}`,
      order: null,
      timestamp: at,
      datetime: new Date(at).toISOString(),
      symbol,
      type: null,
      side: i % 2 ? 'buy' : 'sell',
      takerOrMaker: null,
      price,
      amount: '1',
      cost: price,
      fee: null,
    };
  });

function bookOf(symbol, now) {
  const mid = priceAt(symbol, now);
  const side = (sign) => Array.from({ length: 10 }, (_, i) => [text(mid * (1 + (sign * (i + 1)) / 10_000)), '1']);
  return { symbol, bids: side(-1), asks: side(1), timestamp: now, datetime: new Date(now).toISOString(), nonce: 1 };
}

const ANSWERS = {
  ticker: (symbol, _query, now) => tickerOf(symbol, now),
  ohlcv: barsOf,
  trades: tradesOf,
  orderbook: (symbol, _query, now) => bookOf(symbol, now),
  'market-lifecycle': (_symbol, _query, now) => ({ state: 'OPEN', effectiveAt: new Date(now).toISOString(), evidenceRefs: [] }),
  'market-halt': () => ({ halted: false, venueHalted: false, haltedSince: null, venueHaltedSince: null }),
};

/** Every page of `context` reads TEST prices for BTC/USDT and ETH/USDT, both open. */
export async function testPrices(context) {
  const open = (row) => ({
    ...row,
    orderable: true,
    active: true,
    sessionOpen: true,
    ...(row.lifecycle ? { lifecycle: { ...row.lifecycle, state: 'OPEN' } } : {}),
  });
  await context.route(/\/api\/v1\/markets(\?|$)/, async (route) => {
    // A walk can end while this read is on its way, and Playwright then blames the next walk of the same worker. A read
    // that really failed still reaches the page as a failed read.
    try {
      const answer = await route.fetch();
      if (!answer.ok()) return await route.fulfill({ response: answer });
      const listed = await answer.json();
      await route.fulfill({ response: answer, json: listed.map((row) => (row.symbol in MARKETS ? open(row) : row)) });
    } catch {
      await route.abort().catch(() => undefined);
    }
  });
  await context.route(/\/api\/v1\/tickers(\?|$)/, (route) =>
    route.fulfill({ json: Object.fromEntries(Object.keys(MARKETS).map((symbol) => [symbol, tickerOf(symbol, Date.now())])) }),
  );
  await context.route(/\/api\/v1\/(ticker|ohlcv|trades|orderbook|market-lifecycle|market-halt)\/[^/?]+(\?|$)/, (route) => {
    const url = new URL(route.request().url());
    const [read, name] = url.pathname.split('/').slice(-2);
    const symbol = decodeURIComponent(name);
    if (!(symbol in MARKETS)) return route.continue();
    return route.fulfill({ json: ANSWERS[read](symbol, url.searchParams, Date.now()) });
  });
}
