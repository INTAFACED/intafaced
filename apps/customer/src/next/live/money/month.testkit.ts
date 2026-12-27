/** One person's month, for the tests of what is worked out from it. Made up, and known to the last digit. */
import { dec, ZERO } from '../../../data/decimal';
import type { VenueFill } from '../../../features/trade/venue-api';
import { movedOf, type Cost, type Lists, type Passed } from './moved';
import { driftOf, madeOf, pastOf, type Past, type PastIn } from './past';

export const DAY = 86_400_000;
export const NOW = Date.parse('2026-12-24T00:00:00Z');
export const iso = (t: number) => new Date(t).toISOString();
export const ago = (days: number) => NOW - days * DAY;
export const d = (value: string) => dec(value)!;
export const hash = (n: string) => `0x${n.repeat(64)}`;

export const none: Lists = {
  address: '0xme',
  fills: [],
  funding: [],
  arrivals: [],
  landings: [],
  left: [],
  departed: [],
  apart: [],
  passed: [],
  own: [],
  door: '0xdoor',
};
export const fill = (
  symbol: string,
  side: 'buy' | 'sell',
  amount: string,
  price: string,
  days: number,
  made: string | null,
  fee: string,
): VenueFill => ({
  fillId: `${symbol}-${days}`,
  venueClientOrderId: null,
  symbol,
  side,
  price,
  amount,
  role: 'taker',
  venueFee: fee,
  builderFee: '0.01',
  feeAsset: 'USDC',
  realisedPnl: made,
  filledAt: iso(ago(days)),
});
/**
 * A day somebody had on the beta, to the last digit: 10,000 XRP bought for $7,976.957750, of which 7 XRP went as the fee, all 9,993 sold for
 * $7,967.536292, and a trade that lost $0.464508 with its fees. XRP lost $9.421458, everything together $9.885966, and the fees were $11.971696425.
 */
export const soldOut: readonly VenueFill[] = [
  { ...fill('XRP-USDC', 'buy', '10000', '0.797695775', 0.8, null, '7'), builderFee: '0', feeAsset: 'XRP' },
  { ...fill('XRP-USDC', 'sell', '9000', '0.79790027', 0.7, null, '5.4'), builderFee: '0' },
  { ...fill('XRP-USDC', 'sell', '993', '0.798', 0.6, null, '0.580138'), builderFee: '0' },
  { ...fill('SOL-PERP', 'buy', '2.46', '60.468', 0.5, '0', '0.2'), builderFee: '0' },
  { ...fill('SOL-PERP', 'sell', '2.46', '60.4449', 0.4, '-0.05682', '0.207688'), builderFee: '0' },
];
export const passed = (way: 'in' | 'out', asset: string, amount: string, days: number, tx: string, more: Partial<Passed> = {}): Passed => ({
  id: `wallet:${tx}:${asset}`,
  hash: tx,
  at: ago(days),
  block: 1,
  network: 'Arbitrum',
  asset,
  amount,
  way,
  with: '0xsomebody',
  sure: true,
  failed: false,
  link: null,
  ...more,
});
export const cost = (tx: string, amount: string, days: number, more: Partial<Cost> = {}): Cost => ({
  hash: tx,
  at: ago(days),
  block: 1,
  network: 'Arbitrum',
  asset: 'ETH',
  amount,
  failed: false,
  ...more,
});

/**
 * A month of one person: 1,000 came in, 700 of it went into trading, a trade closed with 20 and cost fees and funding, an ETH was
 * bought there, 100 came back to the wallet for a fee of 1, and 30 went to somebody else.
 */
export const month: Lists = {
  ...none,
  passed: [
    passed('in', 'USDC', '1000', 20, hash('a')),
    passed('out', 'USDC', '700', 18, hash('b'), { with: '0xdoor' }),
    passed('in', 'USDC', '99', 4.99, hash('c')),
    passed('out', 'USDC', '30', 2, hash('d')),
  ],
  arrivals: [{ arrivalId: `421614:${hash('b')}`, kind: 'deposit', asset: 'USDC-PERP', amount: '700', arrivedAt: iso(ago(17.99)) }],
  fills: [
    fill('BTC-PERP', 'buy', '0.01', '90000', 15, '0', '0.4'),
    fill('BTC-PERP', 'sell', '0.01', '92000', 10, '20', '0.41'),
    fill('ETH-USDC', 'buy', '0.1', '3000', 8, null, '0.2'),
  ],
  funding: [
    {
      paymentId: 'f1',
      symbol: 'BTC-PERP',
      side: 'long',
      size: '0.01',
      markPrice: null,
      rate: '0.0001',
      amount: '-0.37',
      asset: 'USDC',
      periodAt: iso(ago(12)),
    },
  ],
  left: [
    {
      nonce: '7',
      asset: 'USDC-PERP',
      amount: '100',
      destination: '0xME',
      status: 'done',
      fee: { known: false },
      networkFee: { known: true, value: '1' },
      askedAt: iso(ago(5)),
    },
  ],
};
// 700 - 300 for the ETH - 0.21 its fee - 100 out + 20 - 0.83 fees - 0.37 funding, and in the wallet 1000 - 700 + 99 - 30
export const DOLLARS = d('318.59');
export const WALLET = d('369');
export const result = d('18.8');
export const pnl = [
  [25, '0'],
  [19, '0'],
  [16, '0'],
  [11, '7.22'],
  [9, '18.8'],
  [6, '18.8'],
  [3, '18.8'],
  [1, '18.8'],
  [0, '18.8'],
].map(([days, value]) => ({ at: iso(ago(days as number)), value: value as string }));
export const price: PastIn['price'] = (asset, at) => (asset === 'ETH' ? d(at >= ago(3.5) ? '3300.5' : '3000') : null);
export const moved = movedOf(month);
export const drift = driftOf(DOLLARS, { at: -Infinity, worth: ZERO, made: result }, moved, ZERO);
export const input: PastIn = {
  now: NOW,
  has: [
    { where: 'trading', asset: 'USDC', amount: DOLLARS },
    { where: 'wallet', asset: 'USDC', amount: WALLET },
    { where: 'trading', asset: 'ETH', amount: d('0.1') },
  ],
  worth: d('1017.64'), // 318.59 + 369 + 0.1 × 3300.5
  made: madeOf([pnl]),
  moved,
  drift,
  known: [],
  price,
};
export const past = (more: Partial<PastIn> = {}): Past => {
  const now = pastOf({ ...input, ...more });
  if ('why' in now) throw new Error(now.why);
  return now;
};
