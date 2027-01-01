import type http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, afterEach, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { parseAmount, sub } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction, UserVenueAccount } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { NO_PAUSES } from '../controls/platform-pauses.js';
import { InMemoryRecurringStore } from '../recurring/store.js';
import { RecurringBuys } from '../recurring/recurring-buys.js';
import { subscribeSelfFreeze, subscribeStaffAccountFreeze } from '../self-freeze-events.js';
import { InMemoryEntryExitStore } from './entry-exit-store.js';
import { VenueEntryExits } from './entry-exits.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { InMemoryEngineProtectionStore } from './protection-store.js';
import { VenueProtections } from './protections.js';
import { InMemorySpotConditionalStore } from './spot-conditional-store.js';
import { VenueSpotConditionals } from './spot-conditionals.js';
import { InMemoryServerAgentKeyStore, SERVER_AGENT_RENEW_BEFORE_MS, SERVER_AGENT_TTL_MS, ServerAgentKeys } from './server-agent-keys.js';
import { UserVenueDoor } from './user-venue-door.js';
import { InMemoryVenueAlgoStore } from './venue-algo-store.js';
import { VenueAlgoOrders } from './venue-algo.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111f0';
const BUILDER = '0x00000000000000000000000000000000000000b4';
const SEED = 'intafaced unit TEST issue 12650 seed';
const REGION = 'SG';
const ETH = 'ETH-PERP';
const DAY_MS = 24 * 60 * 60 * 1000;
const person = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333f0',
  scopes: ['trade:read', 'trade:write'],
  tier: 'full',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;

const key = (tag: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST 12650 ${tag}`)));

describe('server-held trading keys: freeze, expiry/renewal, revoke and key rotation (#12650)', { timeout: 60_000 }, () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  let venueId: string;

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    await seedTestVenue(sim);
    venueId = sim.venue.id;
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  let n = 0;
  const id = (tag: string) => `${tag}-${(n += 1)}`;
  let door: UserVenueDoor;
  let freeze: MemoryFreezeRead;
  let keys: InMemoryServerAgentKeyStore;
  let clock: Date;
  let wallet: PrivateKeyAccount;
  let owner: string;
  let sym: string;
  let baseAsset: string;
  const maker = key('maker');
  const taker = key('taker');

  const account = (who = owner): UserVenueAccount => ({ venueId, owner: who, subAccount: null });
  const free = async (asset: string, who = owner) =>
    (await sim.balances(account(who))).value.find((b) => b.asset === asset)?.free ?? a('0');
  const agents = async () => (await sim.agents(account())).value;

  async function signNext(next: { digest: string; typedData: unknown }) {
    const t = next.typedData as TestVenueTypedData;
    const signature = await wallet.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    return { digest: next.digest, signature, signedBy: owner };
  }

  async function signAndSend(prepared: { actionKey: string; prepared: PreparedVenueAction }) {
    const res = await door.submit(person, prepared.actionKey, await signNext(prepared.prepared));
    expect(res.outcome).toMatchObject({ definite: true, accepted: true });
    return res;
  }

  async function traderOrder(whoKey: PrivateKeyAccount, intent: Omit<PlaceUserOrderIntent, 'kind' | 'builderFee' | 'reduceOnly'>) {
    const who = whoKey.address.toLowerCase();
    const prep = await sim.prepare(
      account(who),
      { role: 'owner', address: who },
      { kind: 'place_order', ...intent, reduceOnly: false, builderFee: null },
    );
    const t = prep.typedData as TestVenueTypedData;
    const signature = await whoKey.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    const out = await sim.submit(prep, { digest: prep.digest, signature, signedBy: who });
    expect(out).toMatchObject({ definite: true, accepted: true });
  }

  async function openIsolatedEthLong() {
    sim.setMark(ETH, a('3000'));
    sim.setIndex(ETH, a('3000'));
    await signAndSend(
      await door.prepare(person, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: { kind: 'update_leverage', symbol: ETH, leverageBps: 50_000, marginMode: 'isolated' },
        actionKey: `lev:${owner}:${id('l')}`,
      }),
    );
    await signAndSend(
      await door.prepare(person, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: {
          kind: 'place_order',
          symbol: ETH,
          side: 'buy',
          type: 'market',
          amount: a('0.1'),
          price: a('3100'),
          timeInForce: 'IOC',
          reduceOnly: false,
          clientOrderKey: `open:${owner}:${id('p')}`,
          builderFee: null,
        },
      }),
    );
    const pos = (await sim.positions(account())).value.find((p) => p.symbol === ETH);
    expect(pos).toBeDefined();
    return pos!;
  }

  beforeEach(async () => {
    clock = new Date(TEST_NOW_MS);
    wallet = key(id('wallet'));
    owner = wallet.address.toLowerCase();
    baseAsset = `T${(n += 1)}X`;
    sym = `${baseAsset}-USDC`;
    const added = await fetch(`${url}/test/market-add`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ symbol: sym, baseAsset, quoteAsset: 'USDC', maxOrderQty: null, maxOrderNotional: null }),
    });
    expect(added.status).toBe(200);
    sim.deposit(account(owner), 'USDC', a('2000'), `d:owner:${id('u')}`);
    sim.deposit(account(owner), baseAsset, a('50'), `d:owner-b:${id('b')}`);
    sim.deposit(account(maker.address.toLowerCase()), baseAsset, a('10000'), `d:maker:${id('b')}`);
    sim.deposit(account(maker.address.toLowerCase()), 'USDC', a('100000'), `d:maker:${id('q')}`);
    sim.deposit(account(taker.address.toLowerCase()), 'USDC', a('1000'), `d:taker:${id('q')}`);
    await traderOrder(maker, {
      symbol: sym,
      side: 'sell',
      type: 'limit',
      amount: a('1000'),
      price: a('10'),
      timeInForce: 'GTC',
      clientOrderKey: `m:s:${id('o')}`,
    });
    await traderOrder(maker, {
      symbol: sym,
      side: 'buy',
      type: 'limit',
      amount: a('1000'),
      price: a('9.9'),
      timeInForce: 'GTC',
      clientOrderKey: `m:b:${id('o')}`,
    });
    await traderOrder(taker, {
      symbol: sym,
      side: 'buy',
      type: 'limit',
      amount: a('1'),
      price: a('10'),
      timeInForce: 'IOC',
      clientOrderKey: `t:seed:${id('o')}`,
    });

    door = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listedTestStore([sym, ETH])),
      ordersPageMax: 100,
      slippageCapBps: 500,
      closeSlippageBps: 1000,
      spreadLimitBps: 5000,
      now: () => clock,
      // The door waits here for the venue to end an agent: the test's own clock moves on by that time.
      wait: async (ms: number) => {
        clock = new Date(clock.getTime() + ms);
      },
    } as never);
    freeze = new MemoryFreezeRead();
    keys = new InMemoryServerAgentKeyStore();
    await signAndSend(
      await door.prepare(person, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('1') },
        actionKey: `bf:${owner}:${id('b')}`,
      }),
    );
  });

  it('recurring buy: validUntil within 180d, self-freeze stops and stays stopped after lift, re-enable uses a new key', async () => {
    const store = new InMemoryRecurringStore();
    const recurring = new RecurringBuys({
      door,
      store,
      keys,
      verification: () => ({ mode: 'required', level: 'full' }),
      keySeed: SEED,
      liveTier: async () => 'full',
      freeze,
      now: () => clock,
    });
    const bus = new MemoryEventBus();
    await subscribeSelfFreeze(bus, { liveRuns: null, agentOrders: null, ownAgentTrading: null, recurringBuys: recurring });

    const created = await recurring.create(
      person,
      {
        clientRequestId: `rec-${id('r')}-0001`,
        owner,
        funding: 'venue',
        basket: [{ symbol: sym, weightPct: '100' }],
        amount: '10',
        frequency: 'hourly',
      },
      REGION,
    );
    expect(created.next?.step).toBe('approve_agent');
    const firstAgent = created.venue.agentAddress;
    await recurring.submitPermission(person, {
      ruleId: created.ruleId,
      actionKey: created.next!.actionKey,
      signature: await signNext(created.next!),
    });

    const listed = (await agents()).find((x) => x.address.toLowerCase() === firstAgent);
    expect(listed?.validUntil).not.toBeNull();
    expect(listed!.validUntil!.getTime() - clock.getTime()).toBeLessThanOrEqual(180 * DAY_MS);
    expect(listed!.validUntil!.getTime() - clock.getTime()).toBeGreaterThan(0);

    freeze.frozenUsers.add(USER);
    await bus.publish(
      'selfFreezeApplied',
      { userId: USER, freezeId: '22222222-2222-4222-8222-222222222201', since: clock.toISOString() },
      { idempotencyKey: 'identity.self_freeze.frozen:22222222-2222-4222-8222-222222222201' },
    );
    const frozenView = await recurring.get(person, created.ruleId);
    expect(frozenView.status).toBe('terminated');
    expect(frozenView.statusReason).toBe('account_frozen');
    expect(frozenView.next?.step).toBe('revoke_agent');

    const duringFreeze = await free('USDC');
    freeze.frozenUsers.delete(USER);
    clock = new Date(clock.getTime() + 3_700_000);
    await recurring.tickAll();
    expect(await free('USDC')).toBe(duringFreeze);

    const second = await recurring.create(
      person,
      {
        clientRequestId: `rec-${id('r')}-0002`,
        owner,
        funding: 'venue',
        basket: [{ symbol: sym, weightPct: '100' }],
        amount: '10',
        frequency: 'hourly',
      },
      REGION,
    );
    expect(second.status).toBe('signing');
    expect(second.venue.agentAddress).not.toBe(firstAgent);
    expect(second.next?.step).toBe('approve_agent');
    await recurring.submitPermission(person, {
      ruleId: second.ruleId,
      actionKey: second.next!.actionKey,
      signature: await signNext(second.next!),
    });
    expect(await free('USDC')).toBe(sub(duringFreeze, a('10')));

    const secondKey = second.venue.agentAddress;
    const ended = await recurring.terminate(person, second.ruleId);
    expect(ended.next?.step).toBe('revoke_agent');
    await recurring.submitPermission(person, {
      ruleId: second.ruleId,
      actionKey: ended.next!.actionKey,
      signature: await signNext(ended.next!),
    });
    expect((await agents()).some((x) => x.address.toLowerCase() === secondKey)).toBe(false);
  });

  it('engine protections: a staff freeze hands an engine stop to the exchange at its price, leaves the one that rests there, ends the key, and revokeAgent rotates it', async () => {
    await openIsolatedEthLong();
    const protections = new VenueProtections({
      door,
      entryExits: {
        save: () => Promise.reject(new Error('no entry exit is saved here')),
        coverParts: () => ({ save: async () => {}, settle: async () => {} }),
      },
      store: new InMemoryEngineProtectionStore(),
      keys,
      keySeed: SEED,
      closeSlippageBps: 500,
      liveTier: async () => 'full',
      freeze,
      now: () => clock,
    });
    const bus = new MemoryEventBus();
    // All that sign with the same key hear of the freeze at once, as in the service.
    const spot = new VenueSpotConditionals({
      door,
      store: new InMemorySpotConditionalStore(),
      keys,
      keySeed: SEED,
      liveTier: async () => 'full',
      freeze,
      now: () => clock,
    });
    const algo = new VenueAlgoOrders({
      door,
      store: new InMemoryVenueAlgoStore(),
      agent: spot,
      pauses: { snapshot: async () => NO_PAUSES, symbolPausedMs: async () => 0 },
      now: () => clock,
    });
    await subscribeStaffAccountFreeze(bus, {
      liveRuns: null,
      agentOrders: null,
      ownAgentTrading: null,
      venueProtections: protections,
      venueSpotConditionals: spot,
      venueAlgo: algo,
    });

    const prep = await protections.prepareAgent(person, owner);
    await signAndSend(prep);
    const agentBefore = await protections.agent(person, owner);
    expect(agentBefore.approved).toBe(true);
    expect(agentBefore.validUntil).not.toBeNull();
    expect(agentBefore.validUntil!.getTime() - clock.getTime()).toBeLessThanOrEqual(180 * DAY_MS);

    const created = await protections.create(
      person,
      {
        owner,
        symbol: ETH,
        kind: 'trailing_stop',
        side: 'sell',
        quantity: '0.1',
        trailingDistance: '100',
        triggerSource: 'mark',
        clientOrderId: 'trail-1',
      },
      REGION,
    );
    expect(created.restsOn).toBe('engine');
    const venueStop = await protections.create(
      person,
      {
        owner,
        symbol: ETH,
        kind: 'stop_market',
        side: 'sell',
        quantity: '0.1',
        triggerPrice: '2800',
        triggerSource: 'mark',
        clientOrderId: 'vstop-1',
      },
      REGION,
    );
    expect(venueStop.restsOn).toBe('venue');
    if (venueStop.restsOn === 'venue') await signAndSend(venueStop);

    freeze.frozenUsers.add(USER);
    await bus.publish(
      'staffAccountFrozen',
      { userId: USER, freezeId: '22222222-2222-4222-8222-222222222204', since: clock.toISOString() },
      { idempotencyKey: 'identity.staff_account_freeze.frozen:22222222-2222-4222-8222-222222222204' },
    );
    const listAfter = await protections.list(person, owner);
    expect(listAfter.find((p) => p.restsOn === 'engine')?.status).toBe('cancelled');
    expect(listAfter.find((p) => p.restsOn === 'engine')?.cancelReason).toBe('handed_to_exchange');
    const stops = (await sim.openOrders(account())).value.filter((o) => o.symbol === ETH && o.reduceOnly);
    expect(stops.map((o) => [o.side, o.remaining, o.trigger?.price]).sort()).toEqual([
      ['sell', a('0.1'), a('2800')],
      ['sell', a('0.1'), a('2900')],
    ]);
    expect((await keys.list({ userId: USER, venueId, owner, kind: 'protections' })).map((k) => k.status)).toEqual(['stopped']);

    freeze.frozenUsers.delete(USER);
    const agentAfterLift = await protections.agent(person, owner);
    expect(agentAfterLift.approved).toBe(false);
    expect(agentAfterLift.revokePending).toBe(true);
    expect(agentAfterLift.agentAddress).not.toBe(agentBefore.agentAddress);
    const rev = await protections.revokeAgent(person, owner);
    expect(rev.revoke).not.toBeNull();
    await signAndSend(rev.revoke!);
    expect((await agents()).some((x) => x.address.toLowerCase() === agentBefore.agentAddress)).toBe(false);
  });

  it('spot take profit: freeze inside the renewal window cancels it with the still-listed stopped key, never the unapproved pending renewal', async () => {
    const spot = new VenueSpotConditionals({
      door,
      store: new InMemorySpotConditionalStore(),
      keys,
      keySeed: SEED,
      liveTier: async () => 'full',
      freeze,
      now: () => clock,
    });
    await signAndSend(await spot.prepareAgent(person, owner));
    const made = await spot.create(
      person,
      { owner, symbol: sym, side: 'sell', quantity: '1', kind: 'oco', takeProfitPrice: '11', triggerPrice: '9', clientOrderId: id('oco') },
      REGION,
    );
    expect(made.restsOn).toBe('engine');
    const resting = async () => (await sim.openOrders(account())).value.filter((o) => o.symbol === sym);
    expect(await resting()).toHaveLength(1);

    clock = new Date(clock.getTime() + SERVER_AGENT_TTL_MS - SERVER_AGENT_RENEW_BEFORE_MS + 60_000);
    const before = await agents();
    await spot.prepareAgent(person, owner);
    expect((await keys.list({ userId: USER, venueId, owner, kind: 'protections' })).map((k) => k.status)).toEqual([
      'active',
      'pending_renewal',
    ]);
    expect(await agents()).toEqual(before);

    freeze.frozenUsers.add(USER);
    await spot.applySelfFreeze(USER, null);
    expect(await resting()).toEqual([]);
  });

  describe('the stops on trades and on coins sign with one agent', () => {
    const both = () => {
      const gates = { liveTier: async () => 'full' as const, freeze, now: () => clock };
      const exits = new VenueEntryExits({
        ...gates,
        door,
        store: new InMemoryEntryExitStore(),
        keys: new ServerAgentKeys({ store: keys, keySeed: SEED, now: () => clock }),
        notices: { failed: async () => {} },
        closeSlippageBps: 500,
      });
      const waitingExits = (userId: string, of: string) => exits.waitingFor(userId, of);
      const base = { ...gates, door, keys, keySeed: SEED, waitingExits };
      const protections: VenueProtections = new VenueProtections({
        ...base,
        entryExits: exits,
        store: new InMemoryEngineProtectionStore(),
        sharedWith: () => [spot],
        closeSlippageBps: 500,
      });
      const spot: VenueSpotConditionals = new VenueSpotConditionals({
        ...base,
        store: new InMemorySpotConditionalStore(),
        sharedWith: () => [protections],
      });
      return { protections, spot, exits };
    };
    const device = async (agentName: string) =>
      signAndSend(
        await door.prepare(
          person,
          {
            owner,
            signer: { role: 'owner', address: owner },
            intent: { kind: 'approve_agent', agentAddress: key(id('device')).address.toLowerCase(), agentName, validUntil: null },
            actionKey: `session:${owner}:${id('s')}`,
          },
          { sessionKey: true },
        ),
      );
    const coinStop = { side: 'sell', quantity: '1', kind: 'stop_market', triggerPrice: '9' };
    const trail = { symbol: ETH, kind: 'trailing_stop', side: 'sell', quantity: '0.1', trailingDistance: '100', triggerSource: 'mark' };

    // Catches: a person who trades on a Mac and a phone and allowed stops has used the exchange's three places, so a stop on a coin could never be allowed.
    it.each(['protections', 'spot'] as const)(
      'beside two devices one permission covers both, and taken back at the %s side it ends both',
      async (side) => {
        await openIsolatedEthLong();
        const { protections, spot } = both();
        await device('trade-session');
        await device('trade-session2');
        await signAndSend(await protections.prepareAgent(person, owner));
        expect(await names()).toEqual(['protections', 'trade-session', 'trade-session2']);
        expect(await spot.agent(person, owner)).toMatchObject({ approved: true, agentName: 'protections' });

        await spot.create(person, { owner, symbol: sym, ...coinStop, clientOrderId: id('coin') }, REGION);
        await protections.create(person, { owner, ...trail, clientOrderId: id('trail') }, REGION);
        for (const one of [spot, protections]) expect(await one.agent(person, owner)).toMatchObject({ activeUses: 1, otherUses: 1 });

        const taken = await { protections, spot }[side].revokeAgent(person, owner);
        const left = [...(await spot.list(person, owner)), ...(await protections.list(person, owner))];
        expect(left.map((one) => [one.status, one.cancelReason])).toEqual([
          ['cancelled', 'agent_revoked'],
          ['cancelled', 'agent_revoked'],
        ]);
        await signAndSend(taken.revoke!);
        expect(await names()).toEqual(['trade-session', 'trade-session2']);
      },
    );

    // Catches: a person whose other programs hold all three places signs for the stops, and only then reads the exchange's own words that there is none.
    // Three browsers of theirs make room instead: `permission-places.test.ts`.
    it('three other programs leave no place for the stops: that is said before anybody signs, and one that ends makes the place', async () => {
      const { protections } = both();
      for (const one of ['grid', 'copier', 'journal']) await device(one);
      const asked = await protections.prepareAgent(person, owner).then(
        () => null,
        (e: unknown) => e as { code: string; status: number; message: string },
      );
      expect(asked).toMatchObject({ code: 'trade.venue_permission_places_full', status: 409 });
      expect(asked!.message).toMatch(/3 permissions.*end one.*Nothing was sent/);

      const last = (await agents()).find((one) => one.name === 'journal')!;
      await signAndSend(
        await door.prepare(person, {
          owner,
          signer: { role: 'owner', address: owner },
          intent: { kind: 'revoke_agent', agentAddress: last.address },
          actionKey: `end:${owner}:${id('e')}`,
        }),
      );
      await signAndSend(await protections.prepareAgent(person, owner));
      // All three places are held again, one of them by the stops themselves: asked for again, that is no new place.
      expect(await names()).toEqual(['copier', 'grid', 'protections']);
      clock = new Date(clock.getTime() + SERVER_AGENT_TTL_MS - SERVER_AGENT_RENEW_BEFORE_MS + 60_000);
      await signAndSend(await protections.prepareAgent(person, owner));
      expect(await names()).toEqual(['copier', 'grid', 'protections']);
    });

    // Catches: the permission was ended on the exchange's own page, and every press on Allow answers with the old approval, which never works again.
    it('one that was ended at the exchange itself is given again with a new key, and one just given is not', async () => {
      const { protections } = both();
      const first = await protections.prepareAgent(person, owner);
      await signAndSend(first);
      const { agentAddress } = await protections.agent(person, owner);
      const ends = { kind: 'revoke_agent', agentAddress } as const;
      const gone = await sim.prepare(account(), { role: 'owner', address: owner }, ends);
      expect(await sim.submit(gone, await signNext(gone))).toMatchObject({ definite: true, accepted: true });
      expect(await protections.agent(person, owner)).toMatchObject({ approved: false });
      // The exchange's list can be behind for a moment: that asks nobody to sign twice.
      expect(await protections.prepareAgent(person, owner)).toMatchObject({ actionKey: first.actionKey, reused: true });

      clock = new Date(clock.getTime() + 61_000);
      const again = await protections.prepareAgent(person, owner);
      expect(again.actionKey).not.toBe(first.actionKey);
      expect((await protections.prepareAgent(person, owner)).actionKey).toBe(again.actionKey);
      await signAndSend(again);
      const now = await protections.agent(person, owner);
      expect(now).toMatchObject({ approved: true });
      expect(now.agentAddress).not.toBe(agentAddress);
    });

    // Catches: a person takes it back on the page of their coins, reads that nothing runs under it, and the stop of a futures order that still waits is never set.
    it('names the stops of orders that have not filled at both sides, also when nothing else runs', async () => {
      const { protections, spot, exits } = both();
      await signAndSend(await protections.prepareAgent(person, owner));
      const waits = {
        userId: USER,
        venueId,
        owner,
        entryKey: `manual:${owner}:${id('entry')}`,
        symbol: ETH,
        side: 'sell',
        region: REGION,
      } as const;
      await exits.save({ ...waits, clientKey: id('stop'), kind: 'stop_loss', triggerPrice: a('90'), triggerSource: 'mark' });
      for (const one of [spot, protections])
        expect(await one.agent(person, owner)).toMatchObject({ activeUses: 0, otherUses: 0, waitingExits: 1 });
      // It isn't cancelled with the permission: it stays on the list, and is set once that is given again.
      await spot.revokeAgent(person, owner);
      expect((await exits.list(person, owner)).exits).toMatchObject([{ kind: 'stop_loss', status: 'waiting' }]);
    });

    const old = async () =>
      signAndSend(
        (
          await new ServerAgentKeys({ store: keys, keySeed: SEED, now: () => clock }).prepareApproval({
            door,
            principal: person,
            kind: 'spot-orders',
            owner,
          })
        ).answer,
      );
    const names = async () => (await agents()).map((one) => one.name).sort();

    it('one approved under its old name still sells, and a freeze ends it too', async () => {
      const { spot } = both();
      await old();
      const sell = () =>
        spot.sendAsAgent(
          { userId: USER, owner, region: REGION },
          {
            kind: 'place_order',
            symbol: sym,
            side: 'sell',
            type: 'market',
            amount: a('1'),
            price: a('9.8'),
            timeInForce: 'IOC',
            reduceOnly: false,
            clientOrderKey: `spot-cond:${owner}:${id('old')}`,
            builderFee: null,
          },
        );
      const had = await free(baseAsset);
      expect(await sell()).toMatchObject({ kind: 'done' });
      expect(await free(baseAsset)).toBe(sub(had, a('1')));
      await spot.applySelfFreeze(USER, null);
      expect(await sell()).toMatchObject({ kind: 'refused' });
      expect(await free(baseAsset)).toBe(sub(had, a('1')));
    });

    // Catches: the old agent keeps one of the three places, while the page neither shows it nor offers to take it back.
    it('one approved under its old name is shown and taken back by itself, after the shared one', async () => {
      await openIsolatedEthLong();
      const { protections, spot } = both();
      await old();
      expect(await spot.agent(person, owner)).toMatchObject({ approved: true, agentName: 'spot-orders' });
      await spot.create(person, { owner, symbol: sym, ...coinStop, clientOrderId: id('coin') }, REGION);
      await signAndSend(await protections.prepareAgent(person, owner));
      await protections.create(person, { owner, ...trail, clientOrderId: id('trail') }, REGION);

      // both are there: taking back the one that signs leaves the other, and each names what ends with it
      expect(await protections.agent(person, owner)).toMatchObject({ activeUses: 1, otherUses: 1 });
      await signAndSend((await protections.revokeAgent(person, owner)).revoke!);
      expect((await spot.list(person, owner))[0]).toMatchObject({ status: 'cancelled', cancelReason: 'agent_revoked' });
      expect(await names()).toEqual(['spot-orders']);
      expect(await spot.agent(person, owner)).toMatchObject({ approved: true, agentName: 'spot-orders', activeUses: 0, otherUses: 0 });
      await signAndSend((await spot.revokeAgent(person, owner)).revoke!);
      expect(await names()).toEqual([]);
    });
  });
});
