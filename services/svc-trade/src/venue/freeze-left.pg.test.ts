import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount as a, ZERO } from '@intafaced/ledger-client/money';
import {
  venueClientOrderId,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueBalance,
  type UserVenueFill,
  type UserVenueMarket,
  type UserVenueOrder,
  type UserVenuePosition,
} from '@intafaced/venue-contracts';
import { partial } from '@intafaced/service-kit/testing';
import { venueFreezeLeftSchema } from '@intafaced/contracts/trade-venue-freeze-procedures';
import { createTradeDatabase } from '../trade-database.testkit.js';
import { FreezeLeft, SqlFreezeLeftStore } from './freeze-left.js';
import { SqlEngineProtectionStore, type EngineProtection } from './protection-store.js';
import { SqlSpotConditionalStore, type SpotConditional } from './spot-conditional-store.js';

const FROZEN = new Date('2026-12-31T10:00:00.000Z');
const later = (minutes: number) => new Date(FROZEN.getTime() + minutes * 60_000);
const VENUE = 'practice';

interface Held {
  coins?: Record<string, string>;
  positions?: { symbol: string; side: 'long' | 'short'; size: string; entry: string }[];
  orders?: Partial<UserVenueOrder>[];
  fills?: { symbol: string; side: 'buy' | 'sell'; amount: string; at: Date; fee?: string }[];
}

describe('what a freeze leaves standing, on Postgres', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  /** One person, what they hold at the exchange, and the stops we kept for them. */
  function world(held: Record<string, Held | 'silent'>) {
    const [userId, owner] = [randomUUID(), `0x${randomUUID().replaceAll('-', '')}00000000`];
    const [coins, trades] = [new SqlSpotConditionalStore(db.sql), new SqlEngineProtectionStore(db.sql)];
    const ofAccount = ({ subAccount }: UserVenueAccount): Held => {
      const one = held[subAccount ?? 'main'] ?? {};
      if (one === 'silent') throw new Error('TEST: the exchange does not answer');
      return one;
    };
    const says = <T>(value: T) => ({ venueId: VENUE, value, asOf: later(1) });
    const venue = partial<UserVenue>({
      venue: partial<UserVenue['venue']>({ id: VENUE }),
      markets: async () =>
        says([
          partial<UserVenueMarket>({ symbol: 'SOL-USDC', kind: 'spot', baseAsset: 'SOL', lotSize: a('0.01') }),
          partial<UserVenueMarket>({ symbol: 'BTC-PERP', kind: 'perpetual', baseAsset: 'BTC', lotSize: a('0.001') }),
        ]),
      openOrders: async (of: UserVenueAccount) =>
        says(
          (ofAccount(of).orders ?? []).map((one) =>
            partial<UserVenueOrder>({
              venueOrderId: '1',
              venueClientOrderId: '0x01',
              symbol: 'BTC-PERP',
              side: 'buy',
              price: a('50000'),
              remaining: a('0.01'),
              status: 'open',
              reduceOnly: false,
              ...one,
            }),
          ),
        ),
      positions: async (of: UserVenueAccount) =>
        says(
          (ofAccount(of).positions ?? []).map((one) => ({
            ...partial<UserVenuePosition>({ symbol: one.symbol, side: one.side }),
            size: a(one.size),
            entryPrice: a(one.entry),
          })),
        ),
      balances: async (of: UserVenueAccount) =>
        says(Object.entries(ofAccount(of).coins ?? {}).map(([asset, total]) => ({ asset, total: a(total) }) as UserVenueBalance)),
      fills: async (of: UserVenueAccount) =>
        says(
          (ofAccount(of).fills ?? []).map(
            ({ symbol, side, amount, at, fee }) =>
              ({
                symbol,
                side,
                amount: a(amount),
                venueFee: fee ? a(fee) : ZERO,
                builderFee: ZERO,
                feeAsset: fee ? 'SOL' : 'USDC',
                filledAt: at,
              }) as UserVenueFill,
          ),
        ),
    });
    const common = { userId, venueId: VENUE, owner, agentAddress: `0x${'a1'.repeat(20)}`, region: 'DE', failure: null, cancelReason: null };
    const ends = async (move: (reason: string) => Promise<boolean>, reason: string | null) => {
      if (reason !== null) expect(await move(reason)).toBe(true);
    };
    return {
      userId,
      owner,
      left: (at = later(5)) =>
        new FreezeLeft({
          doors: [{ venue: async () => venue }],
          signed: {
            ownerSignedAccounts: async () => Object.keys(held).map((one) => ({ owner, subAccount: one === 'main' ? null : one })),
          },
          store: new SqlFreezeLeftStore(db.sql),
          now: () => at,
        }).of(userId),
      async coinStop(over: Partial<SpotConditional> = {}, reason: string | null = 'account_frozen') {
        const id = randomUUID();
        const row: SpotConditional = {
          ...common,
          id,
          clientKey: id,
          kind: 'stop_market',
          symbol: 'SOL-USDC',
          side: 'sell',
          quantity: a('2'),
          triggerPrice: a('90'),
          limitPrice: null,
          takeProfitPrice: null,
          entryPrice: null,
          entryTif: null,
          closePrice: null,
          exitQuantity: null,
          expireAt: null,
          status: 'armed',
          firedAt: null,
          createdAt: later(-60),
          termsAt: later(-60),
          ...over,
        };
        await coins.createOnce(row);
        await ends((cancelReason) => coins.move(id, row.status, 'cancelled', FROZEN, { cancelReason }), reason);
        return id;
      },
      moveStop: (id: string, price: string, at: Date) => coins.reprice(id, 'armed', a(price), null, at),
      async tradeStop(over: Partial<EngineProtection> = {}, reason: string | null = 'account_frozen') {
        const id = randomUUID();
        await trades.createOnce({
          ...common,
          id,
          clientKey: id,
          symbol: 'BTC-PERP',
          kind: 'trailing_stop',
          side: 'sell',
          quantity: a('0.02'),
          triggerSource: 'mark',
          triggerPrice: null,
          trailingDistance: a('1000'),
          bestPrice: a('61000'),
          status: 'armed',
          firedAt: null,
          createdAt: later(-60),
          ...over,
        });
        await ends((cancelReason) => trades.move(id, 'armed', 'cancelled', FROZEN, { cancelReason }), reason);
        return id;
      },
    };
  }

  // Catches: somebody believing in a stop that the freeze ended, on a coin or on a trade, or hearing another size or price than it had.
  it('names each stop that is gone, with what it stood for', async () => {
    const w = world({
      main: { coins: { SOL: '3' }, positions: [{ symbol: 'BTC-PERP', side: 'long', size: '0.015', entry: '58000' }] },
    });
    const [coin, trade] = [await w.coinStop(), await w.tradeStop()];
    const account = { venueId: VENUE, owner: w.owner, subAccount: null };
    const left = venueFreezeLeftSchema.parse(await w.left());
    const endedAt = FROZEN.toISOString();
    expect(left).toEqual({
      stops: [
        { id: trade, account, symbol: 'BTC-PERP', holds: 'long', size: '0.015', price: '60000', entryPrice: '58000', endedAt },
        { id: coin, account, symbol: 'SOL-USDC', holds: 'coin', size: '2', price: '90', entryPrice: null, endedAt },
      ],
      orders: [],
      keeps: [],
      unread: [],
      asOf: later(5).toISOString(),
    });
  });

  // Catches: a stop that goes on in a freeze and is kept from its owner, or one said to go on that the freeze ends: too new, moved since, or a pair that still waits.
  it('names the stops on a coin that go on, and no other', async () => {
    const w = world({ main: { coins: { SOL: '3' } } });
    const DAY = 24 * 60;
    const old = { createdAt: later(-3 * DAY), termsAt: later(-3 * DAY) };
    const goesOn = await w.coinStop({ ...old, limitPrice: a('80'), kind: 'stop_limit', status: 'open' }, null);
    const moved = await w.coinStop(old, null);
    expect(await w.moveStop(moved, '85', later(-60))).toBe(true);
    await w.coinStop(
      { ...old, kind: 'bracket', side: 'buy', entryPrice: a('100'), entryTif: 'GTC', takeProfitPrice: a('120'), status: 'entry' },
      null,
    );
    await w.tradeStop({ createdAt: old.createdAt }, null);
    await w.coinStop(old);
    const { keeps } = venueFreezeLeftSchema.parse(await w.left());
    const account = { venueId: VENUE, owner: w.owner, subAccount: null };
    expect(keeps).toEqual([{ id: goesOn, account, symbol: 'SOL-USDC', size: '2', price: '90' }]);
  });

  // Catches: an alarm about a stop that protects nothing any more, or never did.
  it('says nothing of a stop with nothing behind it', async () => {
    const w = world({ main: { coins: { SOL: '3' }, positions: [{ symbol: 'BTC-PERP', side: 'short', size: '1', entry: '58000' }] } });
    await w.coinStop({}, 'cancelled');
    await w.coinStop({ side: 'buy' });
    const pair = { kind: 'bracket', side: 'buy', entryPrice: a('100'), entryTif: 'GTC', takeProfitPrice: a('120') } as const;
    await w.coinStop({ ...pair, status: 'entry' });
    await w.tradeStop();
    expect((await w.left()).stops).toEqual([]);
    expect((await world({ main: { coins: { SOL: '3' } } }).left()).stops).toEqual([]);

    const own = await w.coinStop({ limitPrice: a('80'), kind: 'stop_limit' });
    expect((await w.left()).stops.map(({ id }) => id)).toEqual([own]);
    expect((await w.left(later(31 * 24 * 60))).stops).toEqual([]);
  });

  // Catches: a size that counts what has another stop by now, or what was bought after the freeze and never had one.
  it('counts only what was held all along and has no other stop', async () => {
    const sizes = async (held: Held, more?: Partial<SpotConditional>) => {
      const w = world({ main: held });
      await w.coinStop();
      await w.coinStop({ quantity: a('5'), triggerPrice: a('70') });
      if (more) await w.coinStop(more, null);
      return (await w.left()).stops.map(({ size, price }) => [size, price]);
    };
    const [sold, bought] = [
      { symbol: 'SOL-USDC', side: 'sell', at: later(1) } as const,
      { symbol: 'SOL-USDC', side: 'buy', at: later(2) } as const,
    ];
    expect(await sizes({ coins: { SOL: '3' } })).toEqual([
      ['2', '90'],
      ['1', '70'],
    ]);
    expect(
      await sizes({
        coins: { SOL: '3' },
        fills: [
          { ...sold, amount: '3' },
          { ...bought, amount: '3' },
        ],
      }),
    ).toEqual([]);
    // 5 when it froze, 2 after the sale, and of the 1.5 bought later 1.499 arrived, because the fee was taken in the coin.
    const again = {
      coins: { SOL: '3.499' },
      fills: [
        { ...sold, amount: '3' },
        { ...bought, amount: '1.5', fee: '0.001' },
      ],
    };
    expect(await sizes(again)).toEqual([['2', '90']]);
    // A new one of ours over 2, and one of another 0.5 at the exchange.
    const beside = {
      orders: [
        {
          symbol: 'SOL-USDC',
          side: 'sell',
          remaining: a('0.5'),
          trigger: { role: 'stop_loss', state: 'waiting', price: a('80') },
        } as never,
      ],
    };
    expect(await sizes({ coins: { SOL: '3' }, ...beside }, { triggerPrice: a('85') })).toEqual([['0.5', '90']]);
  });

  // Catches: a trade told as bare although a stop for all of it stands at the exchange, which writes such a one with nothing in `remaining`.
  it('knows a stop for the whole of a trade, and one that no longer waits', async () => {
    const sizes = async (role: string, state: string) => {
      const stop = { side: 'sell', reduceOnly: true, remaining: ZERO, trigger: { price: a('56000'), role, state } as never } as const;
      const w = world({ main: { positions: [{ symbol: 'BTC-PERP', side: 'long', size: '0.015', entry: '58000' }], orders: [stop] } });
      await w.tradeStop();
      const { stops, orders } = await w.left();
      return [stops.map(({ size }) => size), orders];
    };
    expect(await sizes('stop_loss', 'waiting')).toEqual([[], []]);
    expect(await sizes('stop_loss', 'failed')).toEqual([['0.015'], []]);
    expect(await sizes('take_profit', 'waiting')).toEqual([['0.015'], []]);
  });

  // Catches: an order that can still open something and isn't named, one that only closes and is, and a silence taken for "nothing".
  it('names the orders that can still open something, and the accounts nobody could read', async () => {
    const entryKey = 'order:test:entry';
    const cloid = venueClientOrderId(VENUE, entryKey);
    const w = world({
      main: {
        orders: [
          { venueClientOrderId: cloid, side: 'sell', trigger: { price: a('49000'), role: 'stop_loss' } as never },
          { venueClientOrderId: '0x02', reduceOnly: true },
          { venueClientOrderId: '0x03', symbol: 'SOL-USDC', side: 'sell' },
          { venueClientOrderId: '0x04', symbol: 'SOL-USDC', side: 'buy', price: a('80'), remaining: a('4') },
          { venueClientOrderId: '0x05', status: 'filled', remaining: ZERO },
        ],
      },
      '0xbeside': 'silent',
    });
    await db.sql`
      INSERT INTO trade.user_venue_entry_exits
        (id, user_id, venue_id, owner, client_key, entry_key, symbol, kind, side, trigger_price, trigger_source, region, status, created_at, updated_at)
      VALUES (${randomUUID()}, ${w.userId}, ${VENUE}, ${w.owner}, 'c', ${entryKey}, 'BTC-PERP', 'stop_loss', 'buy', 51000, 'mark', 'DE', 'waiting', ${FROZEN}, ${FROZEN})`;
    const left = venueFreezeLeftSchema.parse(await w.left());
    expect(
      left.orders.map((one) => [one.venueClientOrderId, one.side, one.size, one.price, one.triggerPrice, one.stopCannotFollow]),
    ).toEqual([
      [cloid, 'sell', '0.01', '50000', '49000', true],
      ['0x04', 'buy', '4', '80', null, false],
    ]);
    expect(left.unread).toEqual([{ venueId: VENUE, owner: w.owner, subAccount: '0xbeside' }]);
  });
});
