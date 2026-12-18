import { valueOverTime } from './value-over-time.mjs';

const HOUR = 3_600_000;
const STEP = { '5m': HOUR / 12, '15m': HOUR / 4, '1h': HOUR, '4h': 4 * HOUR, '1d': 24 * HOUR };

const ADDED = [
  { symbol: 'SOL-PERP', base: 'SOL', like: 'ETH-PERP', last: 96.42, move: 0.0562, volume: '182000' },
  { symbol: 'HYPE-PERP', base: 'HYPE', like: 'ETH-PERP', last: 28.04, move: 0.0214, volume: '96000' },
  { symbol: 'LINK-PERP', base: 'LINK', like: 'ETH-PERP', last: 13.37, move: 0.0108, volume: '41000' },
  { symbol: 'AVAX-PERP', base: 'AVAX', like: 'ETH-PERP', last: 22.61, move: 0.0062, volume: '38000' },
  { symbol: 'DOGE-PERP', base: 'DOGE', like: 'ETH-PERP', last: 0.1284, move: -0.0135, volume: '27000' },
  { symbol: 'ETH-USDC', base: 'ETH', like: 'PURR-USDC', last: null, move: 0.0159, volume: '64000' },
];

const digits = (n) => (n < 1 ? 5 : n < 1000 ? 3 : 1);
const text = (n) => n.toFixed(digits(n));
const listed = (calls, path) => calls[`GET ${path}`]?.json;

const along = (market, hoursAgo) => {
  const t = Math.max(0, 1 - hoursAgo / 24);
  const turn = Math.sin(hoursAgo / 1.7 + market.symbol.length) * 0.003 + Math.sin(hoursAgo / 0.6) * 0.0012;
  return (market.last / (1 + market.move)) * (1 + market.move * t + (hoursAgo === 0 ? 0 : turn));
};

function candlesOf(market, interval, limit, now) {
  const step = STEP[interval] ?? HOUR;
  const end = Math.floor(now / step) * step;
  return Array.from({ length: limit }, (_, i) => {
    const openAt = end - (limit - 1 - i) * step;
    const open = along(market, Math.max(0, (now - openAt) / HOUR));
    const close = along(market, Math.max(0, (now - openAt - step) / HOUR));
    return {
      openAt: new Date(openAt).toISOString(),
      openPrice: text(open),
      highPrice: text(Math.max(open, close) * 1.0008),
      lowPrice: text(Math.min(open, close) * 0.9992),
      closePrice: text(close),
      baseVolume: '120',
    };
  });
}

const tickerOf = (symbol, last, open, volume) => ({
  symbol,
  last: String(last),
  high: String(Math.max(last, open)),
  low: String(Math.min(last, open)),
  baseVolume: null,
  quoteVolume: volume,
  bid: null,
  ask: null,
  spread: null,
  mark: String(last),
  open: String(open),
  change: String(Number((last - open).toFixed(8))),
  changePct: ((last - open) / open).toFixed(6),
});

function recordedDay(calls, symbol) {
  const rows = listed(calls, `/api/v1/venue/candles?interval=1h&limit=240&symbol=${symbol}`)?.value;
  if (!rows || rows.length <= 24) return null;
  const day = rows.slice(-24);
  return {
    last: Number(rows.at(-1).closePrice),
    open: Number(rows.at(-25).closePrice),
    high: String(Math.max(...day.map((r) => Number(r.highPrice)))),
    low: String(Math.min(...day.map((r) => Number(r.lowPrice)))),
  };
}

export function homeWorld(calls, { now, eth, total }) {
  const added = ADDED.map((market) => ({ ...market, last: market.last ?? eth }));
  const withAdded = (markets) => [
    ...markets,
    ...added.map((m) => ({ ...markets.find((row) => row.symbol === m.like), symbol: m.symbol, baseAsset: m.base })),
  ];
  const tickers = { ...listed(calls, '/api/v1/venue/tickers')?.value };
  for (const [symbol, volume] of [
    ['BTC-PERP', '910000'],
    ['ETH-PERP', '540000'],
    ['PURR-USDC', null],
  ]) {
    const day = recordedDay(calls, symbol);
    if (day)
      tickers[symbol] = {
        ...tickerOf(symbol, day.last, day.open, volume ?? tickers[symbol]?.quoteVolume),
        high: day.high,
        low: day.low,
        ...without(tickers[symbol]),
      };
  }
  for (const m of added) tickers[m.symbol] = tickerOf(m.symbol, m.last, Number((m.last / (1 + m.move)).toFixed(6)), m.volume);
  const states = listed(calls, '/api/v1/venue/market-states');
  const markets = listed(calls, '/api/v1/venue/markets');
  const answers = {
    '/api/v1/venue/market-states': { ...states, value: { ...states.value, markets: withAdded(states.value.markets) } },
    '/api/v1/venue/markets': { ...markets, value: withAdded(markets.value) },
    '/api/v1/venue/tickers': { ...listed(calls, '/api/v1/venue/tickers'), value: tickers },
  };
  return (url, method) => {
    if (method !== 'GET') return null;
    if (Object.hasOwn(answers, url.pathname)) return { status: 200, json: answers[url.pathname] };
    if (url.pathname === '/api/bank/trpc/portfolio.valueOverTime') {
      const input = JSON.parse(url.searchParams.get('input') ?? '{}');
      return { status: 200, json: { result: { data: valueOverTime(input, { now, end: total, move: 0.015 }) } } };
    }
    if (url.pathname === '/api/v1/venue/candles' || url.pathname === '/api/v1/venue/chart-candles') {
      const market = added.find((m) => m.symbol === url.searchParams.get('symbol'));
      if (!market) return null;
      const limit = Math.min(Number(url.searchParams.get('limit') ?? 240), 240);
      const value = candlesOf(market, url.searchParams.get('interval'), limit, now);
      const read = { venueId: markets.venueId, value, asOf: new Date(now).toISOString(), reportedAt: null, test: true };
      return { status: 200, json: url.pathname.endsWith('chart-candles') ? { ...read, depth: 720 } : read };
    }
    return null;
  };
}

const without = (row) => (row ? { bid: row.bid, ask: row.ask, spread: row.spread } : {});
