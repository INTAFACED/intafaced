import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import { VenueRefusalError, type UserVenueOrder } from '@intafaced/venue-contracts';
import { NO_PAUSES } from '../../controls/platform-pauses.js';
import { RecurringBuys } from '../../recurring/recurring-buys.js';
import { InMemoryRecurringStore, type RecurringRule } from '../../recurring/store.js';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { InMemoryAgentAccountStore, type AgentAccountRecord } from '../../venue/agent-account-store.js';
import { parseAgentAccountValues } from '../../venue/agent-account.js';
import { InMemoryAgentConnectionStore } from '../../venue/agent-connection-store.js';
import { agentAddressFor } from '../../venue/agent-key.js';
import { AgentDesk } from '../../venue/agent-desk.js';
import { InMemoryAgentDeskAuditStore } from '../../venue/agent-desk-store.js';
import { AgentOrders, agentRevokeKey } from '../../venue/agent-orders.js';
import type { SentBy, Switch } from '../../venue/by-itself.js';
import { InMemoryPlanStore, type PlanRecord } from '../../venue/own-agent-plan-store.js';
import { OwnAgentPlans, type OwnAgentPlansDeps } from '../../venue/own-agent-plans.js';
import { InMemorySpotConditionalStore, type SpotConditional } from '../../venue/spot-conditional-store.js';
import { VenueSpotConditionals } from '../../venue/spot-conditionals.js';
import type { UserVenueDoor } from '../../venue/user-venue-door.js';
import { InMemoryVenueAlgoStore, type VenueAlgoOrder } from '../../venue/venue-algo-store.js';
import { VenueAlgoOrders } from '../../venue/venue-algo.js';
import { EverythingOff, type Other } from './everything-off.js';
import { otherSenders } from './other-senders.js';
import { moment, signalWorld, type SignalWorld } from './signal-runs.testkit.js';

const HOUR = 3_600_000;
const AGENT_SEED = 'intafaced unit TEST agent seed';
const NONE = { buys: null, parts: null, plans: null, assistants: null, entries: null } as const;

/** Every kind runs its own engine here, on a practice exchange. Only the exchange's answers are made up where a test needs one. */
describe('what else opens something for a person, after a stop', () => {
  let db: TestDatabase;
  const worlds: SignalWorld[] = [];
  const world = () => {
    const made = signalWorld(db.sql);
    worlds.push(made);
    return made;
  };
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterEach(() => {
    vi.restoreAllMocks();
    for (const one of worlds.splice(0)) one.close();
  });
  afterAll(async () => db?.drop(), 30_000);

  const off = (w: SignalWorld, over: Partial<Parameters<typeof otherSenders>[0]>) => {
    const everything = new EverythingOff({
      paired: async () => [],
      byItself: w.first.door.byItself,
      runs: null,
      others: otherSenders({ ...NONE, ...over }),
      still: [],
    });
    return {
      now: () => everything.now(w.person, {}),
      stop: () => everything.stop(w.person, { closes: true }, {}),
    };
  };

  /** Whether an order still goes through that was decided right before its sender was turned off. Without the stop it does. */
  const sendsAfter = async (w: SignalWorld, one: Switch, stops: () => Promise<unknown>) => {
    const order = await w.ourKey();
    const { byItself } = w.first.door;
    const beside = await byItself.decide(w.userId, { ...one, id: randomUUID() }, async () => true);
    const decided = await byItself.decide(w.userId, one, async () => true);
    await stops();
    const after = await (await order(w.byHand('buy', '0.001'))).send(decided);
    expect(await (await order(w.byHand('buy', '0.001'))).send(beside)).toMatchObject({ accepted: true });
    return after.definite && after.accepted;
  };

  // Catches: an order of a strategy that was decided before its run was stopped, and is signed after that.
  it('a strategy signs nothing any more that was decided before its run was stopped', async () => {
    const w = world();
    const { runId } = await w.start();
    const stops = async () => w.process().signals.stop((await w.first.live.find(w.userId, runId))!, 'user_stop', false);
    expect(await sendsAfter(w, { sender: 'strategy', id: runId }, stops)).toBe(false);
  });

  describe('a buy that repeats', () => {
    const buying = async (w: SignalWorld, over: Partial<RecurringRule>) => {
      const store = new InMemoryRecurringStore();
      const buys = new RecurringBuys({
        door: w.first.door,
        store,
        verification: () => ({ mode: 'off' }),
        keySeed: 'intafaced unit TEST recurring seed',
        liveTier: async () => 'basic',
        freeze: w.freeze,
        now: w.now,
      });
      const ruleId = randomUUID();
      const half = { baseAsset: 'BTC', weightPct: a('50'), lowestPrice: null, highestPrice: null };
      await store.insertOnce({
        ruleId,
        userId: w.userId,
        clientRequestId: 'TEST',
        requestHash: 'TEST',
        venueId: 'practice',
        owner: w.owner,
        agentAddress: `0x${'aa'.repeat(20)}`,
        region: 'DE',
        quoteAsset: 'USDC',
        basket: [
          { ...half, symbol: 'BTC-USDC' },
          { ...half, symbol: 'ETH-USDC', baseAsset: 'ETH' },
        ],
        amount: a('100'),
        frequency: 'daily',
        maxInvestment: null,
        status: 'active',
        statusReason: null,
        nextRunAt: w.now(),
        createdAt: w.now(),
        updatedAt: w.now(),
        ...over,
      });
      return { buys, store, ruleId };
    };
    const cutOff = async (w: SignalWorld, { store, ruleId }: Awaited<ReturnType<typeof buying>>) => {
      const next = new Date(w.now().getTime() + 24 * HOUR);
      await store.scheduleSlot(
        { ruleId, from: w.now(), to: next, at: w.now() },
        { ruleId, slot: 0, amount: a('100'), outcome: 'pending', at: w.now() },
      );
      const orderKey = `recurring:${ruleId}:0:BTC-USDC`;
      await store.insertOrder({
        orderKey,
        ruleId,
        slot: 0,
        kind: 'buy',
        symbol: 'BTC-USDC',
        price: a('60000'),
        qty: a('0.001'),
        status: 'open',
        filled: 0n,
        quote: 0n,
        venueFee: 0n,
        builderFee: 0n,
        feeAsset: null,
        placedAt: w.now(),
        closedAt: null,
      });
      return orderKey;
    };

    // Catches: a buy that still waits for its signature, left out of the answer and begun by that signature later.
    it('that nobody has signed yet is ended', async () => {
      const w = world();
      const { buys, store, ruleId } = await buying(w, { status: 'signing', nextRunAt: null });
      expect(await off(w, { buys }).now()).toMatchObject({ isOff: false, others: [{ id: ruleId, trades: true }] });
      const ended = { isOff: true, others: [{ kind: 'recurring_buy', id: ruleId, trades: false, isOnItsWay: false }], unread: [] };
      expect(await off(w, { buys }).stop()).toMatchObject(ended);
      expect((await store.find(ruleId))?.status).toBe('terminated');
    });

    // Catches: a press that a running buy turns away, or "off" while that buy has no answer.
    it('is turned off while a buy of it runs, and that buy is named until it is answered', async () => {
      const w = world();
      const made = await buying(w, {});
      const { buys, store, ruleId } = made;
      const orderKey = await cutOff(w, made);
      const signed = vi.spyOn(w.first.door, 'withdrawUnsent').mockResolvedValue('signed');
      const answer = vi.spyOn(w.first.door, 'orderByKey');
      answer.mockResolvedValue({ state: 'unknown', order: null } as never);
      const leaving = { isOff: false, others: [{ id: ruleId, trades: true, isOnItsWay: true }] };
      expect(await off(w, { buys }).stop()).toMatchObject(leaving);
      expect(signed).toHaveBeenCalledWith(expect.objectContaining({ userId: w.userId }), orderKey);
      expect((await store.find(ruleId))?.status).toBe('paused');
      // Resumed now, the buy that nobody knows about would be followed by the rest of it.
      await expect(buys.resume(w.person, ruleId)).rejects.toMatchObject({ code: 'trade.recurring_buy_running' });
      expect(await off(w, { buys }).now()).toMatchObject(leaving);
      answer.mockResolvedValue({ state: 'refused', order: null, refusal: null } as never);
      expect(await off(w, { buys }).now()).toMatchObject({ isOff: true, others: [] });
      expect(await off(w, { buys }).stop()).toMatchObject({ isOff: true });
      await buys.resume(w.person, ruleId);
      expect(await store.slots(ruleId)).toMatchObject([{ outcome: 'skipped_not_permitted' }]);
      expect(await store.orders(ruleId)).toMatchObject([{ orderKey, status: 'refused' }]);
    });

    // Catches: a buy that was still being made ready when the stop said "off", and that went out a moment later.
    it('signs nothing that was being made ready at the stop', async () => {
      const w = world();
      const rule = await buying(w, {});
      const { buys, store, ruleId } = rule;
      await cutOff(w, rule);
      let said: Awaited<ReturnType<ReturnType<typeof off>['stop']>> | undefined;
      const { door } = w.first;
      vi.spyOn(w.venue, 'markets').mockResolvedValue({ value: [], asOf: w.now() } as never);
      const book = { bids: [{ price: a('9'), size: a('1000') }], asks: [{ price: a('10'), size: a('1000') }] };
      vi.spyOn(w.venue, 'book').mockResolvedValue({ value: book, asOf: w.now() } as never);
      vi.spyOn(door, 'prepare').mockImplementation(async (_who, { signer, owner, actionKey }) => {
        said = await off(w, { buys }).stop();
        const typedData = { domain: {}, types: {}, primaryType: 'TEST', message: {} };
        return {
          actionKey,
          signed: false,
          lastOutcome: null,
          prepared: { account: { owner, subAccount: null }, signer, typedData },
        } as never;
      });
      const [signTypedData, submit] = [vi.fn(), vi.spyOn(door, 'submit')];
      const keys = Reflect.get(Reflect.get(buys, 'rt'), 'keys');
      vi.spyOn(keys, 'signingKeyFor').mockResolvedValue({ signer: { signTypedData }, key: { agentAddress: `0x${'aa'.repeat(20)}` } });
      await buys.tickAll();
      expect(said).toMatchObject({ isOff: true, others: [{ id: ruleId, trades: false, isOnItsWay: false }] });
      expect(signTypedData).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
      expect((await store.orders(ruleId)).filter(({ status }) => status === 'open')).toEqual([]);
    });

    // Catches: a buy that was decided before its rule was turned off, and is signed after that.
    it('signs nothing any more that was decided before it was turned off', async () => {
      const w = world();
      const { buys, ruleId } = await buying(w, {});
      expect(await sendsAfter(w, { sender: 'recurring_buy', id: ruleId }, () => buys.turnOff(w.userId, ruleId))).toBe(false);
    });

    // Catches: a coin of a basket bought after the stop: the second one, or the first one while its price was being read.
    it.each([
      { when: 'its first order leaves', reads: 0, asked: ['BTC-USDC'] },
      { when: 'the price of its first coin is read', reads: 1, asked: [] },
      { when: 'the price of its second coin is read', reads: 2, asked: ['BTC-USDC'] },
    ])('buys none of the rest of its basket, turned off while $when', async ({ reads, asked: expected }) => {
      const w = world();
      const { buys, store, ruleId } = await buying(w, {});
      const spot = { kind: 'spot', status: null, lotSize: a('0.0001'), quoteAsset: 'USDC' };
      vi.spyOn(w.venue, 'markets').mockResolvedValue({
        value: [
          { ...spot, symbol: 'BTC-USDC', baseAsset: 'BTC' },
          { ...spot, symbol: 'ETH-USDC', baseAsset: 'ETH' },
        ],
        asOf: w.now(),
      } as never);
      const book = { bids: [{ price: a('9'), size: a('1000') }], asks: [{ price: a('10'), size: a('1000') }] };
      let read = 0;
      vi.spyOn(w.venue, 'book').mockImplementation(async () => {
        read += 1;
        if (read === reads) await off(w, { buys }).stop();
        return { value: book, asOf: w.now() } as never;
      });
      vi.spyOn(w.venue, 'balances').mockResolvedValue({
        value: [{ asset: 'USDC', free: a('1000'), total: a('1000') }],
        asOf: w.now(),
      } as never);
      const asked: string[] = [];
      vi.spyOn(w.first.door, 'prepare').mockImplementation(async (_who, { intent }) => {
        asked.push('symbol' in intent ? intent.symbol : intent.kind);
        if (reads === 0) {
          await off(w, { buys }).stop();
          throw new Error('TEST: no answer');
        }
        throw new VenueRefusalError({ venueId: 'practice', code: 'order_below_venue_min', detail: 'TEST: too small' });
      });
      vi.spyOn(w.first.door, 'stored').mockResolvedValue(null);
      const keys = Reflect.get(Reflect.get(buys, 'rt'), 'keys');
      vi.spyOn(keys, 'signingKeyFor').mockResolvedValue({ signer: {}, key: { agentAddress: `0x${'aa'.repeat(20)}` } });
      await buys.tickAll();
      await buys.tickAll();
      expect(asked).toEqual(expected);
      expect((await store.orders(ruleId)).filter(({ status }) => status === 'open').length).toBeLessThanOrEqual(1);
      expect((await store.find(ruleId))?.status).toBe('paused');
      expect(await off(w, { buys }).now()).toMatchObject({ isOff: true });
    });
  });

  const inParts = (w: SignalWorld, status: VenueAlgoOrder['status']): VenueAlgoOrder => ({
    id: randomUUID(),
    userId: w.userId,
    venueId: 'practice',
    owner: w.owner,
    clientKey: 'TEST',
    kind: 'twap',
    symbol: 'BTC-USDC',
    side: 'buy',
    totalQty: a('1'),
    durationMs: 600_000,
    sliceIntervalMs: 60_000,
    lotSize: a('0.001'),
    plan: [a('0.5'), a('0.5')],
    nextSlice: 0,
    limitPrice: a('60000'),
    triggerPrice: null,
    triggerAbove: null,
    triggeredAt: null,
    agentAddress: `0x${'bb'.repeat(20)}`,
    region: 'DE',
    status,
    failure: null,
    createdAt: w.now(),
    updatedAt: w.now(),
  });

  // Catches: "off" while a part of an order is on its way.
  it.each([
    { status: 'sending', after: 'cancelling', is: { isOff: false, others: [{ trades: true, isOnItsWay: true }] } },
    { status: 'active', after: 'cancelled', is: { isOff: true, others: [{ trades: false, isOnItsWay: false }] } },
  ] as const)('an order in parts that is $status is $after, and the answer says so', async ({ status, after, is }) => {
    const w = world();
    const store = new InMemoryVenueAlgoStore();
    const { id } = await store.createOnce(inParts(w, status));
    const parts = new VenueAlgoOrders({
      door: w.first.door,
      store,
      agent: partial<ConstructorParameters<typeof VenueAlgoOrders>[0]['agent']>({ orderOf: async () => null }),
      pauses: { snapshot: async () => NO_PAUSES, symbolPausedMs: async () => 0 },
      now: w.now,
    });
    expect(await off(w, { parts }).stop()).toMatchObject(is);
    expect((await store.get(w.userId, id))?.status).toBe(after);
    expect((await off(w, { parts }).now()).isOff).toBe(is.isOff);
  });

  // Catches: a part that one process is sending while another one has called its order off and says so.
  it.each([
    { is: 'sends no part that had not left when everything was stopped in another process', isStopped: true, alone: false },
    { is: 'sends no part that had not left when it was called off in another process', isStopped: true, alone: true },
    { is: 'sends its part when nobody called it off', isStopped: false, alone: false },
  ])('an order in parts $is', async ({ isStopped, alone }) => {
    const w = world();
    const store = new InMemoryVenueAlgoStore();
    const order = await w.ourKey();
    const [there, go] = [moment(), moment()];
    const agent = partial<ConstructorParameters<typeof VenueAlgoOrders>[0]['agent']>({
      orderOf: async () => null,
      sendAsAgent: async (_row, _intent, opts) => {
        const decided = await opts?.decide?.();
        there.now();
        await go.is;
        const sent = await (await order(w.byHand('buy', '0.001'))).send(decided);
        return sent.definite && sent.accepted ? { kind: 'done', order: null } : { kind: 'refused', detail: 'TEST' };
      },
    });
    const engine = (door: UserVenueDoor) =>
      new VenueAlgoOrders({ door, store, agent, pauses: { snapshot: async () => NO_PAUSES, symbolPausedMs: async () => 0 }, now: w.now });
    const [parts, beside] = [engine(w.first.door), engine(w.process().door)];
    const row = await store.createOnce(inParts(w, 'active'));
    const passing = parts.tick();
    await there.is;
    if (alone) await beside.cancel(w.person, row.id);
    else if (isStopped) {
      expect(await off(w, { parts: beside }).stop()).toMatchObject({ isOff: false, others: [{ isOnItsWay: true }] });
      await beside.tick();
      expect(await off(w, { parts: beside }).now()).toMatchObject({ isOff: true, others: [] });
    }
    go.now();
    await passing;
    expect((await w.look(null)).positions).toEqual(isStopped ? [] : [{ side: 'long', size: '0.001' }]);
    expect((await store.get(w.userId, row.id))?.status).toBe(isStopped ? 'cancelled' : 'active');
  });

  describe('an assistant with a key', () => {
    const ORDER = { side: 'buy', type: 'market', timeInForce: 'IOC', symbol: 'BTC-PERP', amount: '0.001', price: '61000', leverage: '1' };
    interface Way {
      readonly is: string;
      readonly isStopped: boolean;
      readonly alone: boolean;
      readonly isShutOut?: true;
      readonly isFrozen?: true;
    }
    const shutOut = async (
      w: SignalWorld,
      { keyId, ...stores }: { keyId: string; connections: InMemoryAgentConnectionStore; accounts: InMemoryAgentAccountStore },
    ) => {
      const { byItself } = w.process().door;
      const desk = new AgentDesk({
        ...stores,
        byItself,
        audit: new InMemoryAgentDeskAuditStore(),
        keys: partial({}),
        calls: partial({}),
        venue: null,
        now: w.now,
      });
      await desk.quarantine(w.person, { keyId, reason: 'TEST', requestId: 'TEST:shut-out' });
    };
    const connected = async (w: SignalWorld, { isApproved = false } = {}) => {
      const [accounts, connections] = [new InMemoryAgentAccountStore(), new InMemoryAgentConnectionStore()];
      const [accountId, keyId] = [randomUUID(), randomUUID()];
      const subAccount = await w.account('500');
      const agentAddress = agentAddressFor(AGENT_SEED, w.userId, accountId);
      const validUntil = new Date(w.now().getTime() + 24 * HOUR);
      if (isApproved) await w.press({ kind: 'approve_agent', agentAddress, agentName: 'TEST', validUntil }, subAccount);
      const account: AgentAccountRecord = {
        accountId,
        userId: w.userId,
        venueId: 'practice',
        owner: w.owner,
        subAccount,
        name: 'TEST assistant',
        agentAddress,
        asset: 'USDC',
        cap: a('500'),
        fundAmount: a('500'),
        status: 'open',
        limits: { maxOrderNotional: null, maxLeverage: null, maxDailyLoss: null },
        createdAt: w.now(),
        openedAt: w.now(),
        closedAt: null,
      };
      await accounts.insertOnce(account, {
        userId: w.userId,
        accountId,
        moveId: randomUUID(),
        direction: 'into_sub_account',
        amount: a('500'),
        state: 'done',
        createdAt: w.now(),
      });
      await connections.connectOnce({ keyId, userId: w.userId, accountId, createdAt: w.now(), endedAt: null });
      const engine = (door: UserVenueDoor) =>
        new AgentOrders({
          door,
          accounts,
          connections,
          keys: partial({}),
          stepUp: partial({}),
          values: parseAgentAccountValues({
            TRADE_AGENT_ACCOUNT_CEILING: '500',
            TRADE_AGENT_ACCOUNT_ASSET: 'USDC',
            TRADE_AGENT_KEY_SEED: AGENT_SEED,
            TRADE_AGENT_MAX_ORDER_NOTIONAL: '100',
            TRADE_AGENT_WORST_PRICE_BPS: '200',
            TRADE_AGENT_MARKETS: 'BTC-PERP',
          }),
          freeze: w.freeze,
          now: w.now,
        });
      return { assistants: engine(w.first.door), beside: engine(w.process().door), keyId, accountId, subAccount, connections, accounts };
    };

    // Catches: "off" because its key ended, while its orders and its permission still stand; or a press that doesn't try again.
    it('is named until its orders and its key are gone, and the next press goes on with it', async () => {
      const w = world();
      const { assistants, keyId, accountId } = await connected(w);
      expect(await off(w, { assistants }).now()).toMatchObject({ isOff: false, others: [{ trades: true, isOnItsWay: false }] });
      const reading = vi.spyOn(w.venue, 'openOrders').mockRejectedValueOnce(new Error('TEST: no answer'));
      const leaving = { isOff: false, others: [{ kind: 'assistant', id: keyId, trades: true, isOnItsWay: true }] };
      expect(await off(w, { assistants }).stop()).toMatchObject(leaving);
      expect(await w.first.door.stored(w.person, agentRevokeKey(accountId))).toBeNull();
      expect(await off(w, { assistants }).stop()).toMatchObject({ isOff: true, others: [{ id: keyId, trades: false }] });
      expect(await w.first.door.stored(w.person, agentRevokeKey(accountId))).not.toBeNull();
      expect(await off(w, { assistants }).now()).toMatchObject({ isOff: true, others: [], unread: [] });
      // An order of it that still rests there may fill, and one that only closes opens nothing.
      const resting = (reduceOnly: boolean) => ({ value: [partial<UserVenueOrder>({ reduceOnly })], asOf: w.now() }) as never;
      reading.mockResolvedValue(resting(false));
      expect(await off(w, { assistants }).now()).toMatchObject(leaving);
      reading.mockResolvedValue(resting(true));
      expect(await off(w, { assistants }).now()).toMatchObject({ isOff: true });
    });

    // Catches: an order of an assistant that was being made ready when its key was ended in another process, and that leaves after that.
    it.each([
      { is: 'sends nothing that had not left when everything was stopped', isStopped: true, alone: false },
      { is: 'sends nothing that had not left when its key was ended', isStopped: true, alone: true },
      { is: 'sends nothing that had not left when an operator shut its key out', isStopped: true, alone: false, isShutOut: true },
      { is: 'sends nothing that had not left when its person froze the account', isStopped: true, alone: false, isFrozen: true },
      { is: 'sends its order when nobody ended its key', isStopped: false, alone: false },
    ] as readonly Way[])('$is', async ({ isStopped, alone, isShutOut, isFrozen }) => {
      const w = world();
      const { assistants, beside, keyId, subAccount, connections, accounts } = await connected(w, { isApproved: true });
      const [there, go] = [moment(), moment()];
      const submit = w.first.door.submit.bind(w.first.door);
      vi.spyOn(w.first.door, 'submit').mockImplementation(async (...asked) => {
        if (asked[1].startsWith('agent:order:')) {
          there.now();
          await go.is;
        }
        return submit(...asked);
      });
      const placed = assistants.place({ ...w.person, kid: keyId }, { ...ORDER, clientOrderId: 'TEST' }).catch((error: unknown) => error);
      await Promise.race([there.is, placed.then((early) => Promise.reject(early))]);
      if (alone) await beside.revoke(w.person, keyId);
      else if (isFrozen) await beside.applySelfFreeze(w.userId);
      else if (isShutOut) await shutOut(w, { keyId, connections, accounts });
      else if (isStopped)
        expect(await off(w, { assistants: beside }).stop()).toMatchObject({ isOff: true, others: [{ id: keyId, trades: false }] });
      go.now();
      expect(await placed).toMatchObject(isStopped ? { refusal: { code: 'never_sent' } } : { state: 'accepted' });
      expect((await w.look(subAccount)).positions).toEqual(isStopped ? [] : [{ side: 'long', size: '0.001' }]);
    });

    // Catches: an order that was still being made ready when its key was ended, so that it was decided only after that.
    it('signs nothing once its key is ended, however far its order was', async () => {
      const w = world();
      const { assistants, keyId, subAccount, connections, accounts } = await connected(w, { isApproved: true });
      const prepare = w.first.door.prepare.bind(w.first.door);
      vi.spyOn(w.first.door, 'prepare').mockImplementation(async (...asked) => {
        if (asked[1].intent.kind === 'place_order') await shutOut(w, { keyId, connections, accounts });
        return prepare(...asked);
      });
      const placed = assistants.place({ ...w.person, kid: keyId }, { ...ORDER, clientOrderId: 'TEST' });
      await expect(placed).rejects.toMatchObject({ code: 'agents.key_not_connected' });
      expect((await w.look(subAccount)).positions).toEqual([]);
    });
  });

  describe('a plan of an agent', () => {
    const planned = async (w: SignalWorld, over: Partial<PlanRecord>, does: { rebalance?: object; trading?: object }) => {
      const store = new InMemoryPlanStore();
      const engine = (door: UserVenueDoor) =>
        new OwnAgentPlans({
          store,
          events: store,
          door,
          trading: partial<OwnAgentPlansDeps['trading']>({
            rebalanceRoom: async () => ({ venue: w.venue, account: w.main, allowance: { asset: 'USDC' } }) as never,
            quote: async () => ({ symbol: 'BTC-USDC', price: a('60000'), lotSize: a('0.001'), tickSize: a('1') }) as never,
            mayStillLand: async () => false,
            ...does.trading,
          }),
          rebalance: partial<OwnAgentPlansDeps['rebalance']>({ approvedOrders: async () => [], ...does.rebalance }),
          protections: null,
          venue: async () => w.venue,
          gates: { liveTier: async () => 'basic', freeze: w.freeze },
          now: w.now,
        });
      const agentId = randomUUID();
      await store.put({
        userId: w.userId,
        agentId,
        planId: randomUUID(),
        rules: { kind: 'rebalance', every: 'hourly', targets: [{ asset: 'BTC', percent: '50' }] },
        region: 'DE',
        status: 'running',
        state: { n: 0, pending: null },
        rev: 1,
        nextAt: w.now(),
        lastCode: null,
        createdAt: w.now(),
        startedAt: w.now(),
        stoppedAt: null,
        ...over,
      });
      return { plans: engine(w.first.door), beside: engine(w.process().door), store, agentId };
    };

    // Catches: changes to somebody's coins that were being worked out at the stop, and are carried out after "off".
    it('that is in the middle of its changes sends none of them', async () => {
      const w = world();
      const [there, go] = [moment(), moment()];
      const approve = vi.fn(async () => ({ orders: [] }));
      const { plans, agentId } = await planned(
        w,
        {},
        {
          rebalance: {
            approve,
            propose: async () => {
              there.now();
              await go.is;
              return {};
            },
          },
        },
      );
      const passing = plans.tick();
      await there.is;
      const isOver = { isOff: true, others: [{ kind: 'agent_plan', id: agentId, trades: false, isOnItsWay: false }] };
      expect(await off(w, { plans }).stop()).toMatchObject(isOver);
      go.now();
      await passing;
      expect(approve).not.toHaveBeenCalled();
      expect(await off(w, { plans }).now()).toMatchObject({ isOff: true, others: [] });
    });

    // Catches: the second order of a change that is sent after the stop.
    it('sends none of the orders that come after the stop', async () => {
      const w = world();
      let asked: boolean[] = [];
      const { plans } = await planned(
        w,
        {},
        {
          rebalance: {
            propose: async () => ({}),
            approve: async (_who: unknown, _agent: unknown, { decide }: { decide: () => Promise<unknown> }) => {
              asked = [(await decide()) !== null];
              await off(w, { plans }).stop();
              asked.push((await decide()) !== null);
              return { orders: [] };
            },
          },
        },
      );
      await plans.tick();
      expect(asked).toEqual([true, false]);
    });

    // Catches: an order of a plan that one process is sending while another one says "off".
    it.each([
      { is: 'sends nothing that had not left when everything was stopped in another process', isStopped: true, alone: false },
      { is: 'sends nothing that had not left when it was stopped in another process', isStopped: true, alone: true },
      { is: 'sends its order when nobody stopped it', isStopped: false, alone: false },
    ])('$is', async ({ isStopped, alone }) => {
      const w = world();
      const order = await w.ourKey();
      const [there, go] = [moment(), moment()];
      const { plans, agentId, beside } = await planned(
        w,
        { rules: { kind: 'dca', every: 'hourly', base: 'BTC', amount: '100' } },
        {
          trading: {
            place: async (_who: unknown, _agent: unknown, _order: unknown, sentBy: SentBy) => {
              there.now();
              await go.is;
              await (await order(w.byHand('buy', '0.001'))).send(sentBy);
              return { state: 'accepted', order: null };
            },
          },
        },
      );
      const passing = plans.tick();
      await there.is;
      if (alone) await beside.stop(w.person, agentId);
      else if (isStopped)
        expect(await off(w, { plans: beside }).stop()).toMatchObject({ isOff: true, others: [{ id: agentId, trades: false }] });
      go.now();
      await passing;
      expect((await w.look(null)).positions).toEqual(isStopped ? [] : [{ side: 'long', size: '0.001' }]);
    });

    // Catches: an order without an answer that is forgotten with its plan.
    it.each([
      { kind: 'dca', state: { n: 3, pending: { side: 'buy', base: 'BTC', size: '0.001', cell: null } }, approved: [] },
      { kind: 'rebalance', state: { n: 3, pending: null }, approved: ['TEST order'] },
    ] as const)('that was stopped ($kind) is named while an order of it has no answer', async ({ kind, state, approved }) => {
      const w = world();
      let may = true;
      const rules = {
        dca: { kind: 'dca', every: 'hourly', base: 'BTC', amount: '100' },
        rebalance: { kind: 'rebalance', every: 'hourly', targets: [{ asset: 'BTC', percent: '50' }] },
      } satisfies Record<string, PlanRecord['rules']>;
      const { plans, agentId } = await planned(
        w,
        { rules: rules[kind], state },
        {
          trading: { mayStillLand: async () => may },
          rebalance: { approvedOrders: async () => approved },
        },
      );
      expect(await off(w, { plans }).stop()).toMatchObject({ isOff: false, others: [{ id: agentId, isOnItsWay: true }] });
      may = false;
      expect(await off(w, { plans }).stop()).toMatchObject({ isOff: true });
    });

    it('that only guards a position stays', async () => {
      const w = world();
      const { plans, store, agentId } = await planned(w, { rules: { kind: 'stop', owner: w.owner, distancePct: '5' } }, {});
      expect(await off(w, { plans }).stop()).toMatchObject({ isOff: true, others: [] });
      expect((await store.find(w.userId, agentId))?.status).toBe('running');
    });
  });

  describe('an entry that waits for a price', () => {
    const waiting = async (w: SignalWorld, over: Partial<SpotConditional>) => {
      const store = new InMemorySpotConditionalStore();
      const entries = new VenueSpotConditionals({
        door: w.first.door,
        store,
        keySeed: 'intafaced unit TEST spot seed',
        liveTier: async () => 'basic',
        freeze: w.freeze,
        now: w.now,
      });
      const id = randomUUID();
      await store.createOnce({
        id,
        userId: w.userId,
        venueId: 'practice',
        owner: w.owner,
        clientKey: `TEST:${id}`,
        kind: 'stop_market',
        side: 'buy',
        symbol: 'BTC-USDC',
        quantity: a('0.1'),
        triggerPrice: a('61000'),
        limitPrice: null,
        takeProfitPrice: null,
        entryPrice: null,
        entryTif: null,
        closePrice: null,
        exitQuantity: null,
        expireAt: null,
        agentAddress: `0x${'dd'.repeat(20)}`,
        region: 'DE',
        status: 'armed',
        failure: null,
        cancelReason: null,
        firedAt: null,
        createdAt: w.now(),
        termsAt: w.now(),
        ...over,
      });
      return { entries, id, status: async () => (await store.get(w.userId, id))?.status };
    };

    // Catches: a purchase that was decided before it was called off, and is signed after that.
    it.each(['firing', 'placing'] as const)('signs nothing any more that was decided before it was called off (%s)', async (status) => {
      const w = world();
      const pair = status === 'placing' ? ({ kind: 'oco', takeProfitPrice: a('59000') } as const) : {};
      const { entries, id } = await waiting(w, { status, ...pair });
      expect(await sendsAfter(w, { sender: 'armed_entry', id }, () => entries.cancelBuy(w.userId, id))).toBe(false);
    });

    // Catches: a purchase that waits for a price, left out of the stop and made after it.
    it.each([
      { is: 'a buy at a price', over: {} },
      { is: 'a buy that is firing', over: { status: 'firing' } },
      { is: 'the entry of a pair', over: { kind: 'bracket', status: 'entry', entryPrice: a('59000') } },
      { is: 'the close of a sale, which buys', over: { kind: 'oto', side: 'sell', status: 'entry', entryPrice: a('61000') } },
    ] as const)('$is is called off', async ({ over }) => {
      const w = world();
      const { entries, id, status } = await waiting(w, over);
      expect(await off(w, { entries }).now()).toMatchObject({ isOff: false, others: [{ kind: 'armed_entry', id, trades: true }] });
      expect(await off(w, { entries }).stop()).toMatchObject({ isOff: true, others: [{ id, trades: false }] });
      expect(await status()).toBe('cancelled');
    });

    // Catches: "off" while the exchange has not said what became of it.
    it('is named while the exchange still has it', async () => {
      const w = world();
      const { entries, id } = await waiting(w, { status: 'firing' });
      const read = vi.spyOn(w.first.door, 'orderByKey').mockResolvedValue({ state: 'unknown', order: null } as never);
      expect(await off(w, { entries }).stop()).toMatchObject({ isOff: false, others: [{ id, trades: true, isOnItsWay: true }] });
      read.mockRestore();
      expect(await off(w, { entries }).stop()).toMatchObject({ isOff: true });
    });

    // Catches: "off" while the target of a pair whose stop could not be sent still rests at the exchange and would buy there.
    it.each([
      { is: 'a pair that buys', over: { kind: 'oco', side: 'buy' } },
      { is: 'the exits of a sale', over: { kind: 'bracket', side: 'sell', entryPrice: a('60000') } },
    ] as const)('$is and could not send its stop is over only when its target is gone', async ({ over }) => {
      const w = world();
      const { entries, id } = await waiting(w, { ...over, status: 'failed', takeProfitPrice: a('58000') });
      const read = vi.spyOn(w.first.door, 'orderByKey');
      const is = (state: string, status?: string) =>
        read.mockResolvedValue({ state, order: status ? partial<UserVenueOrder>({ status: status as never }) : null } as never);
      is('accepted', 'open');
      const cancelled = vi.spyOn(entries, 'sendAsAgent').mockResolvedValue({ kind: 'refused', detail: 'TEST' });
      const stands = { isOff: false, others: [{ kind: 'armed_entry', id, trades: true }] };
      expect(await off(w, { entries }).stop()).toMatchObject(stands);
      expect(cancelled).toHaveBeenCalledWith(expect.objectContaining({ id }), expect.objectContaining({ kind: 'cancel_order' }));
      is('unknown');
      expect(await off(w, { entries }).stop()).toMatchObject(stands);
      is('accepted', 'open');
      cancelled.mockImplementation(async () => {
        is('accepted', 'canceled');
        return { kind: 'placed', order: null } as never;
      });
      expect(await off(w, { entries }).stop()).toMatchObject({ isOff: true, others: [{ id, trades: false }] });
      expect(await off(w, { entries }).now()).toMatchObject({ isOff: true, others: [] });
    });

    // Catches: a stop or a target that somebody relies on, taken away by the switch that should make things safe.
    it.each([
      { is: 'a stop', over: { side: 'sell' } },
      { is: 'what guards a purchase', over: { kind: 'bracket', status: 'open', exitQuantity: a('0.1') } },
      { is: 'the target of a purchase whose stop could not be sent', over: { kind: 'bracket', status: 'failed', exitQuantity: a('0.1') } },
    ] as const)('$is stays', async ({ over }) => {
      const w = world();
      const { entries, status } = await waiting(w, over);
      const before = await status();
      expect(await off(w, { entries }).stop()).toMatchObject({ isOff: true, others: [] });
      expect(await status()).toBe(before);
    });
  });

  describe('something that nobody can list at the stop', () => {
    const unlisted: Other = { kind: 'armed_entry', on: async () => [], stop: async () => undefined };
    const stopAll = (w: SignalWorld) => {
      const { byItself } = w.process().door;
      return new EverythingOff({ paired: async () => [], byItself, runs: null, others: [unlisted], still: [] }).stop(
        w.person,
        { closes: true },
        {},
      );
    };

    // Catches: a stop that only reaches what it was told about.
    it('sends nothing any more that was decided before', async () => {
      const w = world();
      const order = await w.ourKey();
      const one = { sender: 'armed_entry', id: randomUUID() } as const;
      const decided = await w.first.door.byItself.decide(w.userId, one, async () => true);
      expect(await stopAll(w)).toMatchObject({ isOff: true, others: [] });
      expect(await (await order(w.byHand('buy', '0.001'))).send(decided)).toMatchObject({ refusal: { code: 'never_sent' } });
      expect((await w.look(null)).positions).toEqual([]);
    });

    // Catches: "off" while an order that nothing lists any more is on its way, or while nobody can say what is.
    it('is named while an order of it has no answer, and unread while the exchange says nothing', async () => {
      const w = world();
      const order = await w.ourKey();
      const one = { sender: 'armed_entry', id: randomUUID() } as const;
      const { send } = await order(w.byHand('buy', '0.001'));
      const read = vi.spyOn(w.venue, 'orderByClientId').mockResolvedValue({ value: null, asOf: w.now() } as never);
      w.wire.submit = async () => ({ definite: false, reason: 'timeout' });
      await send(await w.first.door.byItself.decide(w.userId, one, async () => true));
      const named = [{ kind: 'armed_entry', id: one.id, trades: true, isOnItsWay: true }];
      expect(await stopAll(w)).toMatchObject({ isOff: false, others: named, unread: [] });
      read.mockRejectedValue(new Error('TEST: no answer'));
      expect(await stopAll(w)).toMatchObject({ isOff: false, unread: ['armed_entry'] });
    });
  });
});
