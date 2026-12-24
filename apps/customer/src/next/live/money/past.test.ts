import { describe, expect, it } from 'vitest';
import { dec, str, sumOf, ZERO } from '../../../data/decimal';
import type { VenueFill } from '../../../features/trade/venue-api';
import type { Change } from '../../plug';
import { movedOf, type Lists, type Passed } from './moved';
import { changeOf, driftOf, madeOf, pastOf, within, type Past, type PastIn } from './past';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-24T00:00:00Z');
const iso = (t: number) => new Date(t).toISOString();
const ago = (days: number) => NOW - days * DAY;
const d = (value: string) => dec(value)!;
const hash = (n: string) => `0x${n.repeat(64)}`;

const none: Lists = {
  address: '0xme',
  fills: [],
  funding: [],
  arrivals: [],
  landings: [],
  left: [],
  departed: [],
  passed: [],
  own: [],
  door: '0xdoor',
};
const fill = (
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
const passed = (way: 'in' | 'out', asset: string, amount: string, days: number, tx: string, more: Partial<Passed> = {}): Passed => ({
  id: `wallet:${tx}:${asset}`,
  hash: tx,
  at: ago(days),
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

/**
 * A month of one person: 1,000 came in, 700 of it went into trading, a trade closed with 20 and cost fees and funding, an ETH was
 * bought there, 100 came back to the wallet for a fee of 1, and 30 went to somebody else.
 */
const month: Lists = {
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
const DOLLARS = d('318.59');
const WALLET = d('369');
const result = d('18.8');
const pnl = [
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
const PRICE: Record<number, string> = {};
const price: PastIn['price'] = (asset, at) => (asset === 'ETH' ? d(PRICE[at] ?? (at >= ago(3.5) ? '3300.5' : '3000')) : null);
const moved = movedOf(month);
const drift = driftOf(DOLLARS, { at: -Infinity, worth: ZERO, made: result }, moved, ZERO);
const input: PastIn = {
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
const past = (more: Partial<PastIn> = {}): Past => {
  const now = pastOf({ ...input, ...more });
  if ('why' in now) throw new Error(now.why);
  return now;
};
const partsOf = (one: Change) =>
  str(sumOf([one.deposits, one.withdrawals, one.trading, one.coins, one.funding, one.fees].map((part) => d(part))));
const addsUp = (one: Change) => expect(partsOf(one)).toBe(str(d(one.to) - d(one.from)));

describe('what changed everything a person has', () => {
  // Catches: a split whose parts don't come to the difference, and a move between a person's own places told as money that came in or went out.
  it('splits a month to the last digit', () => {
    const { moments } = past();
    const one = changeOf(moments[0]!, moments.at(-1)!);
    addsUp(one);
    expect(one).toEqual({
      from: '0',
      to: '1017.64',
      deposits: '1000',
      withdrawals: '-30',
      trading: '20',
      coins: '30.05',
      funding: '-0.37',
      fees: '-2.04',
    });
  });

  // Catches: parts that add up over the whole range and not up to a moment in the middle of it, where a finger stands on the line.
  it('adds up between any two moments', () => {
    const { moments } = past();
    for (const a of moments) for (const b of moments) if (a.t < b.t) addsUp(changeOf(a, b));
    expect(moments.map((one) => str(one.worth))).toEqual([
      '0',
      '1000',
      '1000',
      '1007.22',
      '1018.8',
      '1018.59',
      '1047.64',
      '1017.64',
      '1017.64',
    ]);
  });

  it('starts a range at the last moment recorded before it, or at the first of all', () => {
    expect(within(past(), '1W')[0]!.t).toBe(ago(9));
    expect(within(past(), '1Y')[0]!.t).toBe(ago(25));
  });

  // Catches: a deposit the lists don't have yet told as a gain of the open trades.
  it('says it doesn’t know when the lists don’t explain the balance', () => {
    expect(drift).toBe(ZERO);
    const missing = driftOf(DOLLARS + d('250'), { at: -Infinity, worth: ZERO, made: result }, moved, ZERO);
    expect(missing).toBeNull();
    expect(pastOf({ ...input, drift: missing })).toMatchObject({ why: expect.stringContaining('isn’t known') });
    // what the open trades made since the last record is no missing move
    expect(driftOf(DOLLARS + d('3'), { at: -Infinity, worth: ZERO, made: result }, moved, d('1000'))).toBe(d('3'));
  });

  // Catches: a coin without a price for that day counted as nothing, which would read as a gain of its whole worth.
  it('goes back only as far as every part is known', () => {
    const { moments } = past({ price: (asset, at) => (at >= ago(3.5) ? price(asset, at) : null) });
    expect(moments[0]!.t).toBe(ago(3));
    expect(past({ known: [{ from: ago(7), words: 'Not listed before then.' }] }).moments[0]!.t).toBe(ago(6));
    expect(pastOf({ ...input, known: [{ from: NOW, words: 'Not recorded.' }] })).toEqual({ why: 'Not recorded.' });
  });
});

describe('every move once', () => {
  it('joins the two lists that tell a move between a person’s own places', () => {
    const own = moved.filter((one) => one.kind === 'own');
    expect(own.map((one) => [one.id, one.amount, one.state])).toEqual([
      ['withdrawal:7', '99', 'done'],
      [`421614:${hash('b')}`, '700', 'done'],
    ]);
    expect(moved.filter((one) => one.id.startsWith('wallet:')).map((one) => [one.what, one.amount])).toEqual([
      ['withdrawal', '-30'],
      ['deposit', '1000'],
    ]);
  });

  // Catches: a withdrawal nobody answered for, or one that failed, taken off what the person has.
  it('takes nothing off for a withdrawal that failed or has no answer', () => {
    const one = month.left[0]!;
    const all = movedOf({
      ...none,
      left: [
        { ...one, status: 'failed' },
        { ...one, nonce: '8', status: 'pending', unanswered: true },
      ],
    });
    expect(all.map((row) => [row.state, row.legs, row.fee])).toEqual([
      ['on its way', [], null],
      ['failed', [], null],
    ]);
  });

  // Catches: a worthless coin that somebody called "USDC" and sent to everybody, counted as a deposit.
  it('gives no worth to a coin that is only known by its name', () => {
    const all = movedOf({ ...none, passed: [passed('in', 'USDC', '5000', 1, hash('e'), { sure: false })] });
    expect(all).toMatchObject([{ legs: [], more: 'It has no price, so it isn’t in your total' }]);
  });
});
