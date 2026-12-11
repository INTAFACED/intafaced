import type http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { add, formatAmount, parseAmount, sub } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction, UserVenueAccount } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { InMemoryRecurringStore } from '../recurring/store.js';
import { RecurringBuys } from '../recurring/recurring-buys.js';
import { InMemoryVenueGridStore } from '../grid/venue-grid-store.js';
import { VenueGrid } from '../grid/venue-grid.js';
import { subscribeSelfFreeze, subscribeStaffAccountFreeze, subscribeSupportAccountFreeze } from '../self-freeze-events.js';
import { InMemoryAutoTopUpStore } from './auto-top-up-store.js';
import { VenueAutoTopUp } from './auto-top-up.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { InMemoryEngineProtectionStore } from './protection-store.js';
import { VenueProtections } from './protections.js';
import { InMemoryServerAgentKeyStore, SERVER_AGENT_RENEW_BEFORE_MS, SERVER_AGENT_TTL_MS } from './server-agent-keys.js';
import { InMemorySpotConditionalStore } from './spot-conditional-store.js';
import { VenueSpotConditionals } from './spot-conditionals.js';
import { UserVenueDoor } from './user-venue-door.js';
import { InMemoryVenueAlgoStore } from './venue-algo-store.js';
import { VenueAlgoOrders } from './venue-algo.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';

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
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;

const key = (tag: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST 12650 ${tag}`)));
const GRID_POLICY = {
  countRange: { min: 2, max: 100 },
  boundsMaxDistanceBps: 5000,
  presetSource: null,
  withdrawDailyCap: new Map(),
} as const;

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
    clock = new Date();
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
    // Record a real last trade on the spot market (taker vs maker) so spot conditionals & TWAPs have a reference price.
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
    } as never);
    freeze = new MemoryFreezeRead();
    keys = new InMemoryServerAgentKeyStore();
    await signAndSend(
      await door.prepare(person, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('5') },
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

    // Approval has an end date within the venue's 180-day limit.
    const listed = (await agents()).find((x) => x.address.toLowerCase() === firstAgent);
    expect(listed?.validUntil).not.toBeNull();
    expect(listed!.validUntil!.getTime() - clock.getTime()).toBeLessThanOrEqual(180 * DAY_MS);
    expect(listed!.validUntil!.getTime() - clock.getTime()).toBeGreaterThan(0);

    // Self-freeze stops the rule immediately without converting, stops our signing, and prepares revoke_agent.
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

    // Lift freeze and advance clock: nothing buys without a new wallet signature.
    const duringFreeze = await free('USDC');
    freeze.frozenUsers.delete(USER);
    clock = new Date(clock.getTime() + 3_700_000);
    await recurring.tickAll();
    expect(await free('USDC')).toBe(duringFreeze);

    // Turning recurring buys on again allocates a NEW key (never reuses firstAgent).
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
  });

  it('recurring buy: ending the last rule stops signing and offers revoke_agent, and renewal rotates before expiry', async () => {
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

    const r1 = await recurring.create(
      person,
      {
        clientRequestId: `rec-${id('r')}-a1`,
        owner,
        funding: 'venue',
        basket: [{ symbol: sym, weightPct: '100' }],
        amount: '10',
        frequency: 'hourly',
      },
      REGION,
    );
    const gen0 = r1.venue.agentAddress;
    await recurring.submitPermission(person, {
      ruleId: r1.ruleId,
      actionKey: r1.next!.actionKey,
      signature: await signNext(r1.next!),
    });

    // Advance into the renewal window (within 14 days of expiry): asks the wallet to renew on a new key.
    clock = new Date(clock.getTime() + SERVER_AGENT_TTL_MS - SERVER_AGENT_RENEW_BEFORE_MS + 60_000);
    const renewing = await recurring.get(person, r1.ruleId);
    expect(renewing.venue.needsRenewal).toBe(true);
    expect(renewing.next?.step).toBe('approve_agent');
    await recurring.submitPermission(person, {
      ruleId: r1.ruleId,
      actionKey: renewing.next!.actionKey,
      signature: await signNext(renewing.next!),
    });
    const renewed = await recurring.get(person, r1.ruleId);
    expect(renewed.venue.needsRenewal).toBe(false);
    expect(renewed.venue.agentAddress).not.toBe(gen0);
    const gen1 = renewed.venue.agentAddress;

    // Create a second rule on the same owner: ending r1 leaves r2 live, so no revoke is offered yet.
    const r2 = await recurring.create(
      person,
      {
        clientRequestId: `rec-${id('r')}-a2`,
        owner,
        funding: 'venue',
        basket: [{ symbol: sym, weightPct: '100' }],
        amount: '10',
        frequency: 'hourly',
      },
      REGION,
    );
    expect(r2.status).toBe('active');
    const ended1 = await recurring.terminate(person, r1.ruleId);
    expect(ended1.next).toBeNull();

    // Ending the LAST rule stops our signing at once and offers revoke_agent for gen1.
    const ended2 = await recurring.terminate(person, r2.ruleId);
    expect(ended2.next?.step).toBe('revoke_agent');
    await recurring.submitPermission(person, {
      ruleId: r2.ruleId,
      actionKey: ended2.next!.actionKey,
      signature: await signNext(ended2.next!),
    });
    expect((await agents()).some((x) => x.address.toLowerCase() === gen1)).toBe(false);

    // Starting again uses a brand-new key (neither gen0 nor gen1).
    const r3 = await recurring.create(
      person,
      {
        clientRequestId: `rec-${id('r')}-a3`,
        owner,
        funding: 'venue',
        basket: [{ symbol: sym, weightPct: '100' }],
        amount: '10',
        frequency: 'hourly',
      },
      REGION,
    );
    expect(r3.venue.agentAddress).not.toBe(gen0);
    expect(r3.venue.agentAddress).not.toBe(gen1);
    expect(r3.next?.step).toBe('approve_agent');
  });

  it('grid bot: freeze cancels resting grid orders while leaving venue reduce-only stops untouched, and last stop offers revoke', async () => {
    await openIsolatedEthLong();
    // Place a wallet-signed reduce-only stop loss resting on the venue.
    const stopPrep = await door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: {
        kind: 'place_order',
        symbol: ETH,
        side: 'sell',
        type: 'market',
        amount: a('0.1'),
        price: a('2700'),
        timeInForce: 'IOC',
        reduceOnly: true,
        trigger: { price: a('2800'), source: 'mark', role: 'stop_loss' },
        clientOrderKey: `protection:${owner}:stop_market:ro-keep-1`,
        builderFee: null,
      },
    });
    await signAndSend(stopPrep);
    const openBefore = (await sim.openOrders(account())).value;
    expect(openBefore.some((o) => o.symbol === ETH && o.reduceOnly)).toBe(true);

    const grid = new VenueGrid({
      door,
      store: new InMemoryVenueGridStore(),
      keys,
      policy: GRID_POLICY,
      verification: () => ({ mode: 'required', level: 'full' }),
      keySeed: SEED,
      liveTier: async () => 'full',
      freeze,
      now: () => clock,
    });
    const created = await grid.create(
      person,
      { clientRequestId: `grid-${id('g')}-0001`, owner, symbol: sym, lowerPrice: '8', upperPrice: '12', gridCount: 10, investment: '200' },
      REGION,
    );
    const firstKey = created.venue!.agentAddress;
    expect(created.next?.step).toBe('approve_agent');
    await grid.submitPermission(person, {
      botId: created.botId,
      actionKey: created.next!.actionKey,
      signature: await signNext(created.next!),
    });
    const gridOrdersBefore = (await sim.openOrders(account())).value.filter((o) => o.symbol === sym);
    expect(gridOrdersBefore.length).toBeGreaterThan(0);

    // Freeze via bus: cancels all resting grid orders, leaves the reduce-only stop resting on ETH-PERP!
    const bus = new MemoryEventBus();
    await subscribeSelfFreeze(bus, { liveRuns: null, agentOrders: null, ownAgentTrading: null, venueGrid: grid });
    freeze.frozenUsers.add(USER);
    await bus.publish(
      'selfFreezeApplied',
      { userId: USER, freezeId: '22222222-2222-4222-8222-222222222202', since: clock.toISOString() },
      { idempotencyKey: 'identity.self_freeze.frozen:22222222-2222-4222-8222-222222222202' },
    );

    const openAfter = (await sim.openOrders(account())).value;
    expect(openAfter.filter((o) => o.symbol === sym)).toEqual([]);
    expect(openAfter.filter((o) => o.symbol === ETH && o.reduceOnly)).toHaveLength(1);
    const frozenBot = await grid.get(person, created.botId);
    expect(frozenBot.status).toBe('stopped');
    expect(frozenBot.statusReason).toBe('account_frozen');
    expect(frozenBot.next?.step).toBe('revoke_agent');

    // Lift freeze: bot does not resume, and starting a new bot requires a NEW key + signature.
    freeze.frozenUsers.delete(USER);
    await grid.tickAll();
    expect((await sim.openOrders(account())).value.filter((o) => o.symbol === sym)).toEqual([]);

    const second = await grid.create(
      person,
      { clientRequestId: `grid-${id('g')}-0002`, owner, symbol: sym, lowerPrice: '8', upperPrice: '12', gridCount: 10, investment: '200' },
      REGION,
    );
    expect(second.status).toBe('signing');
    expect(second.venue!.agentAddress).not.toBe(firstKey);
    await grid.submitPermission(person, {
      botId: second.botId,
      actionKey: second.next!.actionKey,
      signature: await signNext(second.next!),
    });
    const secondKey = second.venue!.agentAddress;

    // Stopping the last grid bot offers revoke_agent; submitting removes the key from the venue.
    const stopped = await grid.stop(person, second.botId);
    expect(stopped.next?.step).toBe('revoke_agent');
    await grid.submitPermission(person, {
      botId: second.botId,
      actionKey: stopped.next!.actionKey,
      signature: await signNext(stopped.next!),
    });
    expect((await agents()).some((x) => x.address.toLowerCase() === secondKey)).toBe(false);
  });

  it('auto top-up: support freeze turns it off and stops signing; lift never resumes without a new key', async () => {
    const start = await openIsolatedEthLong();
    const level = sub(add(start.margin, start.unrealisedPnl), a('20'));
    const engine = new VenueAutoTopUp({ door, store: new InMemoryAutoTopUpStore(), keys, keySeed: SEED, freeze, now: () => clock });
    const bus = new MemoryEventBus();
    await subscribeSupportAccountFreeze(bus, { liveRuns: null, agentOrders: null, ownAgentTrading: null, venueAutoTopUp: engine });

    const set = await engine.set(person, {
      owner,
      symbol: ETH,
      triggerLevel: formatAmount(level),
      amountEach: '10',
      cap: '50',
      permissionCap: '100',
    });
    expect(set.next?.step).toBe('approve_agent');
    const firstKey = set.permission!.agentAddress;
    await engine.submitPermission(person, { owner, symbol: ETH, actionKey: set.next!.actionKey, signature: await signNext(set.next!) });
    const listed = (await agents()).find((x) => x.address.toLowerCase() === firstKey);
    expect(listed?.validUntil).not.toBeNull();
    expect(listed!.validUntil!.getTime() - clock.getTime()).toBeLessThanOrEqual(180 * DAY_MS);

    // Support freeze stops auto top-up and prepares revoke_agent.
    freeze.frozenUsers.add(USER);
    await bus.publish(
      'supportAccountFrozen',
      { userId: USER, freezeId: '22222222-2222-4222-8222-222222222203', since: clock.toISOString() },
      { idempotencyKey: 'identity.support_account_freeze.frozen:22222222-2222-4222-8222-222222222203' },
    );
    const afterFreeze = await engine.get(person, owner, ETH);
    expect(afterFreeze.setting?.on).toBe(false);
    expect(afterFreeze.next?.step).toBe('revoke_agent');

    // Lift freeze and drop margin below trigger: nothing tops up.
    freeze.frozenUsers.delete(USER);
    sim.setMark(ETH, a('2700'));
    expect(await engine.tick()).toEqual({ sent: 0 });
  });

  it('engine protections: staff freeze cancels armed engine stops, leaves venue reduce-only stops, and revokeAgent rotates key', async () => {
    await openIsolatedEthLong();
    const protections = new VenueProtections({
      door,
      entryExits: { save: () => Promise.reject(new Error('no entry exit is saved here')) },
      store: new InMemoryEngineProtectionStore(),
      keys,
      keySeed: SEED,
      closeSlippageBps: 500,
      liveTier: async () => 'full',
      freeze,
      now: () => clock,
    });
    const bus = new MemoryEventBus();
    await subscribeStaffAccountFreeze(bus, { liveRuns: null, agentOrders: null, ownAgentTrading: null, venueProtections: protections });

    // Approve protection agent (must have validUntil within 180d).
    const prep = await protections.prepareAgent(person, owner);
    await signAndSend(prep);
    const agentBefore = await protections.agent(person, owner);
    expect(agentBefore.approved).toBe(true);
    expect(agentBefore.validUntil).not.toBeNull();
    expect(agentBefore.validUntil!.getTime() - clock.getTime()).toBeLessThanOrEqual(180 * DAY_MS);

    // Arm an engine trailing stop + a venue-resting reduce-only stop.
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

    // Staff freeze cancels the engine trailing stop, leaves the venue reduce-only stop resting, and stops signing.
    freeze.frozenUsers.add(USER);
    await bus.publish(
      'staffAccountFrozen',
      { userId: USER, freezeId: '22222222-2222-4222-8222-222222222204', since: clock.toISOString() },
      { idempotencyKey: 'identity.staff_account_freeze.frozen:22222222-2222-4222-8222-222222222204' },
    );
    const listAfter = await protections.list(person, owner);
    expect(listAfter.find((p) => p.restsOn === 'engine')?.status).toBe('cancelled');
    expect(listAfter.find((p) => p.restsOn === 'engine')?.cancelReason).toBe('account_frozen');
    expect((await sim.openOrders(account())).value.filter((o) => o.symbol === ETH && o.reduceOnly)).toHaveLength(1);

    // Lift freeze: agent is NOT approved and uses a NEW key; explicit revoke finishes removing the old key.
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

  it('spot conditionals + venue TWAP: freeze cancels resting OCO leg and active TWAP, and revokeAgent rotates key', async () => {
    let algoRef: VenueAlgoOrders | null = null;
    const spot = new VenueSpotConditionals({
      door,
      store: new InMemorySpotConditionalStore(),
      keys,
      activeAlgoCount: (u, o) => algoRef?.activeCountForOwner(u, o) ?? Promise.resolve(0),
      cancelAlgosForOwner: (u, o, r) => algoRef?.cancelForOwner(u, o, r) ?? Promise.resolve(),
      keySeed: SEED,
      liveTier: async () => 'full',
      freeze,
      now: () => clock,
    });
    const algo = new VenueAlgoOrders({ door, store: new InMemoryVenueAlgoStore(), agent: spot, now: () => clock });
    algoRef = algo;
    const bus = new MemoryEventBus();
    await subscribeSelfFreeze(bus, {
      liveRuns: null,
      agentOrders: null,
      ownAgentTrading: null,
      venueSpotConditionals: spot,
      venueAlgo: algo,
    });

    await signAndSend(await spot.prepareAgent(person, owner));
    const agent0 = await spot.agent(person, owner);
    expect(agent0.approved).toBe(true);
    expect(agent0.validUntil).not.toBeNull();
    expect(agent0.validUntil!.getTime() - clock.getTime()).toBeLessThanOrEqual(180 * DAY_MS);

    // Create an OCO (rests a take-profit limit on the venue) and a venue TWAP.
    const oco = await spot.create(
      person,
      {
        owner,
        symbol: sym,
        kind: 'oco',
        side: 'sell',
        quantity: '2',
        takeProfitPrice: '12',
        triggerPrice: '8',
        clientOrderId: 'oco-1',
      },
      REGION,
    );
    expect(oco.restsOn).toBe('engine');
    const twap = await algo.create(
      person,
      {
        owner,
        kind: 'twap',
        symbol: sym,
        side: 'buy',
        totalQty: '4',
        durationMs: 120_000,
        sliceIntervalMs: 60_000,
        limitPrice: '10',
        clientAlgoId: 'twap-1',
      },
      REGION,
    );
    expect((await spot.agent(person, owner)).activeUses).toBe(2);
    expect((await sim.openOrders(account())).value.filter((o) => o.symbol === sym)).toHaveLength(1);

    // Self-freeze cancels resting OCO take-profit on venue, cancels the active TWAP, and stops the spot-orders key.
    freeze.frozenUsers.add(USER);
    await bus.publish(
      'selfFreezeApplied',
      { userId: USER, freezeId: '22222222-2222-4222-8222-222222222205', since: clock.toISOString() },
      { idempotencyKey: 'identity.self_freeze.frozen:22222222-2222-4222-8222-222222222205' },
    );
    expect((await sim.openOrders(account())).value.filter((o) => o.symbol === sym)).toEqual([]);
    expect((await algo.get(person, twap.id)).status).toBe('cancelled');
    expect((await spot.list(person, owner))[0]?.status).toBe('cancelled');

    // Lift freeze: neither TWAP nor spot conditional runs, key is unapproved with a NEW address, and revokeAgent removes the old key.
    freeze.frozenUsers.delete(USER);
    expect(await algo.tick()).toEqual({ sent: 0 });
    const agent1 = await spot.agent(person, owner);
    expect(agent1.approved).toBe(false);
    expect(agent1.revokePending).toBe(true);
    expect(agent1.agentAddress).not.toBe(agent0.agentAddress);
    const rev = await spot.revokeAgent(person, owner);
    expect(rev.revoke).not.toBeNull();
    await signAndSend(rev.revoke!);
    expect((await agents()).some((x) => x.address.toLowerCase() === agent0.agentAddress)).toBe(false);
  });

  it('grid bot: stop inside the renewal window cancels resting orders with the live venue key, never the unapproved pending renewal', async () => {
    const grid = new VenueGrid({
      door,
      store: new InMemoryVenueGridStore(),
      keys,
      policy: GRID_POLICY,
      verification: () => ({ mode: 'required', level: 'full' }),
      keySeed: SEED,
      liveTier: async () => 'full',
      freeze,
      now: () => clock,
    });
    const first = await grid.create(
      person,
      { clientRequestId: `grid-${id('g')}-ren1`, owner, symbol: sym, lowerPrice: '8', upperPrice: '12', gridCount: 10, investment: '200' },
      REGION,
    );
    const firstNext = first.next;
    expect(firstNext?.step).toBe('approve_agent');
    if (!firstNext) throw new Error('expected approve_agent');
    await grid.submitPermission(person, {
      botId: first.botId,
      actionKey: firstNext.actionKey,
      signature: await signNext(firstNext),
    });
    expect((await sim.openOrders(account())).value.filter((o) => o.symbol === sym).length).toBeGreaterThan(0);

    clock = new Date(clock.getTime() + SERVER_AGENT_TTL_MS - SERVER_AGENT_RENEW_BEFORE_MS + 60_000);
    const insideRenewal = await grid.get(person, first.botId);
    expect(insideRenewal.venue?.needsRenewal).toBe(true);
    expect(insideRenewal.next?.step).toBe('approve_agent');

    const stopped = await grid.stop(person, first.botId);
    expect(stopped.status).toBe('stopped');
    expect((await sim.openOrders(account())).value.filter((o) => o.symbol === sym)).toEqual([]);
  });

  it('grid bot: freeze inside the renewal window cancels resting orders with the still-listed stopped key, never the unapproved pending renewal', async () => {
    const grid = new VenueGrid({
      door,
      store: new InMemoryVenueGridStore(),
      keys,
      policy: GRID_POLICY,
      verification: () => ({ mode: 'required', level: 'full' }),
      keySeed: SEED,
      liveTier: async () => 'full',
      freeze,
      now: () => clock,
    });
    const second = await grid.create(
      person,
      { clientRequestId: `grid-${id('g')}-ren2`, owner, symbol: sym, lowerPrice: '8', upperPrice: '12', gridCount: 10, investment: '200' },
      REGION,
    );
    const secondNext = second.next;
    expect(secondNext?.step).toBe('approve_agent');
    if (!secondNext) throw new Error('expected approve_agent');
    await grid.submitPermission(person, {
      botId: second.botId,
      actionKey: secondNext.actionKey,
      signature: await signNext(secondNext),
    });
    expect((await sim.openOrders(account())).value.filter((o) => o.symbol === sym).length).toBeGreaterThan(0);

    clock = new Date(clock.getTime() + SERVER_AGENT_TTL_MS - SERVER_AGENT_RENEW_BEFORE_MS + 60_000);
    const secondRenewal = await grid.get(person, second.botId);
    expect(secondRenewal.venue?.needsRenewal).toBe(true);
    expect(secondRenewal.next?.step).toBe('approve_agent');

    freeze.frozenUsers.add(USER);
    await grid.applySelfFreeze(USER);
    expect((await sim.openOrders(account())).value.filter((o) => o.symbol === sym)).toEqual([]);
    expect((await grid.get(person, second.botId)).status).toBe('stopped');
  });
});
