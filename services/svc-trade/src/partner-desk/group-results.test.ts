import { describe, expect, it } from 'vitest';
import { groupResultsSchema } from '@intafaced/contracts/trade-group-page';
import { add, formatAmount, parseAmount, sub, sum, type Amount } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import type { UserVenueFill, UserVenueFundingPayment, UserVenueMarket, UserVenuePosition } from '@intafaced/venue-contracts';
import { readGroupResults, type ResultsVenue } from './group-results.js';

const a = parseAmount;
const NOW = new Date('2027-01-02T12:00:00.000Z');
const LEADER = { venueId: 'somewhere', owner: '0x00000000000000000000000000000000000000d1', subAccount: null };
let n = 0;
const fill = (
  at: string,
  symbol: string,
  side: 'buy' | 'sell',
  [amount, price, before, realised, fee]: [string, string, string, string | null, string],
  more: Partial<UserVenueFill> = {},
): UserVenueFill => ({
  fillId: `f${(n += 1)}`,
  venueClientOrderId: null,
  symbol,
  side,
  price: a(price),
  amount: a(amount),
  role: 'taker',
  venueFee: a(fee),
  builderFee: a('0'),
  feeAsset: 'USDC',
  realisedPnl: realised === null ? null : a(realised),
  filledAt: new Date(at),
  positionBefore: a(before),
  ...more,
});
const funding = (at: string, symbol: string, side: 'long' | 'short', amount: string) =>
  partial<UserVenueFundingPayment>({ symbol, side, amount: a(amount), asset: 'USDC', periodAt: new Date(at) });
const position = (symbol: string, size: string, unrealisedPnl: string) =>
  partial<UserVenuePosition>({ symbol, side: 'long', size: a(size), unrealisedPnl: a(unrealisedPnl) });

function venueOf(
  fills: readonly UserVenueFill[],
  { paid = [], open = [] }: { paid?: UserVenueFundingPayment[] | null; open?: UserVenuePosition[] } = {},
) {
  const asked: Date[] = [];
  const asOf = <T>(value: T) => ({ venueId: 'somewhere', value, asOf: NOW });
  const venue = partial<ResultsVenue>({
    venue: partial<ResultsVenue['venue']>({ id: 'somewhere', displayName: 'Somewhere' }),
    markets: async () =>
      asOf(['BTC-PERP', 'ETH-PERP', 'SOL-PERP'].map((symbol) => partial<UserVenueMarket>({ symbol, kind: 'perpetual' }))),
    fills: async (_: unknown, since: Date) => {
      asked.push(since);
      return asOf(fills.filter((f) => f.filledAt >= since));
    },
    positions: async () => asOf(open),
    ...(paid === null ? {} : { fundingPayments: async () => asOf(paid) }),
  });
  return { venue, asked };
}

const WON = [
  fill('2026-12-01T10:00:00.000Z', 'BTC-PERP', 'buy', ['1', '100', '0', null, '0.05']),
  fill('2026-12-01T12:00:00.000Z', 'BTC-PERP', 'sell', ['1', '110', '1', '10', '0.055']),
];
// Turns round in one order: a short that lost, and a long that is open since and half sold again.
const TURNED = [
  fill('2026-12-02T10:00:00.000Z', 'ETH-PERP', 'sell', ['2', '50', '0', null, '0.1']),
  fill('2026-12-03T10:00:00.000Z', 'ETH-PERP', 'buy', ['4', '60', '-2', '-20', '0.24']),
  fill('2026-12-04T10:00:00.000Z', 'ETH-PERP', 'sell', ['1', '55', '2', '-5', '0.055']),
];
// Opened before the first day that counts.
const EARLIER = [fill('2026-11-01T10:00:00.000Z', 'SOL-PERP', 'sell', ['3', '9', '3', '-3', '0.02'])];

describe('how a group’s leader trades', () => {
  // Catches: a loss, a trade that turned round, or the part of an open one that lost already, left out of what members read.
  it('counts every trade that closed, and what it leaves out adds up with it to all that the exchange lists', async () => {
    const paid = [
      funding('2026-12-01T11:00:00.000Z', 'BTC-PERP', 'long', '-0.5'),
      funding('2026-12-02T11:00:00.000Z', 'ETH-PERP', 'short', '0.25'),
      funding('2026-12-05T11:00:00.000Z', 'ETH-PERP', 'long', '-0.125'),
    ];
    const fills = [...EARLIER, ...WON, ...TURNED];
    const { venue, asked } = venueOf(fills, { paid, open: [position('ETH-PERP', '1', '-7.5')] });
    const said = groupResultsSchema.parse(await readGroupResults(venue, LEADER, NOW));
    expect(asked).toEqual([new Date('2026-10-05T00:00:00.000Z')]);
    // 10 − 0.105 − 0.5, and −20 − 0.1 − half of 0.24 + 0.25.
    expect(said).toMatchObject({
      from: '2026-10-05T00:00:00.000Z',
      closed: 2,
      won: 1,
      lost: 1,
      unknown: 0,
      gains: '9.395',
      losses: '-19.97',
      net: '-10.575',
      best: '9.395',
      worst: '-19.97',
      rest: { open: 1, earlier: 1, running: '-7.5' },
      days: [
        { day: '2026-12-01', closed: 1, unknown: 0, net: '9.395' },
        { day: '2026-12-03', closed: 1, unknown: 0, net: '-19.97' },
      ],
      trades: [
        { market: 'ETH-PERP', side: 'short', net: '-19.97' },
        { market: 'BTC-PERP', side: 'long', net: '9.395' },
      ],
    });
    const all = add(sum(fills.map((f) => sub((f.realisedPnl ?? 0n) as Amount, f.venueFee))), sum(paid.map((f) => f.amount)));
    expect(formatAmount(add(a(said.net), a(said.rest.taken!)))).toBe(formatAmount(all));
  });

  // Catches: a zero, or a better sum, where nobody can say what a trade came to.
  it('says what it doesn’t know, and never counts it as nothing', async () => {
    const odd = [
      fill('2026-12-06T10:00:00.000Z', 'SOL-PERP', 'buy', ['1', '9', '0', null, '0.01'], { feeAsset: 'HYPE' }),
      fill('2026-12-06T11:00:00.000Z', 'SOL-PERP', 'sell', ['1', '8', '1', '-1', '0.01'], { feeAsset: 'HYPE' }),
    ];
    const one = await readGroupResults(venueOf([...WON, ...odd]).venue, LEADER, NOW);
    expect(one).toMatchObject({ closed: 2, won: 1, lost: 0, unknown: 1, trades: [{ market: 'SOL-PERP', net: null }, { net: '9.895' }] });
    expect(one.days.at(-1)).toEqual({ day: '2026-12-06', closed: 1, unknown: 1, net: '0' });
    const unread = await readGroupResults(venueOf(WON, { paid: null }).venue, LEADER, NOW);
    expect(unread).toMatchObject({ closed: 1, won: 0, unknown: 1, best: null, rest: { taken: null } });
    expect(await readGroupResults(venueOf([]).venue, LEADER, NOW)).toMatchObject({ closed: 0, net: '0', best: null, days: [], trades: [] });
  });
});
