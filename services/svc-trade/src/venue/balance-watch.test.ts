import { describe, expect, it } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import {
  withdrawalAssetOf,
  VenueRefusalError,
  type AsOf,
  type UserVenue,
  type UserVenueAccount,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, TestVenueSimulator, seedTestVenue, type TestVenueTypedData } from '@intafaced/venue-sim';
import { InMemoryBalanceWatchStore } from './balance-watch-store.js';
import { VenueBalanceWatch, type VenueBalanceChange, type VenueFillNotice } from './balance-watch.js';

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
        return (...args: Parameters<UserVenue['fills']>) => {
          reads.fills++;
          return target.fills(...args);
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
  it('starts from the venue totals it first reads and publishes nothing for what was already there', async () => {
    const w = await world();
    w.sim.deposit(w.account, 'USDC', a('1000'), '84532:0xaa:0');
    expect(await w.watch.tick()).toMatchObject({ accounts: 1, published: 0, failed: 0 });
    expect(w.published).toEqual([]);
  });

  it('publishes one event per deposit, each with its source, its id and the venue new total', async () => {
    const w = await world();
    w.sim.deposit(w.account, 'USDC', a('1000'), '84532:0xaa:0');
    await w.watch.tick();
    w.sim.deposit(w.account, 'USDC', a('25'), '84532:0xbb:0');
    w.sim.deposit(w.account, 'USDC', a('5'), '84532:0xcc:0');
    await w.watch.tick();
    expect(w.published.map((p) => [p.change.source, p.change.sourceId, p.change.change, p.change.total])).toEqual([
      ['deposit', '84532:0xbb:0', '25', '1025'],
      ['deposit', '84532:0xcc:0', '5', '1030'],
    ]);
    expect(w.published.at(-1)!.change.total).toBe(await w.total('USDC'));
    expect(w.published.every((p) => p.userId === USER)).toBe(true);
    await w.watch.tick();
    expect(w.published).toHaveLength(2);
  });

  // Catches: a credit already in the first totals, which the venue only later lists, published as new money.
  it('publishes only the new credit when the venue starts listing an old one', async () => {
    const w = await world();
    w.sim.deposit(w.account, 'USDC', a('25'), '84532:0xaa:0');
    const listed = w.sim.arrivals.bind(w.sim);
    w.sim.arrivals = async (account) => ({ ...(await listed(account)), value: [] });
    w.later();
    await w.watch.tick();
    w.sim.arrivals = listed;
    w.sim.deposit(w.account, 'USDC', a('5'), '84532:0xbb:0');
    await w.watch.tick();
    expect(w.published.map((p) => [p.change.source, p.change.sourceId, p.change.change, p.change.total])).toEqual([
      ['deposit', '84532:0xbb:0', '5', '30'],
    ]);
  });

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

  it('sends no fill notice for fills already there when it first reads the account', async () => {
    const w = await world();
    w.sim.deposit(w.account, 'USDC', a('100000'), '84532:0xaa:0');
    const ask = (await w.sim.book('BTC-USDC', 1)).value.asks[0]!.price;
    await w.run({
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'buy',
      type: 'limit',
      amount: a('0.01'),
      price: ask,
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: 'balance-watch:before:1',
      builderFee: null,
    });
    await w.watch.tick();
    expect(w.filled).toEqual([]);
  });

  it('names a spot fill as a trade on each asset it moved, ending on the venue totals', async () => {
    const w = await world();
    w.sim.deposit(w.account, 'USDC', a('100000'), '84532:0xaa:0');
    await w.watch.tick();
    const book = (await w.sim.book('BTC-USDC', 1)).value;
    const ask = book.asks[0]!.price;
    expect(
      await w.run({
        kind: 'place_order',
        symbol: 'BTC-USDC',
        side: 'buy',
        type: 'limit',
        amount: a('0.01'),
        price: ask,
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: 'balance-watch:buy:1',
        builderFee: null,
      }),
    ).toMatchObject({ accepted: true });
    await w.watch.tick();
    const fill = (await w.sim.fills(w.account, new Date(0))).value[0]!;
    const byAsset = new Map(w.published.map((p) => [p.change.asset, p.change]));
    expect([...byAsset.keys()].sort()).toEqual(['BTC', 'USDC']);
    for (const asset of ['BTC', 'USDC']) {
      expect(byAsset.get(asset)).toMatchObject({ source: 'trade', sourceId: fill.fillId, total: await w.total(asset) });
    }
    expect(w.published).toHaveLength(2);
  });

  it('publishes a change the venue names no record for once, as other, with the venue total', async () => {
    const w = await world();
    w.sim.deposit(w.account, 'USDC', a('1000'), '84532:0xaa:0');
    await w.watch.tick();
    await w.run({
      kind: 'withdraw',
      asset: withdrawalAssetOf({}, 'USDC'),
      amount: a('100'),
      destination: w.account.owner,
      withdrawalKey: 'balance-watch:w1',
    });
    await w.watch.tick();
    expect(w.published).toHaveLength(1);
    expect(w.published[0]!.change).toMatchObject({ source: 'other', sourceId: null, total: await w.total('USDC') });
    expect(parseAmount(w.published[0]!.change.change) < 0n).toBe(true);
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

  it('reads no fills or markets while the totals stand still, and reads them once when a total moves', async () => {
    const w = await world();
    w.sim.deposit(w.account, 'USDC', a('1000'), '84532:0xaa:0');
    await w.watch.tick();
    expect(w.reads.fills).toBe(1);
    expect(w.reads.markets).toBe(1);
    for (let i = 0; i < 5; i++) await w.watch.tick();
    expect(w.reads.fills).toBe(1);
    expect(w.reads.markets).toBe(1);
    w.sim.deposit(w.account, 'USDC', a('25'), '84532:0xbb:0');
    await w.watch.tick();
    expect(w.reads.fills).toBe(2);
    expect(w.reads.markets).toBe(2);
    expect(w.published.map((p) => [p.change.source, p.change.change])).toEqual([['deposit', '25']]);
  });

  it('watches a venue that does not offer arrivals: asks once per venue, publishes changes as other and keeps its cursor (#12448)', async () => {
    const w = await world({ refuseArrivals: true });
    w.sim.deposit(w.account, 'USDC', a('1000'), '84532:0xaa:0');
    expect(await w.watch.tick()).toMatchObject({ accounts: 1, published: 0, failed: 0 });
    expect(w.reads.arrivals).toBe(1);
    w.sim.deposit(w.account, 'USDC', a('25'), '84532:0xbb:0');
    expect(await w.watch.tick()).toMatchObject({ published: 1, failed: 0 });
    expect(w.reads.arrivals).toBe(1);
    expect(w.published[0]!.change).toMatchObject({ source: 'other', change: '25', total: await w.total('USDC') });
    await w.watch.tick();
    expect(w.published).toHaveLength(1);
    expect(w.reads.fills).toBe(2);
    expect(w.reads.arrivals).toBe(1);
  });

  it('stops the current tick and backs off exponentially when the venue answers HTTP 429 (#12448)', async () => {
    let now = Date.UTC(2026, 11, 2, 4, 0, 0);
    const clock = () => new Date(now);
    const accounts = [0, 1, 2].map((n) => ({
      userId: `user-${n}`,
      owner: `0x${(n + 1).toString(16).padStart(40, '0')}`,
      subAccount: null,
    }));
    let balanceCalls = 0;
    let should429 = true;
    const nothing = <T>(): AsOf<readonly T[]> => ({ venueId: 'hyperliquid-testnet', value: [], asOf: clock() });
    const venue = partial<UserVenue>({
      venue: partial<UserVenue['venue']>({ id: 'hyperliquid-testnet' }),
      markets: async () => nothing(),
      fills: async () => nothing(),
      balances: async () => {
        balanceCalls += 1;
        if (should429) {
          throw new VenueRefusalError({
            venueId: 'hyperliquid-testnet',
            code: 'venue_down',
            detail: 'info clearinghouseState answered HTTP 429',
          });
        }
        return nothing();
      },
    });
    const watch = new VenueBalanceWatch({
      venue: async () => venue,
      accounts: async () => accounts,
      store: new InMemoryBalanceWatchStore(),
      publish: async () => {},
      now: clock,
    });

    expect(await watch.tick()).toMatchObject({ read: 1, failed: 1 });
    expect(balanceCalls).toBe(1);

    now += 15_000;
    expect(await watch.tick()).toMatchObject({ read: 0, failed: 0 });
    expect(balanceCalls).toBe(1);

    now += 15_000;
    expect(await watch.tick()).toMatchObject({ read: 1, failed: 1 });
    expect(balanceCalls).toBe(2);

    now += 30_000;
    expect(await watch.tick()).toMatchObject({ read: 0, failed: 0 });
    expect(balanceCalls).toBe(2);

    now += 30_000;
    should429 = false;
    expect(await watch.tick()).toMatchObject({ read: 3, failed: 0 });
    expect(balanceCalls).toBe(5);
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
