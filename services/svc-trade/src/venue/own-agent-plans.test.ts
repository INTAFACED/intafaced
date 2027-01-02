import http from 'node:http';
import { partial } from '@intafaced/service-kit/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { OwnAgentRules } from '@intafaced/contracts/trade-own-agents-procedures';
import { compare, formatAmount, mul, parseAmount, sub, ZERO } from '@intafaced/ledger-client/money';
import {
  subAccountTransferAssetOf,
  VenueRefusalError,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import { moveTestLadder, startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { createTradeDatabase } from '../trade-database.testkit.js';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { parseAgentAccountValues } from './agent-account.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryAllowanceStore } from './own-agent-allowance-store.js';
import { InMemoryPlanStore, SqlPlanStore, type PlanRecord } from './own-agent-plan-store.js';
import { OwnAgentPlans, planOrderId, type OwnAgentPlansDeps } from './own-agent-plans.js';
import type { OwnAgentPolicy, OwnAgentPolicyAnswer } from './own-agent-policy-client.js';
import { InMemoryRebalanceStore, OwnAgentRebalance } from './own-agent-rebalance.js';
import { fillResults, ownAgentResults } from './own-agent-results.js';
import { OwnAgentTrading } from './own-agent-trading.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { ProtectionError, type ProtectionCreated, type VenueProtections } from './protections.js';
import { UserVenueDoor } from './user-venue-door.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { listedTestStore } from './venue-listing-store.js';
import { applyUnsigned, askDirectly, seedTestVenueUnsigned, SignedHere } from './venue-without-wait.testkit.js';

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111f1';
const AGENT = '22222222-2222-4222-8222-2222222222f2';
const person = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333f3',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date('2099-01-01T00:00:00Z'),
} as Principal;
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade own agent plans')));
const owner = key.address.toLowerCase();
const BUILDER = '0x00000000000000000000000000000000000000b1';
const VALUES = parseAgentAccountValues({
  TRADE_AGENT_ACCOUNT_CEILING: '500',
  TRADE_AGENT_ACCOUNT_ASSET: 'USDC',
  TRADE_AGENT_KEY_SEED: 'intafaced unit TEST own agent plans seed',
  TRADE_AGENT_MAX_ORDER_NOTIONAL: '1000',
  TRADE_AGENT_WORST_PRICE_BPS: '200',
  TRADE_AGENT_MARKETS: 'BTC-USDC,BTC-PERP',
});

let n = 0;
const uuid = (tail: string) => `${tail.padEnd(8, '0').slice(0, 8)}-0000-4000-8000-${String((n += 1)).padStart(12, '0')}`;

describe('what a trading agent does by itself (TEST venue)', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  let runs = 0;
  let subA: UserVenueAccount;
  let plans: OwnAgentPlans;
  let deps: OwnAgentPlansDeps;
  let submissions: number;
  let store: InMemoryPlanStore;
  let allowances: InMemoryAllowanceStore;
  let actions: InMemoryPreparedActionStore;
  let tradingDoor: UserVenueDoor;
  let venue: () => Promise<UserVenue>;
  let paused: () => boolean;
  let clock: Date;
  let submitFault: 'none' | 'lost_after_send';
  let stops: Record<string, unknown>[];
  let stopRefusal: ProtectionError | null;
  const main = (): UserVenueAccount => ({ venueId: sim.venue.id, owner, subAccount: null });

  const signedHere = new SignedHere();
  const sign = (prepared: PreparedVenueAction) => signedHere.sign(key, prepared);
  const own = (account: UserVenueAccount, intent: VenueIntent) => applyUnsigned(sim, account, intent);

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2040-01-01T00:00:00.000Z'));
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    await seedTestVenueUnsigned(sim);
  });
  afterAll(async () => {
    vi.useRealTimers();
    await new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  });

  beforeEach(async () => {
    runs += 1;
    submissions = 0;
    submitFault = 'none';
    paused = () => false;
    stops = [];
    stopRefusal = null;
    clock = new Date('2040-01-01T00:00:00.000Z');
    vi.setSystemTime(clock);
    await moveTestLadder(sim, 'BTC-USDC', a('60000'));
    sim.deposit(main(), 'USDC', a('1000'), `deposit:test:plans:${runs}`);
    subA = {
      ...main(),
      subAccount: own(main(), { kind: 'create_sub_account', name: `p-${runs}`, subAccountKey: `p:${runs}` }).venueRef,
    };
    own(main(), {
      kind: 'sub_account_transfer',
      subAccount: subA.subAccount!,
      direction: 'into_sub_account',
      asset: subAccountTransferAssetOf({}, 'USDC'),
      amount: a('200'),
      moveKey: `p:${runs}:fund`,
    });
    own(subA, { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('1') });
    actions = new InMemoryPreparedActionStore();
    const door = (tradingDoor = new UserVenueDoor({
      connect: async () =>
        new Proxy(await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000, fetch: askDirectly(server) }), {
          get(target, prop, receiver) {
            const v = Reflect.get(target, prop, receiver);
            if (prop === 'submit')
              return async (...args: Parameters<UserVenue['submit']>) => {
                submissions += 1;
                const fault = submitFault;
                submitFault = 'none';
                const answer = await target.submit(...args);
                if (fault === 'lost_after_send')
                  throw new VenueRefusalError({ venueId: target.venue.id, code: 'venue_down', detail: 'TEST: the answer was lost' });
                return answer;
              };
            return typeof v === 'function' ? v.bind(target) : v;
          },
        }),
      appEnv: 'test',
      store: actions,
      stepUp: { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) },
      builder: { address: BUILDER, feeBps: a('1') },
      slippageCapBps: null,
      closeSlippageBps: 1000,
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
      now: () => clock,
      recoverSigner: signedHere.recover,
    }));
    venue = () => door.venue();
    store = new InMemoryPlanStore();
    allowances = new InMemoryAllowanceStore();
    const ask: OwnAgentPolicy = {
      check: async (): Promise<OwnAgentPolicyAnswer> => (paused() ? { allowed: false, code: 'agents.agent.paused' } : { allowed: true }),
    };
    const trading = new OwnAgentTrading({
      door,
      store: allowances,
      policy: ask,
      events: store,
      values: VALUES,
      freeze: new MemoryFreezeRead(),
      now: () => clock,
    });
    let v = await trading.grant(person, AGENT, {
      allowanceId: uuid('a11'),
      owner,
      subAccount: subA.subAccount,
      amount: '100',
      period: 'week',
    });
    for (let i = 0; v.next && i < 3; i += 1)
      v = await trading.submit(person, AGENT, v.allowanceId, v.next.actionKey, await sign(v.next.prepared));
    expect(v.status).toBe('active');
    deps = {
      door: tradingDoor,
      store,
      events: store,
      trading,
      rebalance: new OwnAgentRebalance({ trading, store: new InMemoryRebalanceStore(), now: () => clock }),
      protections: partial<VenueProtections>({
        agent: async () => ({
          agentAddress: owner,
          agentName: 'TEST',
          approved: true,
          validUntil: null,
          renewBefore: null,
          needsRenewal: false,
          activeUses: 1,
          otherUses: 0,
          waitingExits: 0,
          revokePending: false,
          makesRoom: null,
          placesFull: false,
        }),
        create: async (_, input) => {
          if (stopRefusal) throw stopRefusal;
          stops.push({ ...input });
          return partial<ProtectionCreated>({});
        },
      }),
      venue,
      gates: { liveTier: async () => 'basic', freeze: new MemoryFreezeRead() },
      now: () => clock,
    };
    plans = new OwnAgentPlans(deps);
  });

  async function running(rules: OwnAgentRules) {
    const planId = uuid('97a');
    await plans.save(person, { agentId: AGENT, planId, rules }, 'DE');
    expect((await plans.start(person, AGENT, 'DE')).status).toBe('running');
    return planId;
  }
  const later = (ms: number) => (clock = new Date(clock.getTime() + ms));
  const plan = async () => (await store.find(USER, AGENT))!;
  const fills = async () => (await sim.fills(subA, new Date(0))).value;
  const btc = async () => (await sim.balances(subA)).value.find((b) => b.asset === 'BTC')?.total ?? ZERO;
  const results = async () =>
    (await ownAgentResults({ venue, allowances, plans: store, events: store, now: () => clock }, person, [AGENT])).agents[0]!;

  const GRID: OwnAgentRules = { kind: 'grid', base: 'BTC', lower: '58000', upper: '62000', grids: 2, perGrid: '20' };
  const DCA: OwnAgentRules = { kind: 'dca', base: 'BTC', amount: '20', every: 'daily' };

  // Catches: a grid selling a step it never bought, or its result leaving out the cost or a fee: every amount is valid, so only the sums show it.
  it('a grid buys at its line, sells what it bought at the next, and its result is the sale less its cost and fees', async () => {
    await running(GRID);
    await plans.tick();
    expect(await fills()).toEqual([]);
    await moveTestLadder(sim, 'BTC-USDC', a('59900'));
    await plans.tick();
    await plans.tick();
    const [bought, ...more] = await fills();
    expect(more).toEqual([]);
    expect(bought).toMatchObject({ side: 'buy', amount: a('0.0003') });
    clock = new Date(clock.getTime() + 1_000);
    vi.setSystemTime(clock);
    await moveTestLadder(sim, 'BTC-USDC', a('62100'));
    await plans.tick();
    await plans.tick();
    const all = await fills();
    expect(all.map((f) => f.side).sort()).toEqual(['buy', 'sell']);
    const seen = await results();
    const made = fillResults(all, 'USDC').reduce((s, r) => s + r.made!, ZERO);
    expect(seen.today).toEqual({ made: formatAmount(made), orders: 2, refused: 0 });
    expect(compare(made, ZERO)).toBe(1);
    expect(seen.recent.filter((e) => e.kind === 'order').map((e) => [e.side, e.state])).toEqual([
      ['sell', 'filled'],
      ['buy', 'filled'],
    ]);
    expect(await btc()).toBeLessThan(a('0.0001'));
  });

  // Catches: the switch read only before the quote: the order signs after the pause, and its allowance stays held.
  it('a pause that lands while an order is being prepared stops it before it is signed, and gives its room back', async () => {
    await running(DCA);
    let asked = 0;
    paused = () => (asked += 1) >= 3;
    await plans.tick();
    expect(asked).toBe(3);
    expect(await fills()).toEqual([]);
    expect(await allowances.findDraw(USER, planOrderId(await plan(), '0'))).toMatchObject({ state: 'refused' });
    paused = () => false;
    later(86_400_000);
    await plans.tick();
    expect(await fills()).toHaveLength(1);
  });

  // Catches: a lost answer or a crash after the send buying twice, when the next pass makes a new order id instead of sending the same one.
  it('a set amount is bought once a period, also when the answer is lost or the pass dies after the send', async () => {
    await running(DCA);
    submitFault = 'lost_after_send';
    const before = await plan();
    await plans.tick();
    expect(await fills()).toHaveLength(1);
    later(60_000);
    await plans.tick();
    await plans.tick();
    expect(await fills()).toHaveLength(1);
    const after = await plan();
    expect(after.state).toEqual({ n: 1, pending: null });
    expect(after.nextAt!.getTime()).toBe(before.startedAt!.getTime() + 86_400_000);
    expect(await allowances.findDraw(USER, planOrderId(await plan(), '0'))).toMatchObject({ state: 'admitted' });
    later(86_400_000);
    await plans.tick();
    expect(await fills()).toHaveLength(2);
  });

  // Catches: a late error moving a settled daily buy back to a minute from now, so another order leaves today.
  it('keeps the next date when a second worker finds the lost buy before the first one times out', async () => {
    const db = await createTradeDatabase();
    try {
      const saved = () => new SqlPlanStore(db.sql);
      const restart = () => new OwnAgentPlans({ ...deps, store: saved() });
      const read = async () => (await saved().find(USER, AGENT))!;
      plans = restart();
      await running(DCA);
      const before = submissions;
      const day = 86_400_000;
      const start = clock.getTime();
      const advance = (ms: number) => vi.setSystemTime(later(ms));
      submitFault = 'lost_after_send';
      await plans.tick();
      const first = await read();
      expect(first.state).toMatchObject({ n: 0, pending: { size: '0.0003' } });
      expect(first.nextAt).toEqual(new Date(start + 60_000));
      expect(submissions - before).toBe(1);
      advance(2 * day);
      paused = () => true;
      await restart().tick();
      expect(await read()).toMatchObject({ state: first.state, lastCode: 'agents.agent.paused' });
      paused = () => false;
      advance(60_000);
      const lookup = vi.spyOn(tradingDoor, 'orderByKey').mockImplementationOnce(async () => {
        await restart().tick();
        throw new VenueRefusalError({ venueId: sim.venue.id, code: 'venue_down', detail: 'TEST late timeout' });
      });
      await restart().tick();
      expect(lookup).toHaveBeenCalledTimes(2);
      advance(60_000);
      await restart().tick();
      expect(submissions - before).toBe(1);
      expect((await fills()).map((f) => f.amount)).toEqual([a('0.0003')]);
      expect(await read()).toMatchObject({ state: { n: 1, pending: null }, nextAt: new Date(start + 3 * day), lastCode: null });
      advance(day - 120_000);
      await restart().tick();
      expect(submissions - before).toBe(2);
      expect(await fills()).toHaveLength(2);
      expect((await read()).nextAt).toEqual(new Date(start + 4 * day));
    } finally {
      await db.drop();
    }
  }, 180_000);

  // Catches: the engine sending past the signed allowance, or a refused order still using it up.
  it('it never spends past its allowance: the order over it is refused, shown with what was asked and left, and costs nothing', async () => {
    await running({ ...DCA, amount: '40' } as OwnAgentRules);
    for (let i = 0; i < 5; i += 1) {
      await plans.tick();
      later(86_400_000);
    }
    const spent = (await fills()).reduce((s, f) => s + mul(f.price, f.amount, 'ceil'), ZERO);
    expect(compare(spent, a('100'))).toBeLessThanOrEqual(0);
    expect(await fills()).toHaveLength(2);
    const refused = (await results()).recent.filter((e) => e.kind === 'refused');
    expect(refused.length).toBeGreaterThan(0);
    expect(refused[0]).toMatchObject({
      code: 'agents.allowance_exceeded',
      side: 'buy',
      asked: expect.any(String),
      left: expect.any(String),
    });
  });

  // Catches: Stop leaving the plan due, so the next pass still trades, or new rules saved over a plan that is running.
  it('a stopped agent sends nothing more, and its rules cannot change under it while it runs', async () => {
    await running(DCA);
    await expect(plans.save(person, { agentId: AGENT, planId: uuid('97a'), rules: GRID }, 'DE')).rejects.toMatchObject({
      code: 'agents.plan_running',
    });
    expect((await plans.stop(person, AGENT)).status).toBe('stopped');
    later(86_400_000);
    await plans.tick();
    expect(await fills()).toEqual([]);
  });

  // Catches: a rebalance that trades the wrong way or leaves the drift, with every order valid by itself.
  it('a rebalancer brings the coins back to the shares set', async () => {
    await running({ kind: 'rebalance', targets: [{ asset: 'BTC', percent: '30' }], every: 'weekly' });
    await plans.tick();
    const [bought] = await fills();
    expect(bought).toMatchObject({ side: 'buy', symbol: 'BTC-USDC' });
    await plans.tick();
    expect(await fills()).toHaveLength(1);
  });

  // Catches: a second pass setting a second stop on one position, or a stop on the wrong side of the entry price.
  it('a stop guard sets one stop on a position opened after it started, for its whole size, and none on one it was started over', async () => {
    const open = (size: string, tag: string) =>
      own(main(), {
        kind: 'place_order',
        symbol: 'BTC-PERP',
        side: 'buy',
        type: 'market',
        amount: a(size),
        price: a('70000'),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${owner}:${tag}`,
        builderFee: null,
      });
    own(main(), { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 100_000, marginMode: 'isolated' });
    open('0.001', 'before');
    await running({ kind: 'stop', owner, distancePct: '5' });
    await plans.tick();
    expect(stops).toEqual([]);
    open('0.002', 'after');
    stopRefusal = new ProtectionError('trade.protection_agent_unapproved', 'TEST refusal', 409);
    await plans.tick();
    expect(stops).toEqual([]);
    expect((await plan()).lastCode).toBe('trade.protection_agent_unapproved');
    stopRefusal = null;
    later(60_000);
    await plans.tick();
    later(60_000);
    await plans.tick();
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({ owner, symbol: 'BTC-PERP', kind: 'stop_market', side: 'sell', quantity: '0.002' });
    const entry = (await sim.positions(main())).value[0]!.entryPrice;
    expect(compare(a(stops[0]!.triggerPrice as string), entry)).toBe(-1);
    expect(compare(sub(entry, a(stops[0]!.triggerPrice as string)), mul(entry, a('0.06'), 'ceil'))).toBe(-1);
  });
});

describe('SqlPlanStore (shared test postgres)', () => {
  // Catches: two passes both writing one plan, so one order goes out twice: only the real table holds the revision check.
  it('keeps one plan an agent, lets one writer win, holds a running plan, and keeps an event once', async () => {
    const db = await createTradeDatabase();
    try {
      const store = new SqlPlanStore(db.sql);
      const at = new Date('2026-12-13T02:00:00Z');
      const made: PlanRecord = {
        userId: USER,
        agentId: AGENT,
        planId: uuid('97a'),
        rules: { kind: 'dca', base: 'BTC', amount: '20', every: 'daily' },
        region: 'DE',
        status: 'ready',
        state: { n: 0, pending: null },
        rev: 0,
        nextAt: null,
        lastCode: null,
        createdAt: at,
        startedAt: null,
        stoppedAt: null,
      };
      const ready = (await store.put(made))!;
      expect(await store.find(USER, AGENT)).toEqual(ready);
      expect(ready).toMatchObject({ rules: made.rules, state: made.state, status: 'ready' });
      const [one, two] = await Promise.all([
        store.swap(ready, { status: 'running', nextAt: at, startedAt: at }),
        store.swap(ready, { status: 'running', nextAt: at, startedAt: at }),
      ]);
      expect([one, two].filter(Boolean)).toHaveLength(1);
      expect(await store.due(at)).toHaveLength(1);
      expect((await store.runningFor(USER)).map((plan) => plan.agentId)).toEqual([AGENT]);
      expect(await store.runningFor(uuid('97b'))).toEqual([]);
      expect(await store.due(new Date(at.getTime() - 1))).toEqual([]);
      expect(await store.put({ ...made, planId: uuid('97a') })).toBeNull();
      const event = { userId: USER, agentId: AGENT, key: 'refused:x', kind: 'refused', detail: { code: 'c' }, at } as const;
      await store.add(event);
      await store.add({ ...event, detail: { code: 'other' } });
      expect(await store.since(USER, AGENT, at)).toEqual([event]);
    } finally {
      await db.drop();
    }
  }, 180_000);
});
