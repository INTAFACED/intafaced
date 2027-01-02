/**
 * A TEST stand-in for the real market the play-money exchange reads (packages/market-reader), so a stack can run on that
 * exchange without reaching anything outside this box. Every price here is made up. It answers what the reader asks: the
 * lists of markets, books, trades, prices and candles. Its prices stand still until a test moves one (`POST /test/set-mark`),
 * a test can let somebody trade at one (`POST /test/trade`) and leave fewer people in its book (`POST /test/set-depth`), and it can cut the line to it for some seconds (`POST /test/cut-line`).
 */
const MINUTE = 60_000;
const DAY = 86_400_000;
/** External: the real market's candle lengths that the app asks for. */
const LENGTHS = {
  '1m': MINUTE,
  '3m': 3 * MINUTE,
  '5m': 5 * MINUTE,
  '15m': 15 * MINUTE,
  '30m': 30 * MINUTE,
  '1h': 60 * MINUTE,
  '2h': 120 * MINUTE,
  '4h': 240 * MINUTE,
  '8h': 480 * MINUTE,
  '12h': 720 * MINUTE,
  '1d': DAY,
  '3d': 3 * DAY,
  '1w': 7 * DAY,
};
/** Its week starts on a Monday. */
const WEEK_FROM = 4 * DAY;
const MOST_BARS = 5000;
const LISTED_FOR = 700 * DAY;
const HOUR = 60 * MINUTE;
/** What a long pays an hour until a test says otherwise. */
const FUNDING = '0.0000125';
/** External: the vault whose statement tells the rates of nearly all markets in one read (packages/venue-practice/src/rates.ts). */
const IN_NEARLY_EVERY_MARKET = '0x010461c14e146ac35fe42271bdc1134ee31c703a';

/** Name, TEST price, size decimals and highest leverage; the most traded first. */
const OWN = [
  ['BTC', 60_000, 5, 40],
  ['ETH', 3_000, 4, 25],
  ['SOL', 150, 2, 20],
  ...[
    'XRP 2.1 0',
    'DOGE 0.2 0',
    'BNB 600 3',
    'ADA 0.7 0',
    'AVAX 30 2',
    'LINK 20 1',
    'SUI 3.5 1',
    'LTC 90 2',
    'AAVE 250 2',
    'NEAR 5 1',
    'APT 9 2',
    'ARB 0.8 1',
    'OP 1.7 1',
    'INJ 22 1',
    'TIA 5.5 1',
    'WLD 2.2 1',
    'DOT 7 1',
    'ATOM 8 2',
    'FIL 5.2 1',
    'ETC 26 2',
    'UNI 11 1',
    'CRV 0.9 1',
    'LDO 1.9 1',
    'ENA 0.9 0',
    'ONDO 1.1 0',
    'JUP 1 0',
    'SEI 0.4 0',
    'TRX 0.25 0',
    'TON 5.6 1',
    'BCH 450 3',
    'XLM 0.4 0',
  ].map((row) => {
    const [name, price, decimals] = row.split(' ');
    return [name, Number(price), Number(decimals), 10];
  }),
];
const STOCKS = [
  ['xyz:TSLA', 400, 3, 10],
  ['xyz:NVDA', 140, 3, 10],
];
const DEXS = { '': OWN, xyz: STOCKS };

const stepOf = (price) => 10 ** (Math.floor(Math.log10(price)) - 4);
/** External: a price has at most five leading figures. */
/** A size the market takes: a fill of a finer one would leave a trade that nobody can close. */
const taken = (size, decimals) => Math.max(size, 10 ** -decimals).toFixed(decimals);
const text = (price) => String(Number(price.toPrecision(5)));

export function testRealMarket({ now = Date.now } = {}) {
  const coins = new Map(
    [...OWN, ...STOCKS].map(([name, price, decimals], rank) => [
      name,
      { price, rank, decimals, isStock: name.startsWith('xyz:'), depth: 50_000, moved: [], paid: [] },
    ]),
  );
  const born = now();
  const sockets = new Set();
  let trades = 0;
  let beats = 0;
  /** Until then nothing comes from there, as when the internet is gone: no answer, no word on an open stream, and no new stream opens. */
  let cutUntil = 0;
  const isCut = () => now() < cutUntil;

  /**
   * The price a market had at a moment: a shared factor plus coin-specific harmonics that end cleanly at `from` at
   * `age = 0`, then whatever a test moved it to. Crypto coins correlate realistically without being identical, while
   * stocks move on a separate factor so "Moves like it" ranks related markets as on the beta.
   */
  const priceAt = (coin, at) => {
    const { price, rank, isStock, moved } = coins.get(coin);
    const last = moved.findLast((m) => m.at <= at);
    if (last) return last.price;
    const from = moved[0]?.before ?? price;
    const age = Math.max(0, now() - at) / DAY;
    if (age === 0) return from;
    if (isStock) {
      const s = rank - OWN.length;
      const phase = 0.7 + s * 1.1;
      const eq = -0.025 * Math.sin(age * 0.31) + 0.014 * Math.sin(age * 0.97);
      const idio = 0.012 * (Math.sin(age * (0.79 + s * 0.37) + phase) - Math.sin(phase));
      return from * (1 + eq + idio);
    }
    const base = -0.032 * Math.sin(age * 0.41) + 0.022 * Math.sin(age * 1.13);
    const idioAmp = rank < 6 ? 0.012 + rank * 0.0022 : 0.032 + ((rank - 6) % 5) * 0.006;
    const f1 = 0.57 + ((rank * 0.6180339887) % 1) * 2.05;
    const f2 = 0.73 + (((rank + 7) * 0.7548776662) % 1) * 1.95;
    const p1 = ((rank + 1) * 1.31) % (2 * Math.PI);
    const p2 = ((rank + 1) * 2.17) % (2 * Math.PI);
    const idio = idioAmp * (Math.sin(age * f1 + p1) - Math.sin(p1)) + idioAmp * 0.45 * (Math.sin(age * f2 + p2) - Math.sin(p2));
    return from * (1 + base + idio);
  };

  const ctx = (name) => {
    const entry = coins.get(name);
    const price = text(entry.price);
    return {
      markPx: price,
      oraclePx: price,
      midPx: price,
      prevDayPx: text(priceAt(name, now() - DAY)),
      funding: entry.paid.at(-1)?.rate ?? FUNDING,
      openInterest: '1000.0',
      dayBaseVlm: '5000.0',
      // Keep every seeded market above the $1M 24h threshold (`counted()` in moved.ts) in descending rank order.
      dayNtlVlm: String(50_000_000 - entry.rank * 1_000_000),
    };
  };
  const ctxs = (dex) => DEXS[dex].map(([name]) => ctx(name));
  const list = (dex) => [
    {
      universe: DEXS[dex].map(([name, , szDecimals, maxLeverage]) => ({
        name,
        szDecimals,
        maxLeverage,
        marginTableId: maxLeverage,
        // External: what the exchange names for a stock beside the account's own rate (27 Dec 2026).
        ...(dex === '' ? {} : { deployerFeeScale: '1.0', growthMode: 'enabled' }),
      })),
      marginTables: [],
    },
    ctxs(dex),
  ];
  const book = (coin, step = stepOf(coins.get(coin).price)) => {
    const { price, depth, decimals } = coins.get(coin);
    // The size breathes, because a book in which nothing moves is read as a stream that died.
    const size = taken((depth * (1 + (beats % 5) / 500)) / price, decimals);
    const side = (way) => Array.from({ length: 20 }, (_, i) => ({ px: text(price + way * (i + 1) * step), sz: size, n: 1 }));
    return { coin, time: now(), levels: [side(-1), side(1)] };
  };
  const candles = ({ coin, interval, startTime, endTime }) => {
    const length = LENGTHS[interval];
    if (!length || !coins.has(coin)) return [];
    const from = interval === '1w' ? WEEK_FROM : 0;
    const bars = [];
    const first = Math.max(startTime, now() - LISTED_FOR);
    for (let t = Math.ceil((first - from) / length) * length + from; t <= Math.min(endTime, now()); t += length) {
      const [open, close] = [priceAt(coin, t), priceAt(coin, Math.min(now(), t + length - 1))];
      const [high, low] = [Math.max(open, close) * 1.002, Math.min(open, close) * 0.998];
      const [o, h, l, c] = [open, high, low, close].map(text);
      bars.push({ t, T: t + length - 1, s: coin, i: interval, o, h, l, c, v: String(length / MINUTE), n: 3 });
    }
    return bars.slice(-MOST_BARS);
  };
  /** The rate of each full hour since this market began, as it stood when the hour struck. An hour is published once it is over, never before. */
  const published = (coin, startTime, endTime = now()) => {
    const rows = [];
    for (let time = Math.ceil(Math.max(startTime, born) / HOUR) * HOUR; time <= Math.min(endTime, now()); time += HOUR)
      rows.push({ coin, fundingRate: coins.get(coin).paid.findLast(({ at }) => at <= time)?.rate ?? FUNDING, premium: '0.0', time });
    return rows;
  };
  const answerTo = (body) => {
    if (body.type === 'borrowLendReserveState') return { borrowYearlyRate: '0.05' };
    if (body.type === 'perpDexs') return [null, { name: 'xyz', fullName: 'TEST stocks', deployer: '0x1' }];
    if (body.type === 'metaAndAssetCtxs') return DEXS[body.dex] ? list(body.dex) : undefined;
    if (body.type === 'l2Book') return book(body.coin, 10 * stepOf(coins.get(body.coin).price));
    if (body.type === 'candleSnapshot') return candles(body.req);
    return body.type === 'fundingHistory' && coins.has(body.coin) ? published(body.coin, body.startTime, body.endTime) : undefined;
  };

  const fetch = async (_url, { body }) => {
    if (isCut()) throw new TypeError('fetch failed');
    const answer = answerTo(JSON.parse(body));
    return { ok: answer !== undefined, status: answer === undefined ? 500 : 200, text: async () => JSON.stringify(answer ?? null) };
  };

  const connect = () => {
    const wanted = new Map();
    const socket = { onopen: null, onmessage: null, onclose: null, onerror: null };
    const say = (channel, data) =>
      setImmediate(() => !isCut() && sockets.has(link) && socket.onmessage?.({ data: JSON.stringify({ channel, data }) }));
    const tell = ({ type, c, coin, dex }) => {
      if (type === 'l2') say('l2', { s: book(c) });
      else if (type === 'activeAssetCtx') say('activeAssetCtx', { coin, ctx: ctx(coin) });
      else if (type === 'assetCtxs') say('assetCtxs', { dex, ctxs: ctxs(dex) });
    };
    const link = { wanted, say, tell };
    sockets.add(link);
    const open = () => {
      if (isCut()) return void setTimeout(open, 500).unref();
      if (sockets.has(link)) socket.onopen?.();
    };
    setImmediate(open);
    return Object.assign(socket, {
      close: () => sockets.delete(link),
      send(data) {
        const { method, subscription } = JSON.parse(data);
        if (method === 'ping') return say('pong');
        const key = JSON.stringify(subscription);
        // External: the real one says of each message that it took it in, and only then sends what was asked for.
        say('subscriptionResponse', { method, subscription });
        if (method === 'unsubscribe') return wanted.delete(key);
        wanted.set(key, subscription);
        tell(subscription);
      },
    });
  };

  const tells = (coin, row) => {
    for (const { wanted, say } of sockets) if (wanted.has(JSON.stringify({ type: 'trades', coin }))) say('trades', [row]);
  };
  const trade = (coin) => {
    const { price, decimals } = coins.get(coin);
    const side = (trades += 1) % 2 === 0 ? 'B' : 'A';
    const px = text(price + (side === 'B' ? 1 : -1) * stepOf(price));
    tells(coin, { coin, side, px, sz: taken(20 / price, decimals), time: now(), tid: trades, users: ['0x1', '0x2'] });
  };
  const beat = setInterval(() => {
    beats += 1;
    [...coins.keys()].forEach((coin, i) => {
      if (beats % (1 + Math.floor(i / 4)) === 0) trade(coin);
    });
    if (beats % 2 === 0) for (const { wanted, tell } of sockets) wanted.forEach((one) => tell(one));
  }, 1_000);
  beat.unref();

  /** Moves one market, as if everybody there had traded it to that price. */
  const setPrice = (symbol, price) => {
    const name = String(symbol).replace(/-PERP$/, '');
    const coin = coins.get(name);
    const to = Number(price);
    if (!coin || !(to > 0)) return false;
    coin.moved.push({ at: now(), before: coin.price, price: to });
    coin.price = to;
    for (const { wanted, tell } of sockets) for (const one of wanted.values()) if ((one.c ?? one.coin) === name) tell(one);
    trade(name);
    trade(name);
    return true;
  };

  /** Somebody there buys or sells so much at a price of their own, and the market stays where it is: what waits at a better price fills by as much. */
  const tradeAt = (symbol, { side, price, amount }) => {
    const coin = String(symbol).replace(/-PERP$/, '');
    if (!coins.has(coin) || !/^(buy|sell)$/.test(side) || !(Number(price) > 0) || !(Number(amount) > 0)) return false;
    trades += 1;
    tells(coin, {
      coin,
      side: side === 'buy' ? 'B' : 'A',
      px: String(price),
      sz: String(amount),
      time: now(),
      tid: trades,
      users: ['0x1', '0x2'],
    });
    return true;
  };

  /** How many dollars lie at each of the twenty prices on either side of one market's book. */
  const setDepth = (symbol, dollars) => {
    const name = String(symbol).replace(/-PERP$/, '');
    const coin = coins.get(name);
    const to = Number(dollars);
    if (!coin || !(to > 0)) return false;
    coin.depth = to;
    for (const { wanted, tell } of sockets) for (const one of wanted.values()) if ((one.c ?? one.coin) === name) tell(one);
    return true;
  };

  /** What a long of one market pays an hour from now on, as a share: "0.0002" is 0.02 %. */
  const setFunding = (symbol, rate) => {
    const coin = coins.get(String(symbol).replace(/-PERP$/, ''));
    if (!coin || !/^-?\d+(\.\d+)?$/.test(String(rate))) return false;
    coin.paid.push({ at: now(), rate: String(rate) });
    return true;
  };

  /** Cuts the line for so many seconds; 0 brings it back. */
  const cutLine = (seconds) => {
    if (!Number.isFinite(seconds) || seconds < 0) return false;
    cutUntil = now() + seconds * 1_000;
    return true;
  };

  /**
   * The door for reading a public account there. Nobody has one, so it is never answered; what a person copied before is still known here. Only
   * the one statement that tells every market's rate is there.
   */
  const addresses = {
    fetch: async (_url, { body }) => {
      const { type, user, startTime, endTime } = JSON.parse(body);
      if (isCut() || type !== 'userFunding' || user !== IN_NEARLY_EVERY_MARKET) return { ok: false, status: 503, text: async () => '' };
      const rows = OWN.flatMap(([name]) => published(name, startTime, endTime)).map(({ coin, fundingRate, time }) => ({
        time,
        delta: { type: 'funding', coin, usdc: '0.0', szi: '1.0', fundingRate, nSamples: null },
      }));
      return { ok: true, status: 200, text: async () => JSON.stringify(rows.sort((a, b) => a.time - b.time)) };
    },
    connect: () => ({ onopen: null, onmessage: null, onclose: null, send() {}, close() {} }),
  };

  return {
    reader: { fetch, connect, unpaced: true },
    addresses,
    setPrice,
    tradeAt,
    setDepth,
    setFunding,
    cutLine,
    stop: () => clearInterval(beat),
  };
}
