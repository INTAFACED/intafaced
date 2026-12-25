import { describe, expect, it } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { venueOrderFilled } from '@intafaced/events';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  decodeVenueWire,
  encodeVenueWire,
  type AsOf,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueMarket,
  type UserVenueOrderRecord,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, TestVenueSimulator, seedTestVenue, type TestVenueTypedData } from '@intafaced/venue-sim';
import { InMemoryBalanceWatchStore } from './balance-watch-store.js';
import { VenueBalanceWatch, type VenueBalanceChange } from './balance-watch.js';
import type { VenueFillNotice } from './fill-notices.js';

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111c9';
const OTHER_USER = '11111111-1111-4111-8111-1111111111ca';

async function world(opts: { refuseArrivals?: boolean } = {}) {
  let now = Date.UTC(2026, 10, 24, 3, 0, 0);
  const clock = () => new Date((now += 1000));
  const sim = new TestVenueSimulator({ clock, markets: TEST_VENUE_MARKETS, chainId: 84532 });
  await seedTestVenue(sim);
  const key = privateKeyToAccount(keccak256(toHex('intafaced TEST balance watch trader')));
  const owner = key.address.toLowerCase();
  const account: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
  const run = async (intent: VenueIntent) => {
    const prepared = await sim.prepare(account, { role: 'owner', address: owner }, intent);
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    return sim.submit(prepared, { digest: prepared.digest, signature, signedBy: owner });
  };
  const published: { userId: string; change: VenueBalanceChange }[] = [];
  const filled: { userId: string; fill: VenueFillNotice }[] = [];
  const store = new InMemoryBalanceWatchStore();
  let users = [USER];
  const reads = { fills: 0, arrivals: 0, markets: 0 };
  const venue = new Proxy(sim, {
    get(target, key) {
      if (key === 'fills')
        return (...[account, since]: Parameters<UserVenue['fills']>) => {
          reads.fills++;
          return target.fills(account, since);
        };
      if (key === 'markets')
        return (...args: Parameters<UserVenue['markets']>) => {
          reads.markets++;
          return target.markets(...args);
        };
      if (key === 'arrivals' && opts.refuseArrivals)
        return async () => {
          reads.arrivals++;
          throw new VenueRefusalError({ venueId: target.venue.id, code: 'not_offered', detail: 'TEST venue does not offer arrivals' });
        };
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const watch = new VenueBalanceWatch({
    venue: async () => venue,
    accounts: async () => users.map((userId) => ({ userId, owner, subAccount: null })),
    store,
    publish: async (userId, change) => {
      published.push({ userId, change });
    },
    publishFill: async (userId, fill) => {
      filled.push({ userId, fill });
    },
    now: () => new Date(now),
  });
  const total = async (asset: string) => formatAmount((await sim.balances(account)).value.find((b) => b.asset === asset)?.total ?? 0n);
  const later = () => void (now += 60 * 60_000);
  return { sim, account, run, watch, published, filled, store, total, reads, later, setUsers: (u: string[]) => (users = u) };
}

describe('the venue balance watch (J-cex-spot-15 #9)', () => {
  // Catches: a perpetual fill dropped because it moves no spot asset (the balance events skip it), or a fill told twice on a re-read; only a venue that fills shows it.
  it('sends one fill notice per new fill of the person own order, perpetual or spot, and never twice', async () => {
    const w = await world();
    w.sim.deposit(w.account, 'USDC', a('100000'), '84532:0xaa:0');
    await w.watch.tick();
    expect(await w.run({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' })).toMatchObject({
      accepted: true,
    });
    const ask = (await w.sim.book('BTC-PERP', 1)).value.asks[0]!.price;
    expect(
      await w.run({
        kind: 'place_order',
        symbol: 'BTC-PERP',
        side: 'buy',
        type: 'limit',
        amount: a('0.01'),
        price: ask,
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: 'balance-watch:perp:1',
        builderFee: null,
      }),
    ).toMatchObject({ accepted: true });
    await w.watch.tick();
    const fills = (await w.sim.fills(w.account, new Date(0))).value;
    expect(fills.length).toBeGreaterThan(0);
    expect(w.filled.map((f) => f.fill.fillKey)).toEqual(
      fills.map((f) => `venue-fill:${w.account.venueId}:${w.account.owner}:-:${f.fillId}`),
    );
    expect(w.filled[0]).toMatchObject({
      userId: USER,
      fill: { symbol: 'BTC-PERP', market: 'perpetual', side: 'buy', amount: formatAmount(fills[0]!.amount), test: true },
    });
    w.sim.deposit(w.account, 'USDC', a('5'), '84532:0xbb:0');
    await w.watch.tick();
    expect(w.filled).toHaveLength(fills.length);
  });

  it('publishes the same ids again when it stopped before writing its cursor', async () => {
    const w = await world();
    w.sim.deposit(w.account, 'USDC', a('1000'), '84532:0xaa:0');
    await w.watch.tick();
    w.sim.deposit(w.account, 'USDC', a('25'), '84532:0xbb:0');
    const write = w.store.write.bind(w.store);
    w.store.write = async () => {
      throw new Error('stopped here');
    };
    expect(await w.watch.tick()).toMatchObject({ failed: 1 });
    w.store.write = write;
    await w.watch.tick();
    expect(w.published).toHaveLength(2);
    expect(w.published[0]!.change).toEqual(w.published[1]!.change);
  });

  it('a read the venue budget refused is no reading: nothing is published and the cursor stays as it was (#13672)', async () => {
    let now = Date.UTC(2026, 11, 5, 8, 0, 0);
    const clock = () => new Date(now);
    const VENUE_ID = 'hyperliquid-testnet';
    const owner = '0x00000000000000000000000000000000000000c1';
    const account: UserVenueAccount = { venueId: VENUE_ID, owner, subAccount: null };
    const budgetRefused = (what: string) =>
      new VenueRefusalError({
        venueId: VENUE_ID,
        code: 'venue_down',
        detail: `info ${what} not sent: the venue's rate limit holds reads for 8 s more`,
      });
    let total = a('100');
    let refuse: 'balances' | 'fills' | null = null;
    const asOf = <T>(value: T): AsOf<T> => ({ venueId: VENUE_ID, value, asOf: clock() });
    const venue = partial<UserVenue>({
      venue: partial<UserVenue['venue']>({ id: VENUE_ID }),
      markets: async () => asOf([]),
      fills: async () => {
        if (refuse === 'fills') throw budgetRefused('userFillsByTime');
        return asOf([]);
      },
      balances: async () => {
        if (refuse === 'balances') throw budgetRefused('spotClearinghouseState');
        return asOf([{ asset: 'USDC', free: total, locked: a('0'), total }]);
      },
    });
    const store = new InMemoryBalanceWatchStore();
    const published: VenueBalanceChange[] = [];
    const watch = new VenueBalanceWatch({
      venue: async () => venue,
      accounts: async () => [{ userId: USER, owner, subAccount: null }],
      store,
      publish: async (_userId, change) => {
        published.push(change);
      },
      now: clock,
    });
    expect(await watch.tick()).toMatchObject({ read: 1, failed: 0, published: 0 });
    const cursor = await store.read(account);
    expect(cursor?.totals.get('USDC')).toBe(a('100'));

    total = a('125');
    refuse = 'balances';
    expect(await watch.tick()).toMatchObject({ read: 1, failed: 1, published: 0 });
    expect(published).toEqual([]);
    expect(await store.read(account)).toEqual(cursor);

    expect(await watch.tick()).toMatchObject({ read: 0 });
    now += 30_000;

    refuse = 'fills';
    expect(await watch.tick()).toMatchObject({ read: 1, failed: 1, published: 0 });
    expect(published).toEqual([]);
    expect(await store.read(account)).toEqual(cursor);

    now += 60_000;
    refuse = null;
    expect(await watch.tick()).toMatchObject({ read: 1, failed: 0, published: 1 });
    expect(published).toMatchObject([{ asset: 'USDC', source: 'other', change: '25', total: '125' }]);
  });

  describe('a fill that made a position smaller', () => {
    const NOW = Date.UTC(2026, 11, 22, 2, 56, 58);
    const account: UserVenueAccount = { venueId: 'test-venue', owner: '0x00000000000000000000000000000000000000e1', subAccount: null };
    const asOf = <T>(value: T): AsOf<T> => ({ venueId: account.venueId, value, asOf: new Date(NOW) });
    const part = (over: Partial<UserVenueFill>): UserVenueFill => ({
      fillId: 'f-1',
      venueClientOrderId: '0xaa',
      symbol: 'BTC-PERP',
      side: 'sell',
      price: a('45109'),
      amount: a('0.001'),
      role: 'taker',
      venueFee: a('0.02'),
      builderFee: a('0.01'),
      feeAsset: 'USDC',
      realisedPnl: a('-0.2'),
      filledAt: new Date(NOW),
      positionBefore: a('0.003'),
      ...over,
    });
    const stop = partial<UserVenueOrderRecord>({
      placedAt: new Date(NOW - 3_600_000),
      order: partial<UserVenueOrderRecord['order']>({
        venueClientOrderId: '0xaa',
        symbol: 'BTC-PERP',
        side: 'sell',
        trigger: { price: a('45115'), source: 'mark', role: 'stop_loss', state: 'triggered', triggeredAt: new Date(NOW), failure: null },
      }),
    });
    async function told(
      fills: UserVenueFill[],
      orderHistory: NonNullable<UserVenue['orderHistory']>,
      later = 0,
      store = new InMemoryBalanceWatchStore(),
    ) {
      let total = a('100');
      let now = NOW;
      const notices: VenueFillNotice[] = [];
      const watch = new VenueBalanceWatch({
        venue: async () =>
          partial<UserVenue>({
            venue: partial<UserVenue['venue']>({ id: account.venueId }),
            markets: async () => asOf([partial<UserVenueMarket>({ symbol: 'BTC-PERP', kind: 'perpetual' })]),
            fills: async () => asOf(total === a('100') ? [] : fills),
            balances: async () => asOf([{ asset: 'USDC', free: total, locked: a('0'), total }]),
            orderHistory,
          }),
        accounts: async () => [{ userId: USER, owner: account.owner, subAccount: null }],
        store,
        publish: async () => {},
        publishFill: async (_userId, notice) => void notices.push(notice),
        now: () => new Date(now),
      });
      await watch.tick();
      total = a('99');
      const second = await watch.tick();
      const atOnce = notices.length;
      if (later > 0) {
        now += later;
        await watch.tick();
      }
      return { notices, atOnce, second };
    }

    // Catches: a stop that fired told as an ordinary sale, once per piece the venue filled it in, or called closed while part is open; every field is optional to the schema.
    it('says the stop fired, once for all its pieces, with what it made or cost and what is still open', async () => {
      const second = part({ fillId: 'f-2', price: a('45107'), positionBefore: a('0.002'), filledAt: new Date(NOW + 1) });
      const { notices } = await told([part({}), second], async () => asOf([stop]));
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({
        symbol: 'BTC-PERP',
        side: 'sell',
        amount: '0.002',
        price: '45108',
        exit: { as: 'stop_loss', trigger: '45115' },
        result: '-0.4',
        fee: '0.06',
        asset: 'USDC',
        stillOpen: '0.001',
      });
    });

    // Catches: three purchases that filled the inbox with twenty-nine lines, and an order whose fills count twice or not at all after a stop between
    // telling and writing down: the message of the second look has another key and names every fill.
    it('tells an order once with each of its fills, and after a stop once more with the ones that came since', async () => {
      const fills = [
        // the same moment, and an id that sorts the other way
        part({ fillId: 'f-2', price: a('45107'), amount: a('0.0005'), positionBefore: a('0.002') }),
        part({ fillId: 'f-10' }),
        part({ fillId: 'f-3', venueClientOrderId: '0xbb', amount: a('0.0015'), positionBefore: a('0.0015'), filledAt: new Date(NOW + 2) }),
      ];
      const placed = (venueClientOrderId: string) =>
        partial<UserVenueOrderRecord>({
          placedAt: new Date(NOW),
          order: partial<UserVenueOrderRecord['order']>({ venueClientOrderId, symbol: 'BTC-PERP', side: 'sell' }),
        });
      const history = async () => asOf([placed('0xaa'), placed('0xbb')]);
      const { notices } = await told(fills, history);
      const tag = `${account.venueId}:${account.owner}:-`;
      expect(notices.map(({ fillKey, orderKey, amount, stillOpen }) => ({ fillKey, orderKey, amount, stillOpen }))).toEqual([
        { fillKey: `venue-fill:${tag}:f-10~f-2`, orderKey: `venue-order:${tag}:0xaa`, amount: '0.0015', stillOpen: '0.0015' },
        { fillKey: `venue-fill:${tag}:f-3`, orderKey: `venue-order:${tag}:0xbb`, amount: '0.0015', stillOpen: '0' },
      ]);
      expect(notices[0]!.fills).toMatchObject([
        { fillId: 'f-10', amount: '0.001', price: '45109', result: '-0.2', fee: '0.03', stillOpen: '0.002' },
        { fillId: 'f-2', amount: '0.0005', price: '45107', stillOpen: '0.0015' },
      ]);

      const stopped = new InMemoryBalanceWatchStore();
      const write = stopped.write.bind(stopped);
      let writes = 0;
      stopped.write = async (...args) => {
        writes += 1;
        if (writes === 2) {
          fills.push(part({ fillId: 'f-4', amount: a('0.0002'), positionBefore: a('0.0015'), filledAt: new Date(NOW + 1) }));
          throw new Error('stopped here');
        }
        return write(...args);
      };
      const again = await told(fills, history, 1_000, stopped);
      const ours = again.notices.filter((n) => n.orderKey?.endsWith('0xaa'));
      expect(ours.map((n) => n.fills!.map((f) => f.fillId))).toEqual([
        ['f-10', 'f-2'],
        ['f-10', 'f-2', 'f-4'],
      ]);
    });

    // Catches: an order in more fills than one message takes, which the bus refuses whole, so that nobody hears of it.
    it('tells an order of very many fills in several messages under one key', async () => {
      const many = Array.from({ length: 101 }, (_, i) =>
        part({ fillId: `m-${i}`, amount: a('0.00001'), positionBefore: a('0.003') - a('0.00001') * BigInt(i) }),
      );
      const listed = partial<UserVenueOrderRecord['order']>({ venueClientOrderId: '0xaa', symbol: 'BTC-PERP', side: 'sell' });
      const { notices } = await told(many, async () => asOf([partial<UserVenueOrderRecord>({ placedAt: new Date(NOW), order: listed })]));
      expect(notices.map((n) => n.fills?.length)).toEqual([100, 1]);
      expect(new Set(notices.map((n) => n.orderKey)).size).toBe(1);
      for (const notice of notices) expect(venueOrderFilled.schema.safeParse({ ...notice, userId: USER }).success).toBe(true);
    });

    // Catches: a fill lost, or a reason made up, when the venue does not give its orders; and one told without its reason when asking again in a moment would give it.
    it('without the venue’s orders gives the fill and no reason after a minute, and waits when the venue only asks to slow down', async () => {
      const closing = part({ amount: a('0.003') });
      const { notices, atOnce } = await told([closing], async () => Promise.reject(new Error('TEST no history')), 61_000);
      expect(atOnce).toBe(0);
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({ amount: '0.003', result: '-0.2', stillOpen: '0' });
      expect(notices[0]!.exit).toBeUndefined();
      const slow = await told([closing], async () => Promise.reject(new Error('info historicalOrders answered HTTP 429')));
      expect(slow.notices).toEqual([]);
      expect(slow.second).toMatchObject({ failed: 1 });
    });
  });

  // Catches: every look paying for the account's mode, or for its fills each time a price moves its open position, which spends
  // the room other people's notices are read with (#17251); and a fill or a deposit missed by the cheaper look. All of it is well typed.
  // Every answer goes over the wire, as the venue server's do: a figure that arrives as text ends the look (#17287).
  it('a quiet account costs one glance, a moving price no fills, and a fill listed late is still told once', async () => {
    let now = Date.UTC(2026, 11, 24, 4, 0, 0);
    const account: UserVenueAccount = { venueId: 'test-venue', owner: '0x00000000000000000000000000000000000000f1', subAccount: null };
    const asOf = <T>(value: T): AsOf<T> => ({ venueId: account.venueId, value, asOf: new Date(now) });
    const held = { spot: a('50'), settled: a('100'), positions: a('0') };
    const perps = () => held.settled + held.positions;
    let fills: UserVenueFill[] = [];
    let asked: string[] = [];
    const reads =
      <T>(name: string, value: () => T) =>
      async () => {
        asked.push(name);
        return decodeVenueWire<AsOf<T>>(JSON.parse(JSON.stringify(encodeVenueWire(asOf(value())))));
      };
    const row = (asset: string, total: bigint) => ({ asset, free: total, locked: a('0'), total });
    const published: VenueBalanceChange[] = [];
    const notices: VenueFillNotice[] = [];
    const watch = new VenueBalanceWatch({
      venue: async () =>
        partial<UserVenue>({
          venue: partial<UserVenue['venue']>({ id: account.venueId }),
          markets: async () => asOf([partial<UserVenueMarket>({ symbol: 'BTC-PERP', kind: 'perpetual' })]),
          balanceGlance: reads('glance', () => ({
            spot: [{ asset: 'USDC', total: held.spot }],
            perps: { asset: 'USDC-PERP', total: perps(), settled: held.settled },
          })),
          balances: reads('balances', () => [row('USDC', held.spot), row('USDC-PERP', perps())]),
          arrivals: reads('arrivals', () => []),
          fills: reads('fills', () => fills),
        }),
      accounts: async () => [{ userId: USER, owner: account.owner, subAccount: null }],
      store: new InMemoryBalanceWatchStore(),
      publish: async (_userId, change) => void published.push(change),
      publishFill: async (_userId, notice) => void notices.push(notice),
      now: () => new Date(now),
    });
    const look = async () => {
      asked = [];
      now += 15_000;
      expect(await watch.tick()).toMatchObject({ read: 1, failed: 0 });
      return asked;
    };
    const everything = ['glance', 'balances', 'arrivals', 'fills'];

    expect(await look()).toEqual(everything);
    expect(await look()).toEqual(['glance']);
    expect(await look()).toEqual(['glance']);
    expect(await look()).toEqual(everything);
    expect(await look()).toEqual(['glance']);

    held.settled = a('-900.5');
    held.positions = a('1000');
    expect(await look()).toEqual(everything);
    expect(notices).toEqual([]);
    fills = [
      partial<UserVenueFill>({
        fillId: 'late',
        symbol: 'BTC-PERP',
        side: 'buy',
        price: a('100000'),
        amount: a('0.01'),
        venueFee: a('0.5'),
        builderFee: a('0'),
        feeAsset: 'USDC',
        realisedPnl: null,
        filledAt: new Date(now),
        positionBefore: a('0'),
      }),
    ];
    held.positions = a('1001');
    expect(await look()).toEqual(['glance', 'balances']);
    expect(published.at(-1)).toMatchObject({ asset: 'USDC-PERP', source: 'other', change: '1', total: '100.5' });
    expect(await look()).toEqual(['glance']);
    expect(await look()).toEqual(everything);
    expect(notices).toMatchObject([{ symbol: 'BTC-PERP', side: 'buy', amount: '0.01' }]);
    held.positions = a('1002');
    expect(await look()).toEqual(['glance', 'balances']);

    held.spot = a('75');
    expect(await look()).toEqual(everything);
    expect(published.filter((c) => c.asset === 'USDC')).toMatchObject([{ change: '25', total: '75' }]);
    expect(notices).toHaveLength(1);
  });

  it('tells each person whose wallet signed for the account, and no one else', async () => {
    const w = await world();
    w.setUsers([USER, OTHER_USER]);
    await w.watch.tick();
    w.sim.deposit(w.account, 'USDC', a('7'), '84532:0xdd:0');
    await w.watch.tick();
    expect(w.published.map((p) => p.userId).sort()).toEqual([USER, OTHER_USER].sort());
    expect(new Set(w.published.map((p) => p.change.changeId)).size).toBe(1);
  });
});
