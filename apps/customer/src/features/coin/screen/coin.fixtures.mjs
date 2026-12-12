import { markets as buyMarkets, wireTicker as buyTicker } from '../../../shared/trade.fixtures.mjs';
const TIMEFRAME_MS = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
  '1w': 604_800_000,
};

const HOUR = 3_600_000;
export const markets = buyMarkets;

const day = {
  'BTC/USDT': ['67812.40', '66000.00', '68100.50', '65800.25', '1234.5678', '83712345.6'],
  'BTC/USDC': ['67790.10', '66010.00', '68090.00', '65810.00', '210.5'],
  'ETH/USDT': ['2602.31', '2594.00', '2640.10', '2560.00', '9120.25'],
  'ETH/USDC': ['2601.50', '2593.00', '2639.00', '2561.00', '1500'],
  'IFC/USDT': ['0.4120', '0.4210', '0.4300', '0.4050', '812345.5'],
};

export const wireTicker = (symbol, { young = false, now = Date.now() } = {}) => {
  const [last, open, high, low, volume, quoteVolume = null] = day[symbol] ?? [];
  if (!last) return buyTicker(symbol);
  return {
    ...buyTicker(symbol),
    last,
    close: last,
    open,
    high,
    low,
    baseVolume: volume,
    quoteVolume,
    windowStart: young ? now - 3 * HOUR : now - 25 * HOUR,
  };
};
export const tickers = (options) => Object.fromEntries(Object.keys(day).map((symbol) => [symbol, wireTicker(symbol, options)]));

const STEP = { '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': HOUR, '4h': 4 * HOUR, '1d': 24 * HOUR, '1w': 7 * 24 * HOUR };

export const candles = (symbol, timeframe, limit, history = 'long', now = Date.now()) => {
  const step = STEP[timeframe] ?? HOUR;
  const [last, open] = day[symbol] ?? ['100', '100'];
  const end = Math.floor(now / step) * step;
  let count = Math.min(limit, 1000);
  if (timeframe === '1w') count = Math.min(count, 40);
  if (history === 'none') return [];
  if (history === 'young') count = Math.max(1, Math.min(count, Math.ceil((3 * HOUR) / step)));
  const lastN = Number(last);
  const openN = Number(open);
  return Array.from({ length: count }, (_, i) => {
    const t = end - (count - 1 - i) * step;
    const progress = count === 1 ? 1 : i / (count - 1);
    const wave = Math.sin(i * 0.35) * 0.012 + Math.cos(i * 0.11) * 0.02;
    const level = openN + (lastN - openN) * progress;
    const close = i === count - 1 ? lastN : level * (1 + wave);
    const prior = i === 0 ? openN : level * (1 + wave * 0.9);
    const places = last.split('.')[1]?.length ?? 2;
    const f = (n) => n.toFixed(places);
    return [t, f(prior), f(Math.max(prior, close) * 1.002), f(Math.min(prior, close) * 0.998), i === count - 1 ? last : f(close), '1.25'];
  });
};

export const fills = (now = Date.now()) => {
  const make = (id, minutesAgo, symbol, side, price, amount) => {
    const cost = (Number(price) * Number(amount)).toFixed(6);
    const [base, quote] = symbol.split('/');
    return {
      id,
      order: `order-${id}`,
      timestamp: now - minutesAgo * 60_000,
      datetime: new Date(now - minutesAgo * 60_000).toISOString(),
      symbol,
      type: null,
      side,
      takerOrMaker: 'taker',
      price,
      amount,
      cost,
      fee:
        side === 'buy'
          ? { cost: (Number(amount) * 0.001).toFixed(8), currency: base, rate: '0.001' }
          : { cost: (Number(cost) * 0.001).toFixed(6), currency: quote, rate: '0.001' },
    };
  };
  return [
    make('f1', 5, 'BTC/USDT', 'buy', '67700.10', '0.00015'),
    make('f2', 55, 'ETH/USDT', 'buy', '2600.00', '0.5'),
    make('f3', 120, 'BTC/USDT', 'sell', '67500.00', '0.0002'),
    make('f4', 600, 'BTC/USDT', 'buy', '66900.00', '0.001'),
    make('f5', 1500, 'BTC/USDC', 'buy', '66500.00', '0.0004'),
    make('f6', 2900, 'BTC/USDT', 'buy', '65000.00', '0.002'),
    make('f7', 4300, 'BTC/USDT', 'sell', '64000.00', '0.0005'),
    make('f8', 5000, 'IFC/USDT', 'buy', '0.4100', '100'),
  ];
};

const AS_OF = '2026-12-04T00:00:00.000Z';
const venueMarket = (symbol, kind, baseAsset, tickSize) => ({
  symbol,
  kind,
  baseAsset,
  quoteAsset: 'USDC',
  tickSize,
  lotSize: '0.0001',
  status: 'trading',
  session: { known: false },
  listing: { opensAt: '2026-01-01T00:00:00.000Z', delistsAt: null, routing: 'show', open: true, delisted: false },
});
const VENUE_MARKETS = [
  venueMarket('PURR-USDC', 'spot', 'PURR', '0.0001'),
  venueMarket('BTC-PERP', 'perpetual', 'BTC', '1'),
  venueMarket('ETH-PERP', 'perpetual', 'ETH', '0.1'),
];
export const venueMarketStates = () => ({
  venueId: 'test-venue',
  asOf: AS_OF,
  value: { venue: { id: 'test-venue', displayName: 'TEST venue' }, markets: VENUE_MARKETS, test: true, label: 'TEST' },
});
const perpTicker = (symbol, mark, open, quoteVolume = null) => ({
  symbol,
  last: null,
  high: null,
  low: null,
  baseVolume: null,
  quoteVolume,
  bid: null,
  ask: null,
  spread: null,
  mark,
  open,
  change: (Number(mark) - Number(open)).toFixed(2),
  changePct: ((Number(mark) - Number(open)) / Number(open)).toFixed(6),
});
export const venueTickers = () => ({
  venueId: 'test-venue',
  asOf: AS_OF,
  test: true,
  value: {
    'BTC-PERP': perpTicker('BTC-PERP', '91234', '90000', '2840000000'),
    'ETH-PERP': perpTicker('ETH-PERP', '3012.5', '3000'),
  },
});
export const venueChartMarkets = () => ({
  venueId: 'test-venue',
  asOf: AS_OF,
  venueName: 'TEST venue',
  test: true,
  intervals: ['1m', '5m', '15m', '1h', '4h', '1d'],
  value: VENUE_MARKETS.map(({ symbol, kind, baseAsset, quoteAsset, tickSize, lotSize }) => ({
    symbol,
    kind,
    baseAsset,
    quoteAsset,
    tickSize,
    lotSize,
  })),
});
export const venueChartCandles = ({ symbol, timeframe, limit }) => {
  const step = TIMEFRAME_MS[timeframe] ?? 3_600_000;
  const end = Math.floor(Date.now() / step) * step;
  const top = symbol === 'ETH-PERP' ? 3012.5 : 91234;
  const count = Math.min(limit || 24, 48);
  const value = Array.from({ length: count }, (_, i) => {
    const close = (top * (0.95 + (0.05 * (i + 1)) / count)).toFixed(1);
    const open = (top * (0.95 + (0.05 * i) / count)).toFixed(1);
    return {
      openAt: new Date(end - (count - 1 - i) * step).toISOString(),
      openPrice: open,
      highPrice: close,
      lowPrice: open,
      closePrice: close,
      baseVolume: '1',
    };
  });
  return { venueId: 'test-venue', asOf: new Date().toISOString(), test: true, depth: count, value };
};

/** The TEST person's trading wallet, as protocol's venueWallet.status reads it. */
export const TRADING_OWNER = '0x00000000000000000000000000000000000000a1';
export const venueWallets = (
  connections = [
    { address: TRADING_OWNER, chainId: 84532, connectedAt: AS_OF, expiresAt: '2027-01-04T00:00:00.000Z', status: 'live', holdsKey: false },
  ],
) => ({
  connections,
});
/** An open TEST long of 0.15 BTC-PERP at 5×, entered at 90,000.00, marked at the ticker's 91,234. */
export const venuePositions = (
  positions = [
    {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '0.15',
      entryPrice: '90000',
      markPrice: '91234',
      unrealisedPnl: '185.1',
      marginMode: 'cross',
      margin: '2737.02',
      leverageBps: 50000,
      liquidationPrice: { known: true, value: '72500' },
    },
  ],
) => ({ venueId: 'test-venue', asOf: AS_OF, value: positions });
/** Two TEST fills: the long's opening buy, then a small sell of ETH that is not this page's coin. */
export const venueFills = (now = Date.now()) => ({
  venueId: 'test-venue',
  asOf: AS_OF,
  value: [
    {
      fillId: 'vf-1',
      venueClientOrderId: null,
      symbol: 'BTC-PERP',
      side: 'buy',
      price: '90000',
      amount: '0.15',
      role: 'taker',
      venueFee: '6.075',
      builderFee: '0',
      feeAsset: 'USDC',
      realisedPnl: null,
      filledAt: new Date(now - 3 * 3_600_000).toISOString(),
    },
    {
      fillId: 'vf-2',
      venueClientOrderId: null,
      symbol: 'ETH-PERP',
      side: 'sell',
      price: '3010',
      amount: '0.5',
      role: 'maker',
      venueFee: '0.3',
      builderFee: '0',
      feeAsset: 'USDC',
      realisedPnl: '4.2',
      filledAt: new Date(now - 5 * 3_600_000).toISOString(),
    },
  ],
});
