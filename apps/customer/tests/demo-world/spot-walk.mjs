const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const STEP = { '5m': HOUR / 12, '15m': HOUR / 4, '1h': HOUR, '4h': 4 * HOUR, '1d': 24 * HOUR };
const SWINGS = [
  [960, 0.16],
  [216, 0.06],
  [52, 0.026],
  [13, 0.013],
  [3.1, 0.0065],
  [0.7, 0.003],
  [0.17, 0.0014],
];
const BARS = 240;

function chance(n) {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 0xffffffff;
}

function driftAt(at, seed) {
  let sum = 0;
  for (let i = 0; i < SWINGS.length; i += 1) {
    const place = at / (SWINGS[i][0] * HOUR);
    const from = Math.floor(place);
    const part = place - from;
    const own = i * 977 + seed;
    const here = chance(Math.imul(from, 31) + own);
    const next = chance(Math.imul(from + 1, 31) + own);
    sum += SWINGS[i][1] * (2 * (here + (next - here) * part * part * (3 - 2 * part)) - 1);
  }
  return sum;
}

const text = (price) => String(Number(price.toPrecision(5)));
const seedOf = (symbol) => [...symbol].reduce((sum, letter) => sum * 7 + letter.charCodeAt(0), 0);

function walkedBars({ symbol, interval, last, now }) {
  const step = STEP[interval];
  const seed = seedOf(symbol);
  const here = driftAt(now, seed);
  const look = step < HOUR ? MINUTE : step < 24 * HOUR ? 5 * MINUTE : 15 * MINUTE;
  const end = Math.floor(now / step) * step;
  return Array.from({ length: BARS }, (_, i) => {
    const openAt = end - (BARS - 1 - i) * step;
    const until = Math.min(now, openAt + step);
    const seen = [];
    for (let at = openAt; at < until; at += look) seen.push(last * Math.exp(driftAt(at, seed) - here));
    seen.push(last * Math.exp(driftAt(until, seed) - here));
    const high = Math.max(...seen);
    const low = Math.min(...seen);
    const busy = (0.35 + chance(Math.imul(openAt / (5 * MINUTE), 131) + seed)) * (1 + (high / low - 1) * 90);
    return {
      openAt: new Date(openAt).toISOString(),
      openPrice: text(seen[0]),
      highPrice: text(high),
      lowPrice: text(low),
      closePrice: text(seen.at(-1)),
      baseVolume: String(Math.max(1, Math.round((busy * 60 * (until - openAt)) / HOUR))),
    };
  });
}

const CANDLES = /^GET \/api\/v1\/venue\/candles\?interval=(\w+)&limit=\d+&symbol=(\w+-(?!PERP)\w+)$/;

export function walkSpotMarkets(calls, now) {
  const days = new Map();
  const reads = Object.entries(calls).flatMap(([key, call]) => {
    const five = CANDLES.exec(key)?.[1] === '15m' ? key.replace('interval=15m', 'interval=5m') : null;
    return five && !Object.hasOwn(calls, five)
      ? [
          [key, call],
          [five, call],
        ]
      : [[key, call]];
  });
  const walked = Object.fromEntries(
    reads.map(([key, call]) => {
      const [, interval, symbol] = CANDLES.exec(key) ?? [];
      const last = Number(call.json?.value?.at?.(-1)?.closePrice);
      if (!symbol || !STEP[interval] || !(last > 0)) return [key, call];
      const value = walkedBars({ symbol, interval, last, now });
      if (interval === '1h') days.set(symbol, value.slice(-24));
      return [key, { ...call, json: { ...call.json, value } }];
    }),
  );
  const read = walked['GET /api/v1/venue/tickers'];
  if (!read) return walked;
  const tickers = { ...read.json.value };
  for (const [symbol, day] of days) {
    if (!tickers[symbol]?.high) continue;
    tickers[symbol] = {
      ...tickers[symbol],
      high: String(Math.max(...day.map((bar) => Number(bar.highPrice)))),
      low: String(Math.min(...day.map((bar) => Number(bar.lowPrice)))),
    };
  }
  return { ...walked, 'GET /api/v1/venue/tickers': { ...read, json: { ...read.json, value: tickers } } };
}
