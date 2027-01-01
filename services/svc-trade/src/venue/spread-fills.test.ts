import { describe, expect, it } from 'vitest';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import { venueClientOrderId, type UserVenue, type UserVenueFill, type UserVenueMarket } from '@intafaced/venue-contracts';
import { partial } from '@intafaced/service-kit/testing';
import { fillNotices } from './fill-notices.js';
import { venueAlgoKey } from './spread.js';
import { piecesOf } from './spread-fills.js';

const account = { venueId: 'practice', owner: '0x00000000000000000000000000000000000000a6', subAccount: null };
const NOW = new Date('2026-12-31T10:00:00.000Z');
const row = (id: string, client_key: string, next_slice: number) => ({ id, client_key, total_qty: '3.000', pieces: 3, next_slice });
const nameOf = (key: string, i: number) => venueClientOrderId(account.venueId, venueAlgoKey({ owner: account.owner, clientKey: key }, i));
const fill = (fillId: string, venueClientOrderId: string | null, at = 0) =>
  partial<UserVenueFill>({
    fillId,
    venueClientOrderId,
    symbol: 'ETH-PERP',
    side: 'buy',
    price: a('3000'),
    amount: a('1'),
    venueFee: a('1'),
    builderFee: a('0'),
    feeAsset: 'USDC',
    realisedPnl: null,
    positionBefore: a('0'),
    filledAt: new Date(NOW.getTime() + at),
  });
const told = (fills: UserVenueFill[], pieces: ReturnType<typeof piecesOf>, tickSize = a('0.1')) =>
  fillNotices({
    venue: partial<UserVenue>({ venue: partial<UserVenue['venue']>({ proofLevel: 'test' as never }) }),
    account,
    seen: new Set(),
    fills,
    markets: [partial<UserVenueMarket>({ symbol: 'ETH-PERP', kind: 'perpetual', tickSize })],
    pieces,
    now: NOW,
  });

describe('the fills of an order over time', () => {
  // Catches: three hundred and sixty messages for one order, two such orders told as one, and an ordinary order that is taken for a piece.
  it('come under the one order the person placed, and its last piece says so', async () => {
    const pieces = piecesOf([row('one', 'k-1', 2), row('two', 'k-2', 1)], account);
    const list = await told(
      [
        fill('f1', nameOf('k-1', 0)),
        fill('f2', nameOf('k-1', 1), 1),
        fill('f3', nameOf('k-2', 0), 2),
        fill('f4', '0xother', 3),
        fill('f5', nameOf('k-1', 2), 4),
      ],
      pieces,
    );
    expect(list).toMatchObject([
      { orderKey: expect.stringMatching(/:spread:one$/), amount: '3', spread: { total: '3', last: true }, fills: [{}, {}, {}] },
      { orderKey: expect.stringMatching(/:spread:two$/), amount: '1', spread: { total: '3', last: false } },
      { orderKey: expect.stringMatching(/:0xother$/), amount: '1' },
    ]);
    expect((list as { spread?: unknown }[])[2]!.spread).toBeUndefined();
  });

  it('are known from the moment a piece goes out, before it is written down', () => {
    expect(piecesOf([row('one', 'k-1', 0)], account).get(nameOf('k-1', 0))).toEqual({ id: 'one', total: '3', last: false });
    expect(piecesOf([row('one', 'k-1', 3)], account).size).toBe(3);
  });
});

describe('the price of an order that filled at several prices', () => {
  const at = (price: string, amount: string, i: number) => ({ ...fill(`p${i}`, '0xone', i), price: a(price), amount: a(amount) });
  const priceOf = async (tick: string, ...fills: [string, string][]) => {
    const list = await told(
      fills.map(([price, amount], i) => at(price, amount, i)),
      new Map(),
      a(tick),
    );
    return (list as { price: string }[]).map(({ price }) => price);
  };

  // Catches: "at 60001.741212355716805443" on a phone; an average cut down instead of rounded to the nearest; and one rounded to nothing on a market of tiny prices.
  it('is the average in the decimals of the market, a half going up, and a single price stays as it is', async () => {
    expect(await priceOf('0.1', ['60001', '1.1'], ['60003', '0.65'])).toEqual(['60001.7']);
    expect(await priceOf('0.1', ['60001', '1'], ['60001.1', '1'])).toEqual(['60001.1']);
    expect(await priceOf('1', ['60001', '1'], ['60002', '2'])).toEqual(['60002']);
    expect(await priceOf('1', ['0.000012', '1'], ['0.000013', '2'])).toEqual(['0.000013']);
    expect(await priceOf('1', ['60001.25', '1'], ['60001.25', '2'])).toEqual(['60001.25']);
  });

  it('leaves each fill, the amount and the fee exact', async () => {
    const list = await told([at('60001', '1.10001', 0), at('60003', '0.65', 1)], new Map());
    expect(list).toMatchObject([{ amount: '1.75001', fills: [{ price: '60001', amount: '1.10001' }, { price: '60003' }] }]);
  });
});
