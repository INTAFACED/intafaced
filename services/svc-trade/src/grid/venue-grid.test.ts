import type http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex, type TypedDataDefinition } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction, UserVenueAccount } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { HttpUserVenue } from '../venue/http-user-venue.js';
import { InMemoryPreparedActionStore } from '../venue/prepared-action-store.js';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { UserVenueDoor, UserVenueDoorError } from '../venue/user-venue-door.js';
import { MemoryWalletConnectionGate } from '../venue/wallet-connection.testkit.js';
import { MemoryVenueListingStore } from '../venue/venue-listing-store.js';
import { StoreVenueRoutingGate } from '../venue/venue-listing.js';
import { InMemoryVenueGridStore } from './venue-grid-store.js';
import { VenueGrid } from './venue-grid.js';

// J-copy-bots-otc-14 in svc-trade: the spot grid on the person's own venue account, against the TEST venue simulator over
// HTTP. The venue holds the coins, the locks and the fills; nothing here is posted. Every figure is TEST. Each test lists a
// TEST spot market of its own, so its book is only what the test puts there.

const a = parseAmount;
const USER = '11111111-1111-4111-8111-11111111c514';
const person = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333c9',
  scopes: ['trade:read', 'trade:write'],
  tier: 'full',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;
const wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue grid')));
const owner = wallet.address.toLowerCase();
const BUILDER = '0x00000000000000000000000000000000000000b4';
const REGION = 'DE';
const SEED = 'intafaced unit TEST venue grid seed';
const trader = (name: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST venue grid trader ${name}`)));
const POLICY = { countRange: { min: 2, max: 100 }, boundsMaxDistanceBps: 1000, presetSource: null, withdrawDailyCap: new Map() } as const;

describe('the spot grid on the venue (J-copy-bots-otc-14)', { timeout: 60_000 }, () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  let venueId: string;
  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    await seedTestVenue(sim);
    venueId = ((await (await fetch(`${url}/venue`)).json()) as { venue: { id: string } }).venue.id;
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  let door: UserVenueDoor;
  let listings: MemoryVenueListingStore;
  let grid: VenueGrid;
  let freeze: MemoryFreezeRead;
  // The person's wallet is connected to the account; a test that lets the connection expire connects it again.
  const connection = new MemoryWalletConnectionGate();
  connection.connect(USER, owner);
  let n = 0;
  const id = (tag: string) => `${tag}-${(n += 1)}`;
  let SYM = '';
  let BASE = '';

  const account = (who = owner): UserVenueAccount => ({ venueId, owner: who, subAccount: null });
  const balance = async (asset: string, who = owner) =>
    (await sim.balances(account(who))).value.find((b) => b.asset === asset) ?? { free: a('0'), locked: a('0') };
  const ourOpen = async () => (await sim.openOrders(account())).value.filter((o) => o.symbol === SYM);

  async function signAndSend(prepared: { actionKey: string; prepared: PreparedVenueAction }) {
    const signature = await wallet.signTypedData(prepared.prepared.typedData as TypedDataDefinition);
    return door.submit(person, prepared.actionKey, { digest: prepared.prepared.digest, signature, signedBy: owner });
  }

  /** Another TEST trader acts on the venue directly with their own key. */
  async function outside(key: PrivateKeyAccount, intent: Omit<PlaceUserOrderIntent, 'kind' | 'builderFee' | 'reduceOnly'>) {
    const who = key.address.toLowerCase();
    const prepared = await sim.prepare(
      account(who),
      { role: 'owner', address: who },
      { kind: 'place_order', reduceOnly: false, builderFee: null, ...intent },
    );
    const signature = await key.signTypedData(prepared.typedData as TypedDataDefinition);
    return sim.submit(prepared, { digest: prepared.digest, signature, signedBy: who });
  }
  async function outsideCancel(key: PrivateKeyAccount, clientOrderKey: string) {
    const who = key.address.toLowerCase();
    const prepared = await sim.prepare(
      account(who),
      { role: 'owner', address: who },
      { kind: 'cancel_order', symbol: SYM, clientOrderKey },
    );
    const signature = await key.signTypedData(prepared.typedData as TypedDataDefinition);
    return sim.submit(prepared, { digest: prepared.digest, signature, signedBy: who });
  }

  const maker = trader('maker');
  const taker = trader('taker');
  let bidKey = '';

  beforeEach(async () => {
    BASE = `VG${(n += 1)}X`;
    SYM = `${BASE}-USDC`;
    const added = await fetch(`${url}/test/market-add`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ symbol: SYM, baseAsset: BASE, quoteAsset: 'USDC', maxOrderQty: null, maxOrderNotional: null }),
    });
    expect(added.status).toBe(200);
    listings = new MemoryVenueListingStore();
    await listings.appendListing({
      venueId,
      symbol: SYM,
      version: 1,
      change: 'listing',
      opensAt: new Date('2026-01-01T00:00:00.000Z'),
      delistsAt: null,
      routing: 'show',
      approvalId: `test-stack-listing:${venueId}:${SYM}`,
      proposerId: 'TEST fixture',
      approverId: 'TEST fixture approval',
      executorId: 'TEST fixture',
      reason: 'TEST fixture listing',
      recordedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    door = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listings),
      ordersPageMax: 100,
      slippageCapBps: 500,
      closeSlippageBps: 1000,
      spreadLimitBps: 5000,
      walletConnection: connection,
      now: () => new Date(),
    } as never);
    freeze = new MemoryFreezeRead();
    grid = new VenueGrid({
      door,
      store: new InMemoryVenueGridStore(),
      policy: POLICY,
      verification: () => ({ mode: 'required', level: 'full' }),
      keySeed: SEED,
      liveTier: async () => 'full',
      freeze,
      now: () => new Date(),
    });
    for (const [who, asset, amount] of [
      [owner, 'USDC', '1000'],
      [maker.address.toLowerCase(), BASE, '100'],
      [maker.address.toLowerCase(), 'USDC', '100000'],
      [taker.address.toLowerCase(), BASE, '100'],
      [taker.address.toLowerCase(), 'USDC', '100000'],
    ] as const)
      sim.deposit(account(who), asset, a(amount), `chain:venue-grid:${id('d')}`);
    // A two-sided book around 105: the mark the grid is planned and placed around.
    bidKey = `order:maker:${id('bid')}`;
    await outside(maker, {
      symbol: SYM,
      side: 'buy',
      type: 'limit',
      amount: a('0.01'),
      price: a('104.5'),
      timeInForce: 'GTC',
      clientOrderKey: bidKey,
    });
    await outside(maker, {
      symbol: SYM,
      side: 'sell',
      type: 'limit',
      amount: a('5'),
      price: a('105.5'),
      timeInForce: 'GTC',
      clientOrderKey: `order:maker:${id('ask')}`,
    });
  });

  async function approveBuilder() {
    await signAndSend(
      await door.prepare(person, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('5') },
        actionKey: `builder-fee:${owner}:${id('fee')}`,
      }),
    );
  }

  const create = (over: Record<string, unknown> = {}) =>
    grid.create(
      person,
      {
        clientRequestId: `grid-${id('k')}`,
        symbol: SYM,
        lowerPrice: '100',
        upperPrice: '110',
        gridCount: 11,
        investment: '550',
        owner,
        ...over,
      },
      REGION,
    );

  /** The wallet signs the bot's agent permission the view asks for, and it goes to the venue through the bot. */
  async function sign(view: Awaited<ReturnType<typeof create>>) {
    // The permission is one per person and account: a later test's bot finds it on the venue already.
    if (!view.next) return grid.get(person, view.botId);
    const next = view.next;
    const stored = await door.stored(person, next.actionKey);
    const signature = await wallet.signTypedData(stored!.prepared.typedData as TypedDataDefinition);
    return grid.submitPermission(person, {
      botId: view.botId,
      actionKey: next.actionKey,
      signature: { digest: next.digest, signature, signedBy: owner },
    });
  }

  it('a bot waiting for its permission still opens while the wallet connection has expired; asking to sign needs the connection (#12887)', async () => {
    await approveBuilder();
    const made = await create();
    expect(made.status).toBe('signing');
    connection.expired.add(`${USER}:${owner}`);
    try {
      // The read answers the bot as it is, with no permission to sign until the wallet connects again.
      const read = await grid.get(person, made.botId);
      expect([read.botId, read.status, read.next]).toEqual([made.botId, 'signing', null]);
      expect(read.venue.agentAddress).toBe(made.venue.agentAddress);
      // Asking for the permission is refused as starting a bot is, so the room asks for the connection first.
      const refusal = await grid.get(person, made.botId, { prepare: true }).then(
        () => null,
        (err: unknown) => err,
      );
      expect(refusal).toBeInstanceOf(UserVenueDoorError);
      expect((refusal as UserVenueDoorError).code).toBe('trade.wallet_connection_expired');
    } finally {
      connection.connect(USER, owner);
    }
    // Connected again, the same permission is asked for, and nothing was placed meanwhile.
    const fresh = await grid.get(person, made.botId, { prepare: true });
    expect(fresh.next?.actionKey).toBe(made.next?.actionKey);
    expect(await ourOpen()).toEqual([]);
  });

  it('a level order our own door refuses (routing stopped) is never shown open: the bot stops with the reason in words', async () => {
    await approveBuilder();
    const made = await sign(await create());
    await outsideCancel(maker, bidKey);
    // A seller takes our top buy (104) whole: its sell one level up (105) is due on the next pass.
    const top = made.orders.find((o) => o.price === '104')!;
    await outside(taker, {
      symbol: SYM,
      side: 'sell',
      type: 'limit',
      amount: a(top.qty),
      price: a('104'),
      timeInForce: 'IOC',
      clientOrderKey: `order:taker:${id('s')}`,
    });
    // An operator stops routing new orders to the market before that pass.
    expect(
      await listings.appendListing({
        venueId,
        symbol: SYM,
        version: 2,
        change: 'routing',
        opensAt: new Date('2026-01-01T00:00:00.000Z'),
        delistsAt: null,
        routing: 'stop',
        approvalId: `test-routing-stop:${venueId}:${SYM}`,
        proposerId: 'TEST fixture',
        approverId: 'TEST fixture approval',
        executorId: 'TEST fixture',
        reason: 'TEST fixture routing stop',
        recordedAt: new Date(),
      }),
    ).toBe('written');
    await grid.tickAll();
    const stopped = await grid.get(person, made.botId);
    expect(stopped).toMatchObject({ status: 'stopped', statusReason: `INTAFACED stopped routing new orders to ${SYM}` });
    // The sell never reached the venue and is not shown open; the bot's other buys were cancelled there.
    const sell = stopped.orders.find((o) => o.side === 'sell')!;
    expect(sell).toMatchObject({ price: '105', status: 'cancelled' });
    expect(await door.stored(person, sell.clientOrderId)).toBeNull();
    expect(stopped.orders.filter((o) => o.status === 'open')).toEqual([]);
    expect(await ourOpen()).toEqual([]);
    // A stopped bot places nothing on later passes.
    await grid.tickAll();
    expect(await ourOpen()).toEqual([]);
    expect((await grid.get(person, made.botId)).orders).toHaveLength(stopped.orders.length);
  });

  it('a stop retried after a cancel timed out finishes cancelling every order still open on the venue (#9864)', async () => {
    await approveBuilder();
    const made = await sign(await create());
    expect((await ourOpen()).length).toBe(5);
    // The first cancel gets no definite answer from the venue: the bot is stopped, its orders still rest there.
    const submit = vi.spyOn(sim, 'submit').mockResolvedValueOnce({ definite: false, reason: 'timeout' });
    try {
      await grid.stop(person, made.botId).catch(() => undefined);
      expect(submit).toHaveBeenCalledWith(
        expect.objectContaining({ intent: expect.objectContaining({ kind: 'cancel_order' }) }),
        expect.anything(),
      );
      expect((await ourOpen()).length).toBeGreaterThan(0);
    } finally {
      submit.mockRestore();
    }
    const again = await grid.stop(person, made.botId);
    expect(again).toMatchObject({ status: 'stopped', statusReason: 'user_stop' });
    expect(await ourOpen()).toEqual([]);
    expect(again.orders.every((o) => o.status !== 'open')).toBe(true);
  });
});
