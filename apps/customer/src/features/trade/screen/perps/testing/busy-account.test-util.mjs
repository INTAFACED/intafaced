import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const at = (msAgo) => new Date(DEMO_NOW - msAgo).toISOString();
const id = (n) => `0x${String(n).padStart(32, '0')}`;
const answer = (value) => ({ json: { venueId: 'test', asOf: at(0), reportedAt: at(0), test: true, value } });

const position = (symbol, side, size, entryPrice, markPrice, unrealisedPnl, margin, liq, extra = {}) => ({
  symbol,
  side,
  size,
  entryPrice,
  markPrice,
  unrealisedPnl,
  marginMode: 'cross',
  margin,
  leverageBps: 100_000,
  liquidationPrice: liq === null ? { known: false } : { known: true, value: liq },
  maintenanceMargin: { known: true, value: '10' },
  ...extra,
});

const BUSY_POSITIONS = [
  position('XSTK-PERP', 'long', '120', '96.5', '100', '420', '1158', '88.2'),
  position('BTC-PERP', 'long', '0.25', '58790.2', '59990', '299.95', '1469.76', '54087'),
  position('ETH-PERP', 'short', '3', '2950', '3000', '-150', '1770', '3044.5', { leverageBps: 50_000 }),
  position('XRSK-PERP', 'short', '1250.5', '104.25', '100', '5314.63', '13036.46', '118.4', { marginMode: 'isolated' }),
  position('XCRS-PERP', 'long', '40', '101.1', '100', '-44', '404.4', null),
];

const order = (n, symbol, side, amount, price, extra = {}) => ({
  venueOrderId: String(n),
  venueClientOrderId: id(n),
  symbol,
  side,
  type: 'limit',
  timeInForce: 'GTC',
  price,
  amount,
  filled: '0',
  remaining: amount,
  averagePrice: null,
  status: 'open',
  locked: '0',
  lockedAsset: 'USDC-PERP',
  reduceOnly: false,
  trigger: null,
  cancelReason: null,
  origin: 'user',
  originRef: null,
  label: null,
  ...extra,
});
const stop = (n, symbol, side, amount, price, extra = {}) =>
  order(n, symbol, side, amount, price, {
    type: 'stop_loss',
    reduceOnly: true,
    trigger: { price, source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
    ...extra,
  });

const BUSY_ORDERS = [
  order(810001, 'BTC-PERP', 'buy', '0.1', '57590', { locked: '575.9' }),
  order(810002, 'BTC-PERP', 'sell', '0.05', '62390'),
  order(810003, 'ETH-PERP', 'buy', '1.5', '2910', { filled: '0.6', remaining: '0.9', averagePrice: '2910', status: 'partially_filled' }),
  stop(810004, 'BTC-PERP', 'sell', '0.25', '57000'),
  stop(810005, 'XSTK-PERP', 'sell', '120', '95'),
];

const endedOrder = (n, status, extra = {}) =>
  order(n, n % 2 ? 'BTC-PERP' : 'ETH-PERP', n % 3 ? 'buy' : 'sell', '0.05', n % 2 ? '58000' : '2900', { status, ...extra });

const BUSY_HISTORY = [
  ...[820001, 820002, 820003].map((n, i) => ({ order: endedOrder(n, 'canceled'), placedAt: at((3 + i) * MINUTE) })),
  { order: endedOrder(820004, 'filled', { filled: '0.05', remaining: '0', averagePrice: '2901.5' }), placedAt: at(9 * MINUTE) },
  { order: endedOrder(820005, 'rejected'), placedAt: at(12 * MINUTE) },
  ...BUSY_ORDERS.map((o, i) => ({ order: o, placedAt: at((20 + i * 7) * MINUTE) })),
];

const protection = (n, symbol, side, status, triggerPrice, placedMsAgo, extra = {}) => ({
  id: `p-${n}`,
  kind: 'stop_loss',
  role: 'stop_loss',
  restsOn: 'venue',
  label: 'Stop loss',
  symbol,
  side,
  quantity: '3',
  triggerSource: 'mark',
  triggerPrice,
  limitPrice: null,
  trailingDistance: null,
  currentTrigger: null,
  status,
  failure: null,
  cancelReason: status === 'cancelled' ? 'venue_cancelled' : null,
  venueOrderId: String(n),
  venueClientOrderId: id(n),
  parentClientOrderId: null,
  agentPermission: null,
  clientOrderId: `c-${n}`,
  actionKey: `k-${n}`,
  placedAt: at(placedMsAgo),
  ...extra,
});
const BUSY_PROTECTIONS = [
  protection(830001, 'ETH-PERP', 'buy', 'cancelled', '3031.5', 20 * MINUTE),
  protection(830002, 'BTC-PERP', 'sell', 'cancelled', '56000', 30 * MINUTE),
  protection(810004, 'BTC-PERP', 'sell', 'armed', '57000', 60 * MINUTE),
  protection(810005, 'XSTK-PERP', 'sell', 'armed', '95', 60 * MINUTE),
];

const fill = (n, symbol, side, amount, price, msAgo, realisedPnl = null, extra = {}) => ({
  fillId: String(n),
  venueClientOrderId: id(n),
  symbol,
  side,
  price,
  amount,
  role: n % 3 ? 'taker' : 'maker',
  venueFee: '1.2045',
  builderFee: '0.1721',
  feeAsset: 'USDC-PERP',
  realisedPnl,
  positionBefore: '0',
  filledAt: at(msAgo),
  ...extra,
});

const busyFills = (rounds) => [
  fill(840001, 'ETH-PERP', 'sell', '3', '2950', 95 * MINUTE),
  fill(840002, 'BTC-PERP', 'buy', '0.25', '58790.2', 160 * MINUTE),
  ...Array.from({ length: rounds }, (_, i) => {
    const symbol = ['XSTK-PERP', 'XRSK-PERP', 'XTGM-PERP'][i % 3];
    const when = 5 * 60 * MINUTE + i * ((60 * DAY) / rounds);
    return [
      fill(850001 + i * 2, symbol, 'sell', '10', '101', when, i % 4 === 1 ? '-18.4' : '10', { positionBefore: '10' }),
      fill(850000 + i * 2, symbol, 'buy', '10', '100', when + 20 * MINUTE),
    ];
  }).flat(),
];

const payment = (symbol, side, amount, msAgo) => ({
  paymentId: `${symbol}-${msAgo}`,
  symbol,
  side,
  size: '10',
  markPrice: null,
  rate: '0.0000125',
  amount,
  asset: 'USDC',
  periodAt: at(msAgo),
});

/** The same positions, some of them at another size. */
export const busyPositions = (sizes) => answer(BUSY_POSITIONS.map((one) => ({ ...one, size: sizes[one.symbol] ?? one.size })));

/** An account whose lists a test can change: what it takes out is gone at the next read. */
export const busyAccount = () => ({ positions: [...BUSY_POSITIONS], orders: [...BUSY_ORDERS] });

export async function routeBusyAccount(page, { rounds = 12, positions = BUSY_POSITIONS, orders = BUSY_ORDERS } = {}) {
  const fills = busyFills(rounds);
  const on = (path, reply) =>
    page.route(new RegExp(`/api/v1/venue/${path}(\\?|$)`), (route) => route.fulfill(reply(new URL(route.request().url()))));
  await on('positions', () => answer(positions));
  await on('orders/open', () => answer(orders));
  await on('orders/history', () => ({ json: { venueId: 'test', orders: BUSY_HISTORY, next: null, asOf: at(0) } }));
  await on('funding-payments', () =>
    answer([
      payment('ETH-PERP', 'short', '1.84', 60 * MINUTE),
      payment('BTC-PERP', 'long', '-0.42', 60 * MINUTE),
      ...fills
        .filter((f) => f.realisedPnl !== null)
        .map((f) => payment(f.symbol, 'long', '-0.35', DEMO_NOW - Date.parse(f.filledAt) + 5 * MINUTE)),
    ]),
  );
  await on('fills', (u) => {
    const since = Date.parse(u.searchParams.get('since') ?? '') || 0;
    return answer(fills.filter((f) => Date.parse(f.filledAt) >= since));
  });
  await on('protections', () => ({ json: { protections: BUSY_PROTECTIONS } }));
}
