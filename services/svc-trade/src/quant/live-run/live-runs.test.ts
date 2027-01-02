import http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, afterEach, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { compare, parseAmount, ZERO } from '@intafaced/ledger-client/money';
import {
  subAccountTransferAssetOf,
  VenueRefusalError,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import { partial } from '@intafaced/service-kit/testing';
import { startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { parseAgentAccountValues } from '../../venue/agent-account.js';
import { HttpUserVenue } from '../../venue/http-user-venue.js';
import { InMemoryPreparedActionStore } from '../../venue/prepared-action-store.js';
import { UserVenueDoor, UserVenueDoorError } from '../../venue/user-venue-door.js';
import { listedTestStore } from '../../venue/venue-listing-store.js';
import { StoreVenueRoutingGate } from '../../venue/venue-listing.js';
import { applyUnsigned, askDirectly, seedTestVenueUnsigned, SignedHere } from '../../venue/venue-without-wait.testkit.js';
import { LiveRunError, LiveRuns, parseLiveRunValues, type LiveRunView } from './live-runs.js';
import { MemoryFreezeRead, type StrategySource } from './ports.js';
import type { HaltView } from './halts.js';
import { turnAway } from './run-ends.js';
import { InMemoryLiveRunStore, liveFundKey, liveLiquidateKey, liveOrderKey, type LiveRunRecord, type LiveRunStore } from './store.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111a7';
const person = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333a7',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade live runs')));
const owner = key.address.toLowerCase();
const signedHere = new SignedHere();
const sign = (prepared: PreparedVenueAction) => signedHere.sign(key, prepared);

const AGENT = parseAgentAccountValues({
  TRADE_AGENT_ACCOUNT_CEILING: '5000',
  TRADE_AGENT_ACCOUNT_ASSET: 'USDC',
  TRADE_AGENT_KEY_SEED: 'intafaced unit TEST live run seed',
  TRADE_AGENT_MAX_ORDER_NOTIONAL: '5000',
  TRADE_AGENT_WORST_PRICE_BPS: '200',
  TRADE_AGENT_MARKETS: 'BTC-PERP,ETH-PERP',
});
const ON = { TRADE_QUANT_LIVE: 'on', TRADE_QUANT_LIVE_HEARTBEAT_MS: '1000', APP_ENV: 'test' };

const noStepUp: StepUpCheck = {
  async require() {
    return { stepUpEventId: 'unused', consumedAt: null, replayed: false };
  },
};

const strategies: StrategySource = {
  async version(_forwarded, id, version) {
    if (id === 'signal') return { name: 'TEST signal', version, blocks: [], signalRules: true, approvalRequired: false };
    if (id === 'unapproved') {
      return {
        name: 'TEST unapproved',
        version,
        blocks: [{ side: 'buy', symbol: 'BTC-PERP', qty: '0.01' }],
        signalRules: false,
        approvalRequired: true,
      };
    }
    if (id !== 'trend' || version !== 1) return null;
    return {
      name: 'TEST trend',
      version: 1,
      blocks: [{ side: 'buy', symbol: 'BTC-PERP', qty: '0.01' }],
      signalRules: false,
      approvalRequired: false,
    };
  },
};

let n = 0;
const uuid = (tail: string) => {
  n += 1;
  return `${tail.padEnd(8, '0').slice(0, 8)}-0000-4000-8000-${String(n).padStart(12, '0')}`;
};

async function refused(promise: Promise<unknown>): Promise<LiveRunError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(LiveRunError);
    return error as LiveRunError;
  }
  throw new Error('expected a refusal');
}

describe('a live strategy run: stop, liquidate, manual orders, recovery and the freeze (J-algo-dev-07, TEST venue)', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  const main = (): UserVenueAccount => ({ venueId: sim.venue.id, owner, subAccount: null });
  let clock = TEST_NOW_MS;
  const now = () => new Date(clock);

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      chainId: 84532,
      mergesSameId: false,
    }));
    await seedTestVenueUnsigned(sim);
  });
  afterAll(
    async () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  let door: UserVenueDoor;
  let store: InMemoryLiveRunStore;
  let freeze: MemoryFreezeRead;
  let tier: Principal['tier'] | null;
  let runs: LiveRuns;
  /** One more process beside the first, with the same store and the same exchange. */
  let another: () => LiveRuns;
  let sub: UserVenueAccount;
  let venueDown = false;
  let loseNextSubmit = false;
  let afterSubmit: (() => Promise<void>) | null = null;
  /** The exchange says no to every order. */
  let refusesOrder: (() => void) | null = null;
  const halted = new Map<string, HaltView>();
  let haltsDown = false;

  const own = (account: UserVenueAccount, intent: VenueIntent) => applyUnsigned(sim, account, intent);

  function build(env: Record<string, string> = ON) {
    door = new UserVenueDoor({
      connect: async () => {
        const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000, fetch: askDirectly(server) });
        return new Proxy(venue, {
          get(target, prop, receiver) {
            if (prop === 'submit' || prop === 'openOrders') {
              return async (...args: unknown[]) => {
                if (venueDown) throw new VenueRefusalError({ venueId: target.venue.id, code: 'venue_down', detail: 'TEST: venue down' });
                if (prop === 'submit' && loseNextSubmit) {
                  loseNextSubmit = false;
                  throw new VenueRefusalError({ venueId: target.venue.id, code: 'venue_down', detail: 'TEST: submit lost before send' });
                }
                if (prop === 'submit' && refusesOrder && (args[0] as PreparedVenueAction).intent.kind === 'place_order') {
                  refusesOrder();
                  const refusal = { venueId: target.venue.id, code: 'venue_rejected', detail: 'TEST: no' };
                  return { definite: true, accepted: false, refusal, asOf: now() };
                }
                const answer = await (target[prop] as (...x: unknown[]) => unknown)(...args);
                if (prop === 'submit' && afterSubmit) await afterSubmit();
                return answer;
              };
            }
            const v = Reflect.get(target, prop, receiver);
            return typeof v === 'function' ? v.bind(target) : v;
          },
        }) as UserVenue;
      },
      appEnv: 'test',
      slippageCapBps: 50,
      closeSlippageBps: 1000,
      store: new InMemoryPreparedActionStore(),
      stepUp: noStepUp,
      builder: { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-PERP', 'ETH-PERP'])),
      now,
      recoverSigner: signedHere.recover,
    });
    store = new InMemoryLiveRunStore();
    freeze = new MemoryFreezeRead();
    tier = 'basic';
    another = () =>
      new LiveRuns({
        door,
        store,
        values: parseLiveRunValues(env, AGENT),
        strategies,
        freeze,
        liveTier: async () => {
          if (tier === null) throw new Error('TEST: identity down');
          return tier;
        },
        halts: {
          async haltOf(userId, strategyId) {
            if (haltsDown) throw new Error('TEST: halts unreadable');
            return halted.get(`${userId}:${strategyId}`) ?? null;
          },
        },
        now,
      });
    runs = another();
  }

  let k = 0;
  beforeEach(async () => {
    k += 1;
    venueDown = false;
    loseNextSubmit = false;
    afterSubmit = null;
    refusesOrder = null;
    halted.clear();
    haltsDown = false;
    clock = TEST_NOW_MS;
    sim.deposit(main(), 'USDC', a('2000'), `deposit:test:live-run:${k}`);
    const made = own(main(), { kind: 'create_sub_account', name: `live-${k}`, subAccountKey: `own:live:${k}` });
    sub = { ...main(), subAccount: made.venueRef };
    own(main(), {
      kind: 'sub_account_transfer',
      subAccount: sub.subAccount!,
      direction: 'into_sub_account',
      asset: subAccountTransferAssetOf({}, 'USDC'),
      amount: a('1000'),
      moveKey: `own:live:${k}:fund`,
    });
    own(sub, { kind: 'approve_builder_fee', builder: '0x00000000000000000000000000000000000000b1', maxFeeBps: a('1') });
    own(sub, { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 10_000, marginMode: 'isolated' });
    own(sub, { kind: 'update_leverage', symbol: 'ETH-PERP', leverageBps: 10_000, marginMode: 'isolated' });
    build();
  });

  const terms = (over: Record<string, unknown> = {}) => ({
    runId: uuid('a7'),
    strategyId: 'trend',
    strategyVersion: 1,
    owner,
    subAccount: sub.subAccount,
    cap: '2000',
    restartAttempts: '1',
    statePolicy: 'keep',
    liveControl: true,
    ...over,
  });

  async function live(over: Record<string, unknown> = {}): Promise<LiveRunView> {
    let v = await runs.start(person, {}, terms(over), 'DE');
    expect(v.state).toBe('signing');
    v = await runs.submit(person, v.runId, v.next!.actionKey, await sign(v.next!.prepared));
    expect(v.state).toBe('running');
    await runs.tick();
    return v;
  }
  const positions = async () => (await sim.positions(sub)).value.filter((p) => compare(p.size, ZERO) > 0);
  const openOrders = async () => (await sim.openOrders(sub)).value;

  it('refuses a start with live off, the heartbeat interval blank, the restart attempts blank or a signal strategy, storing nothing', async () => {
    build({});
    expect((await refused(runs.start(person, {}, terms(), 'DE'))).code).toBe('quant.live_disabled');
    build({ TRADE_QUANT_LIVE: 'on' });
    expect((await refused(runs.start(person, {}, terms(), 'DE'))).code).toBe('quant.heartbeat_interval_unset');
    build();
    const blank = await refused(runs.start(person, {}, terms({ restartAttempts: '' }), 'DE'));
    expect(blank.code).toBe('quant.restart_attempts_unset');
    expect(blank.detail).toEqual({ field: 'restartAttempts' });
    expect((await refused(runs.start(person, {}, terms({ strategyId: 'signal' }), 'DE'))).code).toBe('quant.live_plan_unsupported');
    expect((await refused(runs.start(person, {}, terms({ strategyId: 'missing' }), 'DE'))).code).toBe('quant.studio_not_found');
    expect((await refused(runs.start(person, {}, terms({ strategyId: 'unapproved' }), 'DE'))).code).toBe('quant.approval_required');
    expect(await store.listForUser(USER)).toEqual([]);
  });

  it('starts: the wallet signs the agent permission on the sub-account only; the first step places the block as a venue order', async () => {
    const v = await live();
    expect((await sim.agents(sub)).value.map((x) => x.address.toLowerCase())).toContain(v.agentAddress);
    expect((await sim.agents(main())).value.map((x) => x.address.toLowerCase())).not.toContain(v.agentAddress);
    const [p] = await positions();
    expect(p).toMatchObject({ symbol: 'BTC-PERP', side: 'long' });
    expect(p!.size).toBe(a('0.01'));
    const orders = await store.orders(USER, v.runId);
    expect(orders).toMatchObject([{ seq: 1, actionKey: liveOrderKey(v.runId, 1), kind: 'strategy', block: 0, state: 'accepted' }]);
    await runs.tick();
    expect(await store.orders(USER, v.runId)).toHaveLength(1);
  });

  it('#3: a manual order twice with the same sequence is one order; a run without the live-control grant refuses it typed', async () => {
    const v = await live();
    const order = { seq: 2, side: 'buy', type: 'limit', symbol: 'BTC-PERP', size: '0.005', price: '50000' };
    const first = await runs.manualOrder(person, v.runId, order);
    const again = await runs.manualOrder(person, v.runId, order);
    expect(first.order.actionKey).toBe(liveOrderKey(v.runId, 2));
    expect(again.order.actionKey).toBe(first.order.actionKey);
    expect(await openOrders()).toHaveLength(1);
    expect((await refused(runs.manualOrder(person, v.runId, { ...order, price: '49000' }))).code).toBe('quant.order_reused');
    expect((await refused(runs.manualOrder(person, v.runId, { ...order, seq: 5 }))).code).toBe('quant.order_seq_invalid');

    const other = await live({ liveControl: false, subAccount: sub.subAccount });
    const denied = await refused(runs.manualOrder(person, other.runId, { ...order, seq: 2 }));
    expect(denied.code).toBe('quant.permission_denied');
    expect(denied.status).toBe(403);
  });

  it('#1: Stop cancels the open order, keeps the position and reads stopped; the same Stop again changes nothing', async () => {
    const v = await live();
    await runs.manualOrder(person, v.runId, { seq: 2, side: 'buy', type: 'limit', symbol: 'BTC-PERP', size: '0.005', price: '50000' });
    expect(await openOrders()).toHaveLength(1);
    const stopped = await runs.stop(person, v.runId, { seq: 1 });
    expect(stopped).toMatchObject({ state: 'stopped', endReason: 'user_stop', stopSeq: 1 });
    expect(await openOrders()).toHaveLength(0);
    expect((await positions())[0]!.size).toBe(a('0.01'));
    const fillsBefore = (await sim.fills(sub, new Date(0))).value.length;
    const again = await runs.stop(person, v.runId, { seq: 1 });
    expect(again).toMatchObject({ state: 'stopped', stopSeq: 1, nextSeq: stopped.nextSeq });
    expect((await sim.fills(sub, new Date(0))).value).toHaveLength(fillsBefore);
    await runs.tick();
    expect(
      (await refused(runs.manualOrder(person, v.runId, { seq: 3, side: 'buy', type: 'market', symbol: 'BTC-PERP', size: '0.01' }))).code,
    ).toBe('quant.run_not_running');
    expect(await store.orders(USER, v.runId)).toHaveLength(2);
  });

  it('#1: a Stop while the venue cannot be reached refuses quant.stop_unavailable and the run stays running', async () => {
    const v = await live();
    venueDown = true;
    expect((await refused(runs.stop(person, v.runId, { seq: 1 }))).code).toBe('quant.stop_unavailable');
    venueDown = false;
    expect((await store.find(USER, v.runId))!.state).toBe('running');
  });

  // Catches: a run that says it trades and never does again, because its order was turned away by a stop that then failed, or by a halt that is over.
  it.each(['a stop that failed', 'a halt that is over'])('places the order after all that was turned away by %s', async (by) => {
    const v = await runs.start(person, {}, terms(), 'DE');
    await runs.submit(person, v.runId, v.next!.actionKey, await sign(v.next!.prepared));
    const run = (await store.find(USER, v.runId))!;
    const { submit } = door;
    let stops: Promise<unknown> | null = null;
    door.submit = async (principal, key, ...rest) => {
      door.submit = submit;
      if (by === 'a halt that is over') await turnAway(door.byItself, run);
      else {
        venueDown = true;
        const off = vi.spyOn(door.byItself, 'off');
        stops = runs.stop(person, v.runId, { seq: 1 }).catch((error: unknown) => error);
        await vi.waitFor(() => expect(off).toHaveBeenCalled());
        await off.mock.results[0]!.value;
        off.mockRestore();
      }
      return submit.call(door, principal, key, ...rest);
    };
    await runs.tick();
    if (stops) expect(await stops).toMatchObject({ code: 'quant.stop_unavailable' });
    venueDown = false;
    expect((await store.find(USER, v.runId))!.state).toBe('running');
    expect(await positions()).toEqual([]);
    expect((await store.orders(USER, v.runId)).map(({ state }) => state)).toEqual(['refused']);
    for (let look = 0; look < 3; look += 1) await runs.tick();
    expect((await store.orders(USER, v.runId)).map(({ state, block }) => ({ state, block }))).toEqual([
      { state: 'refused', block: 0 },
      { state: 'accepted', block: 0 },
    ]);
    expect((await positions()).map(({ size }) => size)).toEqual([a('0.01')]);
  });

  // Catches: an order that leaves after the risk desk stopped its strategy, or that is lost for good once that is over.
  it('places no order that is decided while its strategy is halted, and places it once that is over', async () => {
    const v = await runs.start(person, {}, terms(), 'DE');
    await runs.submit(person, v.runId, v.next!.actionKey, await sign(v.next!.prepared));
    const { prepare } = door;
    door.prepare = async (...it) => {
      door.prepare = prepare;
      halted.set(`${USER}:trend`, { reason: 'TEST risk review', scope: 'one' } as HaltView);
      return prepare.call(door, ...it);
    };
    await runs.tick();
    expect(await positions()).toEqual([]);
    halted.clear();
    for (let look = 0; look < 3; look += 1) await runs.tick();
    expect((await positions()).map(({ size }) => size)).toEqual([a('0.01')]);
  });

  // Catches: an order that the exchange refused, sent again with every look.
  it('places no order again that the exchange refused', async () => {
    const v = await runs.start(person, {}, terms(), 'DE');
    await runs.submit(person, v.runId, v.next!.actionKey, await sign(v.next!.prepared));
    let sent = 0;
    refusesOrder = () => (sent += 1);
    for (let look = 0; look < 3; look += 1) await runs.tick();
    expect(sent).toBe(1);
  });

  it('#2: Liquidate sends one reduce-only order that closes the position once, and the run ends flat', async () => {
    const v = await live();
    const out = await runs.liquidate(person, v.runId, { seq: 1 });
    expect(out.run).toMatchObject({ state: 'flat', endReason: 'liquidated' });
    expect(out.orders).toMatchObject([
      { kind: 'liquidate', actionKey: liveLiquidateKey(v.runId, 2), reduceOnly: true, side: 'sell', state: 'accepted' },
    ]);
    expect(await positions()).toEqual([]);
    const fills = (await sim.fills(sub, new Date(0))).value;
    const again = await runs.liquidate(person, v.runId, { seq: 1 });
    expect(again.run.state).toBe('flat');
    expect((await sim.fills(sub, new Date(0))).value).toHaveLength(fills.length);
    expect((await store.orders(USER, v.runId)).filter((o) => o.kind === 'liquidate')).toHaveLength(1);
  });

  it('#4: a dead process reads unknown, is reconciled by client order id and restarted with its state kept; spent attempts end it typed', async () => {
    const v = await live({ restartAttempts: '1', statePolicy: 'keep' });
    await runs.tick();
    const ticks = (await store.find(USER, v.runId))!.strategyState.ticks;
    expect(ticks).toBeGreaterThan(0);
    await runs.killProcess(person, v.runId);
    await runs.tick();
    expect((await store.find(USER, v.runId))!.state).toBe('running');
    clock += 1_500;
    await runs.tick();
    expect((await store.find(USER, v.runId))!.state).toBe('unknown');
    await runs.tick();
    let r = (await store.find(USER, v.runId))!;
    expect(r).toMatchObject({ state: 'running', restarts: 1 });
    expect(r.strategyState.ticks).toBe(ticks);
    const log = (await store.events(USER, v.runId)).map((e) => e.kind);
    expect(log).toEqual(expect.arrayContaining(['unknown', 'reconciled', 'restarted']));
    expect((await store.events(USER, v.runId)).find((e) => e.kind === 'reconciled')!.detail).toBe(
      'Reconciler read 1 order from the venue by their client order ids; 1 on record.',
    );
    await runs.tick();
    expect(await store.orders(USER, v.runId)).toHaveLength(1);

    await runs.killProcess(person, v.runId);
    clock += 1_500;
    await runs.tick();
    await runs.tick();
    r = (await store.find(USER, v.runId))!;
    expect(r).toMatchObject({ state: 'ended', endReason: 'attempts_exhausted', restarts: 1 });
    await runs.tick();
    expect(await store.orders(USER, v.runId)).toHaveLength(1);
  });

  it('#5: the freeze stops the run and revokes its permission; a liquidate is refused with the freeze reason and the row stays', async () => {
    const v = await live();
    await runs.manualOrder(person, v.runId, { seq: 2, side: 'buy', type: 'limit', symbol: 'BTC-PERP', size: '0.005', price: '50000' });
    freeze.frozenUsers.add(USER);
    await runs.tick();
    const r = (await store.find(USER, v.runId))!;
    expect(r).toMatchObject({ state: 'stopped', endReason: 'account_frozen', permission: 'revoked' });
    expect(await openOrders()).toHaveLength(0);
    expect((await positions())[0]!.size).toBe(a('0.01'));
    const e = await refused(runs.liquidate(person, v.runId, { seq: 1 }));
    expect(e.code).toBe('quant.account_frozen');
    expect(await store.find(USER, v.runId)).toEqual(r);
    expect((await positions())[0]!.size).toBe(a('0.01'));
  });

  it('a freeze that cannot be read places nothing and restarts nothing, logged once; once read again the run trades', async () => {
    let v = await runs.start(person, {}, terms(), 'DE');
    v = await runs.submit(person, v.runId, v.next!.actionKey, await sign(v.next!.prepared));
    expect(v.state).toBe('running');
    freeze.down = true;
    await runs.tick();
    clock += 1_500;
    await runs.tick();
    expect(await store.orders(USER, v.runId)).toEqual([]);
    expect(await positions()).toEqual([]);
    expect((await store.events(USER, v.runId)).filter((e) => e.kind === 'freeze_unread')).toHaveLength(1);
    await runs.killProcess(person, v.runId);
    clock += 1_500;
    await runs.tick();
    await runs.tick();
    expect((await store.find(USER, v.runId))!).toMatchObject({ state: 'running', restarts: 0 });
    expect(await store.orders(USER, v.runId)).toEqual([]);
    freeze.down = false;
    await runs.tick();
    expect((await store.find(USER, v.runId))!.state).toBe('unknown');
  });

  it('a start below the trading level or from a region trading is refused in is refused by name and stores nothing', async () => {
    const low = { ...person, tier: 'none' } as Principal;
    expect((await refused(runs.start(low, {}, terms(), 'DE'))).code).toBe('quant.not_eligible');
    expect((await refused(runs.start(person, {}, terms(), 'KP'))).code).toBe('quant.not_eligible');
    expect(await store.listForUser(USER)).toEqual([]);
  });

  it('each pass trades on the tier identity holds now: a tier withdrawn or unreadable places nothing, logged once', async () => {
    let v = await runs.start(person, {}, terms(), 'DE');
    v = await runs.submit(person, v.runId, v.next!.actionKey, await sign(v.next!.prepared));
    tier = 'none';
    await runs.tick();
    await runs.tick();
    expect(await store.orders(USER, v.runId)).toEqual([]);
    expect((await store.events(USER, v.runId)).filter((e) => e.kind === 'not_eligible')).toHaveLength(1);
    tier = null;
    await runs.tick();
    expect(await store.orders(USER, v.runId)).toEqual([]);
    expect((await store.events(USER, v.runId)).filter((e) => e.kind === 'tier_unread')).toHaveLength(1);
    expect((await store.find(USER, v.runId))!).toMatchObject({ state: 'running', restarts: 0 });
    tier = 'basic';
    await runs.tick();
    expect(await store.orders(USER, v.runId)).toHaveLength(1);
    expect(await positions()).toHaveLength(1);
  });

  it("a freeze while the venue is down keeps trying to cancel the run's open orders, placing nothing, until they come down", async () => {
    const v = await live();
    await runs.manualOrder(person, v.runId, { seq: 2, side: 'buy', type: 'limit', symbol: 'BTC-PERP', size: '0.005', price: '50000' });
    freeze.frozenUsers.add(USER);
    venueDown = true;
    await runs.tick();
    await runs.tick();
    venueDown = false;
    expect(await openOrders()).toHaveLength(1);
    expect((await store.find(USER, v.runId))!).toMatchObject({ state: 'running', endReason: null, permission: 'active' });
    expect((await store.events(USER, v.runId)).filter((e) => e.kind === 'freeze_cancel_pending')).toHaveLength(1);
    expect(await store.orders(USER, v.runId)).toHaveLength(2);
    await runs.tick();
    expect(await openOrders()).toHaveLength(0);
    expect((await store.find(USER, v.runId))!).toMatchObject({ state: 'stopped', endReason: 'account_frozen', permission: 'revoked' });
  });

  // Catches: a run that goes on after a freeze that was lifted before the venue answered.
  it('the word of a freeze comes again until the orders are cancelled, also once the freeze is lifted', async () => {
    const v = await live();
    await runs.manualOrder(person, v.runId, { seq: 2, side: 'buy', type: 'limit', symbol: 'BTC-PERP', size: '0.005', price: '50000' });
    freeze.frozenUsers.add(USER);
    venueDown = true;
    await expect(runs.applySelfFreeze(USER)).rejects.toThrow(v.runId);
    venueDown = false;
    freeze.frozenUsers.delete(USER);
    await runs.applySelfFreeze(USER);
    expect(await openOrders()).toHaveLength(0);
    expect((await store.find(USER, v.runId))!).toMatchObject({ state: 'stopped', endReason: 'account_frozen', permission: 'revoked' });
  });

  // Catches: a run of saved orders that is over by any of its ends, and whose last order still opens. The table for signals is in run-ends.pg.test.ts.
  it.each([
    { reason: 'user_stop', by: async (_other: LiveRuns, id: string) => runs.stop(person, id, { seq: 1 }) },
    // It holds nothing, so there is nothing to close, and it is stopped.
    {
      reason: 'user_stop',
      by: async (_other: LiveRuns, id: string) =>
        expect(runs.liquidate(person, id, { seq: 1 })).rejects.toMatchObject({ code: 'quant.nothing_to_liquidate' }),
    },
    { reason: 'account_frozen', by: async () => runs.applySelfFreeze(USER) },
    {
      reason: 'attempts_exhausted',
      by: async (other: LiveRuns) => {
        clock += 1_500;
        for (let look = 0; look < 2; look += 1) await other.tick();
      },
    },
  ])('$reason: an order on its way opens nothing any more', async ({ reason, by }) => {
    const { runId } = await runs.start(person, {}, terms({ restartAttempts: '0' }), 'DE');
    const { next } = await runs.get(person, runId);
    await runs.submit(person, runId, next!.actionKey, await sign(next!.prepared));
    const first = runs;
    const submit = door.submit.bind(door);
    let [reached, goes] = [() => undefined as void, () => undefined as void];
    const [isReached, mayGo] = [new Promise<void>((is) => (reached = is)), new Promise<void>((is) => (goes = is))];
    door.submit = async (principal, key, ...rest) => {
      if (key.startsWith('algo:order:')) {
        reached();
        await mayGo;
      }
      return submit(principal, key, ...rest);
    };
    const look = first.tick();
    await isReached;
    // Its orders at the exchange are taken back first, one after the other, so it can wait for its turn. What is on its way is turned away before that.
    const off = door.byItself.off.bind(door.byItself);
    const isOff = new Promise<void>((is) => {
      door.byItself.off = async (...asked) => off(...asked).then(is);
    });
    const ending = by(another(), runId);
    await isOff;
    goes();
    await Promise.all([look, ending]);
    expect(await positions()).toEqual([]);
    expect(await store.find(USER, runId)).toMatchObject({ endReason: reason });
    await first.tick();
    expect(await positions()).toEqual([]);
  });

  it('a frozen account starts no run, and the process-kill control is not there outside a dev or test deployment', async () => {
    build({ TRADE_QUANT_LIVE: 'on', TRADE_QUANT_LIVE_HEARTBEAT_MS: '1000' });
    freeze.frozenUsers.add(USER);
    expect((await refused(runs.start(person, {}, terms(), 'DE'))).code).toBe('quant.account_frozen');
    expect(await store.listForUser(USER)).toEqual([]);
    freeze.frozenUsers.delete(USER);
    const v = await live();
    expect((await refused(runs.killProcess(person, v.runId))).code).toBe('quant.live_test_only');
  });

  it('a stopped run keeps its recorded permission while the freeze cannot be read, never read as not frozen', async () => {
    const v = await live();
    await runs.stop(person, v.runId, { seq: 1 });
    freeze.frozenUsers.add(USER);
    freeze.down = true;
    expect((await runs.get(person, v.runId)).permission).toBe('active');
    freeze.down = false;
    expect((await runs.get(person, v.runId)).permission).toBe('revoked');
  });

  it("J-wallet-13 #1: the freeze event stops the person's running run and revokes every permission at once, none of another's; twice is one", async () => {
    const v = await live();
    await runs.manualOrder(person, v.runId, { seq: 2, side: 'buy', type: 'limit', symbol: 'BTC-PERP', size: '0.005', price: '50000' });
    const waiting = await runs.start(person, {}, terms(), 'DE');
    expect(waiting.state).toBe('signing');
    const OTHER = '11111111-1111-4111-8111-1111111111a9';
    const mine = (await store.find(USER, v.runId))!;
    const theirs = await store.insertOnce({
      ...mine,
      userId: OTHER,
      runId: uuid('b7'),
      agentAddress: '0x00000000000000000000000000000000000000c7',
    });
    expect(theirs).toMatchObject({ state: 'running', permission: 'active' });

    freeze.frozenUsers.add(USER);
    await runs.applySelfFreeze(USER);
    const r = (await store.find(USER, v.runId))!;
    expect(r).toMatchObject({ state: 'stopped', endReason: 'account_frozen', permission: 'revoked' });
    expect(await openOrders()).toHaveLength(0);
    expect((await positions())[0]!.size).toBe(a('0.01'));
    expect(await store.find(USER, waiting.runId)).toMatchObject({ state: 'ended', endReason: 'account_frozen', permission: 'revoked' });
    expect(await store.find(OTHER, theirs.runId)).toMatchObject({ state: 'running', permission: 'active', endReason: null });

    const before = { r, events: await store.events(USER, v.runId), waiting: await store.events(USER, waiting.runId) };
    await runs.applySelfFreeze(USER);
    expect(await store.find(USER, v.runId)).toEqual(before.r);
    expect(await store.events(USER, v.runId)).toEqual(before.events);
    expect(await store.events(USER, waiting.runId)).toEqual(before.waiting);
    expect(before.events.filter((e) => e.kind === 'permission_revoked')).toHaveLength(1);

    freeze.frozenUsers.delete(USER);
    await runs.tick();
    expect((await store.find(USER, v.runId))!.permission).toBe('revoked');
    expect((await refused(runs.submit(person, waiting.runId, waiting.next!.actionKey, await sign(waiting.next!.prepared)))).code).toBe(
      'quant.run_not_signing',
    );
  });

  it('J-wallet-13 #1: a stopped run that still holds its permission has it revoked by the event', async () => {
    const v = await live();
    await runs.stop(person, v.runId, { seq: 1 });
    expect((await store.find(USER, v.runId))!.permission).toBe('active');
    await runs.applySelfFreeze(USER);
    expect(await store.find(USER, v.runId)).toMatchObject({ state: 'stopped', endReason: 'user_stop', permission: 'revoked' });
  });

  it("J-wallet-13 #2: a run's agent permission is not signed while frozen, nor while the freeze can't be read", async () => {
    const v = await runs.start(person, {}, terms(), 'DE');
    freeze.frozenUsers.add(USER);
    const e = await refused(runs.submit(person, v.runId, v.next!.actionKey, await sign(v.next!.prepared)));
    expect(e.code).toBe('quant.account_frozen');
    expect(e.message).toMatch(/you froze this account/);
    freeze.frozenUsers.delete(USER);
    freeze.down = true;
    expect((await refused(runs.submit(person, v.runId, v.next!.actionKey, await sign(v.next!.prepared)))).code).toBe(
      'quant.freeze_unavailable',
    );
    expect((await store.find(USER, v.runId))!).toMatchObject({ state: 'signing', permission: 'signing' });
    expect((await sim.agents(sub)).value.map((x) => x.address.toLowerCase())).not.toContain(v.agentAddress);
  });

  it("another person's run answers as a missing one; the plain door refuses a run's keys", async () => {
    const v = await live();
    const stranger = {
      ...person,
      userId: '99999999-9999-4999-8999-999999999999',
      sub: '99999999-9999-4999-8999-999999999999',
    } as Principal;
    expect((await refused(runs.get(stranger, v.runId))).code).toBe('quant.run_not_found');
    expect((await refused(runs.stop(stranger, v.runId, { seq: 1 }))).code).toBe('quant.run_not_found');
    await expect(
      door.prepare(person, {
        owner,
        subAccount: sub.subAccount,
        signer: { role: 'owner', address: owner },
        intent: {
          kind: 'place_order',
          symbol: 'BTC-PERP',
          side: 'buy',
          type: 'limit',
          amount: a('0.01'),
          price: a('50000'),
          timeInForce: 'GTC',
          reduceOnly: false,
          clientOrderKey: liveOrderKey(v.runId, 9),
          builderFee: null,
        },
      }),
    ).rejects.toBeInstanceOf(UserVenueDoorError);
  });

  it('J-algo-dev-11: a halted strategy places no new order and starts no run, a reduce-only exit passes, and a restore trades again', async () => {
    const halt: HaltView = {
      id: '99999999-9999-4999-8999-999999999911',
      userId: USER,
      strategyId: 'trend',
      scope: 'one',
      reason: 'TEST risk review',
      haltedBy: 'operator-1',
      haltApprover: null,
      haltedAt: new Date(clock).toISOString(),
    };
    let v = await runs.start(person, {}, terms(), 'DE');
    v = await runs.submit(person, v.runId, v.next!.actionKey, await sign(v.next!.prepared));
    expect(v.state).toBe('running');
    halted.set(`${USER}:trend`, halt);
    await runs.tick();
    await runs.tick();
    expect(await store.orders(USER, v.runId)).toEqual([]);
    const events = await store.events(USER, v.runId);
    expect(events.filter((e) => e.kind === 'halted')).toHaveLength(1);
    expect((await runs.list(person))[0]!.halt).toMatchObject({ reason: 'TEST risk review', scope: 'one' });
    const manual = await refused(
      runs.manualOrder(person, v.runId, { seq: 1, side: 'buy', type: 'market', symbol: 'BTC-PERP', size: '0.01' }),
    );
    expect(manual).toMatchObject({ code: 'quant.strategy_halted', status: 423 });
    expect(manual.detail).toMatchObject({ haltReason: 'TEST risk review' });
    const before = (await store.listForUser(USER)).length;
    expect((await refused(runs.start(person, {}, terms(), 'DE'))).code).toBe('quant.strategy_halted');
    expect(await store.listForUser(USER)).toHaveLength(before);
    expect(await store.orders(USER, v.runId)).toEqual([]);

    halted.delete(`${USER}:trend`);
    haltsDown = true;
    await runs.tick();
    expect(await store.orders(USER, v.runId)).toEqual([]);
    expect(
      (await refused(runs.manualOrder(person, v.runId, { seq: 1, side: 'buy', type: 'market', symbol: 'BTC-PERP', size: '0.01' }))).code,
    ).toBe('quant.halt_unavailable');
    haltsDown = false;

    await runs.tick();
    expect(await store.orders(USER, v.runId)).toMatchObject([{ kind: 'strategy', block: 0, state: 'accepted' }]);
    expect((await positions())[0]!.size).toBe(a('0.01'));

    halted.set(`${USER}:trend`, halt);
    const out = await runs.liquidate(person, v.runId, { seq: 1 });
    expect(out.run.state).toBe('flat');
    expect(out.orders).toMatchObject([{ kind: 'liquidate', reduceOnly: true, side: 'sell', state: 'accepted' }]);
    expect(await positions()).toEqual([]);
  });

  it('#12651: after a restart, a live run counts a stored signed order with no definite answer against its cap', async () => {
    let v = await runs.start(person, {}, terms({ cap: '200' }), 'DE');
    v = await runs.submit(person, v.runId, v.next!.actionKey, await sign(v.next!.prepared));
    expect(v.state).toBe('running');

    const order1 = { seq: 1, side: 'buy', type: 'limit', symbol: 'BTC-PERP', size: '0.0025', price: '60000' };
    loseNextSubmit = true;
    const first = await runs.manualOrder(person, v.runId, order1);
    expect(first.order.state).toBe('unknown');
    expect((await door.stored(person, liveOrderKey(v.runId, 1)))?.signature).not.toBeNull();

    const other = { side: 'buy', type: 'limit', symbol: 'ETH-PERP', size: '0.05', price: '3000' };
    const ctrl = await refused(runs.manualOrder(person, v.runId, { ...other, seq: 2 }));
    expect([ctrl.code, ctrl.status]).toEqual(['quant.order_rejected', 422]);
    expect(ctrl.detail).toMatchObject({ capCode: 'agent_cap_exceeded' });

    const restarted = new LiveRuns({
      door,
      store,
      values: parseLiveRunValues(ON, AGENT),
      strategies,
      freeze,
      liveTier: async () => tier!,
      halts: null,
      now,
    });

    const afterRestart = await refused(restarted.manualOrder(person, v.runId, { ...other, seq: 3 }));
    expect([afterRestart.code, afterRestart.status]).toEqual(['quant.order_rejected', 422]);
    expect(afterRestart.detail).toMatchObject({ capCode: 'agent_cap_exceeded' });
    expect((await door.stored(person, liveOrderKey(v.runId, 3)))?.signature).toBeNull();

    const retried = await restarted.manualOrder(person, v.runId, order1);
    expect(retried.order.state).toBe('accepted');
  });

  describe('J-algo-dev-06 #8: one funding move, read back from the venue after a crash', () => {
    const FUND = '250';
    let own: UserVenueAccount;
    let j = 0;
    beforeEach(async () => {
      j += 1;
      const key = `own:sub-account:${owner}:fund-${j}`;
      const opened = await door.prepare(person, {
        owner,
        subAccount: null,
        signer: { role: 'owner', address: owner },
        intent: { kind: 'create_sub_account', name: `TEST fund ${j}`, subAccountKey: key },
        actionKey: key,
      });
      const answer = await door.submit(person, key, await sign(opened.prepared));
      expect(answer.outcome.definite && answer.outcome.accepted, JSON.stringify(answer.outcome)).toBe(true);
      own = { ...main(), subAccount: (answer.outcome as { venueRef: string }).venueRef.toLowerCase() };
    });
    const fundTerms = (over: Record<string, unknown> = {}) => terms({ subAccount: own.subAccount, fund: FUND, ...over });
    const usdc = async (account: UserVenueAccount) => (await sim.balances(account)).value.find((b) => b.asset === 'USDC')?.total ?? ZERO;
    const restarted = () =>
      new LiveRuns({
        door,
        store,
        values: parseLiveRunValues(ON, AGENT),
        strategies,
        freeze,
        liveTier: async () => 'basic',
        halts: null,
        now,
      });

    it('J-algo-dev-06 #8 a crash after the funding move is signed and sent: the retry finds the intent, reads the venue, asks nothing again; one move only', async () => {
      const subBefore = await usdc(own);
      const first = await runs.start(person, {}, fundTerms(), 'DE');
      const key = liveFundKey('trend', first.runId);
      const signed = await sign(first.next!.prepared);
      afterSubmit = async () => {
        afterSubmit = null;
        throw new VenueRefusalError({ venueId: sim.venue.id, code: 'venue_down', detail: 'TEST: process died after the send' });
      };
      await expect(door.submit(person, key, signed, { liveRun: true })).rejects.toThrow();
      expect((await door.stored(person, key))!.signature).not.toBeNull();
      expect((await door.stored(person, key))!.lastOutcome).toBeNull();
      expect(await usdc(own)).toBe(subBefore + a(FUND));

      const again = await restarted().start(person, {}, { ...fundTerms(), runId: first.runId }, 'DE');
      expect(again.funding!.state).toBe('moved');
      expect(again.next!.prepared.intent.kind).toBe('approve_agent');
      expect((await door.stored(person, key))!.prepared.nonce).toBe(first.next!.prepared.nonce);
      expect(await usdc(own)).toBe(subBefore + a(FUND));
      expect((await refused(runs.start(person, {}, { ...fundTerms({ fund: '300' }), runId: first.runId }, 'DE'))).code).toBe(
        'quant.live_run_reused',
      );
      const live = await runs.submit(person, first.runId, again.next!.actionKey, await sign(again.next!.prepared));
      expect(live.state).toBe('running');
      expect(await usdc(own)).toBe(subBefore + a(FUND));
    });

    it('J-algo-dev-06 #8 an unknown result keeps the intent until read back: signed, never on the venue, the same bytes only; then one move', async () => {
      const subBefore = await usdc(own);
      const first = await runs.start(person, {}, fundTerms(), 'DE');
      const key = liveFundKey('trend', first.runId);
      const signed = await sign(first.next!.prepared);
      loseNextSubmit = true;
      const lost = await runs.submit(person, first.runId, key, signed);
      expect(lost.state).toBe('signing');
      expect(lost.funding!.state).toBe('unknown');
      expect(lost.next).toMatchObject({ actionKey: key, signed: true });
      expect(lost.next!.prepared.nonce).toBe(first.next!.prepared.nonce);
      expect(await usdc(own)).toBe(subBefore);
      const read = await restarted().get(person, first.runId);
      expect(read.state).toBe('signing');
      expect(read.funding!.state).toBe('unknown');
      expect(read.next!.actionKey).toBe(key);
      expect((await sim.agents(own)).value.map((x) => x.address.toLowerCase())).not.toContain(first.agentAddress);
      const moved = await runs.submit(person, first.runId, key, signed);
      expect(moved.funding!.state).toBe('moved');
      await runs.submit(person, first.runId, key, signed).catch(() => undefined);
      expect(await usdc(own)).toBe(subBefore + a(FUND));
    });

    it('J-algo-dev-06 #8 a move the venue refuses abandons the run typed: nothing moved and no agent permission is asked', async () => {
      const first = await runs.start(person, {}, fundTerms({ fund: '1000000' }), 'DE');
      const key = liveFundKey('trend', first.runId);
      const subBefore = await usdc(own);
      const no = await refused(runs.submit(person, first.runId, key, await sign(first.next!.prepared)));
      expect(no.code).toBe('quant.live_fund_refused');
      const after = await runs.get(person, first.runId);
      expect(after.state).toBe('abandoned');
      expect(after.funding!.state).toBe('refused');
      expect(await usdc(own)).toBe(subBefore);
      expect((await sim.agents(own)).value.map((x) => x.address.toLowerCase())).not.toContain(first.agentAddress);
    });

    it('J-algo-dev-06 #8 a funding move goes only into a sub-account the person opened as their own: never an agent account or one opened elsewhere, and never out', async () => {
      const subBefore = await usdc(sub);
      const no = await runs.start(person, {}, terms({ fund: FUND }), 'DE').then(
        () => null,
        (error: unknown) => error,
      );
      expect(no).toBeInstanceOf(UserVenueDoorError);
      expect((no as UserVenueDoorError).code).toBe('trade.venue_sub_account_not_own');
      expect(await store.listForUser(USER)).toHaveLength(0);
      expect(await usdc(sub)).toBe(subBefore);
      const out = await door
        .prepare(
          person,
          {
            owner,
            subAccount: null,
            signer: { role: 'owner', address: owner },
            intent: {
              kind: 'sub_account_transfer',
              subAccount: own.subAccount!,
              direction: 'out_of_sub_account',
              asset: subAccountTransferAssetOf({}, 'USDC'),
              amount: a('1'),
              moveKey: 'algo:fund:trend:out:1',
            },
            actionKey: 'algo:fund:trend:out:1',
          },
          { liveRun: true },
        )
        .then(
          () => null,
          (error: unknown) => error,
        );
      expect((out as UserVenueDoorError).code).toBe('trade.venue_agent_account_only');
    });
  });
});

// Catches: one account whose exchange never answers, and because of it nobody looks at the limits of anybody else.
it('goes on looking at everybody else while one person gets no answer', async () => {
  const run = (userId: string) => partial<LiveRunRecord>({ userId, runId: `run of ${userId}`, state: 'running' });
  const asked: string[] = [];
  const runs = new LiveRuns(
    partial<ConstructorParameters<typeof LiveRuns>[0]>({
      store: partial<LiveRunStore>({
        listActive: async () => [run('silent'), run('silent'), run('other')],
        find: async (userId) => run(userId),
        log: async () => undefined,
      }),
      freeze: partial<MemoryFreezeRead>({
        frozen: async (userId) => {
          asked.push(userId);
          return userId === 'silent' ? new Promise<never>(() => undefined) : Promise.reject(new Error('TEST'));
        },
      }),
      now: () => new Date(),
    }),
  );
  for (let look = 0; look < 3; look += 1) {
    void runs.tick();
    await vi.waitFor(() => expect(asked.filter((one) => one === 'other')).toHaveLength(look + 1));
  }
  expect(asked.filter((one) => one === 'silent')).toHaveLength(1);
});
