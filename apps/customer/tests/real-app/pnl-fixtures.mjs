/**
 * TEST: a trading person's profit and loss for the look gate: three perpetuals and three coins open, one coin with no
 * cost, four perpetuals closed and two coins sold, and a month of results. Nothing here is a live figure.
 */
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (at) => new Date(at).toISOString();
const ago = (days) => iso(Date.now() - days * DAY);

/** A still, uneven line from `start` to `end`, the same every run. */
function walk(points, start, end, wobble) {
  const bump = (i) =>
    Math.sin(i * 0.9) * 0.15 + Math.sin(i * 0.43 + 2) * 0.35 + Math.sin(i * 0.19 + 1) * 0.6 + Math.sin(i * 0.053 + 2) * 0.9;
  return Array.from({ length: points }, (_, i) => {
    const share = i / (points - 1);
    return (start + (end - start) * share + (bump(i) - bump(0)) * wobble * Math.sin(Math.PI * share)).toFixed(2);
  });
}

const position = (symbol, side, size, leverage, entryPrice, markPrice, unrealisedPnl, margin, liquidation) => ({
  symbol,
  side,
  size,
  entryPrice,
  markPrice,
  unrealisedPnl,
  marginMode: 'cross',
  margin,
  leverageBps: leverage * 10_000,
  liquidationPrice: liquidation === undefined ? { known: false } : { known: true, value: liquidation },
  maintenanceMargin: { known: false },
});

const fill = (fillId, symbol, side, price, amount, realisedPnl, days, venueFee = '8.25') => ({
  fillId,
  venueClientOrderId: null,
  symbol,
  side,
  price,
  amount,
  role: 'taker',
  venueFee,
  builderFee: '0',
  feeAsset: 'USDC',
  realisedPnl,
  filledAt: ago(days),
});

const market = (base) => ({
  symbol: `${base}-PERP`,
  kind: 'perpetual',
  baseAsset: base,
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['cross', 'isolated'],
  maxLeverageBps: 400_000,
  tickSize: '0.01',
  lotSize: '0.0001',
  makerFeeBps: { known: true, value: '1.5' },
  takerFeeBps: { known: true, value: '4.5' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  contractSize: { known: false },
  mark: { known: false },
  funding: { known: false },
  tradingHours: { known: false },
  feed: { known: false },
  session: { known: false },
});

const read = (value) => ({ venueId: 'test-venue', asOf: iso(Date.now()), value });
const spread = (values, from, to) => values.map((value, i) => ({ at: iso(from + ((to - from) * i) / (values.length - 1)), value }));

export const PNL_REST = {
  'venue/positions': () =>
    read([
      position('BTC-PERP', 'long', '0.15', 5, '45210', '46923', '256.95', '1407.69', '37200'),
      position('ETH-PERP', 'short', '2', 3, '1482.1', '1449.8', '64.6', '988.07'),
      position('SOL-PERP', 'long', '40', 10, '98.75', '96.42', '-93.2', '395'),
    ]),
  'venue/fills': () =>
    read([
      fill('test-close-1', 'BTC-PERP', 'sell', '48082', '0.15', '412.3', 6),
      fill('test-close-2', 'SOL-PERP', 'sell', '106.71', '40', '318.4', 9),
      fill('test-close-3', 'ETH-PERP', 'sell', '1582.5', '2', '265', 20),
      fill('test-close-4', 'ETH-PERP', 'buy', '1555.55', '2', '-146.9', 13, '5.54'),
      fill('test-fill-1', 'BTC-PERP', 'buy', '45210', '0.15', null, 5 / 24, '2.71'),
    ]),
  'venue/markets': () => read(['BTC', 'ETH', 'SOL'].map(market)),
  'venue/account-history': () => {
    const [from, to] = [Date.now() - 30 * DAY, Date.now()];
    return read({
      range: 'month',
      asset: 'USDC-PERP',
      accountValue: { known: true, value: spread(walk(121, 4210.4, 7536.55, 160), from, to) },
      pnl: { known: true, value: spread(walk(121, 0, 1076.15, 170), from, to) },
    });
  },
  'venue/deposits': () =>
    read([
      {
        depositRef: 'test-deposit-1',
        txHash: `0x${'d1'.repeat(32)}`,
        asset: 'USDC',
        amount: '3500',
        status: 'credited',
        confirmations: 12,
        required: 12,
        reason: null,
        seenAt: ago(24),
        explorerUrl: null,
      },
    ]),
  'venue/withdrawals': () =>
    read([
      {
        nonce: 'test-withdrawal-1',
        asset: 'USDC',
        amount: '1250',
        destination: `0x${'a1'.repeat(20)}`,
        status: 'done',
        fee: { known: true, value: '1' },
        networkFee: { known: true, value: '0' },
        askedAt: ago(11),
      },
    ]),
};

const lot = (id, assetId, days, qty, costUsd, source = 'trade') => ({
  id,
  assetId,
  acquiredAt: ago(days),
  source,
  qty,
  remaining: qty,
  costUsd,
  remainingCostUsd: costUsd,
  valuedAt: null,
  daysHeld: days,
  termClass: null,
  counted: true,
});

const sale = (txId, assetId, days, qty, proceedsUsd, costUsd, realizedUsd, method) => ({
  kind: 'sale',
  counted: 'all',
  fee: { status: 'known', assetId: 'USDC', amount: '1.2', usd: '1.2' },
  market: `${assetId}/USDC`,
  method,
  methodSource: 'default',
  pickedLotId: null,
  assetId,
  txId,
  disposedAt: ago(days),
  qty,
  unmatchedQty: '0',
  proceedsUsd,
  costUsd,
  realizedUsd,
  matches: [],
});

/** The look gate's and the render record's frozen clock. The demo world runs at its recording's time and connects a wallet itself. */
const GATE_CLOCK = Date.parse('2026-10-21T12:00:00Z');

/** The wallet the person made: its address owns the trading account whose positions, fills and history are above. */
const MADE_WALLET = () => ({
  provider: { id: 'test', displayName: 'TEST wallet provider', test: true, capabilities: { export: true, recovery: false } },
  wallet: {
    address: '0x00000000000000000000000000000000000000a1',
    providerWalletId: 'test-wallet-1',
    provider: 'test',
    idempotencyKey: 'wallet:embedded:test',
    createdAt: ago(40),
    test: true,
    holdsKey: false,
  },
  gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
});

export const PNL_TRPC = {
  'protocol:embeddedWallet.status': () => {
    if (Date.now() !== GATE_CLOCK) throw new Error('TEST: the demo world connects its own wallet');
    return MADE_WALLET();
  },
  'tax:lotBook': ({ method } = {}) => ({
    method: method ?? 'FIFO',
    preview: method !== undefined,
    choices: { status: 'saved', accountMethod: null, assetMethods: [], days: [], picks: [], includeTransfers: null },
    indicator: 'indicator_not_tax_advice',
    assets: [
      { assetId: 'BTC', openQty: '0.010645', openCostUsd: '722.36', held: '0.010645', uncountedQty: '0' },
      { assetId: 'ETH', openQty: '0.5', openCostUsd: '1601.14', held: '0.5', uncountedQty: '0' },
      { assetId: 'DOGE', openQty: '5', openCostUsd: null, held: '5', uncountedQty: '0' },
    ],
    sales: [
      sale('test-sale-1', 'PURR', 10, '1200', '5440.8', '5318.16', '122.64', method ?? 'FIFO'),
      sale('test-sale-2', 'SOL', 2, '12', '1178.4', '1092', '86.4', method ?? 'FIFO'),
    ],
    lots: [
      lot('test-lot-1', 'BTC', 20, '0.010645', '722.36'),
      lot('test-lot-2', 'ETH', 18, '0.5', '1601.14'),
      lot('test-lot-3', 'DOGE', 7, '5', null, 'deposit'),
    ],
    realizedUsd: '209.04',
    includeTransfers: true,
    feesUsd: '9.18',
    termRule: { status: 'unset', code: 'tax.term_rule_unset' },
    residuals: ['tax.cost_basis_unavailable'],
  }),
  'tax:missingBasis': () => ({
    items: [
      {
        lotId: 'test-lot-3',
        assetId: 'DOGE',
        kind: 'open',
        qty: '5',
        code: 'tax.cost_basis_unavailable',
        effect: 'unknown share',
        saleTxId: null,
      },
    ],
  }),
  'tax:pnlOverTime': ({ from = ago(30), to = iso(Date.now()), utcOffsetMinutes = 0 } = {}) => ({
    indicator: 'indicator_not_tax_advice',
    from,
    to,
    interval: '4h',
    includeTransfers: true,
    points: spread(walk(121, 0, 208.45, 30), Date.parse(from), Date.parse(to)).map(({ at, value }) => ({
      at,
      totalUsd: value,
      realizedUsd: value,
      unrealizedUsd: '0',
      missing: [],
    })),
    periodUsd: '208.45',
    feesUsd: '9.18',
    byAsset: [
      { key: 'PURR', usd: '122.64' },
      { key: 'SOL', usd: '86.4' },
      { key: 'BTC', usd: '-0.59' },
    ],
    byMarket: [{ key: 'PURR/USDC', usd: '208.45' }],
    byDay: [{ key: from.slice(0, 10), usd: '208.45' }],
    utcOffsetMinutes,
    residuals: [],
  }),
  'bank:portfolio.valueOverTime': ({ from = ago(30), to = iso(Date.now()) } = {}) => ({
    from,
    to,
    interval: '4h',
    points: spread(walk(121, 9312.4, 12480.52, 180), Date.parse(from), Date.parse(to)).map(({ at, value }) => ({
      at,
      valueUsd: value,
      missing: [],
    })),
    bridge: {
      openingUsd: '9312.4',
      depositsUsd: '3500',
      withdrawalsUsd: '1250',
      feesUsd: '2.5',
      otherFlowsUsd: '-10',
      marketMoveUsd: '930.62',
      closingUsd: '12480.52',
      missing: [],
    },
  }),
};
