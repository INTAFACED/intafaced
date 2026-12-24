import { describe, expect, it } from 'vitest';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import type { UserVenue, UserVenueFill, UserVenueOrder, UserVenuePosition } from '@intafaced/venue-contracts';
import { partial } from '@intafaced/service-kit/testing';
import { SharedTrades, type SharedTradeRow } from './shared-trades.js';

const OWNER = '0x00000000000000000000000000000000000000d3';
const T0 = Date.parse('2026-12-24T10:00:00.000Z');
const at = (minute: number) => new Date(T0 + minute * 60_000);

let ids = 0;
const fill = (
  minute: number,
  side: 'buy' | 'sell',
  [amount, price, before]: [string, string, string],
  symbol = 'BTC-PERP',
): UserVenueFill => ({
  fillId: `f${ids++}`,
  venueClientOrderId: `0xsecret${ids}`,
  symbol,
  side,
  price: a(price),
  amount: a(amount),
  role: 'taker',
  venueFee: a('1'),
  builderFee: a('0.5'),
  feeAsset: 'USDC',
  realisedPnl: null,
  filledAt: at(minute),
  positionBefore: a(before),
});
const held = (size: string, liquidation: string, symbol = 'BTC-PERP') =>
  ({
    symbol,
    side: 'long',
    size: a(size),
    margin: a('777'),
    liquidationPrice: { known: true, value: a(liquidation) },
  }) as UserVenuePosition;
const exit = (role: 'stop_loss' | 'take_profit', price: string, remaining: string) =>
  ({
    symbol: 'BTC-PERP',
    side: 'sell',
    reduceOnly: true,
    remaining: a(remaining),
    trigger: { price: a(price), source: 'mark', role, state: 'waiting' },
  }) as UserVenueOrder;

function world() {
  const book = {
    id: 'practice',
    fills: [fill(0, 'buy', ['4', '100', '0']), fill(1, 'buy', ['9', '55.5', '0'], 'ETH-PERP')],
    positions: [held('4', '61.25'), held('9', '33.75', 'ETH-PERP')],
    orders: [exit('stop_loss', '90', '4'), exit('take_profit', '130', '4')],
  };
  const rows: SharedTradeRow[] = [];
  const answer = <T>(value: T) => Promise.resolve({ venueId: book.id, value, asOf: at(0), reportedAt: at(0) });
  const venue = partial<UserVenue>({
    get venue() {
      return partial<UserVenue['venue']>({ id: book.id, practice: true });
    },
    fills: (_: unknown, since: Date) => answer(book.fills.filter((f) => f.filledAt >= since)),
    positions: () => answer(book.positions),
    openOrders: () => answer(book.orders),
  });
  const shared = new SharedTrades({
    venue: () => Promise.resolve(venue),
    account: (owner) => Promise.resolve({ venueId: book.id, owner: owner.toLowerCase(), subAccount: null }),
    ownWallets: (userId) => Promise.resolve(userId === 'sender' ? [{ owner: OWNER }] : []),
    store: {
      keep: (row) => {
        const same = rows.find((r) => +r.openedAt === +row.openedAt && +r.seenAt === +row.seenAt && r.market === row.market);
        if (!same) rows.push(row);
        return Promise.resolve((same ?? row).code);
      },
      find: (code) => Promise.resolve(rows.find((r) => r.code === code) ?? null),
    },
    now: () => at(2),
  });
  return { book, shared };
}
const OPEN = { owner: OWNER, market: 'BTC-PERP', side: 'long', openedAt: null, closedAt: null } as const;

describe('a trade shared from a practice account', () => {
  // Catches: a link that tells whose trade it is, or what else the account holds. A practice account is private, and the output schema
  // can't tell the owner's own wallet or liquidation price from a figure that belongs there.
  it('shows that one trade as the exchange records it, and nothing else of the account', async () => {
    const { book, shared } = world();
    const { code } = await shared.share('sender', OPEN);
    expect(await shared.share('sender', OPEN)).toEqual({ code });
    const seen = await shared.read('reader', code!);
    expect(seen).toEqual({
      is: 'trade',
      own: false,
      gotOut: false,
      trade: {
        market: 'BTC-PERP',
        side: 'long',
        openedAt: at(0).toISOString(),
        closedAt: null,
        size: '4',
        entry: '100',
        exit: null,
        result: null,
        afterFees: true,
        since: null,
        stop: { price: '90', part: null, late: false },
        target: '130',
      },
    });
    expect(await shared.read('sender', code!)).toMatchObject({ own: true });

    // They add, move the stop where the exchange closes them first, and get out at a loss.
    book.fills.push(fill(5, 'buy', ['4', '110', '4']));
    book.positions[0] = held('8', '95');
    expect(await shared.read('reader', code!)).toMatchObject({
      trade: { size: '8', entry: '105', since: { added: '4', closed: null }, stop: { price: '90', part: null, late: true } },
    });
    book.fills.push(fill(9, 'sell', ['8', '100', '8']), fill(12, 'buy', ['3', '99', '0']));
    book.positions[0] = held('3', '70');
    const over = await shared.read('reader', code!);
    // 40 lost and 4.5 in fees, of the 840 it cost. The trade they opened after it is not in the link.
    expect(over).toMatchObject({
      gotOut: true,
      trade: { closedAt: at(9).toISOString(), size: '8', exit: '100', stop: null, target: null },
    });
    expect(over.is === 'trade' && Number(over.trade.result)).toBeCloseTo(-44.5 / 840, 12);
  });

  // Catches: a changed link that shows somebody's trade, a trade shared by somebody who doesn't own the wallet, and a figure worked out
  // from fills and a position that don't fit each other.
  it('shows nothing for a changed link, another person’s wallet or a record that disagrees with itself', async () => {
    const { book, shared } = world();
    const { code } = await shared.share('sender', OPEN);
    const changed = `${code!.slice(0, -1)}${code!.endsWith('A') ? 'B' : 'A'}`;
    expect(await shared.read('reader', changed)).toEqual({ is: 'not_on_record' });
    await expect(shared.share('reader', OPEN)).rejects.toThrow('a wallet you signed with');
    expect(await shared.share('sender', { ...OPEN, side: 'short' })).toEqual({ code: null });
    book.positions[0] = held('3', '61.25');
    expect(await shared.read('reader', code!)).toEqual({ is: 'unread' });
    book.id = 'the-real-exchange';
    expect(await shared.read('reader', code!)).toEqual({ is: 'elsewhere' });
  });
});
