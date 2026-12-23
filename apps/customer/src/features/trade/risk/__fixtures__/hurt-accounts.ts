/** TEST: eight accounts of the exchange's test network, recorded 23 Dec 2026 and turned into what the app receives by the venue adapter. No address is kept. Every liquidationPrice is the one the exchange reported. */
type TierRow = [fromNotional: string, maxLeverageBps: number, maintenanceRate: string, maintenanceDeduction: string];
const tiers = (rows: readonly TierRow[]) => ({
  known: true as const,
  value: rows.map(([fromNotional, maxLeverageBps, maintenanceRate, maintenanceDeduction]) => ({
    fromNotional,
    maxLeverageBps,
    maintenanceRate,
    maintenanceDeduction,
  })),
});
const TIERS = [
  tiers([
    ['0', 250000, '0.02', '0'],
    ['20000', 100000, '0.05', '600'],
    ['50000', 50000, '0.1', '3100'],
  ]),
  tiers([['0', 100000, '0.05', '0']]),
  tiers([['0', 200000, '0.025', '0']]),
  tiers([
    ['0', 100000, '0.05', '0'],
    ['20000', 50000, '0.1', '1000'],
    ['100000', 30000, '0.16666667', '7666.667'],
  ]),
  tiers([['0', 50000, '0.1', '0']]),
  tiers([['0', 30000, '0.16666667', '0']]),
  tiers([['0', 300000, '0.01666667', '0']]),
  tiers([['0', 250000, '0.02', '0']]),
] as const;
const MARKET_META = [
  { marginAccount: { known: false }, listedBy: { known: false }, session: { known: false }, mark: { known: false } },
  {
    marginAccount: { known: true, value: { name: 'XYZ margin', collateralAsset: 'USDC', marginMode: 'cross' } },
    listedBy: { known: true, value: { kind: 'hip3', name: 'XYZ' } },
    session: {
      known: true,
      value: {
        state: 'open',
        homeMarket: 'US index market',
        offHoursMode: { known: true, value: 'The price follows the orders on this market until the outside price is back.' },
        offHoursBand: {
          known: true,
          value: 'Within 3.5% of the last outside price. When the price nears the edge the band moves with it, at most once each way.',
        },
        offHoursMaxLeverageBps: null,
        reopensAt: null,
        offHoursRule: { known: false },
        schedule: { publishedBy: 'trade.xyz', covers: 'indices' },
        longClose: { closesAt: '2026-12-24T18:15:00.000Z', reopensAt: '2026-12-27T23:00:00.000Z', bandBps: 350, bandMoves: 1 },
      },
    },
    mark: { known: false },
  },
  {
    marginAccount: { known: true, value: { name: 'XYZ margin', collateralAsset: 'USDC', marginMode: 'cross' } },
    listedBy: { known: true, value: { kind: 'hip3', name: 'XYZ' } },
    session: {
      known: true,
      value: {
        state: 'open',
        homeMarket: 'US stock market',
        offHoursMode: { known: true, value: 'The price follows the orders on this market until the outside price is back.' },
        offHoursBand: {
          known: true,
          value: 'Within 5% of the last outside price. When the price nears the edge the band moves with it, at most twice each way.',
        },
        offHoursMaxLeverageBps: null,
        reopensAt: null,
        offHoursRule: { known: false },
        schedule: { publishedBy: 'trade.xyz', covers: 'stocks' },
        longClose: { closesAt: '2026-12-24T18:00:00.000Z', reopensAt: '2026-12-28T01:05:00.000Z', bandBps: 500, bandMoves: 2 },
      },
    },
    mark: { known: false },
  },
  {
    marginAccount: { known: true, value: { name: 'XYZ margin', collateralAsset: 'USDC', marginMode: 'cross' } },
    listedBy: { known: true, value: { kind: 'hip3', name: 'XYZ' } },
    session: {
      known: true,
      value: {
        state: 'open',
        homeMarket: 'US stock market',
        offHoursMode: { known: true, value: 'The price follows the orders on this market until the outside price is back.' },
        offHoursBand: {
          known: true,
          value: 'Within 10% of the last outside price. When the price nears the edge the band moves with it, at most once each way.',
        },
        offHoursMaxLeverageBps: null,
        reopensAt: null,
        offHoursRule: { known: false },
        schedule: { publishedBy: 'trade.xyz', covers: 'stocks' },
        longClose: { closesAt: '2026-12-24T18:00:00.000Z', reopensAt: '2026-12-28T01:05:00.000Z', bandBps: 1000, bandMoves: 1 },
      },
    },
    mark: { known: false },
  },
  {
    marginAccount: { known: true, value: { name: 'XYZ margin', collateralAsset: 'USDC', marginMode: 'cross' } },
    listedBy: { known: true, value: { kind: 'hip3', name: 'XYZ' } },
    session: {
      known: true,
      value: {
        state: 'open',
        homeMarket: 'Precious metals market',
        offHoursMode: { known: true, value: 'The price follows the orders on this market until the outside price is back.' },
        offHoursBand: {
          known: true,
          value: 'Within 4% of the last outside price. When the price nears the edge the band moves with it, at most twice each way.',
        },
        offHoursMaxLeverageBps: null,
        reopensAt: null,
        offHoursRule: { known: false },
        schedule: { publishedBy: 'trade.xyz', covers: 'commodities' },
        longClose: null,
      },
    },
    mark: { known: false },
  },
  {
    marginAccount: { known: true, value: { name: 'XYZ margin', collateralAsset: 'USDC', marginMode: 'isolated' } },
    listedBy: { known: true, value: { kind: 'hip3', name: 'XYZ' } },
    session: {
      known: true,
      value: {
        state: 'open',
        homeMarket: 'US stock market',
        offHoursMode: { known: true, value: 'The price follows the orders on this market until the outside price is back.' },
        offHoursBand: {
          known: true,
          value: 'Within 10% of the last outside price. When the price nears the edge the band moves with it, at most once each way.',
        },
        offHoursMaxLeverageBps: null,
        reopensAt: null,
        offHoursRule: { known: false },
        schedule: { publishedBy: 'trade.xyz', covers: 'stocks' },
        longClose: { closesAt: '2026-12-24T18:00:00.000Z', reopensAt: '2026-12-28T01:05:00.000Z', bandBps: 1000, bandMoves: 1 },
      },
    },
    mark: { known: false },
  },
  {
    marginAccount: { known: true, value: { name: 'XYZ margin', collateralAsset: 'USDC', marginMode: 'cross' } },
    listedBy: { known: true, value: { kind: 'hip3', name: 'XYZ' } },
    session: {
      known: true,
      value: {
        state: 'open',
        homeMarket: 'US stock market',
        offHoursMode: { known: true, value: 'The price follows the orders on this market until the outside price is back.' },
        offHoursBand: {
          known: true,
          value: 'Within 5% of the last outside price. When the price nears the edge the band moves with it, at most once each way.',
        },
        offHoursMaxLeverageBps: null,
        reopensAt: null,
        offHoursRule: { known: false },
        schedule: { publishedBy: 'trade.xyz', covers: 'stocks' },
        longClose: { closesAt: '2026-12-24T18:00:00.000Z', reopensAt: '2026-12-28T01:05:00.000Z', bandBps: 500, bandMoves: 1 },
      },
    },
    mark: { known: false },
  },
] as const;
const mkt = (symbol: string, tickSize: string, priceSignificantFigures: number, t: number, s: number) => ({
  symbol,
  tickSize,
  priceSignificantFigures,
  marginTiers: TIERS[t]!,
  ...MARKET_META[s]!,
});
export const HURT_MARKETS = [
  mkt('ETH-PERP', '0.01', 5, 0, 0),
  mkt('BNB-PERP', '0.001', 5, 1, 0),
  mkt('NEAR-PERP', '0.00001', 5, 2, 0),
  mkt('DOGE-PERP', '0.000001', 5, 3, 0),
  mkt('LIT-PERP', '0.000001', 5, 4, 0),
  mkt('XTEN-PERP', '0.000001', 5, 5, 0),
  mkt('xyz:XYZ100-PERP', '0.01', 5, 6, 1),
  mkt('xyz:TSLA-PERP', '0.001', 5, 1, 2),
  mkt('xyz:NVDA-PERP', '0.001', 5, 2, 3),
  mkt('xyz:GOLD-PERP', '0.01', 5, 7, 4),
  mkt('xyz:HOOD-PERP', '0.001', 5, 1, 5),
  mkt('xyz:PLTR-PERP', '0.001', 5, 1, 3),
  mkt('xyz:COIN-PERP', '0.001', 5, 1, 5),
  mkt('xyz:META-PERP', '0.001', 5, 1, 2),
  mkt('xyz:AAPL-PERP', '0.001', 5, 2, 6),
  mkt('xyz:MSFT-PERP', '0.001', 5, 1, 2),
  mkt('xyz:GOOGL-PERP', '0.001', 5, 1, 2),
  mkt('xyz:AMZN-PERP', '0.001', 5, 1, 2),
  mkt('xyz:MU-PERP', '0.001', 5, 1, 5),
  mkt('xyz:CRCL-PERP', '0.001', 5, 1, 5),
];

const pos = (
  symbol: string,
  side: 'long' | 'short',
  size: string,
  entryPrice: string,
  markPrice: string,
  unrealisedPnl: string,
  marginMode: 'cross' | 'isolated',
  margin: string,
  leverageBps: number,
  liq: string | null,
) => ({
  symbol,
  side,
  size,
  entryPrice,
  markPrice,
  unrealisedPnl,
  marginMode,
  margin,
  leverageBps,
  liquidationPrice: liq === null ? { known: false as const, none: true as const } : { known: true as const, value: liq },
});
export const HURT_ACCOUNTS = {
  isolated: {
    mode: 'unified',
    crossAvailable: '816.034999',
    positions: [pos('xyz:HOOD-PERP', 'short', '0.047', '85.985', '85.985', '0', 'isolated', '0.439646', 100000, '90.7992097264')],
  },
  sharedStocks: {
    mode: 'standard',
    crossAvailable: '0.99',
    positions: [
      pos('xyz:AAPL-PERP', 'short', '0.444', '331.31', '331.12', '0.08436', 'cross', '7.350864', 200000, '784.6791540321'),
      pos('xyz:AMZN-PERP', 'short', '0.195', '253.249', '252.56', '0.134377', 'cross', '4.92492', 100000, '1260.6907496947'),
      pos('xyz:GOOGL-PERP', 'short', '0.382', '289.343', '279.92', '3.599706', 'cross', '10.692944', 100000, '794.5417177761'),
      pos('xyz:META-PERP', 'long', '0.151', '622.35', '623.64', '0.19479', 'cross', '9.416964', 100000, null),
      pos('xyz:MSFT-PERP', 'short', '0.52', '534.716', '518.74', '8.307865', 'cross', '26.97448', 100000, '896.7890311355'),
      pos('xyz:NVDA-PERP', 'short', '5.027', '213.08', '212.64', '2.21188', 'cross', '53.447064', 200000, '252.6997303342'),
      pos('xyz:TSLA-PERP', 'short', '6.796', '381.34', '381.17', '1.15532', 'cross', '259.043132', 100000, '410.0966474677'),
    ],
  },
  ownBesideShared: {
    mode: 'unified',
    crossAvailable: '230.669279',
    positions: [
      pos('xyz:AAPL-PERP', 'long', '1.403', '319.16', '331.12', '16.77988', 'cross', '116.14034', 40000, '162.4928610852'),
      pos('xyz:COIN-PERP', 'long', '0.015', '105.05', '105', '-0.00075', 'isolated', '0.394359', 40000, '82.9046315789'),
      pos('xyz:META-PERP', 'long', '0.017', '707.22', '623.64', '-1.42086', 'cross', '2.65047', 40000, null),
      pos('xyz:MSFT-PERP', 'short', '0.024', '519.4', '518.74', '0.01584', 'cross', '3.11244', 40000, '9672.2828174603'),
      pos('xyz:NVDA-PERP', 'short', '0.054', '224.81', '212.64', '0.65718', 'cross', '2.87064', 40000, '4380.1066485998'),
      pos('xyz:TSLA-PERP', 'long', '0.057', '210.63', '381.17', '9.72078', 'cross', '5.431672', 40000, null),
    ],
  },
  mixed: {
    mode: 'unified',
    crossAvailable: '1302.230207',
    positions: [
      pos('DOGE-PERP', 'short', '79', '0.055823', '0.049304', '0.515001', 'cross', '0.389501', 100000, '15.7482817722'),
      pos('ETH-PERP', 'short', '2.6309', '1670.7', '1522.3', '390.445851', 'cross', '160.200762', 250000, '2007.5697863774'),
      pos('LIT-PERP', 'long', '138', '2.608813', '2.1941', '-57.230494', 'cross', '60.55716', 50000, null),
      pos('NEAR-PERP', 'short', '54.9', '2.91857', '2.1542', '41.96427', 'cross', '11.826558', 100000, '25.2957026256'),
      pos('xyz:CRCL-PERP', 'short', '0.014', '92.359', '92.359', '0', 'isolated', '0.258489', 50000, '105.5452380952'),
      pos('xyz:GOLD-PERP', 'short', '0.1737', '4534.73', '4630.6', '-16.65129', 'cross', '40.216761', 200000, '11980.6073746712'),
      pos('xyz:MU-PERP', 'short', '0.01', '934.5', '919.47', '0.1503', 'isolated', '1.868159', 50000, '1067.9199047619'),
      pos('xyz:NVDA-PERP', 'short', '0.441', '212.305', '212.64', '-0.14731', 'cross', '9.377424', 100000, '3093.5209402135'),
    ],
  },
  twoAccounts: {
    mode: 'standard',
    crossAvailable: '11.98023',
    positions: [
      pos('XTEN-PERP', 'long', '414', '0.138853', '0.13898', '0.05244', 'cross', '19.17924', 30000, '0.1042546957'),
      pos('xyz:PLTR-PERP', 'long', '1.295', '154.15', '177', '29.589493', 'isolated', '-3.765576', 100000, '165.3250014225'),
    ],
  },
  contradicts: {
    mode: 'standard',
    crossAvailable: '0',
    positions: [
      pos('xyz:GOLD-PERP', 'short', '2.0816', '4646.96', '4630.6', '34.065765', 'cross', '481.952848', 200000, '8171.5191401599'),
      pos('xyz:PLTR-PERP', 'long', '45.236', '132.383', '177', '2018.269626', 'cross', '800.6772', 100000, '2.0533383286'),
      pos('xyz:TSLA-PERP', 'short', '1.324', '314.642', '381.17', '-88.082204', 'cross', '25.233454', 200000, '6003.3416574437'),
    ],
  },
  noPrice: {
    mode: 'unified',
    crossAvailable: '968.163553',
    positions: [
      pos('BNB-PERP', 'long', '0.247', '434.961', '446.06', '2.741342', 'cross', '22.035364', 50000, null),
      pos('ETH-PERP', 'long', '0.1766', '1481.59', '1520.7', '6.90668', 'cross', '53.711124', 50000, null),
      pos('xyz:AMZN-PERP', 'long', '0.22', '252.47', '252.56', '0.0198', 'cross', '11.11264', 50000, null),
      pos('xyz:GOOGL-PERP', 'long', '0.151', '279.92', '279.92', '0', 'cross', '8.453584', 50000, null),
      pos('xyz:META-PERP', 'long', '0.081', '623.58', '623.64', '0.00486', 'cross', '10.102968', 50000, null),
      pos('xyz:MSFT-PERP', 'long', '0.125', '519.97', '518.74', '-0.153779', 'cross', '12.9685', 50000, null),
      pos('xyz:NVDA-PERP', 'long', '1.662', '214.656', '212.64', '-3.35192', 'cross', '70.681536', 50000, null),
      pos('xyz:XYZ100-PERP', 'long', '0.0035', '29504.02', '29211', '-1.0256', 'cross', '20.4477', 50000, null),
    ],
  },
  past: {
    mode: 'unified',
    crossAvailable: '55.319207',
    positions: [pos('xyz:CRCL-PERP', 'short', '2.29', '86.742', '92.359', '-12.86293', 'isolated', '19.846041', 100000, '90.8651366188')],
  },
} as const;
