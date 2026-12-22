// Extra TEST answers for the activity lane: the tax book, funding, arrivals and a few spending-account lines. Simulated data only.
import { DEMO_NOW } from './tests/demo-world/index.mjs';
import { DEMO_WALLET } from './tests/demo-world/wallet.mjs';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const at = (ago) => new Date(DEMO_NOW - ago).toISOString();
const f = (v, d = 2) => (Math.round(v * 10 ** d) / 10 ** d).toFixed(d);
const q = (v) => String(Number(v.toFixed(8)));
const trpc = (data) => ({ result: { data } });
const VENUE = 'hyperliquid-testnet';
const ACCOUNT = `venue:${VENUE}:${DEMO_WALLET.toLowerCase()}`;
const PRICE = { BTC: 58847, ETH: 1658.9, SOL: 96.42, HYPE: 28.04, LINK: 13.37, AVAX: 22.61, AAVE: 182.8, SUI: 2.235, XRP: 1.412, UNI: 7.88, DOGE: 0.1284, PURR: 4.5342 };

// [id, asset, source, qty, price per unit (null: cost not known), ago]
const LOTS = [
  ['btc-1', 'BTC', 'deposit', 0.5, 48210, 120 * DAY], ['btc-2', 'BTC', 'trade', 0.4, 61380, 70 * DAY], ['btc-3', 'BTC', 'trade', 0.18, 56140, 18400 * MIN],
  ['eth-1', 'ETH', 'trade', 5, 2210, 90 * DAY], ['eth-4', 'ETH', 'deposit', 1, 1980, 60 * DAY], ['eth-3', 'ETH', 'trade', 3, 1541, 33000 * MIN], ['eth-2', 'ETH', 'trade', 2.4, 1602.2, 4100 * MIN],
  ['sol-2', 'SOL', 'trade', 100, 148.2, 50 * DAY], ['sol-1', 'SOL', 'trade', 42.6, 91.3, 410 * MIN],
  ['hype-2', 'HYPE', 'reward', 200, 14.1, 45 * DAY], ['hype-1', 'HYPE', 'trade', 110, 25.7, 28800 * MIN],
  ['link-2', 'LINK', 'trade', 340.5, 17.4, 80 * DAY], ['link-1', 'LINK', 'trade', 180, 12.81, 21400 * MIN],
  ['avax-2', 'AVAX', 'deposit', 100, 24.35, 100 * DAY], ['avax-1', 'AVAX', 'trade', 96, 21.9, 5900 * MIN],
  ['aave-2', 'AAVE', 'trade', 7, 128.6, 55 * DAY], ['aave-1', 'AAVE', 'trade', 4.2, 171.4, 2700 * MIN],
  ['sui-1', 'SUI', 'trade', 1480, 1.62, 65 * DAY],
  ['xrp-0', 'XRP', 'trade', 800, 0.55, 110 * DAY], ['xrp-2', 'XRP', 'trade', 1200, 0.62, 75 * DAY], ['xrp-1', 'XRP', 'trade', 1150, 1.38, 10200 * MIN],
  ['uni-1', 'UNI', 'trade', 260, 7.42, 8800 * MIN], ['doge-1', 'DOGE', 'trade', 18500, 0.1241, 15800 * MIN], ['purr-1', 'PURR', 'deposit', 1200, 3.1, 150 * DAY],
];
// [tx, asset, qty, price, ago, lot]
const SALES = [['sale-btc-1', 'BTC', 0.2179, 63900, 40 * DAY, 'btc-1'], ['sale-eth-1', 'ETH', 2, 1905, 30 * DAY, 'eth-1'], ['sale-link-1', 'LINK', 100, 15.2, 35 * DAY, 'link-2'], ['sale-xrp-1', 'XRP', 800, 1.48, 20 * DAY, 'xrp-0']];
const FEE = 0.0004;

function lotBook(method, saved) {
  const used = new Map(SALES.map(([, , qty, , , lot]) => [lot, qty]));
  const lots = LOTS.map(([id, asset, source, qty, price, ago]) => {
    const remaining = qty - (used.get(id) ?? 0);
    const cost = price === null ? null : qty * price;
    return {
      id, assetId: asset, acquiredAt: at(ago), source, qty: q(qty), remaining: q(remaining),
      costUsd: cost === null ? null : f(cost), remainingCostUsd: price === null ? null : f(remaining * price),
      valuedAt: price === null ? null : { usd: f(cost), price: String(price), market: `${asset}-USDC`, timeframe: source === 'trade' ? null : '1h', candleAt: source === 'trade' ? null : at(ago) },
      daysHeld: Math.floor(ago / DAY), termClass: null, counted: true, venueAccount: ACCOUNT,
      ...(source === 'trade' && price !== null ? { fee: { status: 'known', assetId: 'USDC', amount: f(cost * FEE, 4), usd: f(cost * FEE, 4) } } : {}),
    };
  });
  const sales = SALES.map(([txId, asset, qty, price, ago, lot]) => {
    const basis = LOTS.find((l) => l[0] === lot)[4];
    const proceeds = qty * price, cost = qty * basis, realized = proceeds - cost - proceeds * FEE;
    return {
      kind: 'sale', counted: 'all', fee: { status: 'known', assetId: 'USDC', amount: f(proceeds * FEE, 4), usd: f(proceeds * FEE, 4) }, market: `${asset}-USDC`,
      method, methodSource: saved ? 'account' : 'preview', pickedLotId: null, assetId: asset, txId, disposedAt: at(ago), qty: q(qty), unmatchedQty: '0',
      proceedsUsd: f(proceeds), costUsd: f(cost), realizedUsd: f(realized),
      matches: [{ lotId: lot, qty: q(qty), costUsd: f(cost), proceedsUsd: f(proceeds), realizedUsd: f(realized), counted: true }], venueAccount: ACCOUNT,
    };
  });
  const assets = [...new Set(LOTS.map((l) => l[1]))].map((asset) => {
    const own = lots.filter((l) => l.assetId === asset);
    const open = own.reduce((s, l) => s + Number(l.remaining), 0);
    const cost = own.some((l) => l.remainingCostUsd === null) ? null : f(own.reduce((s, l) => s + Number(l.remainingCostUsd), 0));
    return { assetId: asset, openQty: q(open), openCostUsd: cost, held: q(open), uncountedQty: '0', venueAccount: ACCOUNT };
  });
  const fees = lots.reduce((s, l) => s + Number(l.fee?.usd ?? 0), 0) + sales.reduce((s, x) => s + Number(x.fee.usd), 0);
  return {
    method, preview: !saved,
    choices: { status: 'saved', accountMethod: 'FIFO', assetMethods: [], days: [], picks: [], includeTransfers: true },
    indicator: 'indicator_not_tax_advice', assets, sales, lots,
    realizedUsd: f(sales.reduce((s, x) => s + Number(x.realizedUsd), 0)), includeTransfers: true, feesUsd: f(fees),
    termRule: { status: 'unset', code: 'tax.term_rule_unset' }, residuals: [],
    venue: { status: 'read', test: true, accounts: [{ account: ACCOUNT, venueId: VENUE, owner: DEMO_WALLET.toLowerCase(), subAccount: null, asOf: at(0) }] },
  };
}

const EMPTY_BOOK = (method) => ({
  method, preview: false, choices: { status: 'saved', accountMethod: null, assetMethods: [], days: [], picks: [], includeTransfers: null },
  indicator: 'indicator_not_tax_advice', assets: [], sales: [], lots: [], realizedUsd: null, includeTransfers: false, feesUsd: null,
  termRule: { status: 'unset', code: 'tax.term_rule_unset' }, residuals: [],
});

const inputOf = (u) => { try { return JSON.parse(u.searchParams.get('input') ?? '{}') ?? {}; } catch { return {}; } };

const wave = (asset, t) => 1 + Math.sin((t - DEMO_NOW) / (3.1 * DAY) + asset.length) * 0.035 * Math.min(1, (DEMO_NOW - t) / (4 * DAY));
function resultAt(t, only = null) {
  let total = 0, realised = 0;
  for (const [id, asset, , qty, price, ago] of LOTS) {
    if (price === null || DEMO_NOW - ago > t || (only && asset !== only)) continue;
    const sold = SALES.filter((s) => s[5] === id && DEMO_NOW - s[4] <= t).reduce((sum, s) => sum + s[2], 0);
    total += (qty - sold) * (PRICE[asset] * wave(asset, t) - price);
  }
  for (const [, asset, qty, price, ago, lot] of SALES) {
    if (DEMO_NOW - ago > t || (only && asset !== only)) continue;
    realised += qty * (price - LOTS.find((l) => l[0] === lot)[4]) - qty * price * FEE;
  }
  return { unrealised: total, realised };
}

function pnlOverTime(input) {
  const from = Date.parse(input.from ?? '') || DEMO_NOW - 30 * DAY, to = Math.min(Date.parse(input.to ?? '') || DEMO_NOW, DEMO_NOW);
  const span = to - from, interval = span <= 2 * DAY ? '1h' : span <= 120 * DAY ? '1d' : '1w', step = { '1h': HOUR, '1d': DAY, '1w': 7 * DAY }[interval];
  const times = [];
  for (let t = from; t < to; t += step) times.push(t);
  times.push(to);
  const series = times.map((t) => { const r = resultAt(t); return { at: new Date(t).toISOString(), totalUsd: f(r.unrealised + r.realised), realizedUsd: f(r.realised), unrealizedUsd: f(r.unrealised), missing: [] }; });
  const change = (asset) => { const a = resultAt(from, asset), b = resultAt(to, asset); return b.unrealised + b.realised - a.unrealised - a.realised; };
  const byAsset = Object.keys(PRICE).map((asset) => ({ key: asset, usd: f(change(asset)) })).sort((x, y) => Math.abs(Number(y.usd)) - Math.abs(Number(x.usd)));
  const byMarket = byAsset.map((row) => ({ key: `${row.key}-USDC`, usd: row.usd }));
  const byDay = interval === '1d' ? series.slice(1).map((p, i) => ({ key: p.at.slice(0, 10), usd: f(Number(p.totalUsd) - Number(series[i].totalUsd)) })) : null;
  const inside = (ago) => DEMO_NOW - ago >= from && DEMO_NOW - ago <= to;
  const fees = SALES.filter((s) => inside(s[4])).reduce((s, x) => s + x[2] * x[3] * FEE, 0) + LOTS.filter((l) => l[2] === 'trade' && l[4] !== null && inside(l[5])).reduce((s, l) => s + l[3] * l[4] * FEE, 0);
  return {
    indicator: 'indicator_not_tax_advice', from: new Date(from).toISOString(), to: new Date(to).toISOString(), interval, includeTransfers: true, points: series,
    periodUsd: f(Number(series.at(-1).totalUsd) - Number(series[0].totalUsd)), feesUsd: f(fees), byAsset, byMarket, byDay, utcOffsetMinutes: input.utcOffsetMinutes ?? 0, residuals: [],
  };
}

const FUNDED = [['BTC-PERP', 'long', 0.25, 58847, 0.0000125], ['SOL-PERP', 'long', 120, 96.42, 0.0000215], ['ETH-PERP', 'short', 3, 1658.9, 0.0000098], ['HYPE-PERP', 'long', 200, 28.04, 0.0000301]];
const funding = Array.from({ length: 6 }, (_, day) => FUNDED.map(([symbol, side, size, mark, rate], i) => {
  const r = rate * (1 + Math.sin(day * 1.7 + i) * 0.6) * 8, pay = size * mark * r * (side === 'long' ? -1 : 1);
  return { paymentId: `fund-${symbol}-${day}`, symbol, side, size: String(size), markPrice: String(mark), rate: r.toFixed(8), amount: pay.toFixed(4), asset: 'USDC', periodAt: at(day * DAY + (i + 2) * HOUR) };
})).flat();

const BANK = [
  ['tx-1', 'transfer_in', 'in', 'USDC', '1250.00', 5 * HOUR, { counterparty: { handle: 'maya' }, note: 'Rent split, December', reference: 'P2P-8812-MAYA' }],
  ['tx-2', 'payment', 'out', 'USDC', '42.80', 9 * HOUR, { reference: 'CARD-4417-COFFEE', fees: { fee: '0.00', networkFee: null } }],
  ['tx-3', 'transfer_out', 'out', 'USDC', '300.00', 2 * DAY + 3 * HOUR, { counterparty: { handle: 'leo' }, reference: 'P2P-8790-LEO' }],
  ['tx-4', 'earn', 'in', 'USDC', '18.42', 3 * DAY, { reference: 'EARN-NOV-W3' }],
  ['tx-5', 'fee', 'out', 'USDC', '2.50', 6 * DAY, { reference: 'FEE-CARD-ATM' }],
  ['tx-6', 'payment', 'out', 'USDC', '129.99', 8 * DAY, { reference: 'CARD-4388-SHOP' }],
].map(([id, kind, direction, asset, amount, ago, extra]) => ({ id, kind, direction, asset, amount, postedAt: at(ago), txId: `ledger-${id}`, counterparty: null, spaceName: null, ...extra }));

export const EXTRA = {
  '/api/tax/trpc/lotBook': (u, world, signedIn) => {
    if (!signedIn || world === 'small') return null;
    const method = inputOf(u).method ?? 'FIFO';
    return trpc(world === 'new' ? EMPTY_BOOK(method) : lotBook(method, method === 'FIFO'));
  },
  '/api/tax/trpc/missingBasis': (u, world, signedIn) => {
    if (!signedIn || world === 'small') return null;
    return trpc({ items: [] });
  },
  '/api/tax/trpc/pnlOverTime': (u, world, signedIn) => {
    if (!signedIn || world === 'small') return null;
    const input = inputOf(u);
    if (world === 'new') return trpc({ indicator: 'indicator_not_tax_advice', from: input.from, to: at(0), interval: '1d', includeTransfers: false, points: [], periodUsd: null, feesUsd: null, byAsset: [], byMarket: [], byDay: [], utcOffsetMinutes: input.utcOffsetMinutes ?? 0, residuals: [] });
    return trpc(pnlOverTime(input));
  },
  '/api/v1/venue/funding-payments': (u, world, signedIn) => (signedIn && world === 'busy' ? { venueId: VENUE, value: funding.filter((p) => p.periodAt >= (u.searchParams.get('since') ?? '')), asOf: at(0), test: true } : null),
  '/api/v1/venue/arrivals': (u, world, signedIn) => (signedIn && world === 'busy' ? { venueId: VENUE, value: [], asOf: at(0), test: true } : null),
  '/api/v1/venue/best-prices': (u, world) => {
    if (world === 'small') return null;
    const asset = (u.searchParams.get('symbol') ?? '').split('-')[0];
    const price = PRICE[asset];
    return price ? { venueId: VENUE, value: { symbol: u.searchParams.get('symbol'), bid: String(price * 0.9999), ask: String(price * 1.0001) }, asOf: at(0), test: true, slippageCapBps: { known: false } } : null;
  },
  '/api/p2p/trpc/merchants.todos': (u, world, signedIn) => (signedIn ? trpc({ items: [] }) : null),
  '/api/p2p/trpc/chat.unread': (u, world, signedIn) => {
    if (!signedIn) return null;
    const id = inputOf(u).tradeId ?? '';
    return trpc({ tradeId: id, unread: world === 'busy' && id.startsWith('7') ? 2 : 0 });
  },
  '/api/bank/trpc/activity.list': (u, world, signedIn) => {
    if (signedIn && world === 'new') return trpc({ items: [], nextCursor: null });
    if (!signedIn || world !== 'busy') return null;
    const input = inputOf(u);
    if (input.cursor) return trpc({ items: [], nextCursor: null });
    const kinds = input.kind ?? null;
    return trpc({ items: BANK.filter((i) => !kinds || kinds.includes(i.kind)).slice(0, input.limit ?? 50), nextCursor: null });
  },
};
