// The lab's TEST accounts, laid over the demo world. LAB_WORLD=busy (default) · small (the recorded demo account) · new (signed in, nothing yet).
// Need another answer for your room? Add it to EXTRA in your own copy of this folder, in the shape the record's `output` declares. Simulated data only.
import { readFileSync } from 'node:fs';
import { createHash, createHmac } from 'node:crypto';
import { demoAnswer, DEMO_NOW } from './tests/demo-world/index.mjs';
import { valueOverTime } from './tests/demo-world/value-over-time.mjs';
import { DEMO_WALLET, DEMO_USDC, walletAnswer } from './tests/demo-world/wallet.mjs';

const HOUR = 3_600_000, DAY = 24 * HOUR;
const VENUE = 'hyperliquid-testnet';
const at = (ago) => new Date(DEMO_NOW - ago).toISOString();
const n = (v, d = 2) => Number(v).toFixed(d).replace(/\.?0+$/, '') || '0';
const OTHER = '0x41d0c0de00000000000000000000000000007e2c';
const recorded = (p) => demoAnswer(p, 'GET', null, { signedIn: true, room: '/home' })?.json;

// base, last, 24 h move, perp volume, spot volume, price decimals
const COINS = [
  ['BTC', 58847, -0.0177, 912_400_000, 48_200_000, 1], ['ETH', 1658.9, 0.0241, 541_300_000, 31_800_000, 2], ['SOL', 96.42, 0.0562, 182_600_000, 12_400_000, 3],
  ['HYPE', 28.04, 0.0214, 96_100_000, 22_700_000, 3], ['LINK', 13.37, 0.0108, 41_200_000, 3_900_000, 3], ['AVAX', 22.61, 0.0062, 38_400_000, 2_700_000, 3],
  ['DOGE', 0.1284, -0.0135, 27_900_000, 1_800_000, 5], ['XRP', 1.412, -0.0293, 64_700_000, 5_100_000, 4], ['SUI', 2.235, 0.0804, 33_500_000, 2_300_000, 4],
  ['AAVE', 182.8, 0.0546, 14_800_000, 1_100_000, 2], ['ADA', 0.4372, -0.0372, 12_600_000, 940_000, 5], ['NEAR', 3.64, -0.0309, 9_800_000, 720_000, 3],
  ['UNI', 7.88, 0.0343, 8_400_000, 610_000, 3], ['ARB', 0.3172, -0.0282, 7_900_000, 580_000, 5], ['DOT', 4.12, -0.0125, 6_100_000, 430_000, 3],
];
const coin = Object.fromEntries(COINS.map((c) => [c[0], c]));

const markets = recorded('/api/v1/venue/markets'), states = recorded('/api/v1/venue/market-states'), tick = recorded('/api/v1/venue/tickers');
const PERP = markets.value.find((m) => m.symbol === 'BTC-PERP'), SPOT = markets.value.find((m) => m.symbol === 'PURR-USDC');
const SP = states.value.markets.find((m) => m.symbol === 'BTC-PERP'), SS = states.value.markets.find((m) => m.symbol === 'PURR-USDC');
const step = (d) => (10 ** -d).toFixed(d);
// What the exchange accepts: BTC to the fifth decimal, coins under a dollar in whole coins.
const lotDecimals = (b) => ({ BTC: 5, ETH: 4, AAVE: 3 })[b] ?? (coin[b][1] < 1 ? 0 : 2);
const listed = (rows, perp, spot) => [
  ...rows.filter((m) => !coin[m.baseAsset]),
  ...COINS.flatMap(([b, , , , , d]) => [
    rows.find((m) => m.symbol === `${b}-PERP`) ?? { ...perp, symbol: `${b}-PERP`, baseAsset: b, tickSize: step(d), lotSize: '0.01' },
    { ...spot, symbol: `${b}-USDC`, baseAsset: b, tickSize: step(d), lotSize: step(lotDecimals(b)) },
  ]),
];
const tickers = { ...tick.value };
for (const [b, last, move, pv, sv, d] of COINS)
  for (const [symbol, volume] of [[`${b}-PERP`, pv], [`${b}-USDC`, sv]]) {
    const open = last / (1 + move), hi = Math.max(last, open) * 1.011, lo = Math.min(last, open) * 0.988;
    tickers[symbol] = { symbol, last: last.toFixed(d), high: hi.toFixed(d), low: lo.toFixed(d), baseVolume: (volume / last).toFixed(2), quoteVolume: String(volume),
      bid: (last * 0.9999).toFixed(d), ask: (last * 1.0001).toFixed(d), spread: (last * 0.0002).toFixed(d), mark: last.toFixed(d), open: open.toFixed(d), change: (last - open).toFixed(d), changePct: move.toFixed(6) };
  }

const STEP = { '1m': 60_000, '5m': 300_000, '15m': 900_000, '30m': 1_800_000, '1h': HOUR, '4h': 4 * HOUR, '1d': DAY, '1w': 7 * DAY };
const noise = (seed) => { let x = seed >>> 0 || 1; return () => ((x = (Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0) / 2 ** 32) - 0.5; };
const candleCache = new Map();
function candles(symbol, interval, limit) {
  const key = `${symbol} ${interval} ${limit}`;
  if (candleCache.has(key)) return candleCache.get(key);
  const c = coin[symbol.split('-')[0]], ms = STEP[interval] ?? HOUR, end = Math.floor(DEMO_NOW / ms) * ms, d = c[5];
  const rnd = noise([...symbol.split('-')[0] + interval].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7)), vol = 0.0062 * Math.sqrt(ms / HOUR);
  const walk = [0]; for (let i = 1; i <= limit; i++) walk.push(walk[i - 1] + rnd() * 2 * vol + Math.sin(i / 23) * vol * 0.16);
  const back = Math.min(limit, Math.round(DAY / ms)), want = Math.log(1 + c[2]), had = walk[limit] - walk[limit - back];
  const closes = walk.map((v, i) => c[1] * Math.exp(v - walk[limit] + (i >= limit - back ? ((limit - i) / back) * (had - want) : had - want)));
  const value = Array.from({ length: limit }, (_, i) => {
    const o = closes[i], z = closes[i + 1], wick = 1 + Math.abs(rnd()) * vol * 0.9, wick2 = 1 - Math.abs(rnd()) * vol * 0.9;
    return { openAt: new Date(end - (limit - 1 - i) * ms).toISOString(), openPrice: o.toFixed(d), highPrice: (Math.max(o, z) * wick).toFixed(d), lowPrice: (Math.min(o, z) * wick2).toFixed(d), closePrice: z.toFixed(d), baseVolume: (((c[3] / c[1]) * ms) / DAY * (0.55 + Math.abs(rnd()) * 1.8)).toFixed(3) };
  });
  candleCache.set(key, value);
  return value;
}

const HELD = [['USDC', 21480.32, 1250], ['BTC', 0.8621, 0], ['ETH', 9.4, 0.5], ['SOL', 142.6, 0], ['HYPE', 310, 0], ['LINK', 420.5, 40], ['AVAX', 196, 0], ['AAVE', 11.2, 0], ['SUI', 1480, 0], ['XRP', 2350, 0], ['UNI', 260, 0], ['DOGE', 18500, 0], ['PURR', 1200, 0]];
const OPEN = [['BTC', 'long', 0.25, 0.98, 10], ['ETH', 'short', 3, 1.03, 5], ['SOL', 'long', 120, 0.944, 3], ['HYPE', 'long', 200, 1.018, 4], ['LINK', 'short', 260, 0.985, 2]];
const positions = OPEN.map(([b, side, size, e, lev]) => {
  const mark = coin[b][1], d = coin[b][5], entry = mark * e, margin = (entry * size) / lev, pnl = (side === 'long' ? mark - entry : entry - mark) * size;
  return { symbol: `${b}-PERP`, side, size: String(size), entryPrice: entry.toFixed(d), markPrice: mark.toFixed(d), unrealisedPnl: pnl.toFixed(2), marginMode: b === 'LINK' ? 'isolated' : 'cross', margin: margin.toFixed(2), leverageBps: lev * 10_000,
    liquidationPrice: { known: true, value: (entry * (side === 'long' ? 1 - 0.98 / lev : 1 + 0.98 / lev)).toFixed(d) }, maintenanceMargin: { known: true, value: (margin / 4).toFixed(2) } };
});
const sum = (k) => positions.reduce((s, p) => s + Number(p[k]), 0);
const used = sum('margin'), equity = 32_400 + sum('unrealisedPnl');
const asset = (b) => (b === 'USDC' ? 1 : b === 'PURR' ? Number(tickers['PURR-USDC'].last) : coin[b][1]);
const WALLET = 4210 + 0.42 * coin.ETH[1];
const total = HELD.reduce((s, [b, amount]) => s + amount * asset(b), 0) + equity + WALLET;

const order = (id, symbol, side, amount, price, minsAgo, extra = {}) => ({ venueOrderId: String(id), venueClientOrderId: `0x${String(id).padStart(32, '0')}`, symbol, side, type: 'limit', timeInForce: 'GTC', price: price === null ? null : String(price), amount: String(amount), filled: '0', remaining: String(amount), averagePrice: null, status: 'open', locked: '0', lockedAsset: symbol.endsWith('PERP') ? 'USDC-PERP' : 'USDC', reduceOnly: false, trigger: null, cancelReason: null, origin: 'user', originRef: null, label: null, ...extra });
const open = [
  [order(910001, 'BTC-PERP', 'buy', 0.1, 56461.9, 42), 42], [order(910002, 'BTC-PERP', 'sell', 0.05, 61200.5, 18, { reduceOnly: true }), 18], [order(910003, 'ETH-PERP', 'buy', 1.5, 1609.7, 7), 7],
  [order(910004, 'SOL-PERP', 'sell', 60, 104.5, 190, { reduceOnly: true }), 190], [order(910005, 'LINK-USDC', 'sell', 40, 14.85, 260), 260], [order(910006, 'ETH-USDC', 'sell', 0.5, 1820, 1500), 1500], [order(910007, 'HYPE-USDC', 'buy', 45, 27.1, 2100, { filled: '12', remaining: '33', averagePrice: '27.1' }), 2100],
];
const TRADES = [
  ['ETH-PERP', 'sell', 3, 1708.7, 95, 'taker'], ['BTC-PERP', 'buy', 0.15, 57670.1, 160, 'maker'], ['BTC-PERP', 'buy', 0.1, 57670.1, 170, 'taker'], ['SOL-USDC', 'buy', 42.6, 91.3, 410, 'taker'], ['SOL-PERP', 'buy', 120, 91.02, 640, 'maker'], ['LINK-PERP', 'sell', 260, 13.17, 900, 'taker'],
  ['BTC-PERP', 'sell', 0.2, 58258.5, 1560, 'taker', '84.12'], ['HYPE-PERP', 'buy', 200, 28.54, 1720, 'taker'], ['BTC-PERP', 'buy', 0.2, 57081.6, 1800, 'maker'], ['AAVE-USDC', 'buy', 4.2, 171.4, 2700, 'taker'], ['ETH-USDC', 'buy', 2.4, 1602.2, 4100, 'maker'], ['AVAX-USDC', 'buy', 96, 21.9, 5900, 'taker'],
  ['SUI-PERP', 'sell', 900, 2.31, 7300, 'taker', '-61.40'], ['UNI-USDC', 'buy', 260, 7.42, 8800, 'taker'], ['XRP-USDC', 'buy', 1150, 1.38, 10200, 'maker'], ['SOL-PERP', 'sell', 80, 94.8, 11900, 'taker', '212.80'], ['ETH-PERP', 'buy', 4, 1588.4, 13400, 'taker', '137.55'], ['DOGE-USDC', 'buy', 18500, 0.1241, 15800, 'taker'],
  ['BTC-USDC', 'buy', 0.18, 56140, 18400, 'maker'], ['LINK-USDC', 'buy', 180, 12.81, 21400, 'taker'], ['BTC-PERP', 'sell', 0.3, 57910, 24900, 'taker', '-118.30'], ['HYPE-USDC', 'buy', 110, 25.7, 28800, 'taker'], ['ETH-USDC', 'buy', 3, 1541, 33000, 'maker'], ['SOL-PERP', 'sell', 60, 89.4, 37000, 'maker', '96.20'],
];
const fills = TRADES.map(([symbol, side, amount, price, mins, role, pnl = null], i) => ({ fillId: String(920100 - i), venueClientOrderId: `0x${String(920100 - i).padStart(32, '0')}`, symbol, side, price: String(price), amount: String(amount), role, venueFee: (price * amount * (role === 'taker' ? 0.0004 : 0.00012)).toFixed(4), builderFee: (price * amount * 0.00005).toFixed(4), feeAsset: 'USDC', realisedPnl: pnl, filledAt: at(mins * 60_000) }));
const history = [...open.map(([o, mins]) => ({ order: o, placedAt: at(mins * 60_000) })), ...fills.map((f) => ({ order: order(f.fillId, f.symbol, f.side, f.amount, f.price, 0, { type: f.role === 'maker' ? 'limit' : 'market', filled: f.amount, remaining: '0', averagePrice: f.price, status: 'filled' }), placedAt: f.filledAt }))];
const venue = (value, extra = {}) => ({ venueId: VENUE, value, asOf: at(0), reportedAt: at(0), test: true, ...extra });
const trpc = (data) => ({ result: { data } });
const series = (days, end, from, swing) => { const r = noise(days * 97 + Math.round(end)); let v = from; const count = 120; return Array.from({ length: count }, (_, i) => { v += (end - v) / (count - i) + (i < count - 1 ? r() * swing : 0); return { at: at((days * DAY * (count - 1 - i)) / (count - 1)), value: (i === count - 1 ? end : v).toFixed(2) }; }); };

const money = (path, u, method) => {
  const q = u.searchParams;
  switch (path) {
    case '/api/v1/venue/markets': return { ...markets, value: listed(markets.value, PERP, SPOT) };
    case '/api/v1/venue/market-states': return { ...states, value: { ...states.value, markets: listed(states.value.markets, SP, SS) } };
    case '/api/v1/venue/tickers': return { ...tick, value: tickers };
    case '/api/v1/venue/convert/pairs': {
      const told = recorded('/api/v1/venue/convert/pairs'), shape = told.pairs.find((p) => p.symbol === 'PURR-USDC');
      const pairs = [...COINS.map(([b, , , , , d]) => ({ ...shape, symbol: `${b}-USDC`, base: b, lotSize: step(lotDecimals(b)), tickSize: step(d) })), shape];
      return { ...told, assets: [...pairs.map((p) => p.base), 'USDC'].sort(), pairs };
    }
    case '/api/v1/venue/book': {
      const symbol = q.get('symbol') ?? '', c = coin[symbol.split('-')[0]];
      if (!c) return null;
      const side = (dir) => Array.from({ length: Math.min(Number(q.get('depth') ?? 10) || 10, 20) }, (_, i) => ({ price: (c[1] * (1 + dir * (0.0001 + i * 0.00012))).toFixed(c[5]), amount: ((40_000 * (1 + ((i * 7) % 5))) / c[1]).toFixed(4) }));
      return venue({ symbol, bids: side(-1), asks: side(1) });
    }
    case '/api/v1/venue/best-prices': { const t = tickers[q.get('symbol') ?? '']; return t ? { venueId: VENUE, value: { symbol: t.symbol, bid: t.bid, ask: t.ask }, asOf: at(0), reportedAt: at(0), test: true, slippageCapBps: { known: true, value: '50' } } : null; }
    case '/api/v1/venue/candles': case '/api/v1/venue/chart-candles': {
      const symbol = q.get('symbol') ?? '';
      if (!coin[symbol.split('-')[0]]) return null;
      return venue(candles(symbol, q.get('interval') ?? '1h', Math.min(Number(q.get('limit') ?? 240) || 240, 1000)), path.endsWith('chart-candles') ? { depth: 1000 } : {});
    }
    case '/api/v1/venue/chart-markets': {
      const st = recorded('/api/v1/venue/status');
      return venue(listed(markets.value, PERP, SPOT).map(({ symbol, kind, baseAsset, quoteAsset, tickSize, lotSize, listing }) => ({ symbol, kind, baseAsset, quoteAsset, tickSize, lotSize, listing })), { test: st.test, venueName: st.venue.displayName, intervals: ['5m', '15m', '1h', '4h', '1d'] });
    }
  }
  return null;
};
const account = {
  '/api/v1/venue/balances': () => venue([
    ...HELD.map(([asset, amount, locked]) => ({ asset, free: n(amount - locked, 4), locked: n(locked, 4), total: n(amount, 4) })),
    { asset: 'USDC-PERP', free: (equity - used).toFixed(2), locked: used.toFixed(2), total: equity.toFixed(2), lockedBy: { inOrders: '0', margin: used.toFixed(2), staked: '0' } },
  ]),
  '/api/v1/venue/positions': () => venue(positions),
  '/api/v1/venue/orders/open': () => venue(open.map(([o]) => o)),
  '/api/v1/venue/fills': (u) => { const since = Date.parse(u.searchParams.get('since') ?? '') || 0; return venue(fills.filter((f) => Date.parse(f.filledAt) >= since)); },
  '/api/v1/venue/orders/history': () => ({ venueId: VENUE, orders: history, next: null, asOf: at(0) }),
  '/api/v1/venue/orders/record': (u) => { const h = history.find((x) => x.order.venueClientOrderId === u.searchParams.get('clientOrderId')); return { venueName: 'Hyperliquid testnet', placedAt: h ? h.placedAt : null, origin: 'user', originRef: null, label: null, amendments: [], builderFee: { chargedBps: '1', publishedBps: '1', discountBps: null } }; },
  '/api/v1/venue/orders': () => ({ orders: history.map((h) => ({ actionKey: `place:${h.order.venueClientOrderId}`, venueClientOrderId: h.order.venueClientOrderId, origin: 'user', state: 'accepted', order: h.order, asOf: at(0) })), nextCursor: null }),
  '/api/v1/venue/orders/by-client-id': (u) => venue(history.map((h) => h.order).find((o) => o.venueClientOrderId === u.searchParams.get('clientOrderId')) ?? null),
  '/api/v1/venue/account-summary': () => venue({ asset: 'USDC-PERP', equity: equity.toFixed(2), free: (equity - used).toFixed(2), usedMargin: used.toFixed(2), maintenanceMargin: (used / 4).toFixed(2), marginRatio: { known: true, value: (used / 4 / equity).toFixed(4) }, cross: null }),
  '/api/v1/venue/account-history': (u) => { const range = u.searchParams.get('range'), days = { day: 1, week: 7, month: 30, all: 200 }[range]; return days ? venue({ range, asset: 'USDC-PERP', accountValue: { known: true, value: series(days, equity, equity * (1 - 0.012 * Math.sqrt(days)), equity * 0.012) }, pnl: { known: true, value: series(days, sum('unrealisedPnl') + 640, 0, 220) } }) : null; },
  '/api/bank/trpc/portfolio.valueOverTime': (u) => { const input = JSON.parse(u.searchParams.get('input') ?? '{}'); const v = valueOverTime(input, { now: DEMO_NOW, end: total, move: 0.044 }); const r = noise(v.points.length * 7); let drift = 0; v.points = v.points.map((p, i, all) => { drift = drift * 0.93 + r() * total * 0.0042; return i === 0 || i === all.length - 1 ? p : { ...p, valueUsd: (Number(p.valueUsd) + drift).toFixed(2) }; }); return trpc(v); },
  '/api/v1/venue/deposits': () => venue([[1, '1000', 3 * HOUR], [2, '2500', 4 * DAY], [3, '5000', 12 * DAY], [4, '750', 26 * DAY]].map(([i, amount, ago]) => ({ depositRef: `demo-deposit-${i}`, txHash: `0x${String(i).padStart(64, '0')}`, asset: 'USDC-PERP', amount, status: 'credited', confirmations: 12, required: 12, reason: null, seenAt: at(ago), explorerUrl: null }))),
  '/api/v1/venue/withdrawals': () => venue([[3, '250', DAY + 2 * HOUR], [4, '1200', 9 * DAY]].map(([i, amount, ago]) => ({ nonce: String(i), asset: 'USDC', amount, destination: DEMO_WALLET, status: 'done', fee: { known: true, value: '1' }, networkFee: { known: true, value: '0' }, txHash: `0x${String(i).padStart(64, '0')}`, requestedAt: at(ago), askedAt: at(ago) }))),
  '/api/trade/trpc/dailyLoss.get': () => trpc({ venue: { id: VENUE, name: 'Hyperliquid testnet', test: true }, owner: DEMO_WALLET, asset: 'USDC', active: { mode: 'blocking', limit: '500' }, pending: null,
    today: { loss: '6.37', since: at(4.6 * HOUR), asOf: at(0), resetsAt: at(-19.4 * HOUR), reached: false } }),
  '/api/trade/trpc/coolDown.get': () => trpc({ venue: { id: VENUE, name: 'Hyperliquid testnet', test: true }, owner: DEMO_WALLET, active: { mode: 'blocking', minutes: 30 }, pending: null, cooling: null }),
  '/api/trade/trpc/tradeLimit.get': () => trpc({ venue: { id: VENUE, name: 'Hyperliquid testnet', test: true }, owner: DEMO_WALLET, active: { mode: 'advisory', perHour: 6, perDay: 20 }, pending: null, countsFrom: at(30 * DAY),
    counted: { asOf: at(0), hour: { count: 2, clearsAt: at(-22 * 60_000) }, day: { count: 7, since: at(4.6 * HOUR), resetsAt: at(-19.4 * HOUR) }, reached: null, clearsAt: null } }),
  '/api/trade/trpc/journal.closedTrades': () => {
    const PLAN = [['BTC', 'long', 0.2, 0.012, 1.6, 'kept'], ['ETH', 'short', 3, 0.018, 2.1, 'kept'], ['SOL', 'long', 80, -0.021, -1, 'stopped'], ['HYPE', 'long', 150, 0.034, 2.8, 'kept'], ['BTC', 'short', 0.15, -0.009, -0.6, 'no_stop'],
      ['LINK', 'long', 300, 0.026, 1.9, 'kept'], ['ETH', 'long', 2.5, -0.014, -1, 'stopped'], ['SUI', 'short', 900, 0.041, 3.2, 'kept'], ['SOL', 'short', 60, -0.032, -1.8, 'widened_unreached'], ['BTC', 'long', 0.3, 0.007, 0.5, 'kept'],
      ['XRP', 'long', 4000, -0.011, -1, 'stopped'], ['AVAX', 'long', 220, 0.019, 1.4, 'kept'], ['DOGE', 'short', 30000, 0.022, 1.2, 'cooled_down'], ['ETH', 'long', 1.8, 0.016, 1.1, 'kept']];
    const trades = PLAN.map(([b, side, size, move, r, verdict], i) => {
      const d = coin[b][5], closedMs = (i * 13 + 2) * HOUR + i * 1_700_000, heldMs = (1 + (i % 5) * 3) * HOUR + i * 600_000;
      const entry = coin[b][1] * (1 - 0.02 * Math.sin(i + 1)), exit = entry * (1 + (side === 'long' ? move : -move));
      const realised = (side === 'long' ? exit - entry : entry - exit) * size, fee = (entry + exit) * size * 0.00035, builder = (entry + exit) * size * 0.00005, funding = -Math.abs(size * entry * 0.00004 * (1 + (i % 3)));
      const net = realised - fee - builder + funding, risk = Math.abs(net / r);
      const fill = (k, open) => ({ fillId: `jf-${i}-${k}`, filledAt: at(open ? closedMs + heldMs : closedMs), side: (side === 'long') === open ? 'buy' : 'sell', price: (open ? entry : exit).toFixed(d), amount: String(size), venueFee: (fee / 2).toFixed(4), builderFee: (builder / 2).toFixed(4), feeAsset: 'USDC', opening: open, split: false });
      const mae = Math.abs(entry * 0.004 * (1 + (i % 4))), mfe = Math.abs(entry * (Math.abs(move) + 0.006));
      return { tradeId: `jt-${i}`, symbol: `${b}-PERP`, side, openedAt: at(closedMs + heldMs), closedAt: at(closedMs), entryPrice: entry.toFixed(d), exitPrice: exit.toFixed(d), size: String(size), fills: [fill(0, true), fill(1, false)], feeAsset: 'USDC',
        realisedPnl: realised.toFixed(2), venueFees: fee.toFixed(2), builderFees: builder.toFixed(2), funding: funding.toFixed(2), fundingPayments: 1 + (i % 3), netPnl: net.toFixed(2), plannedStop: (entry * (side === 'long' ? 0.98 : 1.02)).toFixed(d), plannedTarget: null, risk: risk.toFixed(2), rMultiple: r.toFixed(2), rMissing: null,
        excursion: { interval: '1m', complete: true, mae: { price: (side === 'long' ? entry - mae : entry + mae).toFixed(d), perUnit: mae.toFixed(4), usd: (mae * size).toFixed(2), pct: (mae / entry * 100).toFixed(2) }, mfe: { price: (side === 'long' ? entry + mfe : entry - mfe).toFixed(d), perUnit: mfe.toFixed(4), usd: (mfe * size).toFixed(2), pct: (mfe / entry * 100).toFixed(2) } },
        disciplined: { exit: verdict === 'kept' ? 'target' : 'stop', exitPrice: exit.toFixed(d), netPnl: (verdict === 'widened_unreached' ? -risk : net).toFixed(2) },
        rules: { verdict, netPnl: (verdict === 'widened_unreached' || verdict === 'no_stop' ? -risk : net).toFixed(2), oneR: risk.toFixed(2), widenedStop: null, dailyLoss: null, coolDown: null }, fillIds: [`jf-${i}-0`, `jf-${i}-1`], storedAt: at(closedMs - 60_000), source: 'venue' };
    });
    const total = trades.reduce((a, t) => a + Number(t.netPnl), 0), rules = trades.reduce((a, t) => a + Number(t.rules.netPnl), 0);
    return trpc({ venue: { id: VENUE, name: 'Hyperliquid testnet', test: true }, owner: DEMO_WALLET.toLowerCase(), subAccount: null, since: at(89 * DAY), asOf: at(0), trades,
      totals: { count: trades.length, netPnl: total.toFixed(2), netUnknown: 0, disciplinedCount: trades.filter((t) => t.rules.verdict === 'kept').length, actualNetPnlOfDisciplined: total.toFixed(2), disciplinedNetPnl: rules.toFixed(2), rulesNetPnl: rules.toFixed(2) } });
  },
};
// Profit and loss: lots, sales, the result over time and funding, in the shape of packages/contracts/src/tax-lot-book.ts.
const LOT_ACCOUNT = `venue:${VENUE}:${DEMO_WALLET.toLowerCase()}`;
const COST = { BTC: 0.83, ETH: 1.12, SOL: 0.71, HYPE: 0.9, LINK: 1.08, AVAX: 0.97, AAVE: 0.93, SUI: 0.64, XRP: 1.21, UNI: 0.94, DOGE: 0.967, PURR: 0.8 };
const lots = HELD.filter(([a]) => a !== 'USDC').flatMap(([a, amount], i) => [[0.6, 0.94, 160], [0.4, 1.09, 21]].map(([part, tilt, days], j) => {
  const qty = amount * part, cost = qty * asset(a) * COST[a] * tilt, unknown = a === 'PURR' && j === 1;
  return { id: `demo-lot-${a}-${j}`, assetId: a, acquiredAt: at((days + i * 3) * DAY), source: unknown ? 'transfer_in' : 'trade', qty: n(qty, 6), remaining: n(qty, 6), costUsd: unknown ? null : cost.toFixed(2), remainingCostUsd: unknown ? null : cost.toFixed(2), valuedAt: null, daysHeld: days + i * 3, termClass: null, counted: true, venueAccount: LOT_ACCOUNT, fee: { status: 'known', assetId: 'USDC', amount: (cost * 0.0004).toFixed(4), usd: (cost * 0.0004).toFixed(4) } };
}));
const sales = [['BTC', 0.12, 56900, 612.4, 3], ['SOL', 60, 94.1, 884.2, 6], ['ETH', 1.8, 1588, -214.75, 9], ['LINK', 90, 13.05, -46.3, 14], ['AVAX', 40, 24.2, 71.9, 19], ['SUI', 600, 2.05, 318.5, 27], ['XRP', 900, 1.31, -188.1, 38], ['HYPE', 55, 27.3, 134.6, 52]].map(([a, qty, price, won, days], i) => {
  const got = qty * price, cost = got - won;
  return { kind: 'sale', counted: 'all', venueAccount: LOT_ACCOUNT, fee: { status: 'known', assetId: 'USDC', amount: (got * 0.0004).toFixed(4), usd: (got * 0.0004).toFixed(4) }, market: `${a}-USDC`, method: 'FIFO', methodSource: 'account', pickedLotId: null, assetId: a, txId: `demo-sale-${i}`, disposedAt: at(days * DAY), qty: String(qty), unmatchedQty: '0', proceedsUsd: got.toFixed(2), costUsd: cost.toFixed(2), realizedUsd: won.toFixed(2), matches: [{ lotId: `demo-lot-${a}-0`, qty: String(qty), costUsd: cost.toFixed(2), proceedsUsd: got.toFixed(2), realizedUsd: won.toFixed(2), counted: true }] };
});
const won = sales.reduce((s, x) => s + Number(x.realizedUsd), 0);
const paid = [...lots, ...sales].reduce((s, x) => s + Number(x.fee.usd), 0);
const pnlRows = [['SOL', 2310.42], ['BTC', 1984.1], ['SUI', 742.66], ['HYPE', 388.05], ['AAVE', 141.2], ['UNI', 96.83], ['DOGE', 58.31], ['AVAX', 44.09], ['LINK', -122.4], ['XRP', -406.77], ['ETH', -911.34]];
const askOf = (u) => JSON.parse(u.searchParams.get('input') ?? '{}') ?? {};
Object.assign(account, {
  '/api/tax/trpc/lotBook': (u) => trpc({ method: askOf(u).method ?? 'FIFO', preview: Boolean(askOf(u).method), choices: { status: 'saved', accountMethod: 'FIFO', assetMethods: [], days: [], picks: [], includeTransfers: null }, indicator: 'indicator_not_tax_advice',
    assets: HELD.filter(([a]) => a !== 'USDC').map(([a, amount]) => { const mine = lots.filter((l) => l.assetId === a); return { assetId: a, openQty: n(amount, 6), openCostUsd: mine.some((l) => l.costUsd === null) ? null : mine.reduce((s, l) => s + Number(l.costUsd), 0).toFixed(2), held: n(amount, 6), uncountedQty: '0', venueAccount: LOT_ACCOUNT }; }),
    venue: { status: 'read', test: true, accounts: [{ account: LOT_ACCOUNT, venueId: VENUE, owner: DEMO_WALLET.toLowerCase(), subAccount: null, asOf: at(0) }] }, sales, lots, realizedUsd: won.toFixed(2), includeTransfers: true, feesUsd: paid.toFixed(2), termRule: { status: 'unset', code: 'tax.term_rule_unset' }, residuals: [] }),
  '/api/tax/trpc/missingBasis': () => trpc({ items: [{ lotId: 'demo-lot-PURR-1', assetId: 'PURR', kind: 'open', qty: '480', code: 'tax.cost_basis_unavailable', effect: 'unknown share', saleTxId: null }] }),
  '/api/tax/trpc/pnlOverTime': (u) => {
    const ask = askOf(u), to = ask.to ? Date.parse(ask.to) : DEMO_NOW, from = Date.parse(ask.from), days = Math.max(1, Math.round((to - from) / DAY));
    const [interval, ms] = days <= 1 ? ['5m', 300_000] : days <= 7 ? ['1h', HOUR] : days <= 31 ? ['4h', 4 * HOUR] : days <= 400 ? ['1d', DAY] : ['1w', 7 * DAY];
    const count = Math.max(2, Math.floor((to - from) / ms) + 1), r = noise(days * 53 + 11), end = pnlRows.reduce((s, [, v]) => s + v, 0); let v = 0;
    const points = Array.from({ length: count }, (_, i) => { v += (end - v) / (count - i) + (i < count - 1 && i > 0 ? r() * 420 : 0); const total = i === 0 ? 0 : i === count - 1 ? end : v, made = (won * i) / (count - 1); return { at: new Date(from + i * ms).toISOString(), totalUsd: total.toFixed(2), realizedUsd: made.toFixed(2), unrealizedUsd: (total - made).toFixed(2), missing: [] }; });
    const byDay = Array.from({ length: Math.min(days, 31) }, (_, i) => ({ key: new Date(to - (Math.min(days, 31) - 1 - i) * DAY).toISOString().slice(0, 10), usd: (end / Math.min(days, 31)).toFixed(2) }));
    return trpc({ indicator: 'indicator_not_tax_advice', from: new Date(from).toISOString(), to: new Date(to).toISOString(), interval, includeTransfers: true, points, periodUsd: end.toFixed(2), feesUsd: paid.toFixed(2), byAsset: pnlRows.map(([key, usd]) => ({ key, usd: usd.toFixed(2) })), byMarket: [{ key: 'held', usd: (end - won).toFixed(2) }, ...sales.map((x) => ({ key: x.market, usd: x.realizedUsd }))], byDay, utcOffsetMinutes: ask.utcOffsetMinutes ?? 0, residuals: [] });
  },
  '/api/v1/venue/funding-payments': (u) => { const since = Date.parse(u.searchParams.get('since') ?? '') || 0; return venue(OPEN.flatMap(([b, side, size], k) => Array.from({ length: 6 }, (_, i) => ({ paymentId: `demo-funding-${b}-${i}`, symbol: `${b}-PERP`, side, size: String(size), markPrice: null, rate: '0.0000125', amount: ((side === 'long' ? -1 : 1) * size * coin[b][1] * 0.0000125 * (1 + i * 0.2)).toFixed(4), asset: 'USDC', periodAt: at((i * 9 + k + 1) * HOUR) }))).filter((p) => Date.parse(p.periodAt) >= since)); },
});
// Reads the wallet room has an answer for, given to every room (the demo world only answers them on /wallet).
const WALLET_EVERYWHERE = new Set(['/api/protocol/trpc/amm.pairs', '/api/protocol/trpc/portfolio.read', '/api/protocol/trpc/chainStatus', '/api/indexer/trpc/explorer.address.txs', '/api/v1/venue/vault-holdings', '/api/v1/venue/staking-account']);
const NO_LOTS = { method: 'FIFO', preview: false, choices: { status: 'saved', accountMethod: null, assetMethods: [], days: [], picks: [], includeTransfers: null }, indicator: 'indicator_not_tax_advice', assets: [], sales: [], lots: [], realizedUsd: '0', includeTransfers: true, feesUsd: '0', termRule: { status: 'unset', code: 'tax.term_rule_unset' }, residuals: [] };
const NEW = {
  '/api/agents/trpc/own.list': () => trpc([]),
  '/api/tax/trpc/lotBook': () => trpc(NO_LOTS), '/api/tax/trpc/missingBasis': () => trpc({ items: [] }),
  '/api/bank/trpc/spaces.list': () => trpc([]), '/api/bank/trpc/cards.list': () => trpc([]), '/api/protocol/trpc/venueWallet.status': () => trpc({ connections: [], made: null }),
  '/api/protocol/trpc/embeddedWallet.status': () => trpc({ provider: { id: 'test', displayName: 'TEST wallet provider', test: true, capabilities: { export: true, recovery: true } }, wallet: null, gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' } }),
};
const told = (href) => demoAnswer(href, 'GET', null, { signedIn: true, room: '/uc/account' })?.json?.result?.data;
const SUBS = [['Basis desk', 'derivatives', 'Funding carry on majors', 3], ['Long-term spot', 'spot', null, 40], ['Grid bots', 'standard', 'Range bots on SOL and HYPE', 90]];
const EVERYONE = {
  '/api/identity/trpc/membership.offer': () => trpc({ offered: false, code: 'identity.membership_not_offered' }),
  '/api/identity/trpc/profile.get': () => trpc({ displayName: 'Test Friend', locale: 'en', region: 'DE', version: 1 }),
  '/api/bank/trpc/eligibility.get': () => trpc({ rules: { countries: ['DE', 'FR', 'NL', 'ES', 'IT', 'AT'], entityTypes: ['individual', 'company'], productRestrictions: [] }, verdict: null }),
  '/api/identity/trpc/accountAppeal.mine': () => trpc({ windowDays: 30, appeals: [] }),
};
const BUSY_PERSON = {
  '/api/identity/trpc/subAccounts.list': () => trpc(SUBS.map(([label, kind, purpose, days], i) => ({ id: `5ab0000${i}-0000-4000-8000-00000000000${i}`, label, purpose, revoked: false, frozen: false, kind, nickname: null, createdAt: at(days * DAY) }))),
};
const NEW_PERSON = {
  '/api/identity/trpc/kyc.status': () => trpc({ tier: 'none', tradingOnly: false, records: [] }),
  '/api/identity/trpc/webauthn.list': () => trpc([]),
  '/api/identity/trpc/apiKeys.list': () => trpc([]),
  '/api/identity/trpc/subAccounts.list': () => trpc([]),
  '/api/identity/trpc/kyc.history': () => trpc({ cases: [] }),
  '/api/identity/trpc/kyc.tradingChecks.read': () => trpc({ state: 'not_run', country: null, listSet: true }),
  '/api/identity/trpc/kyc.levels.describe': () => { const d = told('/api/identity/trpc/kyc.levels.describe?input=%7B%7D'); return d && trpc({ ...d, held: 'none', levels: d.levels.map((l) => ({ ...l, current: l.level === 'none' })) }); },
  '/api/identity/trpc/kyc.capabilities.get': () => { const d = told('/api/identity/trpc/kyc.capabilities.get'); return d && trpc({ ...d, capabilities: d.capabilities.map((c) => ({ ...c, state: 'unrequested', changedAt: null })) }); },
};
// refused: the busy person, who froze their own account two hours ago; trading, sends and new keys are refused.
const BLOCKED = ['trade', 'withdraw_to_address', 'add_withdrawal_address', 'create_api_key'];
const REFUSED_PERSON = {
  '/api/identity/trpc/accountStatus.mine': () => trpc({ state: 'frozen_self', reasonCode: 'temporary', since: at(2 * HOUR), restrictions: [{ kind: 'self_freeze', reasonCode: 'temporary', since: at(2 * HOUR), blocks: BLOCKED, lift: { by: 'owner_after_wait', availableAt: at(-22 * HOUR) }, capability: null, owner: null }], canStill: ['sign_in', 'change_password', 'change_signin_methods', 'reset_password', 'reset_second_factor', 'add_recovery_keys'], cannot: BLOCKED.map((action) => ({ action, kind: 'self_freeze' })) }),
};
const MINE = { busy: { ...EVERYONE, ...BUSY_PERSON }, new: { ...EVERYONE, ...NEW_PERSON }, refused: { ...EVERYONE, ...BUSY_PERSON, ...REFUSED_PERSON } };
const T = (data) => ({ result: { data } });
const inputOf = (u) => { try { return JSON.parse(u.searchParams.get('input') ?? '{}') ?? {}; } catch { return {}; } };
const KEYS = {
  '7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d': { name: 'Grid bot', prefix: 'ifc_7Qd2f3', scopes: ['trade:read', 'trade:write'], ips: ['203.0.113.24', '203.0.113.25'], created: '2026-10-06T09:00:00.000Z', ends: '2027-01-06T09:00:00.000Z', used: '2026-10-21T10:00:00.000Z', sign: true, idle: 30 * 86400 },
  '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e': { name: 'Tax export', prefix: 'ifc_2Mx99b', scopes: ['trade:read'], ips: [], created: '2026-10-09T09:00:00.000Z', ends: null, used: '2026-10-20T08:00:00.000Z', sign: false, idle: null },
  '55555555-5555-4555-8555-555555555555': { name: 'My assistant', prefix: 'ifc_K41p0e', scopes: ['trade:read', 'trade:write'], ips: [], created: '2026-10-08T09:00:00.000Z', ends: '2026-11-08T09:00:00.000Z', used: '2026-10-21T11:46:00.000Z', sign: true, idle: null, kind: 'agent' },
};
const keyRecord = (id) => {
  const k = KEYS[id] ?? KEYS['7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d'];
  return { id, name: k.name, prefix: k.prefix, mode: 'live', scopes: k.scopes, ipAllowlist: k.ips, requireSignature: k.sign, createdAt: k.created, expiresAt: k.ends, lastUsedAt: k.used, revoked: false, revokedAt: null, revokedBy: null, revokeReason: null, accountId: null, kind: k.kind ?? 'personal' };
};
const SCOPES = [
  ['trade:read', 'read', true, null], ['trade:write', 'write', true, null], ['ledger:read', 'read', true, null], ['copy:lead', 'write', true, null],
  ['copy:follow', 'write', true, null], ['tax:read', 'read', true, null], ['identity:write', 'write', false, 'interactive_only'], ['ledger:write', 'write', false, 'step_up_only'],
].map(([scope, access, onKey, blockedBy]) => ({ scope, access, onKey, blockedBy }));
// TEST: the help lane's busy answers. A person with eight requests in every state, and a status page with 90 days of readings.
const MIN = 60_000;
const supportRows = (u) => {
  const told = demoAnswer(u.href, 'GET', null, { signedIn: true, room: '/support/tickets' })?.json?.result?.data;
  const owner = Array.isArray(told) && told[0] ? told[0].userId : null;
  if (!owner) return null;
  const agent = '5a7c1b20-1111-4111-8111-000000000001';
  const row = (seed, subject, category, status, customerStatus, assigneeId, opened, active) => ({
    id: `${seed}-4821-4821-8821-482148214821`, userId: owner, category, subject, body: subject, status, customerStatus, assigneeId,
    createdAt: at(opened * MIN), updatedAt: at(active * MIN),
  });
  return trpc([
    ...told,
    row('1c4e9a02', 'Withdrawal to my wallet still pending after two hours', 'deposit_withdraw', 'open', 'open', null, 140, 95),
    row('2d5f0b13', 'Passkey stopped working on my new phone', 'account', 'pending', 'open', agent, 60 * 30, 60 * 6),
    row('3e6a1c24', 'Fee on my ETH-PERP close looks higher than the schedule', 'trading', 'pending', 'awaiting_reply', agent, 60 * 52, 60 * 20),
    row('4f7b2d35', 'Text message claiming to be INTAFACED support', 'phishing', 'on_hold', 'open', agent, 60 * 24 * 4, 60 * 24 * 2),
    row('5a8c3e46', 'Export of my trades for the tax year', 'other', 'resolved', 'solved', agent, 60 * 24 * 9, 60 * 24 * 6),
    row('6b9d4f57', 'A withdrawal I sent on the wrong network, and what happens to it now that the exchange has not credited it', 'trading', 'closed', 'solved', agent, 60 * 24 * 40, 60 * 24 * 33),
  ]);
};
const statusRows = () => {
  const now = DEMO_NOW;
  const day = (i) => new Date(now - (89 - i) * DAY).toISOString().slice(0, 10);
  const parts = [
    ['trading-desk', 'Trading desk', 'Trading', [14, 47], 'operational'],
    ['order-placement', 'Order placement', 'Trading', [9, 47, 73, 89], 'degraded'],
    ['market-data', 'Market data', 'Trading', [], 'operational'],
    ['money-moves', 'Deposits and withdrawals', 'Money', [22, 61, 75], 'operational'],
    ['wallet', 'Wallet and passkeys', 'Money', [0, 20, 74], 'operational'],
    ['spending', 'Spending account', 'Money', [13, 14, 85], 'operational'],
    ['api', 'API and streams', 'Developers', [61], 'operational'],
    ['email', 'Email updates', 'Developers', [42, 66], 'operational'],
  ];
  const open = 'b1c2d3e4-0000-4000-8000-000000000001', past = 'b1c2d3e4-0000-4000-8000-000000000002';
  return trpc({
    asOf: at(MIN), revision: 7,
    settings: { componentCap: 20, stalenessSeconds: 300, uptimeDays: 90, challengeBits: 16, subscribeRatePerHour: 5 },
    overall: 'degraded',
    components: parts.map(([id, name, group, faults, state]) => ({
      id, name, group, source: null, state, basis: 'reading',
      reading: { state, observedAt: at(MIN), source: 'TEST probe' }, incidentId: id === 'order-placement' ? open : null,
      uptime: Array.from({ length: 90 }, (_, i) => ({ date: day(i), state: i < 6 && id === 'spending' ? null : faults.includes(i) ? (i % 2 ? 'partial_outage' : 'degraded') : 'operational' })),
    })),
    incidents: [
      { id: open, title: 'Order updates arrive late on ETH-PERP', impact: 'minor', components: ['order-placement', 'trading-desk'], openedAt: at(42 * MIN), resolvedAt: null,
        updates: [
          { id: 'o1', body: 'Fills reach the desk up to 40 s late. Orders are placed on time.', impact: 'minor', publishedAt: at(42 * MIN), resolves: false },
          { id: 'o2', body: 'The venue is restarting its stream. We are watching it.', impact: 'minor', publishedAt: at(18 * MIN), resolves: false },
        ] },
      { id: past, title: 'Withdrawals queued for 25 minutes', impact: 'major', components: ['money-moves'], openedAt: at(3 * DAY + 80 * MIN), resolvedAt: at(3 * DAY + 55 * MIN),
        updates: [
          { id: 'p1', body: 'Withdrawals are queued. No money has left any account.', impact: 'major', publishedAt: at(3 * DAY + 80 * MIN), resolves: false },
          { id: 'p2', body: 'The queue is empty. Every queued withdrawal was sent.', impact: 'none', publishedAt: at(3 * DAY + 55 * MIN), resolves: true },
        ] },
    ],
  });
};
// ── lane learn: the inbox, price alerts and the Academy for the lab accounts (simulated, TEST only) ──
const ME = '00000000-0000-4000-8000-000000000001';
const MK = { 'BTC/USDT': '5e1e398d-9cbe-459c-9fe6-d6375515800b', 'BTC/USDC': '4d677d70-9239-414f-906b-7623ee99c6e6', 'ETH/USDT': '279122cf-4c8b-406b-aa14-1ded010374d7', 'ETH/USDC': '72661f06-1b4a-45dc-a88a-0c8922eeb25a', 'IFC/USDT': '13fa5c01-93bf-4aeb-a9df-a4bcd73feb75' };
const uid = (i) => `7e57${String(i).padStart(4, '0')}-0000-4000-8000-${String(i).padStart(12, '0')}`;
const note = (i, kind, mins, severity, read, title, body, href = null, params = {}) => ({ id: uid(i), userId: ME, kind, titleKey: `notify.${kind}.title`, bodyKey: `notify.${kind}.body`, title, body, params, href, severity, sourceSubject: `notify.${kind}`, sourceIdempotencyKey: `lab:${kind}:${i}`, readAt: read ? at(mins * 60_000 - 60_000) : null, createdAt: at(mins * 60_000) });
const INBOX = [
  note(1, 'alert.price.fired', 4, 'action', false, 'BTC/USDT crossed above 64,900', 'BTC/USDT reached 64,937.11 USDT. Your alert fired once and is now done.', '/notifications?view=alerts'),
  note(2, 'trade.fill', 22, 'info', false, 'Order filled', '', null, { marketId: MK['BTC/USDT'], side: 'buy', qty: '0.15', price: '64880.50' }),
  note(3, 'trade.margin_use', 74, 'critical', false, 'Margin use is above 60%', 'Your cross margin use reached 62% of equity. Add funds or reduce a position to keep clear of liquidation.', '/trade/positions'),
  note(4, 'trade.venue.deposit', 180, 'info', false, 'Deposit credited', '', null, { amount: '1000', asset: 'USDC' }),
  note(5, 'identity.security.new_device', 540, 'action', true, 'New sign-in on Chrome, macOS', 'Denpasar, Indonesia. If this was not you, open Security and sign out everywhere.', '/uc/safe'),
  note(6, 'trade.order.terminal', 1260, 'info', true, 'Order cancelled', '', null, { marketId: MK['ETH/USDT'], side: 'sell', qty: '2', price: '2640', status: 'cancelled', filledQty: '0.5' }),
  note(7, 'support.reply', 1380, 'action', false, 'Support replied to your request', 'Deposit not showing · #7A2C4821. Read the reply and answer in the same request.', '/support'),
  note(8, 'trade.fill', 1500, 'info', true, 'Order filled', '', null, { marketId: MK['ETH/USDC'], side: 'buy', qty: '2.4', price: '2560.20' }),
  note(9, 'pay.transfer_received', 1620, 'info', true, 'You received 250 USDC', 'From @mara.k with the note “rent split”. It is in your available balance.', '/money/activity'),
  note(10, 'trade.venue.withdrawal', 1700, 'info', true, 'Withdrawal sent', '250 USDC left for 0x41d0…7e2c. The network confirmed it.', '/money/activity'),
  note(11, 'alert.price.fired', 4300, 'action', true, 'ETH/USDT crossed below 2,550', 'ETH/USDT reached 2,548.30 USDT. Your alert fires again on the next crossing.', '/notifications?view=alerts'),
  note(12, 'identity.rank.updated', 5200, 'info', true, 'Rank updated', ''),
  note(13, 'trade.venue.deposit', 5760, 'info', true, 'Deposit credited', '', null, { amount: '2500', asset: 'USDC' }),
  note(14, 'identity.security.api_key_created', 7300, 'action', true, 'API key created', 'A read-only key ending 7f3a was created. Revoke it in Security if you did not make it.', '/uc/safe'),
  note(15, 'trade.fill', 8000, 'info', true, 'Order filled', '', null, { marketId: MK['IFC/USDT'], side: 'buy', qty: '1200', price: '1.0031' }),
  note(16, 'identity.kyc.approved', 8640, 'action', true, 'Verification approved', ''),
];
const alert = (i, market, direction, condition, target, status, mins, extra = {}) => ({ id: uid(100 + i), userId: ME, marketId: MK[market], kind: 'price', direction, targetPrice: target, status, firedAt: null, createdAt: at(mins * 60_000), condition, frequency: 'once', fireCount: 0, lastFiredAt: null, updatedAt: at(mins * 60_000), source: 'mark', channels: null, webhookUrl: null, name: null, message: null, expiresAt: null, extras: [], stopReason: null, ...extra });
const ALERTS = [
  alert(1, 'BTC/USDT', 'above', 'greater_than', '66000', 'active', 2900, { name: 'BTC breakout' }),
  alert(2, 'BTC/USDT', 'below', 'crossing_down', '62500', 'active', 9000, { frequency: 'every_crossing', fireCount: 2, lastFiredAt: at(3 * DAY), name: 'BTC support' }),
  alert(3, 'ETH/USDT', 'above', 'greater_than', '2700', 'active', 1400, { channels: ['email'] }),
  alert(4, 'ETH/USDC', 'below', 'less_than', '1450', 'active', 700, { expiresAt: at(-6 * DAY) }),
  alert(5, 'IFC/USDT', 'above', 'crossing', '1.0100', 'stopped', 3000, { stopReason: 'burst', frequency: 'every_crossing', fireCount: 10, lastFiredAt: at(20 * HOUR) }),
  alert(6, 'BTC/USDC', 'above', 'greater_than', '65200', 'active', 200),
  alert(7, 'BTC/USDT', 'above', 'greater_than', '64900', 'fired', 600, { firedAt: at(4 * 60_000) }),
  alert(8, 'ETH/USDT', 'below', 'crossing_down', '2550', 'fired', 8000, { firedAt: at(4300 * 60_000) }),
  alert(9, 'BTC/USDC', 'above', 'greater_than', '70000', 'expired', 20000, { expiresAt: at(2 * DAY) }),
];
const TRIGGERS = [
  { seq: 3, alertId: uid(107), marketId: MK['BTC/USDT'], condition: 'greater_than', targetPrice: '64900', markPrice: '64937.11', firedAt: at(4 * 60_000), notificationId: uid(1), deliveries: [{ channel: 'inapp', status: 'accepted', attempts: 1, attemptedAt: at(4 * 60_000), acceptedAt: at(4 * 60_000), refusalCode: null }], webhook: null },
  { seq: 2, alertId: uid(108), marketId: MK['ETH/USDT'], condition: 'crossing_down', targetPrice: '2550', markPrice: '2548.30', firedAt: at(4300 * 60_000), notificationId: uid(11), deliveries: [{ channel: 'inapp', status: 'accepted', attempts: 1, attemptedAt: at(4300 * 60_000), acceptedAt: at(4300 * 60_000), refusalCode: null }], webhook: null },
  { seq: 1, alertId: uid(102), marketId: MK['BTC/USDT'], condition: 'crossing_down', targetPrice: '62500', markPrice: '62488.40', firedAt: at(3 * DAY), notificationId: null, deliveries: [], webhook: null },
];
const SPINE = JSON.parse(readFileSync(new URL('../../crates/svc-academy/src/curriculum/spine.json', import.meta.url), 'utf8')).items
  .map((x) => ({ ...x, estimatedMinutes: Math.max(4, Math.ceil(x.body.split(/\s+/).length / 180)) })).sort((a, b) => a.order - b.order);
const summary = ({ slug, title, kind, path, order, summary: s, estimatedMinutes }) => ({ slug, title, kind, path, order, summary: s, estimatedMinutes });
const PATHS = ['foundations', 'markets', 'builder', 'sovereign'];
const COURSE = { foundations: 'Risk, sizing and the habits that keep an account alive, before any chart.', markets: 'How a book, a spread and a session really behave when you trade them.', builder: 'Automation with a kill switch, logs and a preflight before anything runs live.', sovereign: 'Custody, withdrawals and limits: owning your keys without losing them.' };
const inPath = (path) => SPINE.filter((x) => x.path === path);
const DONE = new Set(['foundations-risk-first', 'foundations-order-types', 'foundations-invalidation-first']);
const ACADEMY = {
  publicCourses: () => PATHS.map((slug) => ({ slug, items: inPath(slug).length, estimatedMinutes: inPath(slug).reduce((s, x) => s + x.estimatedMinutes, 0) })),
  publicCourse: (input) => ({ slug: input.slug, summary: COURSE[input.slug] ?? null, instructor: null, outcomes: [], certificate: null, syllabus: inPath(input.slug).map((x) => ({ ...summary(x), type: x.kind === 'workbook' ? 'assignment' : 'lesson' })) }),
  curriculum: (input) => SPINE.filter((x) => (!input?.path || x.path === input.path) && (!input?.kind || x.kind === input.kind)).slice(0, input?.limit ?? 100).map(summary),
  curriculumItemLocalized: (input) => { const x = SPINE.find((i) => i.slug === input.slug); return x ? { ...x, locale: 'en', fellBack: false, i18nStrategy: 'English is the source; other languages follow it.' } : null; },
  courseOutline: (input) => { const x = SPINE.find((i) => i.slug === input.itemSlug); if (!x) return null; const all = inPath(x.path); return { slug: x.path, items: all.map((i, n) => ({ slug: i.slug, title: i.title, kind: i.kind, type: i.kind === 'workbook' ? 'assignment' : 'lesson', state: DONE.has(i.slug) ? 'completed' : i.slug === input.itemSlug ? 'started' : 'unlocked', lock: null, missing: [], opensAt: null, rule: 'view', ruleMet: DONE.has(i.slug), completedAt: DONE.has(i.slug) ? at((n + 2) * DAY) : null })) }; },
  myLearning: () => [{ slug: 'foundations', status: 'in_progress', enrolledAt: at(12 * DAY), startsAt: null, items: inPath('foundations').length, completed: DONE.size, firstItemSlug: inPath('foundations')[0].slug, resumeItemSlug: 'foundations-position-sizing' }],
  publicCurriculumItem: (input) => SPINE.find((i) => i.slug === input.slug) ?? null,
  publicCurriculumRelated: (input) => { const x = SPINE.find((i) => i.slug === input.slug); return x ? inPath(x.path).filter((i) => i.slug !== x.slug).slice(0, input.limit ?? 4).map(summary) : []; },
  itemVideo: (input) => ({ itemSlug: input.itemSlug, videoSlug: null }),
  myCerts: () => [],
  myCompletions: () => ({ items: [...DONE].map((itemSlug, n) => ({ itemSlug, completedAt: at((n + 2) * DAY) })), nextCursor: null }),
  videos: () => [],
  touchLesson: (input) => ({ lastItemSlug: input?.slug ?? null }),
  certProgress: (input) => { const need = inPath('foundations').map((x) => x.slug); return { userId: ME, certId: input.certId, title: 'Foundations certificate', requiredCount: need.length, completedCount: DONE.size, ratio: `${DONE.size}/${need.length}`, missingItemSlugs: need.filter((s) => !DONE.has(s)), complete: false, granted: false, grantIdempotencyKey: null }; },
  certDefinitions: () => [{ id: 'foundations-v1', title: 'Foundations certificate', requiredItemSlugs: inPath('foundations').map((x) => x.slug) }],
};
const MINE_ONLY = new Set(['myLearning', 'certProgress', 'myCerts', 'touchLesson', 'myCompletions']);
const academy = (u, mine) => { const proc = u.pathname.split('/').at(-1); if (!ACADEMY[proc] || (!mine && MINE_ONLY.has(proc))) return null; const out = ACADEMY[proc](JSON.parse(u.searchParams.get('input') ?? 'null')); return out === null ? null : trpc(out); };
const BUSY = {
  '/api/notify/trpc/notify.list': (u) => { const input = JSON.parse(u.searchParams.get('input') ?? '{}'); const items = INBOX.filter((x) => !input.unreadOnly || !x.readAt); return trpc({ items: items.slice(0, input.limit ?? 20), nextCursor: null }); },
  '/api/notify/trpc/notify.deliveries': (u) => { const input = JSON.parse(u.searchParams.get('input') ?? '{}'); const n = INBOX.find((x) => x.id === input.notificationId); if (!n) return trpc([]); const when = n.createdAt; const rows = [{ channel: 'inapp', status: 'accepted', attempts: 1, attemptedAt: when, acceptedAt: when, refusalCode: null }]; if (n.severity !== 'info') rows.push({ channel: 'email', status: 'accepted', attempts: 1, attemptedAt: when, acceptedAt: when, refusalCode: null }); if (n.severity === 'critical') rows.push({ channel: 'push', status: 'refused', attempts: 1, attemptedAt: when, acceptedAt: null, refusalCode: 'push.no_device' }); return trpc(rows); },
  '/api/notify/trpc/telegram.status': () => trpc({ state: 'off', reason: 'notify.telegram_token_unset' }),
  '/api/notify/trpc/notify.unreadCount': () => trpc({ count: INBOX.filter((x) => !x.readAt).length }),
  '/api/notify/trpc/notify.alerts': () => trpc({ items: ALERTS, evaluation: { markSource: 'live', canFire: true, code: null } }),
  '/api/notify/trpc/notify.alertTriggers': () => trpc({ retentionDays: 30, items: TRIGGERS }),
  '/api/notify/trpc/notify.alertQuota': () => trpc({ kind: 'price', used: ALERTS.filter((a) => a.status === 'active' || a.status === 'stopped').length, max: 25, burst: { windowMinutes: 60, maxTriggers: 10 }, maxConditions: 3 }),
  '/api/notify/trpc/notify.watchlistAlerts': () => trpc({ items: [] }),
  '/api/notify/trpc/notify.alertWebhookPolicy': () => trpc({ ports: [443], retrySeconds: [30, 120, 600], timeoutMs: 5000 }),
};
const NEW_NOTIFY = {
  '/api/notify/trpc/notify.list': () => trpc({ items: [], nextCursor: null }),
  '/api/notify/trpc/notify.unreadCount': () => trpc({ count: 0 }),
  '/api/notify/trpc/telegram.status': () => trpc({ state: 'off', reason: 'notify.telegram_token_unset' }),
  '/api/notify/trpc/notify.alerts': () => trpc({ items: [], evaluation: { markSource: 'live', canFire: true, code: null } }),
  '/api/notify/trpc/notify.alertTriggers': () => trpc({ retentionDays: 30, items: [] }),
  '/api/notify/trpc/notify.alertQuota': () => trpc({ kind: 'price', used: 0, max: 25, burst: { windowMinutes: 60, maxTriggers: 10 }, maxConditions: 3 }),
  '/api/notify/trpc/notify.watchlistAlerts': () => trpc({ items: [] }),
  '/api/notify/trpc/notify.alertWebhookPolicy': () => trpc({ ports: [443], retrySeconds: [30, 120, 600], timeoutMs: 5000 }),
};
const UNPUBLISHED = { error: { message: 'academy.assessment_unpublished', code: -32012, data: { code: 'PRECONDITION_FAILED', httpStatus: 412, path: 'assessment.get' } } };

const VEC = { method: 'POST', path: '/api/v1/trade/orders', timestamp: '1767225600', nonce: 'test-vector-nonce-0001', body: '{"symbol":"TEST-USD","side":"buy","type":"limit","price":"1.00","quantity":"1"}', secret: 'ifs_TEST_published_vector_secret_signs_nothing_real' };
const vecSha = createHash('sha256').update(VEC.body).digest('hex');
const vecCanon = ['INTAFACED-REQ-V1', VEC.method, VEC.path, VEC.timestamp, VEC.nonce, vecSha].join('\n');
export const EXTRA = {
  '/api/v1/venue/arrivals': (u, { signedIn, world }) => (signedIn && (world === 'busy' || world === 'new') ? { venueId: VENUE, asOf: at(0), value: world === 'busy' ? [{ arrivalId: 'TEST-in-busy-1', kind: 'transfer_in', asset: 'USDC', amount: '500', accountFee: '0', arrivedAt: at(6 * DAY) }] : [] } : null),
  '/api/support/trpc/listMine': (u, { signedIn, world }) => (signedIn && world === 'busy' ? supportRows(u) : null),
  '/api/notify/trpc/statusPage.read': (u, { world }) => (world === 'busy' ? statusRows() : null),
  '/api/identity/trpc/requestSigningPolicy': () => T({ version: 'INTAFACED-REQ-V1', windowSeconds: 30, headers: { timestamp: 'x-intafaced-request-timestamp', nonce: 'x-intafaced-request-nonce', signature: 'x-intafaced-request-signature' }, vector: { ...VEC, bodySha256: vecSha, canonical: vecCanon, signature: createHmac('sha256', VEC.secret).update(vecCanon).digest('hex') } }),
  '/api/edge/rate-limits/costs': () => ({ asOf: at(0), costs: [{ route: '* /', cost: 1 }, { route: 'POST /api/v1/venue/submit', cost: 2 }], edgeLimit: { max: 1200, windowMs: 60_000 } }),
  '/api/identity/trpc/developerKeys.get': (u) => T({ key: keyRecord(inputOf(u).keyId), requireNonEmptyIpAllowlist: false, idleExpirySeconds: KEYS[inputOf(u).keyId]?.idle ?? null }),
  '/api/identity/trpc/developerKeys.rotationRequest': () => T({ request: null }),
  '/api/identity/trpc/developerKeys.scopes': () => T({ scopes: SCOPES }),
};
const NEW_SECURITY = {
  '/api/identity/trpc/factorStatus': () => T({ password: true, authenticator: { on: false, label: null }, passkeys: { count: 0, kinds: { platform: 0, cross_device: 0, security_key: 0, unknown: 0 } }, recoveryCodesLeft: 0, secondStepRequired: { floor: ['money_out', 'security_change'], policy: null }, checklist: [] }),
  '/api/identity/trpc/signinMethods': () => T({ password: true, emailCode: { on: true, address: 'new@example.com', proved: true }, passkeys: 0, wallets: [], providers: [], phone: null }),
  '/api/identity/trpc/listPasskeys': () => T({ passkeys: [], maxPerAccount: 10, secondStep: false }),
  '/api/identity/trpc/totpManage.status': () => T({ enabled: false, label: null, enrolledAt: null, recoveryCodesLeft: 0 }),
  '/api/identity/trpc/profile.antiPhishing.get': () => T({ code: null, updatedAt: null }),
  '/api/identity/trpc/securityLog': () => T({ events: [{ kind: 'account_made', at: at(40 * 60_000), userAgent: null, label: null }, { kind: 'email_verified', at: at(38 * 60_000), userAgent: null, label: null }, { kind: 'signed_in', at: at(37 * 60_000), userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36', label: 'password' }], passwordChangedAt: null, lastMail: null }),
  '/api/identity/trpc/listSessions': (u) => T({ userId: inputOf(u).userId, sessions: [{ id: '11111111-1111-4111-8111-111111111111', familyId: '11111111-1111-4111-8111-111111111111', createdAt: at(37 * 60_000), lastUsedAt: at(0), device: null, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36', ip: null, country: 'ID', isCurrent: true, revoked: false }], nextCursor: null }),
  '/api/identity/trpc/trustedDevices.list': () => T({ check: 'off', devices: [], waiting: [] }),
  '/api/identity/trpc/developerKeys.list': () => T({ keys: [], cap: { limit: 3, live: 0 } }),
  '/api/trade/trpc/staffAccess.mine': () => T({ rows: [] }),
};

const M = '/api/mining/trpc/';
const RIGS = [['rig-01', '412.6', 3 * DAY], ['rig-02', '398.1', 9 * DAY], ['rig-03', '127.4', 21 * DAY], ['rig-04', null, 30 * DAY], ['garage-solo', '64.9', 2 * DAY]];
const WINDOWS = Array.from({ length: 14 }, (_, i) => ({ windowId: `w-${String(4180 - i)}`, at: (i + 1) * 6 * HOUR }));
const MINING = {
  [M + 'workers.mine']: () => trpc({ asOf: at(0), windowMinutes: 60, defaultDifficulty: '16384', defaultDifficultyReason: null, nextCursor: null,
    workers: RIGS.map(([name, rate, ago], i) => ({ id: `wk-${i + 1}`, name, createdAt: at(ago), hashrate: rate, hashrateReason: rate ? null : 'no_shares_in_window', minDifficulty: i === 1 ? '32768' : null, mode: name.includes('solo') ? 'solo' : 'pooled' })) }),
  [M + 'pow']: () => trpc({ status: 'published', dimension: 512, targetBits: 20, testnet: true }),
  [M + 'shares.mine']: () => trpc({ asOf: at(0), windows: WINDOWS.slice(0, 8).map((w, i) => ({ windowId: w.windowId, rejectedCount: [3, 0, 1, 7, 2, 0, 0, 4][i], soloCount: [12, 9, 14, 6, 11, 10, 13, 8][i] })) }),
  [M + 'windows.pending']: () => trpc({ asOf: at(0), windows: [
    { windowId: 'w-4181', assetId: 'BTC', callerWeight: '1840512', totalWeight: '96233410', reward: '0.03125', feeBps: 150, estimate: { estimate: true, estimatedGross: '0.00059766' } },
    { windowId: 'w-4182', assetId: 'BTC', callerWeight: '402118', totalWeight: null, reward: null, feeBps: 150, estimate: null }] }),
  [M + 'payouts.mine']: () => trpc({ asOf: at(0), nextCursor: null, payouts: WINDOWS.map((w, i) => ({ windowId: w.windowId, minerId: 'wk-1', assetId: 'BTC',
    amount: i === 5 ? null : (0.00048 + ((i * 37) % 11) * 0.000021).toFixed(8), amountReason: i === 5 ? 'mining.window_no_credit' : null,
    paidAt: i === 0 ? null : at(w.at), ledgerTransactionId: i === 0 ? null : `ltx_${String(9000 + i)}`, ledgerReason: i === 0 ? 'mining.ledger_tx_unrecorded' : null })) }),
  [M + 'terms']: () => trpc({ feeBps: 150, feeReason: null, windowSize: 600, windowSizeReason: null }),
  [M + 'overview']: () => trpc({ version: '3', what: 'A TEST pool: rigs send shares, each window pays out by weight.', coin: 'TEST BTC', hardware: 'CPU and GPU rigs that speak Stratum', revenueSplit: 'By share weight in each window, after the pool fee', notSupported: 'Merged mining, FPPS' }),
  [M + 'connection']: () => trpc({ host: 'pool.test.invalid', port: '3333', secureUrl: 'stratum+ssl://pool.test.invalid:3334', accountId: 'acct-7e2c41', workerNamePattern: '<account>.<rig>' }),
  [M + 'minerSecret.status']: () => trpc({ issuedAt: at(12 * DAY) }),
  '/api/mining/health': () => ({ ok: true, service: 'svc-mining-pool', ledger: { status: 'configured', code: 'ok' }, pg: { status: 'configured', code: 'ok' }, jobs: ['payout-window'] }),
};

const AGENTS_MORE = {
  '/api/agents/trpc/own.assistant.state': () => trpc({ engine: null }),
  '/api/agents/trpc/own.catalogue': () => trpc({
    templates: [...['grid-trader', 'dca-buyer', 'rebalancer', 'stop-guard'].map((id) => ({ id, tools: ['trade.quote'] })), { id: 'service-starter', tools: ['trade.quote', 'support.article.read'] }, { id: 'blank', tools: [] }],
    tools: [
      { name: 'trade.quote', module: 'trade', movesMoney: false, dataClass: 'market_data', shape: null, refusals: [] },
      { name: 'support.article.read', module: 'support', movesMoney: false, dataClass: 'own_data', shape: null, refusals: [] },
    ] }),
};

/* Pages nobody else covered (22 Dec): the rulebook, the security page, partner settings, the referral window and one asset's entries. */
const RULES = [['part', 'Who may take part', 'Anyone with a verified account in a country we serve. A company needs a business account.'], ['orders', 'How orders match', 'Best price first, then the earliest order at that price. A resting order keeps its place until its size grows.'], ['cancel', 'How orders cancel', 'You can cancel an open order at any time. A filled part stays filled.'], ['liquidation', 'Liquidation', 'A position closes when its margin falls under the maintenance margin. The fee is on the fee page.'], ['data', 'Market data', 'Prices, trades and the book are public. A price we do not know is left blank.']].map(([id, title, body]) => ({ id, title, body: `TEST. ${body}` }));
const rule = (version, status, ago, supersedes, changedSections) => ({ version, status, effectiveAt: at(ago), publishedAt: at(ago + 14 * DAY), supersedes, changedSections, sections: RULES });
const ENTRY = [['deposit', 'debit', '1250.00', 3 * HOUR, null], ['order', 'credit', '412.50', 7 * HOUR, '0.41'], ['order', 'debit', '1884.20', DAY, '1.88'], ['transfer', 'credit', '250.00', DAY + 5 * HOUR, '0'], ['order', 'credit', '96.04', 2 * DAY, '0.09'], ['deposit', 'debit', '5000.00', 6 * DAY, '0'], ['order', 'debit', '743.10', 8 * DAY, '0.74'], ['transfer', 'credit', '1200.00', 9 * DAY, null], ['deposit', 'debit', '2400.00', 15 * DAY, '0']];
const LEFT = {
  '/api/v1/rulebook': () => ({ published: true, version: '1.2.0', effectiveAt: at(20 * DAY), publishedAt: at(34 * DAY), sections: RULES, upcoming: [{ version: '1.3.0', effectiveAt: at(-12 * DAY) }] }),
  '/api/v1/rulebook/versions': () => ({ current: '1.2.0', versions: [rule('1.3.0', 'upcoming', -12 * DAY, '1.2.0', ['Liquidation']), rule('1.2.0', 'current', 20 * DAY, '1.1.0', ['How orders cancel', 'Market data']), rule('1.1.0', 'superseded', 80 * DAY, null, [])] }),
  '/api/notify/trpc/securityPage.read': () => trpc({ protections: ['tls-inbound', 'tls-outbound', 'passkeys-mldsa', 'sensitive-actions-hybrid', 'pq-account-withdrawal'].map((id, i) => ({ id, checkedAt: at((i + 1) * 40 * 60_000) })) }),
  '/api/ops/trpc/outreach.publicSettings': () => trpc({ joinUrl: null, partnerTerms: null, appStoreUrl: null, revision: 1, updatedAt: at(DAY) }),
  '/api/identity/trpc/affiliates.attachWindow': () => trpc({ state: 'open', accountCreatedAt: at(2 * DAY), windowSeconds: 604800, closesAt: at(-5 * DAY), reopenedAt: null }),
  '/api/identity/trpc/affiliates.myRebind': () => trpc(null),
  '/api/bank/trpc/portfolio.balanceEntries': (u) => { const { assetId = 'USDC' } = askOf(u); const net = ENTRY.reduce((s, [, d, a]) => s + (d === 'debit' ? 1 : -1) * Number(a), 0), held = HELD.find(([b]) => b === assetId)?.[1] ?? 10; const part = (a) => BigInt(Math.round((Number(a) * held * 1e6) / net)); const text = (v) => `${v / 1000000n}.${String(v % 1000000n).padStart(6, '0')}`.replace(/\.?0+$/, ''); const sum = text(ENTRY.reduce((s, [, d, a]) => s + (d === 'debit' ? 1n : -1n) * part(a), 0n)); return trpc({ assetId, entries: ENTRY.map(([reason, direction, amount, ago, fee], i) => ({ entryId: `e-${i}`, txId: `deposit:test:0x${String(9100 + i)}`, accountId: 'main', reason, direction, amount: text(part(amount)), postedAt: at(ago), state: 'completed', fee: fee === null ? null : text(part(fee)) })), nextCursor: null, sumCheck: { ok: true, entriesSum: sum, balance: sum, entryCount: ENTRY.length } }); },
};

// unread-venue, unread-positions, unread-lots, unread-activity: the busy account while one more read does not answer (lane unread2, 22 Dec).
const UNREAD_MORE = {
  'unread-venue': ['/api/v1/venue/balances', '/api/v1/venue/vault-holdings'],
  'unread-positions': ['/api/v1/venue/positions'],
  'unread-lots': ['/api/tax/trpc/lotBook'],
  'unread-activity': ['/api/bank/trpc/activity.list', '/api/v1/venue/fills', '/api/v1/venue/orders/history'],
};

export async function layWorld(page, { signedIn, world: asked }) {
  // unread: the busy account while the published prices do not answer, so no total or holding may be claimed.
  const world = asked === 'unread' || UNREAD_MORE[asked] ? 'busy' : asked;
  await page.route('**/api/**', (route) => {
    const r = route.request(), u = new URL(r.url()), path = u.pathname, method = r.method();
    if (method === 'POST' && signedIn && path === '/api/v1/venue/convert/quote') {
      const b = r.postDataJSON() ?? {}, buy = b.from === 'USDC', base = buy ? b.to : b.from, symbol = `${base}-USDC`, tk = (world === 'small' ? tick.value : tickers)[symbol];
      if (!tk) return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
      const d = coin[base]?.[5] ?? 4, places = coin[base] ? lotDecimals(base) : 0, lot = 10 ** places, best = Number((buy ? tk.ask : tk.bid) ?? tk.last), bound = best * (buy ? 1.005 : 0.995), amount = Number(b.amount);
      const size = buy ? Math.floor((amount / bound) * lot) / lot : amount, worth = size * best;
      const quote = { quoteId: String(b.quoteKey), venueId: VENUE, test: true, owner: b.owner, market: symbol, side: buy ? 'buy' : 'sell', from: b.from, to: b.to,
        spend: String(b.amount), size: size.toFixed(places), maxCost: (size * bound).toFixed(6), bestPrice: { price: best.toFixed(d), asOf: at(0) }, limitPrice: bound.toFixed(d), slippageBps: 50,
        builderFee: buy ? { kind: 'none', reason: 'buy' } : { kind: 'quote_asset', bps: '5', amount: { known: true, value: (worth * 0.0005).toFixed(6) } },
        venueFee: { known: true, asset: buy ? base : 'USDC', amount: (buy ? size * 0.0004 : worth * 0.0004).toFixed(buy ? 8 : 6) },
        fill: { known: true, amount: size.toFixed(places), averagePrice: best.toFixed(d) }, held: false, freshUntil: new Date(Date.now() + 60_000).toISOString(), createdAt: at(0), cashLeg: null };
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quote) });
    }
    if (method === 'POST' && signedIn && world !== 'small' && path === '/api/academy/trpc/touchLesson') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(trpc({ lastItemSlug: null })) });
    if (asked === 'unread' && path === '/api/ops/trpc/valuation.prices') return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'The service did not answer', code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 503 } } }) });
    if (UNREAD_MORE[asked]?.includes(path)) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'The service did not answer', code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 503 } } }) });
    if (method !== 'GET') return route.fallback();
    // Nobody's money sits on INTAFACED's own books at launch, so the coin page adds none of it to the exchange's.
    if (signedIn && ['busy', 'new'].includes(world) && path === '/api/bank/trpc/portfolio.summary' && new URL(page.url()).pathname.startsWith('/coin/'))
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(trpc({ totalUsd: '0.00', change24hUsd: '0.00', cashUsd: '0.00', cryptoUsd: '0.00', priced: [], unpriced: [], asOf: DEMO_NOW, windowStart: null })) });
    const give = (json) => (json ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(json) }) : route.fallback());
    if (world === 'new' && signedIn && NEW_SECURITY[path]) return give(NEW_SECURITY[path](u));
    const keyUse = /^\/api\/edge\/rate-limits\/keys\/([^/]+)\/usage$/.exec(path);
    if (keyUse) return give({ state: 'counted', asOf: at(0), keyId: decodeURIComponent(keyUse[1]), since: at(HOUR), used: 214, refused: 3, remaining: 986, burst: 1200, refillPerMinute: 1200 });
    if (path.startsWith('/api/academy/trpc/') && world !== 'small') { if (path.endsWith('/assessment.get')) return route.fulfill({ status: 412, contentType: 'application/json', body: JSON.stringify(UNPUBLISHED) }); const a = academy(u, signedIn && world === 'busy'); if (a) return give(a); if (signedIn && world === 'new' && path.endsWith('/myLearning')) return give(trpc([])); }
    if (signedIn && world === 'busy' && BUSY[path]) return give(BUSY[path](u));
    if (world === 'busy' && LEFT[path] && (signedIn || !path.includes('/trpc/portfolio'))) return give(LEFT[path](u));
    if (signedIn && world === 'new' && NEW_NOTIFY[path]) return give(NEW_NOTIFY[path](u));
    const extra = EXTRA[path]?.(u, { signedIn, world });
    if (extra) return give(extra);
    if (world === 'busy' && signedIn && MINING[path]) return give(MINING[path](u));
    if (world !== 'small' && signedIn && AGENTS_MORE[path]) return give(AGENTS_MORE[path](u));
    if (signedIn && MINE[world]?.[path]) return give(MINE[world][path](u));
    if (signedIn && world === 'failed' && /^\/api\/(identity|pay|agents|mining|p2p)\/trpc\//.test(path)) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'The service did not answer', code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 503 } } }) });
    if (signedIn && world === 'loading' && /^\/api\/(identity|pay|agents|mining|p2p)\/trpc\//.test(path)) return;
    if (world === 'small') return route.fallback();
    const shared = money(path, u, method);
    if (shared || !signedIn) return give(shared);
    if (world === 'new') return give(NEW[path]?.(u));
    if (account[path]) return give(account[path](u));
    if (WALLET_EVERYWHERE.has(path)) { const told = walletAnswer(u.href, method, { now: DEMO_NOW }); if (told) return give(told.json); }
    return route.fallback();
  });
}
