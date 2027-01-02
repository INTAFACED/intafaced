import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Context } from '@intafaced/contracts/trpc';
import type { TestDatabase } from '@intafaced/db';
import type { PreparedVenueAction, VenueIntentKind } from '@intafaced/venue-contracts';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { EverythingOff } from './everything-off.js';
import { BUILDER, moment, signalWorld, type SignalWorld } from './signal-runs.testkit.js';
import { liveApproveKey, liveFundKey } from './store.js';
import { StrategyDoor } from './strategy-door.js';
import { strategyRunsRouter } from './strategy-runs-router.js';

const DAY = 86_400_000;
const LOST = { definite: false, reason: 'connection_lost' } as const;

describe('a start that is taken back while something for it is being signed', () => {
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
    for (const one of worlds.splice(0)) one.close();
  });
  afterAll(async () => db?.drop(), 30_000);

  const callerOf = (w: SignalWorld, { door, runs, signals, live }: SignalWorld['first'] = w.first) => {
    const everything = new EverythingOff({ paired: async () => [], byItself: door.byItself, runs, others: [], still: [] });
    const service = new StrategyDoor({
      door,
      live: runs,
      runs: live,
      signals,
      everything,
      lab: null,
      builder: BUILDER,
      asset: 'USDC',
      now: w.now,
    });
    const forwardedPrincipal = { raw: 'TEST', signature: 'TEST', region: 'DE' };
    return strategyRunsRouter(service).createCaller({
      principal: w.person,
      service: null,
      region: 'DE',
      requestId: 'r',
      forwardedPrincipal,
    } as Context);
  };
  type Caller = ReturnType<typeof callerOf>;
  type Asked = Parameters<Caller['start']>[0];
  type Sign = NonNullable<Awaited<ReturnType<Caller['bringBack']>>['sign']>;

  const askedOf = (w: SignalWorld): Asked => ({
    runId: randomUUID(),
    owner: w.owner,
    name: 'TEST trend',
    symbol: 'BTC-PERP',
    intervalMs: 60_000,
    money: '200',
    orderValue: '100',
    stopPercent: '1',
    source: 'alert',
    testId: null,
    limits: {
      maxOrder: '100',
      maxOpen: '100',
      maxLeverage: '2',
      dailyLoss: '10',
      totalLoss: '20',
      ordersPerMinute: 60,
      markets: ['BTC-PERP'],
    },
  });
  const signed = async (w: SignalWorld, { actionKey, digest, typedData }: Sign) => ({
    actionKey,
    signature: await w.sign({ digest, typedData } as PreparedVenueAction),
  });
  /** Everything before this step is signed, and this one is signed but not brought yet. */
  const until = async (w: SignalWorld, caller: Caller, step: 'move_money' | 'let_it_trade', start = askedOf(w)) => {
    let answer = await caller.start(start);
    while (answer.sign && answer.sign.step !== step) answer = await caller.start({ ...start, signed: await signed(w, answer.sign) });
    if (!answer.sign) throw new Error(`it never asked for ${step}`);
    return { ...start, signed: await signed(w, answer.sign) };
  };
  /** The next action of this kind stands still on its way to the exchange. `after`: the exchange has it already, and only its answer is on the way. */
  const heldUp = (w: SignalWorld, kind: VenueIntentKind, when: 'before' | 'after' = 'before') => {
    const [reached, goes] = [moment(), moment()];
    let isFirst = true;
    w.wire.submit = async (prepared, forward) => {
      if (!isFirst || prepared.intent.kind !== kind) return forward();
      isFirst = false;
      const done = when === 'after' ? await forward() : null;
      reached.now();
      await goes.is;
      return done ?? forward();
    };
    return { reached: reached.is, goes: goes.now };
  };
  const worthOf = async (w: SignalWorld, subAccount: string | null) => (await w.look(subAccount)).equity;
  const one = async (caller: Caller, runId: string) => (await caller.now({})).runs.find((r) => r.runId === runId);
  /** Signs whatever is asked for until nothing is left there. */
  const allHome = async (w: SignalWorld, caller: Caller, runId: string) => {
    const did: string[] = [];
    let answer = await caller.bringBack({ runId });
    while (answer.sign) {
      did.push(answer.takesBack ? 'permission' : `${answer.amount}`);
      if (did.length > 4) throw new Error(`it asks for ever: ${did.join(', ')}`);
      answer = await caller.bringBack({ runId, signed: await signed(w, answer.sign) });
    }
    return did;
  };

  const ways = {
    'they stop it': (caller: Caller, _w: SignalWorld, runId: string) => caller.stop({ runId, positions: 'close' }),
    'they stop everything': (caller: Caller) => caller.stopEverything({ positions: 'close' }),
    'they freeze their account': (_caller: Caller, w: SignalWorld) => w.process().runs.applySelfFreeze(w.userId),
  };
  const every = Object.keys(ways) as (keyof typeof ways)[];

  it.each(every)('names the money that was on its way when %s, and brings it home', async (how) => {
    // Catches: "It is over", and a moment later the money lies on an account that nothing names any more.
    const w = world();
    const [here, there] = [callerOf(w), callerOf(w, w.process())];
    const start = await until(w, there, 'move_money');
    const before = await worthOf(w, null);
    const way = heldUp(w, 'sub_account_transfer');
    const sent = there.start(start).catch((error: unknown) => error);
    await way.reached;
    await ways[how](here, w, start.runId);
    const account = (await here.get({ runId: start.runId })).account;

    const arrives = { isOnItsWay: true, trades: true, left: { arrives: 'money', money: '0', permission: false } };
    expect(await one(here, start.runId)).toMatchObject(arrives);
    expect(await here.now({})).toMatchObject({ isOff: false, tradesNothing: false });
    expect(await here.get({ runId: start.runId })).toMatchObject({ state: 'over', ...arrives });
    await expect(here.bringBack({ runId: start.runId })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });

    way.goes();
    await sent;
    const lies = { isOnItsWay: false, trades: false, left: { arrives: null, money: '200', permission: false } };
    expect(await one(here, start.runId)).toMatchObject(lies);
    expect((await here.stopEverything({ positions: 'close' })).runs).toMatchObject([{ runId: start.runId, ...lies }]);
    expect(await here.get({ runId: start.runId })).toMatchObject({ state: 'over', worth: '200', ...lies });
    expect(await allHome(w, here, start.runId)).toEqual(['200']);
    expect([await worthOf(w, account), await worthOf(w, null)]).toEqual([0n, before]);
    expect(await here.now({})).toMatchObject({ isOff: true, runs: [] });
    expect((await here.get({ runId: start.runId })).left).toBeUndefined();
  });

  it.each(every)('names the permission that was on its way when %s, and takes it back', async (how) => {
    // Catches: a permission to trade that stands at the exchange for half a year, for something that its person took back.
    const w = world();
    const [here, there] = [callerOf(w), callerOf(w, w.process())];
    const start = await until(w, there, 'let_it_trade');
    const way = heldUp(w, 'approve_agent');
    const sent = there.start(start).catch((error: unknown) => error);
    await way.reached;
    await ways[how](here, w, start.runId);
    const { account } = await here.get({ runId: start.runId });
    const standing = async () => (await w.venue.agents({ ...w.main, subAccount: account })).value.length;

    expect(await one(here, start.runId)).toMatchObject({ isOnItsWay: true, left: { arrives: 'permission', money: '200' } });
    way.goes();
    await sent;
    expect(await standing()).toBe(1);
    expect(await w.state({ userId: w.userId, runId: start.runId })).toMatchObject({ state: 'ended' });
    const lies = { isOnItsWay: false, trades: false, left: { arrives: null, money: '200', permission: true } };
    expect((await here.stopEverything({ positions: 'close' })).runs).toMatchObject([{ runId: start.runId, ...lies }]);
    expect(await allHome(w, here, start.runId)).toEqual(['200', 'permission']);
    expect([await standing(), await worthOf(w, account)]).toEqual([0, 0n]);
    expect(await here.now({})).toMatchObject({ isOff: true, runs: [] });
  });

  it('doesn’t say that nothing is left while the permission has no answer', async () => {
    // Catches: "Nothing is there any more" after the money is home, and then the permission arrives.
    const w = world();
    const [here, there] = [callerOf(w), callerOf(w, w.process())];
    const start = await until(w, there, 'let_it_trade');
    const way = heldUp(w, 'approve_agent');
    const sent = there.start(start).catch((error: unknown) => error);
    await way.reached;
    await here.stop({ runId: start.runId, positions: 'close' });
    const home = await here.bringBack({ runId: start.runId });
    expect(home).toMatchObject({ amount: '200' });
    const last = await here.bringBack({ runId: start.runId, signed: await signed(w, home.sign!) });
    expect(last).toEqual({ amount: null, sign: null, permission: 'arrives' });
    expect(await one(here, start.runId)).toMatchObject({ left: { arrives: 'permission', money: '0' } });
    way.goes();
    await sent;
    expect(await allHome(w, here, start.runId)).toEqual(['permission']);
    expect(await here.now({})).toMatchObject({ isOff: true, runs: [] });
  });

  it.each([{ came: true }, { came: false }])(
    'keeps naming what the exchange never answered until it is settled (it came: $came)',
    async ({ came }) => {
      // Catches: "Everything is off" because nobody waits for an answer any more.
      const w = world();
      const caller = callerOf(w);
      const start = await until(w, caller, 'move_money');
      const asked = w.venue.transfer.bind(w.venue);
      let isSilent = true;
      w.venue.transfer = async (...question) => {
        if (isSilent) return { ...(await asked(...question)), value: null };
        return asked(...question);
      };
      w.wire.submit = async (prepared, forward) => {
        if (prepared.intent.kind !== 'sub_account_transfer') return forward();
        if (came) await forward();
        return LOST;
      };
      await caller.start(start).catch(() => undefined);
      await caller.stop({ runId: start.runId, positions: 'close' });
      for (const _again of [1, 2, 3]) {
        w.wait(3_600_000);
        expect(await one(caller, start.runId)).toMatchObject({ isOnItsWay: true, left: { arrives: 'money' } });
      }
      isSilent = false;
      if (!came) w.wait(4 * DAY);
      const settled = await caller.now({});
      if (came) expect(settled.runs).toMatchObject([{ isOnItsWay: false, left: { arrives: null, money: '200' } }]);
      else expect(settled).toMatchObject({ isOff: true, runs: [] });
    },
  );

  /** A process ends this run and hasn't stored that yet, as when both presses come in the same moment. */
  const endsMeanwhile = async (w: SignalWorld, runId: string, work: () => Promise<unknown>) => {
    const tx = await db.sql.reserve();
    try {
      await tx`BEGIN`;
      await tx`
        UPDATE trade.quant_live_runs SET state = 'ended', end_reason = 'user_stop', permission = 'revoked', stopped_at = ${w.now()}
        WHERE user_id = ${w.userId} AND run_id = ${runId}`;
      let isDone = false;
      const done = work()
        .then(
          (value) => ({ value }),
          (error: unknown) => ({ error }),
        )
        .finally(() => (isDone = true));
      const [{ pid } = { pid: 0 }] = await tx<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      let waits = false;
      while (!waits && !isDone) waits = (await db.sql`SELECT 1 FROM pg_stat_activity WHERE ${pid} = ANY(pg_blocking_pids(pid))`).length > 0;
      await tx`COMMIT`;
      return await done;
    } finally {
      tx.release();
    }
  };

  it.each(['move_money', 'let_it_trade'] as const)('sends nothing (%s) once the stop came first, also in the same moment', async (step) => {
    // Catches: the stop is stored between the question whether the run waits and the signature for it.
    const w = world();
    const caller = callerOf(w, w.process());
    const start = await until(w, caller, step);
    const sent = w.sent.length;
    const run = await w.first.live.find(w.userId, start.runId);
    const key = (step === 'move_money' ? liveFundKey : liveApproveKey)(run!.strategyId, start.runId);
    const answer = await endsMeanwhile(w, start.runId, () => w.first.runs.submit(w.person, start.runId, key, start.signed.signature));
    expect(answer).toMatchObject({ error: { by: null } });
    expect(w.sent.length).toBe(sent);
    expect(await worthOf(w, run!.subAccount)).toBe(step === 'move_money' ? 0n : 200_000_000_000_000_000_000n);
  });

  it.each(['the money', 'the permission'])('does the same with %s of a run of saved orders', async (what) => {
    // Catches: only a run that trades on signals was looked at.
    const w = world();
    const subAccount = await w.account('1');
    const blocks = [{ side: 'buy', symbol: 'BTC-PERP', qty: '0.001' }];
    const strategies = { version: async () => ({ name: 'TEST orders', approvalRequired: false, signalRules: null, blocks }) };
    Object.assign(w.first.runs['deps'], { strategies });
    const request = {
      runId: randomUUID(),
      strategyId: randomUUID(),
      strategyVersion: 1,
      restartAttempts: 0,
      statePolicy: 'keep',
      cap: '100',
      owner: w.owner,
      subAccount,
      ...(what === 'the money' && { fund: '50' }),
    };
    const { next } = await w.first.runs.start(w.person, {}, request, 'DE');
    const signature = await w.sign(next!.prepared);
    const sent = w.sent.length;
    const answer = await endsMeanwhile(w, request.runId, () => w.first.runs.submit(w.person, request.runId, next!.actionKey, signature));
    expect(answer).toMatchObject({ error: { by: null } });
    expect(w.sent.length).toBe(sent);
  });

  it('tells what lies on one account once, and not beside the run that has it now', async () => {
    // Catches: the same money under two names, or the money of a run that trades offered as something that was left behind.
    const w = world();
    const caller = callerOf(w);
    const start = await until(w, caller, 'let_it_trade');
    await caller.stop({ runId: start.runId, positions: 'close' });
    expect((await caller.now({})).runs).toMatchObject([{ runId: start.runId, left: { money: '200' } }]);
    w.wait(1000);
    const next = await until(w, caller, 'let_it_trade');
    expect((await caller.now({})).runs).toMatchObject([{ runId: next.runId, trades: true }]);
    await caller.stop({ runId: next.runId, positions: 'close' });
    // It brought nothing of its own. The newest of them tells what lies there, and its page says the same.
    const told = (await caller.now({})).runs;
    expect(told).toMatchObject([{ runId: next.runId, left: { money: '200' } }]);
    expect(await caller.get({ runId: next.runId })).toMatchObject({ worth: '200' });
    expect(await allHome(w, caller, next.runId)).toEqual(['200']);
    expect((await caller.now({})).runs).toEqual([]);

    w.wait(1000);
    const third = await until(w, caller, 'let_it_trade');
    await caller.stop({ runId: third.runId, positions: 'close' });
    expect((await caller.now({})).runs).toMatchObject([{ runId: third.runId, left: { money: '200' } }]);
  });

  it('tells it by a name that brings it home, also when a later start broke off halfway', async () => {
    // Catches: the money named under a start that got no further than its first step, and "you have no such run" to whoever wants it back.
    const w = world();
    const caller = callerOf(w);
    const start = await until(w, caller, 'let_it_trade');
    await caller.stop({ runId: start.runId, positions: 'close' });
    w.wait(1000);
    const begins = vi.spyOn(w.first.store, 'begin').mockRejectedValueOnce(new Error('TEST: the process ended'));
    await expect(caller.start(askedOf(w))).rejects.toThrow('TEST: the process ended');
    begins.mockRestore();
    const lies = { runId: start.runId, left: { money: '200' } };
    expect((await caller.now({})).runs).toContainEqual(
      expect.objectContaining({ runId: start.runId, left: expect.objectContaining(lies.left) }),
    );
    await caller.stopEverything({ positions: 'close' });
    expect((await caller.now({})).runs).toMatchObject([lies]);
    expect(await allHome(w, caller, start.runId)).toEqual(['200']);
    expect(await caller.now({})).toMatchObject({ isOff: true, runs: [] });
  });

  it('names nothing of a start that nobody signed for', async () => {
    // Catches: every start that was ever given up standing in the list for good.
    const w = world();
    const caller = callerOf(w);
    const start = await until(w, caller, 'move_money');
    const stopped = await caller.stopEverything({ positions: 'close' });
    expect(stopped).toMatchObject({ isOff: true, runs: [{ runId: start.runId, trades: false, isOnItsWay: false }] });
    expect(await caller.now({})).toMatchObject({ isOff: true, runs: [] });
    await expect(caller.bringBack({ runId: start.runId })).resolves.toEqual({ amount: null, sign: null });
  });

  /** One that was taken back while the exchange had no answer to its money, and one beside it that trades. */
  const besideOneThatTrades = async () => {
    const w = world();
    const caller = callerOf(w);
    const start = await until(w, caller, 'move_money');
    w.wire.submit = async ({ intent }, forward) => (intent.kind === 'sub_account_transfer' ? LOST : forward());
    await caller.start(start).catch(() => undefined);
    await caller.stop({ runId: start.runId, positions: 'close' });
    w.wire.submit = null;
    const trades = await w.start();
    expect(await w.state(trades)).toMatchObject({ state: 'running' });
    return { w, caller, start, trades };
  };

  it.each([
    { what: 'a connection that breaks', fails: async () => Promise.reject(new Error('TEST: fetch failed: ECONNRESET')) },
    { what: 'an answer that doesn’t come before what trades is stopped', fails: null },
  ])('stops what trades before it asks what an earlier start left ($what)', async ({ fails }) => {
    // Catches: "Stop everything" that asks the exchange about an old start first, fails there, and leaves everything trading.
    const { w, caller, start, trades } = await besideOneThatTrades();
    const asked = w.venue.transfer.bind(w.venue);
    const states: unknown[] = [];
    w.venue.transfer = async (...question) => {
      states.push((await w.state(trades))?.state);
      return fails ? fails() : asked(...question);
    };
    const said = await caller.stopEverything({ positions: 'close' });
    expect(states.length).toBeGreaterThan(0);
    expect(new Set(states)).toEqual(new Set(['stopped']));
    expect(await w.state(trades)).toEqual({ state: 'stopped', endReason: 'user_stop' });
    expect(said).toMatchObject({ isOff: false, tradesNothing: false });
    // Nobody could ask, so it may still arrive, and everybody else is told of all the same.
    expect(said.runs.find(({ runId }) => runId === start.runId)).toMatchObject({ isOnItsWay: true, left: { arrives: 'money' } });
    expect(said.runs.find(({ runId }) => runId === trades.runId)).toMatchObject({ trades: false });
  });

  it.each(['the money', 'the permission', 'both'])('doesn’t say that everything is off while %s of a start can’t be read', async (what) => {
    // Catches: "Everything is off. Nothing of yours trades or pays by itself" over money and a permission that nobody could look at.
    const w = world();
    const [here, there] = [callerOf(w), callerOf(w, w.process())];
    const start = await until(w, there, 'let_it_trade');
    const way = heldUp(w, 'approve_agent');
    const sent = there.start(start).catch((error: unknown) => error);
    await way.reached;
    await here.stop({ runId: start.runId, positions: 'close' });
    way.goes();
    await sent;
    const { accountSummary, agents } = w.venue;
    const away = async () => Promise.reject(new Error('TEST: the exchange is away'));
    if (what !== 'the permission') w.venue.accountSummary = away;
    if (what !== 'the money') w.venue.agents = away;
    const left = { money: what === 'the permission' ? '200' : null, permission: what === 'the money' ? true : null };
    for (const says of [await here.now({}), await here.stopEverything({ positions: 'close' })])
      expect(says).toMatchObject({
        isOff: false,
        tradesNothing: false,
        unread: ['start_left'],
        runs: [{ runId: start.runId, trades: false, isCertain: false, left }],
      });
    Object.assign(w.venue, { accountSummary, agents });
    expect(await here.now({})).toMatchObject({ unread: [], runs: [{ isCertain: true, left: { money: '200', permission: true } }] });
    expect(await allHome(w, here, start.runId)).toEqual(['200', 'permission']);
    expect(await here.now({})).toMatchObject({ isOff: true, runs: [] });
  });

  it('doesn’t say that everything is off by a list from before the permission arrived, nor asks twice for its end', async () => {
    // Catches: one machine of the exchange that lags, and "everything is off" over a permission that it took a second ago.
    const w = world();
    const [here, there] = [callerOf(w), callerOf(w, w.process())];
    const start = await until(w, there, 'let_it_trade');
    const way = heldUp(w, 'approve_agent', 'after');
    const sent = there.start(start).catch((error: unknown) => error);
    await way.reached;
    await here.stop({ runId: start.runId, positions: 'close' });
    way.goes();
    await sent;
    const { agents } = w.venue;
    const { account } = await here.get({ runId: start.runId });
    const standing = (await agents.call(w.venue, { ...w.main, subAccount: account })).value;
    expect(standing).toHaveLength(1);

    w.venue.agents = async (...asked) => ({ ...(await agents.apply(w.venue, asked)), value: [] });
    for (const says of [await here.now({}), await here.stopEverything({ positions: 'close' })])
      expect(says).toMatchObject({ isOff: false, unread: ['start_left'], runs: [{ runId: start.runId, left: { permission: null } }] });
    // A minute later it is no older answer any more: they took it away at the exchange itself.
    w.wait(61_000);
    expect(await one(here, start.runId)).toMatchObject({ isCertain: true, left: { money: '200', permission: false } });

    w.venue.agents = agents;
    expect(await allHome(w, here, start.runId)).toEqual(['200', 'permission']);
    w.venue.agents = async (...asked) => ({ ...(await agents.apply(w.venue, asked)), value: standing });
    expect(await here.bringBack({ runId: start.runId })).toEqual({ amount: null, sign: null, permission: 'unread' });
    w.venue.agents = agents;
    expect(await here.now({})).toMatchObject({ isOff: true, runs: [] });
  });

  it('takes no signature for our fee either once it was taken back', async () => {
    // Catches: a start that is over, and a yes to our fee that still goes out for it.
    const w = world();
    const caller = callerOf(w);
    const start = askedOf(w);
    let answer = await caller.start(start);
    while (answer.sign && answer.sign.step !== 'app_fee') answer = await caller.start({ ...start, signed: await signed(w, answer.sign) });
    const yes = await signed(w, answer.sign!);
    await caller.stopEverything({ positions: 'close' });
    const before = w.sent.length;
    await caller.start({ ...start, signed: yes }).catch(() => undefined);
    expect(w.sent.length).toBe(before);
    expect(await w.state({ userId: w.userId, runId: start.runId })).toMatchObject({ state: 'ended' });
  });
});
