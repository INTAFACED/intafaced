import { describe, expect, it } from 'vitest';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import { venueClientOrderId, type UserVenue, type UserVenueFill, type UserVenueMarket } from '@intafaced/venue-contracts';
import { partial } from '@intafaced/service-kit/testing';
import { fillNotices } from './fill-notices.js';
import { pieceKeys, venueAlgoKey } from './spread.js';
import { piecesOf } from './spread-fills.js';

const account = { venueId: 'practice', owner: '0x00000000000000000000000000000000000000a6', subAccount: null };
const NOW = new Date('2026-12-31T10:00:00.000Z');
const row = (id: string, client_key: string, next_slice: number) => ({
  id,
  client_key,
  total_qty: '3.000',
  spread_stop: null,
  pieces: 3,
  next_slice,
});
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
const told = (fills: UserVenueFill[], pieces: ReturnType<typeof piecesOf>) =>
  fillNotices({
    venue: partial<UserVenue>({ venue: partial<UserVenue['venue']>({ proofLevel: 'test' as never }) }),
    account,
    seen: new Set(),
    fills,
    markets: [partial<UserVenueMarket>({ symbol: 'ETH-PERP', kind: 'perpetual', tickSize: a('0.1'), priceSignificantFigures: 5 })],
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

  // Catches: one message for each piece, where every piece leaves with a stop of its own and so under another name.
  it('are known where each piece brings its own stop', () => {
    const there = { ...account, venueId: 'hyperliquid' };
    const { entry } = pieceKeys({ owner: there.owner, clientKey: 'k-1' }, 1);
    const pieces = piecesOf([{ ...row('one', 'k-1', 1), spread_stop: '2850' }], there);
    expect(pieces.get(venueClientOrderId(there.venueId, entry))).toEqual({ id: 'one', total: '3', last: false });
  });
});
