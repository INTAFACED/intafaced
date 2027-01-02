import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts/trpc';
import type { TestDatabase } from '@intafaced/db';
import { add, formatAmount, mul, parseAmount as a, sub, ZERO } from '@intafaced/ledger-client/money';
import type { PreparedVenueAction } from '@intafaced/venue-contracts';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { EverythingOff } from './everything-off.js';
import { BUILDER, madeUpTrader, shownTerms, signalWorld, type SignalWorld } from './signal-runs.testkit.js';
import { StrategyDoor } from './strategy-door.js';
import { strategyRunsRouter } from './strategy-runs-router.js';
import type { AskStands, FollowStands } from './trader-stands.js';
import type { AskTrader } from './trader-wants.js';

const FORWARDED = { raw: 'TEST who asks', signature: 'TEST signed by the front door', region: 'DE' };

describe('the door to following a trader', () => {
  let db: TestDatabase;
  const worlds: SignalWorld[] = [];
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterEach(() => {
    for (const one of worlds.splice(0)) one.close();
  });
  afterAll(async () => db?.drop(), 30_000);

  const world = () => {
    const trader = madeUpTrader();
    // Whichever follow of them asks, it is the same trader.
    const asksTrader: AskTrader = async (question) => ({ ...(await trader.asks(question)), followId: question.followId });
    const w = signalWorld(db.sql, { coins: ['BTC', 'ETH'], trader, asksTrader });
    worlds.push(w);
    for (const coin of ['BTC', 'ETH']) w.price(10_000, coin);
    const says: { now: FollowStands; asked: number } = { now: { is: 'may_run', shown: shownTerms() }, asked: 0 };
    const follows: AskStands = async ({ userId }) => {
      says.asked += 1;
      return userId === w.userId ? says.now : { is: 'not_theirs' };
    };
    return { w, trader, says, follows };
  };
  const callerOf = (w: SignalWorld, follows: AskStands | null, who: Principal = w.person) => {
    const { door, runs, signals, live } = w.first;
    const service = new StrategyDoor({
      door,
      live: runs,
      runs: live,
      signals,
      everything: new EverythingOff({ paired: async () => [], byItself: door.byItself, runs, others: [], still: [] }),
      lab: null,
      follows,
      builder: BUILDER,
      asset: 'USDC',
      now: w.now,
    });
    const context = { principal: who, service: null, region: 'DE', requestId: 'r', forwardedPrincipal: FORWARDED } as Context;
    return strategyRunsRouter(service).createCaller(context);
  };
  type Caller = ReturnType<typeof callerOf>;
  type Asked = Extract<Parameters<Caller['start']>[0], { source: 'trader' }>;
  const asked = (w: SignalWorld, followId: string, over: Partial<Asked> = {}): Asked => {
    const { verdict, terms } = shownTerms();
    return {
      runId: randomUUID(),
      owner: w.owner,
      name: 'TEST trader',
      source: 'trader',
      followId,
      yes: { followId, verdict, terms },
      ...over,
    };
  };
  /** Signs whatever is asked for until nothing is. `twice`: every answer is lost once, and the same call goes out again. */
  const begin = async (w: SignalWorld, caller: Caller, start: Asked, twice = false) => {
    const steps: string[] = [];
    let answer = await caller.start(start);
    while (answer.sign && steps.length < 7) {
      const { step, actionKey, digest, typedData } = answer.sign;
      steps.push(step);
      const signature = await w.sign({ digest, typedData } as PreparedVenueAction);
      const next = { ...start, signed: { actionKey, signature } };
      if (twice) await caller.start(next).catch(() => undefined);
      answer = await caller.start(next);
    }
    if (!answer.run) throw new Error('no run stands');
    return { steps, run: answer.run };
  };
  const looks = async (w: SignalWorld, times = 1) => {
    for (let n = 0; n < times; n += 1) {
      w.wait(3_000);
      await w.first.runs.tick();
    }
  };

  // Catches: a second account, move of money or copy after a lost answer, terms that aren't the ones agreed to, or a copy that asks for its yes again.
  it.each([{ twice: false }, { twice: true }])(
    'starts a copy one signature after the other (every answer lost once: $twice)',
    async ({ twice }) => {
      const { w, trader, says, follows } = world();
      const caller = callerOf(w, follows);
      expect(await caller.now({})).toMatchObject({ canStart: true, canFollow: true });
      const start = asked(w, trader.followId);
      const { steps, run } = await begin(w, caller, start, twice);
      expect(steps).toEqual(['open_account', 'app_fee', 'move_money', 'let_it_trade']);
      expect(run).toMatchObject({
        runId: start.runId,
        state: 'running',
        source: 'trader',
        followId: trader.followId,
        traderAddress: shownTerms().trader,
        symbol: null,
        intervalMs: null,
        orderValue: null,
        testId: null,
        stopPercent: '10',
        made: { today: '0', total: '0', worth: '1000' },
        limits: { maxLeverage: '1', maxOpen: '1000', dailyLoss: '300', totalLoss: '300', markets: ['*'] },
      });
      // It stands, so whatever the trader's page says by now, the same call again finds the same copy.
      says.now = { is: 'unread' };
      expect(await caller.start(start)).toMatchObject({ run: { runId: start.runId, state: 'running' }, sign: null });
      expect((await w.venue.subAccounts(w.main)).value).toHaveLength(1);
      expect((await caller.list({})).runs).toHaveLength(1);
    },
  );

  // Catches: anything signed, sent or stored for terms the person never saw.
  it('tells them the terms and stores nothing until the yes is to just these', async () => {
    const { w, trader, says, follows } = world();
    const caller = callerOf(w, follows);
    const { verdict, terms, few, says: words } = shownTerms();
    const { followId } = trader;
    for (const yes of [
      null,
      { followId, verdict: 'would_have_lost', terms },
      { followId, verdict, terms: { ...terms, mostLoss: '0.5' } },
      { followId, verdict, terms: { ...terms, more: '1' } },
      { followId: randomUUID(), verdict, terms },
    ])
      expect(await caller.start(asked(w, followId, { yes }))).toEqual({
        run: null,
        sign: null,
        test: null,
        follow: { followId, trader: shownTerms().trader, verdict, few, says: words, terms, needsYes: true },
      });
    // The page can change between the yes and the start.
    says.now = { is: 'may_run', shown: shownTerms({ money: '900' }) };
    expect(await caller.start(asked(w, followId))).toMatchObject({
      run: null,
      sign: null,
      follow: { needsYes: true, terms: { money: '900' } },
    });
    expect(await caller.list({})).toEqual({ runs: [], asOf: w.now().toISOString() });
    expect(w.sent).toEqual([]);
    // Whatever order the terms come in, they are the same.
    says.now = { is: 'may_run', shown: shownTerms() };
    const turned = Object.fromEntries(Object.entries(terms).toReversed());
    expect(await caller.start(asked(w, followId, { yes: { followId, verdict, terms: turned } }))).toMatchObject({
      sign: { step: 'open_account' },
    });
  });

  // Catches: a copy of a trader somebody else follows, one on terms nobody could read, and one where following isn't switched on.
  it('begins nothing for another person, unread, or where nobody can be followed', async () => {
    const { w, trader, says, follows } = world();
    const start = asked(w, trader.followId);
    says.now = { is: 'unread' };
    await expect(callerOf(w, follows).start(start)).rejects.toThrow(/nobody can say right now/);
    says.now = { is: 'not_theirs' };
    await expect(callerOf(w, follows).start(start)).rejects.toThrow(/isn’t yours to follow/);
    says.now = { is: 'may_run', shown: shownTerms() };
    const other = world();
    await expect(callerOf(w, follows, other.w.person).start(start)).rejects.toThrow(/isn’t yours to follow/);
    await expect(callerOf(w, null).start(start)).rejects.toThrow(/copying isn’t available here yet/);
    expect(await callerOf(w, null).now({})).toMatchObject({ canStart: true, canFollow: false });
    expect(await callerOf(w, follows).list({})).toEqual({ runs: [], asOf: w.now().toISOString() });
    expect(w.sent).toEqual([]);
  });

  // Catches: two copies of one trader, each with the whole of the money and each with every order, because every device made a follow of its own.
  it('gives back the copy that runs when the same trader is followed once more, from wherever that is', async () => {
    const { w, follows } = world();
    const caller = callerOf(w, follows);
    const { run } = await begin(w, caller, asked(w, randomUUID()));
    const [money, sent] = [(await w.look(null)).equity, w.sent.length];
    const again = await caller.start(asked(w, randomUUID()));
    expect(again).toMatchObject({ run: { runId: run.runId, state: 'running' }, sign: null, alreadyFollowed: true });
    expect([(await w.look(null)).equity, w.sent.length]).toEqual([money, sent]);
    expect((await caller.list({})).runs).toHaveLength(1);
    // Once it is over, they can follow them again.
    await caller.stop({ runId: run.runId, positions: 'close' });
    await looks(w, 2);
    expect((await begin(w, caller, asked(w, randomUUID()))).run.state).toBe('running');
  });

  // Catches: two copies that hold the same trades at once, because the first one was ended and hadn't closed them yet or had an order on its way.
  it.each(['close', 'keep'] as const)('starts none beside one that is ended and isn’t done (%s)', async (positions) => {
    const { w, trader, follows } = world();
    const caller = callerOf(w, follows);
    const { run } = await begin(w, caller, asked(w, randomUUID()));
    trader.holds('BTC', '0.03');
    await looks(w);
    // The answer to the next order gets lost, and nobody can ask what became of it.
    const { door } = w.first;
    const really = door.orderByKey.bind(door);
    const asks = vi.spyOn(door, 'orderByKey').mockImplementation(async (...of) => ({ ...(await really(...of)), state: 'unknown' }));
    w.wire.submit = async () => ({ definite: false, reason: 'timeout' });
    trader.holds('ETH', '0.02');
    await looks(w);
    await caller.stop({ runId: run.runId, positions });
    const [money, sent] = [(await w.look(null)).equity, w.sent.length];
    const refused = { cause: expect.objectContaining({ code: 'quant.copy_still_closing' }) };
    const start = asked(w, randomUUID());
    expect(await caller.get({ runId: run.runId })).toMatchObject({ state: 'over', isOnItsWay: true });
    await expect(caller.start(start)).rejects.toMatchObject(refused);
    await looks(w);
    await expect(caller.start(start)).rejects.toMatchObject(refused);
    expect([(await w.look(null)).equity, w.sent.filter(({ intent }) => intent.kind !== 'place_order').length]).toEqual([money, sent]);
    w.wire.submit = null;
    asks.mockRestore();
    // As soon as nothing of it is under way and nothing is held the same press goes through.
    for (let n = 0; n < 40 && (await caller.get({ runId: run.runId })).trades; n += 1) await looks(w);
    for (let n = 0; n < 5 && (await caller.get({ runId: run.runId })).open?.length !== (positions === 'keep' ? 1 : 0); n += 1)
      await looks(w);
    if (positions === 'keep') {
      // What it still holds is a copy of the same trades, however long ago it was ended.
      await looks(w, 3);
      await expect(caller.start(start)).rejects.toMatchObject(refused);
      await caller.stop({ runId: run.runId, positions: 'close' });
      await looks(w, 3);
    }
    expect((await begin(w, caller, start)).run).toMatchObject({ runId: start.runId, state: 'running' });
  });

  // Catches: the same when both devices press before either copy stands, whichever of them comes first with each signature.
  it.each([0, 1, 2, 3, 4])('starts one of two that are begun at the same time (%i signatures apart)', async (ahead) => {
    const { w, trader, follows } = world();
    const devices = [randomUUID(), randomUUID()].map((followId) => ({ caller: callerOf(w, follows), start: asked(w, followId) }));
    const step = async ({ caller, start }: (typeof devices)[number], before?: Awaited<ReturnType<Caller['start']>>) => {
      if (before && !before.sign) return before;
      if (!before?.sign) return caller.start(start);
      const { actionKey, digest, typedData } = before.sign;
      const signature = await w.sign({ digest, typedData } as PreparedVenueAction);
      return caller.start({ ...start, signed: { actionKey, signature } }).catch(() => before);
    };
    const answers: (Awaited<ReturnType<Caller['start']>> | undefined)[] = [undefined, undefined];
    for (let n = 0; n < ahead; n += 1) answers[0] = await step(devices[0]!, answers[0]);
    for (let n = 0; n < 8; n += 1) await Promise.all(devices.map(async (one, at) => void (answers[at] = await step(one, answers[at]))));
    const runs = (await devices[0]!.caller.list({})).runs.filter(({ state }) => state === 'running');
    expect(runs).toHaveLength(1);
    // The other one can still have a signature open that leads nowhere, and no money lies there for it.
    for (const answer of answers) if (!answer?.sign) expect(answer?.run?.runId).toBe(runs[0]!.runId);
    expect(formatAmount((await w.look(null)).equity)).toBe('9000');
    trader.holds('BTC', '0.03');
    await looks(w);
    expect(w.orders('place_orders').left).toBe(1);
  });

  // Catches: two traders taken for one because their addresses look alike when they are shortened, and one in other letters taken for another.
  it('knows a trader by the whole address', async () => {
    const { w, says, follows } = world();
    const caller = callerOf(w, follows);
    const of = (trader: string) => void (says.now = { is: 'may_run', shown: shownTerms({}, trader) });
    const [one, other] = ['1', '2'].map((middle) => `0xabab${middle.repeat(32)}cdcd`);
    of(one!);
    const first = await begin(w, caller, asked(w, randomUUID()));
    of(other!);
    const second = await begin(w, caller, asked(w, randomUUID()));
    expect([first.run.traderAddress, second.run.traderAddress]).toEqual([one, other]);
    expect((await caller.list({})).runs).toHaveLength(2);
    // Whatever a service of ours does wrong one day, the database lets nobody have two of the same.
    const { runId } = second.run;
    await expect(
      db.sql`UPDATE trade.quant_signal_runs SET trader = ${one!}, holds_trader = ${one!} WHERE user_id = ${w.userId} AND run_id = ${runId}`,
    ).rejects.toThrow(/quant_signal_runs_one_copy_ux/);
  });

  // Catches: one number for two things, so that a yes to one trader starts another.
  it('gives the number of a copy to nothing else', async () => {
    const { w, trader, follows } = world();
    const caller = callerOf(w, follows);
    const start = asked(w, trader.followId);
    await begin(w, caller, start);
    const { verdict, terms } = shownTerms();
    const followId = randomUUID();
    await expect(caller.start({ ...start, followId, yes: { followId, verdict, terms } })).rejects.toThrow(/was started with other terms/);
    await expect(
      caller.start({
        runId: start.runId,
        owner: w.owner,
        name: 'TEST trend',
        symbol: 'BTC-PERP',
        intervalMs: 60_000,
        money: '1000',
        orderValue: '1000',
        stopPercent: '1',
        source: 'alert',
        testId: null,
        limits: {
          maxOrder: '1100',
          maxOpen: '2000',
          maxLeverage: '5',
          dailyLoss: '100',
          totalLoss: '300',
          ordersPerMinute: 60,
          markets: ['BTC-PERP'],
        },
      }),
    ).rejects.toThrow(/was started with other terms/);
  });

  // Catches: "it opens nothing" beside a copy that still opens, and "it follows them" beside one that no longer does.
  it('says that it opens nothing from just the moment on from which it does', async () => {
    const { w, trader, follows } = world();
    const caller = callerOf(w, follows);
    const { run } = await begin(w, caller, asked(w, trader.followId));
    await looks(w);
    const get = async () => (await caller.get({ runId: run.runId })).sees!;
    const held = async () => (await w.look(run.account)).held;
    const { upTo } = await get();
    // From here on nothing newer is known of them.
    trader.state.asOf = new Date(upTo);
    await looks(w, 16);
    trader.holds('BTC', '0.03');
    await looks(w);
    expect(await get()).toEqual({ upTo, opens: true });
    const before = await held();
    expect(JSON.stringify(before)).toContain('0.03');
    await looks(w, 4);
    trader.holds('ETH', '0.3');
    await looks(w);
    expect(await get()).toEqual({ upTo, opens: false });
    expect(await held()).toEqual(before);
  });

  // Catches: a figure of the copy that isn't what the exchange has, an order without the trade it answers, or a trade of theirs that nobody accounts for.
  it('says of every order which trade of theirs it answers, and adds up to what the exchange says', async () => {
    const { w, trader, follows } = world();
    const caller = callerOf(w, follows);
    const { run } = await begin(w, caller, asked(w, trader.followId));
    const first = trader.holds('BTC', '0.03');
    await looks(w);
    const second = trader.holds('ETH', '0.9');
    await looks(w);
    w.price(8_990);
    await looks(w, 2);
    const late = trader.holds('BTC', '0.01', 1_000);
    await looks(w);
    const out = trader.holds('ETH', '0');
    await looks(w, 2);
    const last = trader.holds('BTC', '0.01');
    await looks(w);
    await caller.stop({ runId: run.runId, positions: 'close' });
    await looks(w, 3);
    const result = await caller.result({ runId: run.runId });
    const copied = result.copied!;
    expect(copied.orders.map(({ id, market, side, why }) => [id, market, side, why])).toEqual([
      [first, 'BTC', 'buy', null],
      [second, 'ETH', 'buy', null],
      [null, 'BTC', 'sell', 'stop'],
      [out, 'ETH', 'sell', null],
      [last, 'BTC', 'buy', null],
      [null, 'BTC', 'sell', 'you'],
    ]);
    expect(copied.unsent.map(({ id, why }) => [id, why])).toEqual([[late, 'too long after their trade']]);
    expect(copied.smaller.map(({ id }) => id)).toEqual([second]);
    const left = copied.orders.reduce((sum, one) => {
      const flow = mul(a(one.price), a(one.size));
      return sub(add(sum, one.side === 'buy' ? sub(ZERO, flow) : flow), a(one.fee));
    }, a(copied.money));
    const { equity } = await w.look(run.account);
    expect(formatAmount(left)).toBe(formatAmount(equity));
    expect(formatAmount(add(a(result.money), a(result.net)))).toBe(formatAmount(equity));
    expect(result.trades.map(({ symbol }) => symbol)).toEqual(['BTC-PERP', 'ETH-PERP', 'BTC-PERP']);
    expect(await caller.get({ runId: run.runId })).toMatchObject({
      state: 'over',
      trades: false,
      ended: { why: 'user_stop' },
      sees: null,
      did: expect.arrayContaining([
        { id: first, side: 'buy', size: '0.03', isOnItsWay: false, words: null },
        { id: second, side: 'buy', size: copied.orders[1]!.size, isOnItsWay: false, words: expect.stringMatching(/./) },
        { id: late, side: null, size: '0', isOnItsWay: false, words: 'too long after their trade' },
        { id: out, side: 'sell', size: copied.orders[1]!.size, isOnItsWay: false, words: null },
      ]),
    });
  });

  // Catches: a copy whose list of orders leaves out what the exchange covered when it closed one by force, and that says the person did it.
  it('says of a trade closed by force who closed it, and what the exchange covered', async () => {
    const { w, trader, follows } = world();
    const caller = callerOf(w, follows);
    const { run } = await begin(w, caller, asked(w, trader.followId));
    const first = trader.holds('BTC', '-0.09');
    await looks(w);
    // The price more than doubles in one jump, past the stop and past all the money that is there.
    w.wait(1_000);
    w.price(25_000);
    expect((await w.look(run.account)).held).toEqual({});
    const result = await caller.result({ runId: run.runId });
    const copied = result.copied!;
    expect(copied.orders.map(({ id, market, side, why }) => [id, market, side, why])).toEqual([
      [first, 'BTC', 'sell', null],
      [null, 'BTC', 'buy', 'forced'],
    ]);
    expect(a(copied.orders[1]!.settled!) > 0n).toBe(true);
    const made = copied.orders.reduce((sum, one) => {
      const flow = mul(a(one.price), a(one.size));
      return add(sub(add(sum, one.side === 'buy' ? sub(ZERO, flow) : flow), a(one.fee)), a(one.settled ?? '0'));
    }, ZERO);
    expect(formatAmount(made)).toBe(result.net);
    expect(result).toMatchObject({ unexplained: '0', settled: copied.orders[1]!.settled });
  });
});
