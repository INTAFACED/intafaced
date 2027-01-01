import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { signedCloseBeside } from '@intafaced/contracts/signed-close';
import { TRPCError, type Context } from '@intafaced/contracts/trpc';
import type { TestDatabase } from '@intafaced/db';
import { add, formatAmount, mul, parseAmount as a, sub } from '@intafaced/ledger-client/money';
import { hasSubAccountReads, subAccountTransferAssetOf, type PreparedVenueAction, type VenueIntent } from '@intafaced/venue-contracts';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { AccountInUse, assertMayTouch } from '../../venue/account-use.js';
import { UserVenueDoorError } from '../../venue/user-venue-door.js';
import { EverythingOff } from './everything-off.js';
import type { AsksStill, StillActs } from './still-acts.js';
import { labTests, type LabTests } from './lab-tests.js';
import { LiveRunError } from './live-runs.js';
import { BUILDER, moment, signalWorld, type SignalWorld } from './signal-runs.testkit.js';
import type { ReviewRead } from './assistant-review.js';
import { StrategyDoor } from './strategy-door.js';
import { strategyRunsRouter } from './strategy-runs-router.js';

describe('the door to strategies that trade by themselves', () => {
  let db: TestDatabase;
  const worlds: SignalWorld[] = [];
  const servers: http.Server[] = [];
  const world = (over?: Parameters<typeof signalWorld>[1]) => {
    const made = signalWorld(db.sql, over);
    worlds.push(made);
    return made;
  };
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterEach(() => {
    for (const one of worlds.splice(0)) one.close();
    for (const one of servers.splice(0)) one.close();
  });
  afterAll(async () => db?.drop(), 30_000);

  const FORWARDED = { raw: 'TEST who asks', signature: 'TEST signed by the front door', region: 'DE' };
  const callerOf = (
    w: SignalWorld,
    {
      lab = null,
      review = null,
      who = w.person,
      isOn = true,
      still = [],
      on = isOn ? w.first : w.process({ signals: false }),
    }: {
      review?: ReviewRead | null;
      lab?: LabTests | null;
      who?: Principal;
      isOn?: boolean;
      still?: AsksStill[];
      on?: SignalWorld['first'];
    } = {},
  ) => {
    const { door, runs, signals, live } = on;
    const everything = new EverythingOff({ paired: async () => [], byItself: door.byItself, runs, others: [], still });
    const service = new StrategyDoor({
      door,
      live: runs,
      runs: live,
      signals,
      everything,
      review,
      lab,
      builder: BUILDER,
      asset: 'USDC',
      now: w.now,
    });
    const context = { principal: who, service: null, region: 'DE', requestId: 'r', forwardedPrincipal: FORWARDED } as Context;
    return strategyRunsRouter(service).createCaller(context);
  };
  const fail = (why: string): never => {
    throw new Error(why);
  };
  type Caller = ReturnType<typeof callerOf>;
  type Asked = Exclude<Parameters<Caller['start']>[0], { source: 'trader' }>;

  const asked = (w: SignalWorld, over: Partial<Asked> = {}): Asked => ({
    runId: randomUUID(),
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
    ...over,
  });
  type Sign = NonNullable<Awaited<ReturnType<Caller['start']>>['sign']>;
  const signed = async (w: SignalWorld, { actionKey, digest, typedData }: Omit<Sign, 'step'>) => ({
    actionKey,
    signature: await w.sign({ digest, typedData } as PreparedVenueAction),
  });
  /** Signs whatever is asked for until nothing is. `twice`: every answer is lost once, and the same call goes out again. */
  const begin = async (w: SignalWorld, caller: Caller, start: Asked, twice = false) => {
    const steps: string[] = [];
    let answer = await caller.start(start);
    while (answer.sign) {
      steps.push(answer.sign.step);
      const next = { ...start, signed: await signed(w, answer.sign) };
      if (twice) await caller.start(next).catch(() => undefined);
      answer = await caller.start(next);
      if (steps.length > 6) throw new Error(`it asks for ever: ${steps.join(', ')}`);
    }
    if (!answer.run) throw new Error('no run stands');
    return { steps, run: answer.run };
  };
  const trades = async (w: SignalWorld, runId: string, to: 'long' | 'short', px: number) => {
    const run = { userId: w.userId, runId };
    await w.signal(run, to);
    await w.first.runs.tick();
    w.price(px);
    w.wait(60_000);
    await w.signal(run, 'flat');
    await w.first.runs.tick();
    w.price(60_000);
    w.wait(60_000);
  };

  // Catches: a second account, a second move of money or a second run, because an answer got lost on its way to the browser.
  it.each([{ twice: false }, { twice: true }])(
    'starts a run one signature after the other (every answer lost once: $twice)',
    async ({ twice }) => {
      const w = world();
      const caller = callerOf(w);
      const start = asked(w);
      const { steps, run } = await begin(w, caller, start, twice);
      expect(steps).toEqual(['open_account', 'app_fee', 'move_money', 'let_it_trade']);
      expect(run).toMatchObject({
        runId: start.runId,
        state: 'running',
        trades: true,
        open: [],
        made: { today: '0', total: '0', worth: '1000' },
      });
      expect(run.limits).toEqual(start.limits);
      expect(await caller.start(start)).toEqual({ run: await caller.get({ runId: start.runId }), sign: null, test: null });
      expect((await w.venue.subAccounts(w.main)).value).toHaveLength(1);
      expect(formatAmount((await w.look(null)).equity)).toBe('9000');
      expect((await caller.list({})).runs.map((one) => one.runId)).toEqual([start.runId]);
      await expect(caller.start({ ...start, orderValue: '900' })).rejects.toMatchObject({ code: 'CONFLICT' });
    },
  );

  it('dates each look at a quiet run from the start of that read', async () => {
    const w = world();
    const caller = callerOf(w);
    const { run } = await begin(w, caller, asked(w));
    const first = w.now().toISOString();
    expect(await caller.list({})).toMatchObject({ asOf: first, runs: [{ runId: run.runId, state: 'running', open: [] }] });
    w.wait(20_000);
    const next = w.now().toISOString();
    expect(next).not.toBe(first);
    expect(await caller.list({})).toMatchObject({ asOf: next, runs: [{ runId: run.runId, state: 'running', open: [] }] });
  });

  // Catches: a start that is signed step by step, and only then says that its stop can't hold in this market.
  it('says before anything is signed that the stop is too wide where a trade has only its own money behind it', async () => {
    const w = world({ market: { maxLeverage: 10, onlyIsolated: true } });
    const caller = callerOf(w);
    const wide = asked(w, { stopPercent: '5' });
    await expect(caller.start(wide)).rejects.toMatchObject({
      message: expect.stringMatching(
        /^BTC trades on isolated margin, .* before a stop loss at 5%\. A stop loss works there up to 2\.7% away\. Nothing was started$/,
      ),
    });
    expect(await caller.list({})).toEqual({ runs: [], asOf: w.now().toISOString() });
    expect((await w.venue.subAccounts(w.main)).value).toEqual([]);
    expect((await begin(w, caller, asked(w, { stopPercent: '2.7' }))).run.state).toBe('running');
    const shared = world();
    expect((await begin(shared, callerOf(shared), asked(shared, { stopPercent: '5' }))).run.state).toBe('running');
  });

  // Catches: a run that takes a size nobody named, such as all the money the lab tested with.
  it('never starts without the size of a trade, and stores nothing', async () => {
    const w = world();
    const caller = callerOf(w);
    const { orderValue: _left, ...without } = asked(w);
    for (const start of [without, { ...without, orderValue: '' }, { ...without, orderValue: null }, { ...without, orderValue: 'all' }])
      await expect(caller.start(start as Asked)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(begin(w, caller, asked(w, { orderValue: '0' }))).rejects.toThrow();
    expect(await caller.list({})).toEqual({ runs: [], asOf: w.now().toISOString() });
  });

  /** A lab that answers for one test of one person, and what it was asked with. */
  const TEST_ID = 'test-1';
  const DONE = {
    testId: TEST_ID,
    strategyId: 's-1',
    state: 'done',
    trust: { realCosts: true, verdict: 'nothing_against_it', says: 'TEST: nothing speaks against it' },
    data: { network: 'mainnet' },
    money: { start: '2000', trades: 12 },
  };
  const TESTED = { coin: 'BTC', interval: '1m', stopPercent: '1.0', size: { percentOfMoney: '50' } };
  const STRATEGY = { strategyId: 's-1', notNamed: [] as string[], strategy: TESTED };
  const yesTo = (verdict: string | null, testId = TEST_ID): NonNullable<Asked['yes']> => ({ testId, verdict, size: null });
  const lab = async (answer: unknown, { status = 200, strategy = STRATEGY }: { status?: number; strategy?: object } = {}) => {
    const seen: (string | undefined)[] = [];
    const tests = [{ testId: TEST_ID, kind: 'try', strategyId: 's-1', state: 'done', verdict: 'nothing_against_it' }];
    const server = http.createServer((req, res) => {
      if (req.url === '/v1/ideas/current/tests') {
        res.end(JSON.stringify({ tests }));
        return;
      }
      seen.push(req.url, req.headers['x-intafaced-principal']?.toString(), req.headers['x-intafaced-principal-sig']?.toString());
      const isTest = req.url?.startsWith('/v1/tests/') === true;
      res
        .writeHead(isTest ? status : 200, { 'content-type': 'application/json' })
        .end(JSON.stringify(isTest ? answer : { strategies: [strategy] }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push(server);
    return { tests, seen, ask: labTests(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`) };
  };

  // Catches: money that left with a start whose job is over, and nothing that leads back to it.
  it.each([
    { it: 'trades to its end', isOver: false },
    { it: 'ends with its job once the money has moved, and the money comes home', isOver: true },
  ])('accepts only the reviewed job, test, end, size and limits, rechecks on each wallet step, and $it', async ({ isOver }) => {
    const w = world();
    const { ask, tests } = await lab(
      { ...DONE, ideaId: 'current' },
      { strategy: { ...STRATEGY, strategy: { ...TESTED, interval: '1h' } } },
    );
    const id = randomUUID().replace(/^(........-....-)4/, (_, first: string) => first + '8');
    const until = new Date(w.now().getTime() + 3600000).toISOString();
    const start = asked(w, {
      runId: id,
      assistantJob: id,
      testId: TEST_ID,
      source: 'strategy',
      intervalMs: 3600000,
      endsAt: until,
      money: '2000',
      limits: { ...asked(w).limits, maxOrder: '1000' },
    });
    let active: boolean | 'over' = true;
    const read: ReviewRead = async (userId, job) =>
      active === 'over'
        ? 'over'
        : active === true && userId === w.userId && job === id
          ? {
              testId: TEST_ID,
              checks: [
                {
                  testId: TEST_ID,
                  kind: 'try',
                  from: '2026-10-02T00:00:00.000Z',
                  to: '2026-12-04T00:00:00.000Z',
                  net: '40',
                  trades: 12,
                  realCosts: true,
                  fallPercent: '3',
                  verdict: 'nothing_against_it',
                },
              ],
              idea: {
                tool: 'test',
                market: 'BTC',
                interval: '1h',
                days: 90,
                rule: 'ema_cross',
                fast: 20,
                slow: 50,
                money: '2000',
                order: '1000',
                stopPercent: '1',
              },
              limits: {
                tool: 'prepare_run',
                maxOpen: '2000',
                maxLeverage: '5',
                dailyLoss: '100',
                totalLoss: '300',
                ordersPerMinute: 60,
                until,
              },
            }
          : null;
    const final = {
      kind: 'final' as const,
      testId: randomUUID(),
      verdict: 'failed_held_back' as const,
      net: '-85',
      fallPercent: '4.25',
      trades: 10,
      realCosts: true,
      from: '2026-12-04T00:00:00.000Z',
      to: '2026-12-31T00:00:00.000Z',
    };
    const losing: ReviewRead = async (user, job) => {
      const activeReview = await read(user, job);
      if (!activeReview || activeReview === 'over') return activeReview;
      return {
        ...activeReview,
        checks: [
          {
            ...final,
            kind: 'try' as const,
            testId: TEST_ID,
            verdict: 'nothing_against_it' as const,
            net: '40',
            from: '2026-10-02T00:00:00.000Z',
            to: final.from,
          },
          final,
        ],
      };
    };
    const last = { ...final, strategyId: 's-1', state: 'done' };
    tests.push(last);
    const caution = await callerOf(w, { lab: ask, review: losing }).start(start);
    expect(caution.sign).toBeNull();
    expect(caution.test).toMatchObject({ needsYes: true, verdict: 'failed_held_back' });
    expect((await w.venue.subAccounts(w.main)).value).toEqual([]);
    const caller = callerOf(w, { lab: ask, review: read });
    await expect(caller.start(start)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    tests.pop();
    // Catches: a question nobody answered told to them as a job that ended.
    const unheard = callerOf(w, { lab: ask, review: async () => Promise.reject(new Error('no answer')) });
    await expect(unheard.start(start)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    const { assistantJob: _job, endsAt: _end, ...missing } = start;
    await expect(caller.start(missing)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(callerOf(w, { lab: ask }).start(start)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    for (const change of [
      { money: '2001' },
      { testId: 'test-2' },
      { runId: randomUUID() },
      { endsAt: new Date(w.now().getTime() + 3600001).toISOString() },
      { limits: { ...start.limits, totalLoss: '301' } },
    ])
      await expect(caller.start({ ...start, ...change })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect((await w.venue.subAccounts(w.main)).value).toEqual([]);
    const answer = await caller.start(start);
    if (!answer.sign) throw new Error('expected a signature request');
    tests.push(last);
    await expect(caller.start({ ...start, signed: await signed(w, answer.sign) })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    tests.pop();
    active = false;
    await expect(caller.start({ ...start, signed: await signed(w, answer.sign) })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect((await w.venue.subAccounts(w.main)).value).toEqual([]);
    const next = callerOf(w, { lab: ask, review: read });
    active = true;
    if (!isOver) {
      expect((await begin(w, next, start, true)).run).toMatchObject({ state: 'running', endsAt: until });
      return;
    }
    // Disconnected right after the money has moved: the start ends with the job, and the money can come home with one signature.
    let step = await next.start(start);
    while (step.sign && step.sign.step !== 'let_it_trade') step = await next.start({ ...start, signed: await signed(w, step.sign) });
    if (!step.sign) throw new Error('expected the last signature request');
    // The room reads worth from the run list, including after a reload before the last signature.
    const funded = { runId: id, state: 'waiting', worth: '2000', open: [] };
    expect(step.run).toMatchObject(funded);
    expect((await next.list({})).runs).toMatchObject([funded]);
    const pressed = { ...start, signed: await signed(w, step.sign) };
    expect(formatAmount((await w.look(null)).equity)).toBe('8000');
    active = false;
    await expect(next.start(pressed)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect((await next.list({})).runs).toMatchObject([funded]);
    active = 'over';
    await expect(next.start(pressed)).rejects.toMatchObject({
      code: 'CONFLICT',
      message: expect.stringMatching(/^this proposal has ended/),
    });
    expect((await next.list({})).runs).toMatchObject([{ runId: id, state: 'over', trades: false, worth: '2000' }]);
    const home = await next.bringBack({ runId: id, signed: null, closes: false });
    if (!home.sign) throw new Error('expected its money to come home');
    await next.bringBack({ runId: id, signed: await signed(w, home.sign), closes: false });
    expect(formatAmount((await w.look(null)).equity)).toBe('10000');
    // Never again under this number, also when an old answer says that the job goes on.
    active = true;
    expect(await next.start(pressed)).toMatchObject({ run: { state: 'over', trades: false }, sign: null });
    expect(formatAmount((await w.look(null)).equity)).toBe('10000');
  });

  // Catches: a run from a test that left out the costs, and one from a test that nobody could look at.
  it.each([
    { is: 'without real costs', answer: { ...DONE, trust: { ...DONE.trust, realCosts: false } }, code: 'CONFLICT' },
    { is: 'silent about its costs', answer: { ...DONE, trust: { verdict: 'nothing_against_it' } }, code: 'CONFLICT' },
    { is: 'without a verdict', answer: { ...DONE, trust: null }, code: 'CONFLICT' },
    { is: 'without a single trade', answer: { ...DONE, money: { ...DONE.money, trades: 0 } }, code: 'CONFLICT' },
    { is: 'without its money', answer: { ...DONE, money: null }, code: 'CONFLICT' },
    { is: 'broken', answer: { ...DONE, trust: { ...DONE.trust, verdict: 'broken' } }, code: 'CONFLICT' },
    { is: 'made on made-up prices', answer: { ...DONE, data: { network: 'pretend' } }, code: 'CONFLICT' },
    { is: 'silent about its prices', answer: { ...DONE, data: undefined }, code: 'CONFLICT' },
    { is: 'still running', answer: { ...DONE, state: 'running' }, code: 'CONFLICT' },
    { is: 'another one', answer: { ...DONE, testId: 'test-2' }, code: 'SERVICE_UNAVAILABLE' },
    { is: 'not theirs', answer: { code: 'lab.not_found' }, status: 404, code: 'BAD_REQUEST' },
    { is: 'not to be read', answer: { code: 'lab.failed' }, status: 500, code: 'SERVICE_UNAVAILABLE' },
  ])('takes no test over that is $is', async ({ answer, status, code }) => {
    const w = world();
    const { ask } = await lab(answer, { status });
    const caller = callerOf(w, { lab: ask });
    // A yes to the lab's word doesn't help either.
    for (const yes of [null, yesTo('broken')])
      await expect(caller.start(asked(w, { testId: TEST_ID, source: 'strategy', yes }))).rejects.toMatchObject({ code });
    expect((await w.venue.subAccounts(w.main)).value).toEqual([]);
  });

  // Catches: an idea that lost money or may be luck, and trades without its person ever hearing it.
  it.each([{ verdict: 'lost_money' }, { verdict: 'maybe_luck' }, { verdict: undefined }])(
    'starts from a test about which the lab says $verdict only after a yes to just that',
    async ({ verdict }) => {
      const w = world();
      const { ask } = await lab({ ...DONE, trust: { realCosts: true, verdict, says: 'TEST: it lost' } });
      const caller = callerOf(w, { lab: ask });
      const start = asked(w, { testId: TEST_ID, source: 'strategy' });
      const name = verdict ?? 'not_known';
      // What it was tested with stands beside what they chose: half of $2,000, and here they take $1,000 as well.
      const its = { money: '2000', orderValue: '1000', takeProfitPercent: null };
      const test = { verdict: name, says: 'TEST: it lost', needsYes: true, isSizeFar: false, ...its };
      for (const yes of [null, yesTo('fragile'), yesTo(name, 'test-2'), { ...yesTo(name), verdict: null }])
        expect(await caller.start({ ...start, yes })).toEqual({ run: null, sign: null, test });
      expect(await caller.list({})).toEqual({ runs: [], asOf: w.now().toISOString() });
      const yes = { ...start, yes: yesTo(name) };
      expect(await caller.start(yes)).toMatchObject({ sign: { step: 'open_account' }, test: { ...test, needsYes: false } });
      expect((await begin(w, caller, yes)).run.state).toBe('running');
    },
  );

  // Catches: trades fifty times as large as the tested ones that start without a word, and a yes to one size that lets another one through.
  it.each([
    { is: 'as large as in its test', money: '2000', orderValue: '1000', far: false },
    { is: 'twice as large, with twice the money', money: '4000', orderValue: '2000', far: false },
    { is: 'a little more than twice as large', money: '4010', orderValue: '2000.01', far: true },
    { is: 'smaller, with far less money', money: '900', orderValue: '900.01', far: true },
  ])('asks once more before trades that are $is: $far', async ({ money, orderValue, far }) => {
    const w = world();
    const { ask } = await lab(DONE);
    const caller = callerOf(w, { lab: ask });
    const start = asked(w, { testId: TEST_ID, source: 'strategy', money, orderValue });
    const none = { ...start, limits: { ...start.limits, maxOrder: '5000', maxOpen: '5000' } };
    if (!far) {
      expect(await caller.start(none)).toMatchObject({ sign: { step: 'open_account' }, test: { needsYes: false, isSizeFar: false } });
      return;
    }
    const size = { money, orderValue };
    const open = { run: null, sign: null, test: { needsYes: true, isSizeFar: true, money: '2000', orderValue: '1000' } };
    for (const yes of [
      null,
      yesTo('nothing_against_it'),
      { ...yesTo(null), size: { ...size, orderValue: '1000' } },
      { ...yesTo(null), size: { ...size, money: '2000' } },
      { ...yesTo(null, 'test-2'), size },
    ])
      expect(await caller.start({ ...none, yes })).toMatchObject(open);
    expect(await caller.start({ ...none, yes: { ...yesTo(null), size } })).toMatchObject({
      sign: { step: 'open_account' },
      test: { needsYes: false },
    });
  });

  // Catches: a yes to small trades that starts larger ones, because they are still less than twice the tested ones.
  it('takes a yes for the amounts that it names and for no others, also below twice the tested ones', async () => {
    const w = world();
    const { ask } = await lab({ ...DONE, trust: { ...DONE.trust, verdict: 'lost_money' } });
    const caller = callerOf(w, { lab: ask });
    const start = asked(w, { testId: TEST_ID, source: 'strategy', money: '3000', orderValue: '1500' });
    const larger = { ...start, limits: { ...start.limits, maxOrder: '2000', maxOpen: '3000' } };
    const yes = (money: string, orderValue: string) => ({ ...yesTo('lost_money'), size: { money, orderValue } });
    for (const other of [yes('2000', '1500'), yes('3000', '1000'), yes('2000', '1000')])
      expect(await caller.start({ ...larger, yes: other })).toMatchObject({
        run: null,
        sign: null,
        test: { needsYes: true, isSizeFar: false },
      });
    expect(await caller.start({ ...larger, yes: yes('3000.00', '1500') })).toMatchObject({
      sign: { step: 'open_account' },
      test: { needsYes: false },
    });
  });

  // Catches: a yes to the size that is taken for a yes to a loss as well, or the other way round.
  it('asks for both where the test lost and the trades are far larger', async () => {
    const w = world();
    const { ask } = await lab({ ...DONE, trust: { ...DONE.trust, verdict: 'lost_money' } });
    const caller = callerOf(w, { lab: ask });
    const size = { money: '5000', orderValue: '5000' };
    const start = asked(w, { testId: TEST_ID, source: 'strategy', ...size });
    for (const yes of [yesTo('lost_money'), { ...yesTo(null), size }])
      expect(await caller.start({ ...start, yes })).toMatchObject({ sign: null, test: { needsYes: true } });
    expect(await caller.start({ ...start, yes: { ...yesTo('lost_money'), size } })).toMatchObject({ sign: { step: 'open_account' } });
  });

  // Catches: a run that leaves out the target its test was made with.
  it('takes a test with a target over for a strategy of ours, and not for alerts, which know none', async () => {
    const w = world();
    const strategy = { ...STRATEGY, strategy: { ...TESTED, size: { usd: '250' }, takeProfitPercent: '2.0' } };
    const { ask } = await lab(DONE, { strategy });
    const caller = callerOf(w, { lab: ask });
    await expect(caller.start(asked(w, { testId: TEST_ID, source: 'alert' }))).rejects.toMatchObject({ code: 'CONFLICT' });
    const start = asked(w, { testId: TEST_ID, source: 'strategy', money: '2000', orderValue: '250' });
    expect((await caller.start(start)).test).toMatchObject({ orderValue: '250', takeProfitPercent: '2', needsYes: false });
    await begin(w, caller, start);
    // The lab is asked with all of it, the target included.
    expect(await w.first.store.strategy({ userId: w.userId, runId: start.runId })).toEqual(strategy.strategy);
  });

  // Catches: a test that is looked up for anybody but the one who asks, or a strategy of ours that starts from nothing.
  it('takes over a finished test with real costs, and asks the lab as the person', async () => {
    const w = world();
    const { ask, seen } = await lab(DONE);
    const { run } = await begin(w, callerOf(w, { lab: ask }), asked(w, { testId: TEST_ID, source: 'strategy' }));
    expect(run).toMatchObject({ state: 'running', testId: TEST_ID, source: 'strategy' });
    expect(await w.first.store.strategy({ userId: w.userId, runId: run.runId })).toEqual(STRATEGY.strategy);
    expect(new Set(seen)).toEqual(new Set(['/v1/strategies', `/v1/tests/${TEST_ID}`, FORWARDED.raw, FORWARDED.signature]));
    expect(seen).not.toContain(undefined);
    await expect(callerOf(w).start(asked(w, { testId: TEST_ID, source: 'strategy', beside: [run.runId] }))).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
    await expect(callerOf(w).start(asked(w, { source: 'strategy' }))).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  // Catches: a run that trades and has nobody to ask, because its start ended before the strategy was kept.
  // Catches: two runs, and twice the money, from one wish that was pressed on two devices.
  it('begins one run of a test, however many devices press at once, and one more only when that was asked for', async () => {
    const w = world();
    const { ask } = await lab(DONE);
    const devices = [w.first, w.process(), w.process()].map((on) => ({
      caller: callerOf(w, { lab: ask, on }),
      start: asked(w, { testId: TEST_ID, source: 'strategy' }),
    }));
    // All of them see that nothing is there, and all open an account. Then all begin in the same moment.
    const opened = await Promise.all(devices.map(async ({ caller, start }) => (await caller.start(start)).sign!));
    expect(opened.map(({ step }) => step)).toEqual(['open_account', 'open_account', 'open_account']);
    const signatures: Awaited<ReturnType<typeof signed>>[] = [];
    for (const one of opened) signatures.push(await signed(w, one));
    const answers = await Promise.all(devices.map(({ caller, start }, at) => caller.start({ ...start, signed: signatures[at]! })));
    const its = answers.find(({ sign }) => sign !== null)?.run?.runId;
    expect(answers.map(({ run }) => run?.runId)).toEqual([its, its, its]);
    expect(answers.filter(({ sign }) => sign === null)).toHaveLength(2);
    const [first] = devices.filter(({ start }) => start.runId === its);
    const [other] = devices.filter(({ start }) => start.runId !== its);
    expect((await begin(w, first!.caller, first!.start)).run).toMatchObject({ runId: its, state: 'running' });
    // Pressed again, on whatever device and under whatever number, it is still that one, and there is nothing to sign.
    for (const start of [other!.start, asked(w, { testId: TEST_ID, source: 'strategy', money: '500' })])
      expect(await other!.caller.start(start)).toMatchObject({ run: { runId: its, state: 'running' }, sign: null });
    expect((await other!.caller.list({})).runs).toHaveLength(1);

    // Two of them press for one more beside the one that both see: that is one more, not two.
    const both = devices.map(({ caller }) => ({
      caller,
      start: asked(w, { testId: TEST_ID, source: 'strategy', beside: [its!.toUpperCase()] }),
    }));
    const second = await Promise.all(both.map(async ({ caller, start }) => (await begin(w, caller, start)).run));
    const more = second[0]!.runId;
    expect(both.map(({ start }) => start.runId)).toContain(more);
    expect(second).toMatchObject([{ runId: more }, { runId: more }, { runId: more }]);
    expect((await other!.caller.list({})).runs).toHaveLength(2);
    // Whoever saw both of them gets a third.
    const third = asked(w, { testId: TEST_ID, source: 'strategy', beside: [its!, more] });
    expect((await begin(w, other!.caller, third)).run).toMatchObject({ runId: third.runId, state: 'running' });
    await other!.caller.stopEverything({ positions: 'close' });
    const later = asked(w, { testId: TEST_ID, source: 'strategy' });
    expect((await begin(w, other!.caller, later)).run).toMatchObject({ runId: later.runId, state: 'running' });
  });

  it('brings the strategy with the next call when a start ended halfway, before anybody signs', async () => {
    const w = world();
    const start = asked(w, { testId: TEST_ID, source: 'strategy' });
    const { ask } = await lab(DONE);
    const keep = w.first.store.keepStrategy.bind(w.first.store);
    let ended = 0;
    w.first.store.keepStrategy = async () => {
      ended += 1;
      throw new Error('TEST: the process ended here');
    };
    const caller = callerOf(w, { lab: ask });
    let answer = await caller.start(start);
    let last = start;
    while (answer.sign && ended === 0) {
      last = { ...start, signed: await signed(w, answer.sign) };
      answer = await caller.start(last).catch(() => ({ run: null, sign: null, test: null }));
    }
    expect(ended).toBe(1);
    expect(await w.first.store.strategy({ userId: w.userId, runId: start.runId })).toBeNull();
    w.first.store.keepStrategy = keep;
    await expect(callerOf(w).start(start)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect((await begin(w, caller, start)).run.state).toBe('running');
    expect(await w.first.store.strategy({ userId: w.userId, runId: start.runId })).toEqual(STRATEGY.strategy);
  });

  // Catches: a run with a candle or a size that the lab filled in and nobody chose, and one that trades something else than what was tested.
  it('asks for whatever the person never named, and runs what was tested', async () => {
    const w = world();
    const start = asked(w, { testId: TEST_ID, source: 'strategy' });
    const never = { ...STRATEGY, notNamed: ['interval', 'size'] };
    const { notNamed: _notNamed, ...silent } = STRATEGY;
    for (const { strategy, named, says } of [
      { strategy: never, named: [], says: 'how long a candle is or what one trade is worth' },
      { strategy: never, named: ['interval' as const], says: 'what one trade is worth' },
      { strategy: { ...STRATEGY, notNamed: ['size'] }, named: [], says: 'what one trade is worth' },
      { strategy: silent, named: ['size' as const], says: 'how long a candle is' },
    ]) {
      const { ask } = await lab(DONE, { strategy });
      await expect(callerOf(w, { lab: ask }).start({ ...start, named })).rejects.toMatchObject({
        code: 'CONFLICT',
        message: `you never said ${says}; the test filled it in. Choose it yourself first. Nothing was started`,
      });
    }
    const { ask } = await lab(DONE, { strategy: silent });
    const caller = callerOf(w, { lab: ask });
    const chosen = { ...start, named: ['interval' as const, 'size' as const] };
    for (const other of [{ symbol: 'ETH-PERP' }, { intervalMs: 3_600_000 }, { stopPercent: '1.5' }])
      await expect(caller.start({ ...chosen, ...other })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await w.venue.subAccounts(w.main)).value).toEqual([]);
    expect((await begin(w, caller, chosen)).run.state).toBe('running');
  });

  // Catches: a run that waits for ever because the exchange said no to its permission.
  it('ends a run whose permission the exchange refused, and the next start goes', async () => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    let { sign } = await caller.start(start);
    while (sign && sign.step !== 'let_it_trade') ({ sign } = await caller.start({ ...start, signed: await signed(w, sign) }));
    if (!sign) throw new Error('no permission was asked for');
    const last = { ...start, signed: await signed(w, sign) };
    const submit = w.venue.submit.bind(w.venue);
    w.venue.submit = async (action, signature) =>
      action.intent.kind === 'approve_agent'
        ? {
            definite: true,
            accepted: false,
            refusal: { venueId: 'practice', code: 'agent_removal_pending', detail: 'another one is being taken away' },
            asOf: w.now(),
          }
        : submit(action, signature);
    await expect(caller.start(last)).rejects.toMatchObject({ code: 'CONFLICT' });
    w.venue.submit = submit;
    const over = await caller.start(start);
    expect(over).toMatchObject({ run: { state: 'over', trades: false }, sign: null });
    expect(over.run?.log[0]?.words).toContain('another one is being taken away');
    w.wait(1000);
    const { steps, run } = await begin(w, caller, asked(w));
    expect(steps).toEqual(['let_it_trade']);
    expect(run).toMatchObject({ state: 'running', account: over.run?.account });
  });

  // Catches: money that went into the account of a start they took back, and that no page names or offers to bring home.
  it.each([{ usedBefore: false }, { usedBefore: true }])(
    'names the money of a start that was taken back, and brings it home (its account was used before: $usedBefore)',
    async ({ usedBefore }) => {
      const w = world();
      const caller = callerOf(w);
      const bringHome = async (runId: string) => {
        const { sign } = await caller.bringBack({ runId });
        if (sign) await caller.bringBack({ runId, signed: await signed(w, sign) });
      };
      if (usedBefore) {
        const { run } = await begin(w, caller, asked(w));
        await caller.stop({ runId: run.runId, positions: 'close' });
        await w.first.runs.tick();
        await bringHome(run.runId);
        w.wait(1000);
      }
      const start = asked(w);
      let { sign } = await caller.start(start);
      while (sign && sign.step !== 'let_it_trade') ({ sign } = await caller.start({ ...start, signed: await signed(w, sign) }));
      await caller.stop({ runId: start.runId, positions: 'close' });
      expect(await caller.get({ runId: start.runId })).toMatchObject({
        state: 'over',
        startedAt: null,
        open: [],
        made: { total: '0', worth: '1000' },
      });
      await bringHome(start.runId);
      expect(await caller.get({ runId: start.runId })).toMatchObject({ made: { worth: '0' } });
      expect(formatAmount((await w.look(null)).equity)).toBe('10000');
    },
  );

  const signs = async (w: SignalWorld, start: Asked, sign: Sign | null) => ({
    ...start,
    signed: await signed(w, sign ?? fail('nothing to sign')),
  });
  const SILENCE = { definite: false, reason: 'timeout' } as const;

  // Catches: a wallet that is asked for a second signature because nobody heard what became of the first one, and then for ever.
  it.each([{ arrives: false }, { arrives: true }])(
    'asks for nothing twice while an answer is missing, and goes on by itself with the next call (it arrived: $arrives)',
    async ({ arrives }) => {
      const w = world();
      const caller = callerOf(w);
      const start = asked(w);
      let { sign } = await caller.start(start);
      for (const next of ['app_fee', 'move_money', 'let_it_trade', null]) {
        let copies = 0;
        w.wire.submit = async (_prepared, forward) => {
          copies += 1;
          if (arrives) await forward();
          return SILENCE;
        };
        const said = await caller.start(await signs(w, start, sign)).catch((error: unknown) => error);
        // Where it arrived, the exchange's own lists already say so.
        const goneOn = next === null ? { run: { state: 'running' }, sign: null } : { sign: { step: next } };
        expect(said).toMatchObject(arrives ? goneOn : { code: 'SERVICE_UNAVAILABLE' });
        // The same press never sends its signature a second time.
        if (next === 'let_it_trade' || next === null) expect(copies).toBe(1);
        w.wire.submit = null;
        const after = await caller.start(start);
        ({ sign } = after);
        expect(sign?.step ?? null).toBe(next);
        if (next === null) expect(after.run?.state).toBe('running');
      }
      expect((await w.venue.subAccounts(w.main)).value).toHaveLength(1);
      expect((await begin(w, caller, start)).run.state).toBe('running');
    },
  );

  // Catches: a start that asks for ever for a signature that the exchange has refused already.
  it.each([{ step: 'open_account' }, { step: 'app_fee' }])(
    'says that a start is over once the exchange refused its $step',
    async ({ step }) => {
      const w = world();
      const caller = callerOf(w);
      const start = asked(w);
      let { sign } = await caller.start(start);
      if (step === 'app_fee') ({ sign } = await caller.start(await signs(w, start, sign)));
      expect(sign?.step).toBe(step);
      const refusal = { venueId: 'practice', code: 'venue_rejected', detail: 'TEST: no' } as const;
      w.wire.submit = async () => ({ definite: true, accepted: false, refusal, asOf: w.now() });
      await expect(caller.start(await signs(w, start, sign))).rejects.toMatchObject({ code: 'CONFLICT' });
      w.wire.submit = null;
      await expect(caller.start(await signs(w, start, sign))).rejects.toMatchObject({ code: 'CONFLICT' });
      if (step === 'open_account') await expect(caller.start(start)).rejects.toMatchObject({ code: 'CONFLICT' });
      else expect(await caller.start(start)).toMatchObject({ run: { state: 'over', trades: false }, sign: null });
      expect((await begin(w, caller, asked(w))).run.state).toBe('running');
    },
  );

  /** What a call was refused with, by the name that the app reads. */
  const refusedWith = async (call: Promise<unknown>): Promise<unknown> => {
    const error: unknown = await call.then(
      () => fail('it was not refused'),
      (refused: unknown) => refused,
    );
    return error instanceof TRPCError && error.cause instanceof LiveRunError ? error.cause.code : error;
  };
  const OVER = 'quant.run_not_signing';
  const REFUSED = { venueId: 'practice', code: 'venue_rejected', detail: 'TEST: no' } as const;
  const upTo = async (w: SignalWorld, start: Asked, step: Sign['step']) => {
    const caller = callerOf(w);
    let { sign } = await caller.start(start);
    while (sign && sign.step !== step) ({ sign } = await caller.start(await signs(w, start, sign)));
    return signs(w, start, sign);
  };
  const moves = (w: SignalWorld) => w.sent.filter(({ intent }) => intent.kind === 'sub_account_transfer').length;

  // Catches: money that moves a second time, because a refusal that lifts sounded like the end of the start and the next one got a new number.
  it.each([
    { by: 'their own freeze', step: 'move_money' },
    { by: 'their own freeze', step: 'let_it_trade' },
    { by: 'a halt', step: 'move_money' },
    { by: 'a halt', step: 'let_it_trade' },
  ] as const)('keeps a start through $by at $step, and the same signature then moves the money once', async ({ by, step }) => {
    const w = world();
    const start = asked(w);
    const last = await upTo(w, start, step);
    const isFreeze = by === 'their own freeze';
    if (isFreeze) w.freeze.frozenUsers.add(w.userId);
    const refusing = isFreeze ? callerOf(w) : callerOf(w, { on: w.process({ halted: true }) });
    const code = isFreeze ? 'quant.account_frozen' : 'quant.strategy_halted';
    expect(await refusedWith(refusing.start(start))).toBe(code);
    if (isFreeze) expect(await refusedWith(refusing.start(last))).toBe(code);
    w.freeze.frozenUsers.clear();
    const caller = callerOf(w);
    for (let press = 0; press < 3; press += 1) await caller.start(last);
    expect((await begin(w, caller, start)).run).toMatchObject({ runId: start.runId, state: 'running' });
    expect(moves(w)).toBe(1);
    expect(formatAmount((await w.look(null)).equity)).toBe('9000');
    expect((await w.venue.subAccounts(w.main)).value).toHaveLength(1);
  });

  // Catches: an account that opens, or a fee that is agreed to, for somebody who froze theirs.
  it.each([{ step: 'open_account' }, { step: 'app_fee' }] as const)(
    'sends nothing at $step while they froze their account, and goes on after',
    async ({ step }) => {
      const w = world();
      const caller = callerOf(w);
      const start = asked(w);
      const last = await upTo(w, start, step);
      const so = w.sent.length;
      w.freeze.frozenUsers.add(w.userId);
      for (const call of [start, last]) expect(await refusedWith(caller.start(call))).toBe('quant.account_frozen');
      w.freeze.down = true;
      expect(await refusedWith(caller.start(last))).toBe('quant.freeze_unavailable');
      expect(w.sent).toHaveLength(so);
      w.freeze.down = false;
      w.freeze.frozenUsers.clear();
      expect((await begin(w, caller, start)).run).toMatchObject({ runId: start.runId, state: 'running' });
    },
  );

  // Catches: a refusal that ends a start and sounds like one that lifts, so that somebody presses the same dead start again.
  it.each([{ step: 'open_account' }, { step: 'app_fee' }, { step: 'move_money' }, { step: 'let_it_trade' }] as const)(
    'says at once that a start is over when the exchange refuses its $step, and the next one takes over what it left',
    async ({ step }) => {
      const w = world();
      const caller = callerOf(w);
      const start = asked(w);
      const last = await upTo(w, start, step);
      w.wire.submit = async () => ({ definite: true, accepted: false, refusal: REFUSED, asOf: w.now() });
      expect(await refusedWith(caller.start(last))).toBe(OVER);
      w.wire.submit = null;
      const again = await caller.start(last).catch(() => null);
      expect(again?.run?.state ?? 'over').toBe('over');
      w.wait(1000);
      expect((await begin(w, caller, asked(w))).run.state).toBe('running');
      expect((await w.venue.subAccounts(w.main)).value).toHaveLength(1);
      expect(formatAmount((await w.look(null)).equity)).toBe('9000');
    },
  );

  // Catches: a strategy that gets more than its person said, or money that goes to an account it doesn't trade on. A start died after its move was made
  // ready and before it stood, and meanwhile another one had that account.
  it.each([
    { other: 'left its money there', money: '1000', total: '1000' },
    { other: 'left a part of it there', money: '400', total: '1000' },
    { other: 'still trades there, and another account is free', money: '1000', total: '1000' },
  ])('moves no money that was worked out before another strategy came: that one $other', async ({ other, money, total }) => {
    const w = world();
    const caller = callerOf(w);
    const isThere = other.startsWith('still');
    const free = isThere ? (await begin(w, caller, asked(w, { money: '100', orderValue: '100' }))).run : null;
    if (free) w.wait(1000);
    const first = asked(w, { money: total });
    const died = vi.spyOn(w.first.live, 'insertOnce').mockRejectedValueOnce(new Error('TEST: it died'));
    const opening = await caller.start(first);
    await expect(caller.start({ ...first, signed: await signed(w, opening.sign!) })).rejects.toThrow();
    died.mockRestore();
    w.wait(61_000);
    const { run } = await begin(w, caller, asked(w, { money, orderValue: money }));
    expect(run.account).not.toBe(free?.account);
    const over = isThere ? free! : run;
    await caller.stop({ runId: over.runId, positions: 'close' });
    await w.first.runs.tick();
    // Empty, it lacks just what the move from before would bring to the other account.
    const home = isThere ? await caller.bringBack({ runId: over.runId }) : null;
    if (home?.sign) await caller.bringBack({ runId: over.runId, signed: await signed(w, home.sign) });
    w.wait(1000);
    const [before, main] = [moves(w), (await w.look(null)).equity];
    expect(await refusedWith(caller.start(first))).toBe(OVER);
    expect(moves(w)).toBe(before);
    expect((await w.look(null)).equity).toBe(main);
    const next = await begin(w, caller, asked(w, { money: total }));
    expect(next.run.account).toBe(over.account);
    expect(formatAmount((await w.look(next.run.account)).equity)).toBe(total);
  });

  // Catches: "the key … was already used for a different action", said on every further try to somebody whose start died after its permission was made
  // ready, and whose account another strategy got meanwhile. An account that already held the whole sum needs no move, so nothing else noticed it.
  it.each([{ is: 'no other account is free' }, { is: 'another account is free' }])(
    'says that a start is over when its permission was made ready for an account that went to another one: $is',
    async ({ is }) => {
      const w = world();
      const caller = callerOf(w);
      const both = [await begin(w, caller, asked(w)), ...(is.startsWith('another') ? [await begin(w, caller, asked(w))] : [])];
      for (const { run } of both) await caller.stop({ runId: run.runId, positions: 'close' });
      await w.first.runs.tick();
      w.wait(1000);
      const first = asked(w);
      const died = vi.spyOn(w.first.live, 'insertOnce').mockRejectedValueOnce(new Error('TEST: it died'));
      await expect(caller.start(first)).rejects.toThrow('it died');
      died.mockRestore();
      w.wait(61_000);
      const { run } = await begin(w, caller, asked(w));
      expect(both.map((one) => one.run.account)).toContain(run.account);
      const before = moves(w);
      for (let press = 0; press < 2; press += 1) expect(await refusedWith(caller.start(first))).toBe(OVER);
      expect(moves(w)).toBe(before);
      // Nothing is held for it, and the new one that they start instead trades.
      expect((await begin(w, caller, asked(w))).run).toMatchObject({ state: 'running' });
    },
  );

  // Catches: the same where the money came after the start stood, and before its person signed for the rest.
  it('moves nothing once what lies there and what is moved are more than they said', async () => {
    const w = world();
    const start = asked(w);
    const last = await upTo(w, start, 'move_money');
    const summary = w.venue.accountSummary!.bind(w.venue);
    const more = vi.spyOn(w.venue, 'accountSummary').mockImplementation(async (account) => {
      const read = await summary(account);
      return account.subAccount === null ? read : { ...read, value: { ...read.value, equity: a('0.01') } };
    });
    expect(await refusedWith(callerOf(w).start(last))).toBe(OVER);
    more.mockRestore();
    expect(moves(w)).toBe(0);
    expect(await callerOf(w).get({ runId: start.runId })).toMatchObject({ state: 'over', trades: false });
  });

  /** Money that its person moves by hand between their main account and this one. */
  const movedTo = (account: string, amount: string): VenueIntent => ({
    kind: 'sub_account_transfer',
    subAccount: account,
    direction: amount.startsWith('-') ? 'out_of_sub_account' : 'into_sub_account',
    asset: subAccountTransferAssetOf({}, 'USDC'),
    amount: a(amount.replace('-', '')),
    moveKey: `own:move:${randomUUID()}`,
  });
  const byHandTo = async (w: SignalWorld, account: string, amount: string) => w.press(movedTo(account, amount));
  const accountOf = async (w: SignalWorld, start: Asked) =>
    (await w.first.live.find(w.userId, start.runId))?.subAccount ?? fail('no account');
  /** All of it comes home, by the same button as ever, and the next start gets just what was said. */
  const comesHome = async (w: SignalWorld, start: Asked) => {
    const caller = callerOf(w);
    const { sign } = await caller.bringBack({ runId: start.runId });
    if (sign) await caller.bringBack({ runId: start.runId, signed: await signed(w, sign) });
    expect(formatAmount((await w.look(null)).equity)).toBe('10000');
    w.wait(1000);
    const { run } = await begin(w, caller, asked(w));
    expect(formatAmount((await w.look(run.account)).equity)).toBe('1000');
  };

  // Catches: a strategy that gets a cent more or less than its person said, and a start that nobody can finish and whose money nobody gets back.
  it.each([
    { step: 'move_money', by: '1' },
    { step: 'move_money', by: '0.01' },
    { step: 'move_money', by: '-1' },
    { step: 'move_money', by: '-0.01' },
    { step: 'let_it_trade', by: '500' },
    { step: 'let_it_trade', by: '0.01' },
    { step: 'let_it_trade', by: '-0.01' },
    { step: 'let_it_trade', by: '-1000' },
  ] as const)('is over at $step once $by moved there by hand, shown or signed, and all of it comes home', async ({ step, by }) => {
    for (const isSigned of [false, true]) {
      const w = world();
      const caller = callerOf(w);
      // 400 lie there from a run before, so 600 are to move.
      const before = await begin(w, caller, asked(w, { money: '400', orderValue: '400' }));
      await caller.stop({ runId: before.run.runId, positions: 'close' });
      await w.first.runs.tick();
      w.wait(1000);
      const start = asked(w);
      const last = await upTo(w, start, step);
      const account = await accountOf(w, start);
      expect(account).toBe(before.run.account);
      await byHandTo(w, account, by);
      const [so, there] = [moves(w), (await w.look(account)).equity];
      expect(await refusedWith(caller.start(isSigned ? last : start))).toBe(OVER);
      expect(moves(w)).toBe(so);
      expect((await w.look(account)).equity).toBe(there);
      expect(await caller.get({ runId: start.runId })).toMatchObject({ state: 'over', trades: false });
      expect((await w.venue.agents({ ...w.main, subAccount: account })).value).toHaveLength(1);
      await comesHome(w, start);
    }
  });

  // What the exchange can't move at all, less than a millionth of a dollar, nobody could make exact. So it is no difference, and a whole one is.
  it.each([
    { step: 'move_money', dust: '0.0000009', goes: true },
    { step: 'move_money', dust: '-0.0000009', goes: true },
    { step: 'move_money', dust: '0.000001', goes: false },
    { step: 'move_money', dust: '-0.000001', goes: false },
    { step: 'let_it_trade', dust: '0.0000009', goes: true },
    { step: 'let_it_trade', dust: '-0.0000009', goes: true },
    { step: 'let_it_trade', dust: '0.000001', goes: false },
    { step: 'let_it_trade', dust: '-0.000001', goes: false },
  ] as const)('$dust beside the money they said at $step: it goes on $goes', async ({ step, dust, goes }) => {
    const w = world();
    const start = asked(w);
    const last = await upTo(w, start, step);
    reads(w, (read) => ({ ...read, value: { ...read.value, equity: add(read.value.equity, a(dust)) } }));
    if (goes) expect((await callerOf(w).start(last)).run?.runId ?? start.runId).toBe(start.runId);
    else expect(await refusedWith(callerOf(w).start(last))).toBe(OVER);
    expect(moves(w)).toBe(step === 'let_it_trade' || goes ? 1 : 0);
  });

  type Summary = Awaited<ReturnType<NonNullable<SignalWorld['venue']['accountSummary']>>>;
  /** What the exchange says of an account beside the main one, on its way to the service. */
  const reads = (w: SignalWorld, as: (read: Summary) => Summary) => {
    const summary = w.venue.accountSummary!.bind(w.venue);
    return vi
      .spyOn(w.venue, 'accountSummary')
      .mockImplementation(async (account) => (account.subAccount === null ? summary(account) : as(await summary(account))));
  };
  const UNREAD = 'quant.live_plan_unavailable';

  // Catches: an idea that is worth 17 cents less than it was given and made, because the price moved between two looks: the month took those cents for
  // money that had always been there, and began with $28,624.85 on the phone and $28,625.02 on the laptop (the beta, 2 Jan 2027).
  it('says what its account is worth and what it made by one look, while the price moves between any two', async () => {
    const w = world();
    const caller = callerOf(w);
    const { run } = await begin(w, caller, asked(w));
    let looks = 0;
    reads(w, (read) => ({ ...read, value: { ...read.value, equity: add(read.value.equity, a(String((looks += 1)))) } }));
    for (let i = 0; i < 2; i += 1) {
      const { made } = await caller.get({ runId: run.runId });
      expect(made?.total).not.toBe('0');
      expect(formatAmount(add(a('1000'), a(made?.total ?? '0')))).toBe(made?.worth);
    }
    expect(looks).toBeGreaterThan(2);
  });

  // Catches: an answer from before the last move that lets money go where money lies by now, or lets a strategy trade with it.
  it.each([
    { step: 'move_money', of: 'before the money came' },
    { step: 'let_it_trade', of: 'before the money came' },
    { step: 'move_money', of: 'a minute ago' },
    { step: 'let_it_trade', of: 'a minute ago' },
  ] as const)('signs nothing at $step on what the exchange said $of, ends nothing by it, and asks again', async ({ step, of }) => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    const last = await upTo(w, start, step);
    const account = await accountOf(w, start);
    const old = await w.venue.accountSummary!({ ...w.main, subAccount: account });
    w.wait(of === 'a minute ago' ? 60_000 : 2_000);
    if (of === 'before the money came') await byHandTo(w, account, '500');
    const stale = reads(w, () => old);
    const so = moves(w);
    for (const call of [start, last]) expect(await refusedWith(caller.start(call))).toBe(UNREAD);
    expect(moves(w)).toBe(so);
    expect((await w.first.live.find(w.userId, start.runId))?.state).toBe('signing');
    stale.mockRestore();
    if (of === 'before the money came') {
      expect(await refusedWith(caller.start(last))).toBe(OVER);
      return comesHome(w, start);
    }
    expect((await begin(w, caller, start)).run.state).toBe('running');
    expect(formatAmount((await w.look(account)).equity)).toBe('1000');
  });

  // Catches: figures from before a move that arrived late, believed because its signature is older than they are.
  it('signs nothing on figures from before a move that was signed earlier and arrived after them', async () => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    const last = await upTo(w, start, 'let_it_trade');
    const account = await accountOf(w, start);
    let arrive = async (): Promise<unknown> => fail('nothing was sent');
    w.wire.submit = async (_prepared, forward) => {
      arrive = forward;
      return SILENCE;
    };
    await expect(byHandTo(w, account, '500')).rejects.toThrow('did not take');
    w.wire.submit = null;
    w.wait(19_000);
    const old = await w.venue.accountSummary!({ ...w.main, subAccount: account });
    w.wait(1_000);
    await arrive();
    w.wait(1_000);
    const stale = reads(w, () => old);
    expect(await refusedWith(caller.start(last))).toBe(UNREAD);
    stale.mockRestore();
    expect(await refusedWith(caller.start(last))).toBe(OVER);
    await comesHome(w, start);
  });

  // Catches: a start that is ended half a second after the exchange took its money, because that was signed for more than a minute before.
  it('waits for the figures from when the exchange took the move, not from when it was signed', async () => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    const move = await upTo(w, start, 'move_money');
    w.wire.submit = async () => SILENCE;
    expect(await refusedWith(caller.start(move))).toBe(UNREAD);
    w.wire.submit = null;
    w.wait(61_000);
    const late = reads(w, (read) => ({ ...read, value: { ...read.value, equity: a('0') } }));
    expect(await refusedWith(caller.start(move))).toBe(UNREAD);
    late.mockRestore();
    expect(moves(w)).toBe(1);
    expect((await begin(w, caller, start)).run.state).toBe('running');
  });

  /** The exchange with a clock of its own: what it says about when is this much ahead of ours, for its figures and for its moves. */
  const clockAhead = (w: SignalWorld, by: number) => {
    const theirs = (at: Date) => new Date(at.getTime() + by);
    if (!hasSubAccountReads(w.venue)) return fail('no accounts beside the main one');
    const venue = w.venue;
    const transfer = venue.transfer.bind(venue);
    vi.spyOn(venue, 'transfer').mockImplementation(async (...it) => {
      const read = await transfer(...it);
      return { ...read, value: read.value && { ...read.value, settledAt: theirs(read.value.settledAt) } };
    });
    return reads(w, (read) => ({ ...read, reportedAt: theirs(read.reportedAt ?? read.asOf) }));
  };
  const CLOCKS = [5_000, 45_000, -2_000, -16_000, -45_000];

  // Catches: a start that waits for ever, or asks twice, because the exchange's clock is some seconds behind ours.
  it.each(CLOCKS)('starts in one go with an exchange whose clock is %d ms from ours', async (by) => {
    const w = world();
    clockAhead(w, by);
    const { run } = await begin(w, callerOf(w), asked(w));
    expect(run.state).toBe('running');
    expect(formatAmount((await w.look(run.account)).equity)).toBe('1000');
  });

  // Catches: figures from before a move that pass for newer ones, because the exchange's clock is ahead of ours.
  it.each(CLOCKS)('believes no figures from before a move with an exchange whose clock is %d ms from ours', async (by) => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    clockAhead(w, by);
    const last = await upTo(w, start, 'let_it_trade');
    const account = await accountOf(w, start);
    const old = await w.venue.accountSummary!({ ...w.main, subAccount: account });
    w.wait(1_000);
    await byHandTo(w, account, '500');
    w.wait(1_000);
    const summary = w.venue.accountSummary!.bind(w.venue);
    const stale = vi.spyOn(w.venue, 'accountSummary').mockImplementation(async (one) => (one.subAccount === null ? summary(one) : old));
    expect(await refusedWith(caller.start(last))).toBe(UNREAD);
    stale.mockRestore();
    expect((await w.first.live.find(w.userId, start.runId))?.state).toBe('signing');
  });

  // Catches: figures without a time that pass for new ones, and a start that waits for ever because the exchange doesn't say when it made a move.
  it.each([
    { missing: 'the time of its figures', of: 'figures' },
    { missing: 'when it made the move', of: 'moves' },
  ])('waits until a move is a minute old where the exchange does not say $missing', async ({ of }) => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    const last = await upTo(w, start, 'let_it_trade');
    const account = await accountOf(w, start);
    const none = <T extends object>(read: T) => ({ ...read, reportedAt: null });
    if (of === 'figures') reads(w, none);
    else if (hasSubAccountReads(w.venue))
      vi.spyOn(w.venue, 'transfer').mockImplementation(async () => ({ ...(await w.venue.positions(w.main)), value: null }));
    expect(await refusedWith(caller.start(last))).toBe(UNREAD);
    w.wait(59_000);
    expect(await refusedWith(caller.start(last))).toBe(UNREAD);
    expect((await w.first.live.find(w.userId, start.runId))?.state).toBe('signing');
    w.wait(1_000);
    expect((await caller.start(last)).run).toMatchObject({ state: 'running' });
    expect(formatAmount((await w.look(account)).equity)).toBe('1000');
  });

  // Catches: money of their own hand that lands between the question what lies there and the signature that follows from it.
  it.each([
    { step: 'move_money', isAnswered: true },
    { step: 'move_money', isAnswered: false },
    { step: 'let_it_trade', isAnswered: true },
    { step: 'let_it_trade', isAnswered: false },
  ] as const)('signs nothing at $step once money moved there after the question (answered: $isAnswered)', async ({ step, isAnswered }) => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    const last = await upTo(w, start, step);
    const account = await accountOf(w, start);
    const { runs } = w.first;
    const submit = runs.submit.bind(runs);
    runs.submit = async (...it) => {
      runs.submit = submit;
      if (!isAnswered)
        w.wire.submit = async (prepared, forward) => {
          const said = await forward();
          return prepared.intent.kind === 'sub_account_transfer' ? SILENCE : said;
        };
      await byHandTo(w, account, '500').catch(() => undefined);
      w.wire.submit = null;
      return submit(...it);
    };
    const so = moves(w);
    expect(await refusedWith(caller.start(last))).toBe(UNREAD);
    expect(moves(w)).toBe(so + 1);
    expect((await w.first.live.find(w.userId, start.runId))?.state).toBe('signing');
    // What lies there is asked once more with the next press, and it isn't what they said.
    expect(await refusedWith(caller.start(last))).toBe(OVER);
    expect((await w.venue.agents({ ...w.main, subAccount: account })).value).toEqual([]);
    await comesHome(w, start);
  });

  // Catches: a start that nobody can finish because money went there and back again.
  it('goes on with the money they said after some went there and back between the question and the signature', async () => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    const last = await upTo(w, start, 'let_it_trade');
    const account = await accountOf(w, start);
    await byHandTo(w, account, '5');
    await byHandTo(w, account, '-5');
    expect((await caller.start(last)).run).toMatchObject({ state: 'running' });
    expect(formatAmount((await w.look(account)).equity)).toBe('1000');
  });

  // Catches: a start that is ended because the exchange's figures come a moment after its move, or one that waits for ever for what isn't coming.
  it('waits a minute for a move that the exchange took and does not show yet, and then lets the money go', async () => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    const last = await upTo(w, start, 'let_it_trade');
    const late = reads(w, (read) => ({ ...read, value: { ...read.value, equity: a('0') } }));
    expect(await refusedWith(caller.start(last))).toBe(UNREAD);
    w.wait(59_000);
    expect(await refusedWith(caller.start(start))).toBe(UNREAD);
    w.wait(2_000);
    expect(await refusedWith(caller.start(last))).toBe(OVER);
    late.mockRestore();
    expect(moves(w)).toBe(1);
    await comesHome(w, start);
  });

  // Catches: money of their own hand that is still on its way there, and a strategy that begins with one sum and has another a second later. Also a start that
  // waits for ever, because nobody asks what became of that move.
  it.each([{ arrived: true }, { arrived: false }])(
    'waits while a move by hand to its account has no answer (it arrived: $arrived)',
    async ({ arrived }) => {
      const w = world();
      const caller = callerOf(w);
      const start = asked(w);
      const last = await upTo(w, start, 'let_it_trade');
      const account = await accountOf(w, start);
      w.wire.submit = async (_prepared, forward) => {
        if (arrived) await forward();
        return SILENCE;
      };
      await expect(byHandTo(w, account, '5')).rejects.toThrow('did not take');
      w.wire.submit = null;
      if (!arrived) {
        expect(await refusedWith(caller.start(last))).toBe(UNREAD);
        expect((await w.first.live.find(w.userId, start.runId))?.state).toBe('signing');
        // Neither that move nor the last signature of the start can arrive any more some days later.
        w.wait(3 * 24 * 60 * 60_000);
        w.price(60_000);
      }
      expect(await refusedWith(caller.start(last))).toBe(OVER);
      expect((await w.venue.agents({ ...w.main, subAccount: account })).value).toEqual([]);
      await comesHome(w, start);
    },
  );

  // Catches: "over" said of a start whose account went to another one, only with the press after.
  it('says that a start is over when another strategy got its account first', async () => {
    const w = world();
    const start = asked(w);
    await upTo(w, start, 'app_fee');
    const store = w.first.store;
    await begin(w, callerOf(w), asked(w));
    const fresh = asked(w);
    const kept = store.begin.bind(store);
    store.begin = async () => 'in_use';
    const said = await refusedWith(upTo(w, fresh, 'app_fee'));
    store.begin = kept;
    expect(said).toBe(OVER);
    expect((await callerOf(w).start(start)).sign?.step).toBe('app_fee');
  });

  // Catches: "over, start it again" said of a run that trades, because another press of the same start was quicker.
  it('never says that a start is over while it trades', async () => {
    const w = world();
    const start = asked(w);
    const last = await upTo(w, start, 'let_it_trade');
    const { runs } = w.first;
    const submit = runs.submit.bind(runs);
    runs.submit = async (...it) => {
      runs.submit = submit;
      await submit(...it);
      return submit(...it);
    };
    expect(await refusedWith(callerOf(w).start(last))).toBe('quant.live_plan_unavailable');
    expect((await callerOf(w).start(last)).run).toMatchObject({ state: 'running', trades: true });
    expect(moves(w)).toBe(1);
  });

  // Catches: a start that came to nothing and takes the positions and the trades of the strategy that really runs there out of sight.
  it('goes on telling what a run holds and did while a later start on its account came to nothing', async () => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    const { run } = await begin(w, caller, start);
    const now = w.now();
    w.wait(1_000);
    const second = randomUUID();
    await db.sql`
      INSERT INTO trade.quant_live_runs
      SELECT (jsonb_populate_record(r, jsonb_build_object('run_id', ${second}::text, 'state', 'abandoned', 'started_at', NULL,
        'agent_address', ${`0x${second.replaceAll('-', '')}00000000`}::text, 'created_at', ${w.now().toISOString()}::text))).*
      FROM trade.quant_live_runs r WHERE run_id = ${start.runId}`;
    expect(w.now() > now).toBe(true);
    await w.signal({ userId: w.userId, runId: start.runId }, 'long');
    await w.first.runs.tick();
    expect((await w.look(run.account)).positions).toHaveLength(1);
    expect(await caller.get({ runId: start.runId })).toMatchObject({ open: [{ side: 'long' }], made: { worth: expect.any(String) } });
    expect((await caller.result({ runId: start.runId })).trades).toHaveLength(1);
  });

  // Catches: a start that never began and shows the trade of another strategy as its own, with nobody able to close it there.
  it('names what is open once, with the strategy that opened it, also beside a start that never began', async () => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    await begin(w, caller, start);
    await w.signal({ userId: w.userId, runId: start.runId }, 'long');
    await w.first.runs.tick();
    await caller.stop({ runId: start.runId, positions: 'keep' });
    w.wait(1_000);
    const second = randomUUID();
    const its = (row: object) => db.sql`${JSON.stringify({ run_id: second, ...row })}::text::jsonb`;
    const created_at = w.now().toISOString();
    const agent_address = `0x${second.replaceAll('-', '')}00000000`;
    await db.sql`
      INSERT INTO trade.quant_live_runs
      SELECT (jsonb_populate_record(r, ${its({ state: 'abandoned', started_at: null, agent_address, created_at })})).*
      FROM trade.quant_live_runs r WHERE run_id = ${start.runId}`;
    await db.sql`
      INSERT INTO trade.quant_signal_runs
      SELECT (jsonb_populate_record(r, ${its({ holds_account: null, created_at })})).* FROM trade.quant_signal_runs r WHERE run_id = ${start.runId}`;
    await db.sql`
      INSERT INTO trade.quant_run_limits
      SELECT (jsonb_populate_record(r, ${its({})})).* FROM trade.quant_run_limits r WHERE run_id = ${start.runId}`;
    expect((await caller.list({})).runs.map(({ runId, open }) => [runId, open?.length])).toEqual([
      [second, 0],
      [start.runId, 1],
    ]);
  });

  // Catches: two strategies on one account, or a run that gets more money than its person said because an old account had it.
  it('takes an account of theirs again only when no strategy uses it and it holds no more than they said', async () => {
    const w = world();
    const caller = callerOf(w);
    const { run: first } = await begin(w, caller, asked(w));
    w.wait(1000);
    const { run: beside } = await begin(w, caller, asked(w));
    expect(beside.account).not.toBe(first.account);
    await caller.stopEverything({ positions: 'close' });
    w.wait(1000);
    const { run: small, steps } = await begin(w, caller, asked(w, { money: '500' }));
    expect(steps).toContain('open_account');
    expect(small.made?.worth).toBe('500');
  });

  // Catches: a press on a run that is long over which closes what the next one holds on the same account, and an account that is full of the
  // permissions of runs that are over, so that no other starts on it.
  it('leaves the next run on the same account alone, and has room there for as many as somebody starts', async () => {
    const w = world();
    const caller = callerOf(w);
    const ran: string[] = [];
    for (let n = 0; n < 5; n += 1) {
      const { run, steps } = await begin(w, caller, asked(w));
      expect(steps).toEqual(n === 0 ? ['open_account', 'app_fee', 'move_money', 'let_it_trade'] : ['let_it_trade']);
      ran.push(run.runId);
      if (n === 4) break;
      await caller.stop({ runId: run.runId, positions: 'keep' });
      w.wait(1000);
    }
    const newest = ran.at(-1) ?? '';
    w.wait(60_000 - (w.now().getTime() % 60_000));
    await w.signal({ userId: w.userId, runId: newest }, 'long');
    await w.first.runs.tick();
    const held = (await caller.get({ runId: newest })).open;
    expect(held).toHaveLength(1);
    for (const runId of ran.slice(0, -1)) {
      expect(await caller.stop({ runId, positions: 'close' })).toMatchObject({ state: 'over', isClosing: false, open: [] });
      await w.first.runs.liquidate(w.person, runId, { seq: 1 });
      expect(await caller.get({ runId })).toMatchObject({ isClosing: false });
      expect(await w.first.runs.all(w.person, null, runId)).toEqual([]);
    }
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    expect(await caller.get({ runId: newest })).toMatchObject({ state: 'running', open: held });
  });

  // Catches: a result that leaves out what the exchange covered, or kept, when it closed a trade by force: its page said $20.68 lost, and $14.96 were gone.
  it.each([
    { to: 'long', px: 55_900, exchange: 'covered' },
    { to: 'long', px: 57_300, exchange: 'kept' },
    { to: 'short', px: 64_100, exchange: 'covered' },
    { to: 'short', px: 62_700, exchange: 'kept' },
  ] as const)('says to the last digit what a $to closed by force at $px cost, where the exchange $exchange something', async (one) => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w, { stopPercent: '1', limits: { ...asked(w).limits, dailyLoss: '900', totalLoss: '900' } });
    const { run } = await begin(w, caller, start);
    // Its person sets by hand that only a twentieth of it stands behind the trade, and then takes its stop away.
    await w.atTheExchange({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 200_000, marginMode: 'isolated' }, run.account);
    await w.signal({ userId: w.userId, runId: run.runId }, one.to);
    await w.first.runs.tick();
    const [opened] = await w.first.store.ordersOf({ userId: w.userId, runId: run.runId });
    await w.atTheExchange({ kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey: `${opened!.actionKey}:stop_loss` }, run.account);
    w.wait(1_000);
    w.price(one.px);
    expect((await w.look(run.account)).positions).toEqual([]);
    const lost = sub((await w.look(run.account)).equity, a('1000'));
    const result = await caller.result({ runId: run.runId });
    expect(result).toMatchObject({
      money: '1000',
      net: formatAmount(lost),
      unexplained: '0',
      won: 0,
      lost: 1,
      trades: [{ net: result.net }],
    });
    const settled = a(result.settled!);
    expect(one.exchange === 'covered' ? settled > 0n : settled < 0n).toBe(true);
    const [trade] = result.trades;
    expect(trade!.settled).toBe(result.settled);
    // By the prices alone it is another amount, and the line of its own is just the difference.
    const by = mul(sub(a(trade!.closePrice!), a(trade!.openPrice)), a(trade!.size));
    expect(formatAmount(add(sub(one.to === 'long' ? by : sub(0n, by), a(trade!.fees)), settled))).toBe(result.net);
    expect((await caller.get({ runId: run.runId })).made).toMatchObject({ today: result.net, total: result.net });
  });

  // Catches: a sum of the trades shown as the result while the account says something else, and a difference that nobody is told of.
  it('says what its account made, and what of it the trades don’t explain', async () => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    const { run } = await begin(w, caller, start);
    await trades(w, start.runId, 'long', 60_400);
    await trades(w, start.runId, 'short', 60_300);
    const whole = await caller.result({ runId: run.runId });
    expect(whole).toMatchObject({ unexplained: '0', settled: '0', trades: { length: 2 } });
    const fills = w.venue.fills.bind(w.venue);
    const some = vi.spyOn(w.venue, 'fills').mockImplementation(async (account, from) => {
      const read = await fills(account, from);
      return { ...read, value: read.value.slice(0, 2) };
    });
    const part = await caller.result({ runId: run.runId });
    some.mockRestore();
    expect(part).toMatchObject({ net: whole.net, unexplained: whole.trades[1]!.net, trades: { length: 1 } });
  });

  // Catches: a result put together from two moments, because the price moved while it was read.
  it('reads again when the account changed in between', async () => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    const { run } = await begin(w, caller, start);
    await w.signal({ userId: w.userId, runId: run.runId }, 'long');
    await w.first.runs.tick();
    const positions = w.venue.positions.bind(w.venue);
    let px = 60_100;
    const moves = vi.spyOn(w.venue, 'positions').mockImplementation(async (account) => {
      const read = await positions(account);
      if (px < 60_200) w.price((px += 100));
      return read;
    });
    const result = await caller.result({ runId: run.runId });
    moves.mockRestore();
    expect(result).toMatchObject({ unexplained: '0', net: formatAmount(sub((await w.look(run.account)).equity, a('1000'))) });
  });

  // Catches: a result that doesn't add up with the account, or that takes in what a later run did on the same one.
  it('says what a run did, to the last digit, also after its account went to the next one', async () => {
    const w = world();
    const caller = callerOf(w);
    const first = asked(w);
    const { run } = await begin(w, caller, first);
    await trades(w, first.runId, 'long', 60_400);
    await trades(w, first.runId, 'short', 60_300);
    await w.signal({ userId: w.userId, runId: first.runId }, 'long');
    await w.first.runs.tick();
    expect((await caller.get({ runId: first.runId })).signals[0]).toMatchObject({ target: 'long', outcome: 'opened' });
    const worth = async () => (await w.look(run.account)).equity;
    const open = await caller.result({ runId: first.runId });
    expect(open).toMatchObject({
      money: '1000',
      won: 1,
      lost: 1,
      trades: [{ side: 'long' }, { side: 'short' }, { side: 'long', net: null }],
    });
    expect(open.net).toBe(formatAmount(sub(await worth(), a('1000'))));
    expect((await caller.get({ runId: first.runId })).made?.total).toBe(open.net);

    await caller.stop({ runId: first.runId, positions: 'close' });
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    const over = await caller.result({ runId: first.runId });
    expect(over.net).toBe(formatAmount(sub(await worth(), a('1000'))));
    expect(over.trades.every((one) => one.closedAt !== null)).toBe(true);
    const left = await worth();

    w.wait(1000);
    const second = asked(w, { money: '2000' });
    const { steps, run: later } = await begin(w, caller, second);
    // The account and its fee are there already. Only what is missing to the money they said moves.
    expect(steps).toEqual(['move_money', 'let_it_trade']);
    expect(later).toMatchObject({ account: run.account, made: { total: '0', worth: '2000' } });
    await trades(w, second.runId, 'long', 60_400);
    const { to: _then, ...before } = over;
    expect(await caller.result({ runId: first.runId })).toMatchObject(before);
    const next = await caller.result({ runId: second.runId });
    expect(next).toMatchObject({ money: '2000', trades: { length: 1 } });
    expect(next.net).toBe(formatAmount(sub(await worth(), a('2000'))));
    expect((await caller.get({ runId: first.runId })).open).toEqual([]);
    expect(left).toBeLessThan(a('1000'));
    // One that asks for less than what stands on a free account gets another.
    const third = await begin(w, caller, asked(w, { money: '500', orderValue: '400' }));
    expect(third.run.account).not.toBe(run.account);
  });

  // Catches: limits that a program raises, a raise that holds at once, or an order above what the owner allows.
  it('holds tighter limits at once and looser ones a day later, and takes neither from the key of a program', async () => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    await begin(w, caller, start);
    const { runId } = start;
    const other = { ...start.limits, dailyLoss: '50', totalLoss: '400' };
    const changed = await caller.limits({ runId, limits: other });
    expect(changed.limits).toEqual({ ...start.limits, dailyLoss: '50' });
    expect(changed.limitsWaiting?.limits).toEqual(other);
    expect(new Date(changed.limitsWaiting?.from ?? 0).getTime() - w.now().getTime()).toBe(24 * 60 * 60_000);
    await expect(caller.limits({ runId, limits: { ...other, maxOrder: '5001' } })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    const program = callerOf(w, { who: { ...w.person, kid: randomUUID() } });
    await expect(program.limits({ runId, limits: other })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(program.start(asked(w))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    // It may stop, which only ever makes it less.
    expect(await program.stop({ runId, positions: 'keep' })).toMatchObject({ state: 'over', ended: { why: 'user_stop' } });
  });

  // Catches: an alert from just before a freeze that says for ever that it has no answer yet.
  it('answers every signal of a strategy that a freeze ended', async () => {
    const w = world();
    const caller = callerOf(w);
    const { run } = await begin(w, caller, asked(w));
    await w.signal({ userId: w.userId, runId: run.runId }, 'long');
    w.freeze.frozenUsers.add(w.userId);
    await w.first.runs.tick();
    expect(await caller.get({ runId: run.runId })).toMatchObject({
      state: 'over',
      trades: false,
      ended: { why: 'account_frozen' },
      signals: [{ target: 'long', outcome: expect.stringContaining('not opened') }],
    });
  });

  // Catches: what a copy or an idea still holds after a freeze, that nobody can close: our permission has ended, and the wallet doesn't know the order.
  it('lets its person close what it held while the account is still frozen, with an order the wallet knows as a close', async () => {
    const w = world();
    const caller = callerOf(w);
    const { run } = await begin(w, caller, asked(w));
    const { runId, account } = run;
    await w.signal({ userId: w.userId, runId }, 'long');
    await w.first.runs.tick();
    w.freeze.frozenUsers.add(w.userId);
    await w.first.runs.applySelfFreeze(w.userId);
    expect((await w.look(account)).positions).toHaveLength(1);
    w.wait(1_000);
    const { sign } = await caller.bringBack({ runId, closes: true });
    const typed = sign!.typedData as Parameters<typeof signedCloseBeside>[0];
    expect(signedCloseBeside(typed, w.owner)).toMatchObject({ symbol: 'BTC-PERP', side: 'sell', reduceOnly: true, subAccount: account });
    await caller.bringBack({ runId, closes: true, signed: await signed(w, sign!) });
    expect((await w.look(account)).positions).toEqual([]);
  });

  // Catches: a strategy that says for ever that it is closing, and money that never comes home, because a freeze took its permission.
  it.each([{ by: 'before they stop everything' }, { by: 'while it closes' }])(
    'lets its person close what a strategy without a permission holds: frozen $by',
    async ({ by }) => {
      const w = world();
      const caller = callerOf(w);
      const { run } = await begin(w, caller, asked(w));
      const { runId, account } = run;
      await w.signal({ userId: w.userId, runId }, 'long');
      await w.first.runs.tick();
      if (by === 'while it closes') await caller.stop({ runId, positions: 'close' });
      w.freeze.frozenUsers.add(w.userId);
      await w.first.runs.applySelfFreeze(w.userId);
      w.freeze.frozenUsers.clear();
      w.wait(1_000);
      await caller.stopEverything({ positions: 'close' });
      await w.first.runs.tick();
      const stuck = { isClosing: false, needsThem: true, open: [{ symbol: 'BTC-PERP', side: 'long' }] };
      expect(await caller.get({ runId })).toMatchObject({ state: 'over', trades: false, ...stuck });
      expect((await caller.now({})).runs).toMatchObject([{ runId, trades: false, ...stuck }]);
      await expect(caller.bringBack({ runId })).rejects.toMatchObject({
        code: 'CONFLICT',
        message: expect.stringContaining('still has an open position'),
      });

      const close = await caller.bringBack({ runId, closes: true });
      expect(close).toMatchObject({
        amount: null,
        closing: { symbol: 'BTC-PERP', side: 'long' },
        sign: { actionKey: `run-close:${runId}:1` },
      });
      const mine = { runId, closes: true, signed: await signed(w, close.sign!) };
      // Its answer is lost and it hasn't arrived: until that is known, nothing else is offered for this account and no strategy gets it.
      let arrive: (() => Promise<unknown>) | null = null;
      w.wire.submit = async (prepared, forward) => {
        if (prepared.intent.kind !== 'place_order' || arrive) return forward();
        arrive = forward;
        return { definite: false, reason: 'timeout' };
      };
      await expect(caller.bringBack(mine)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
      expect(await w.first.store.uses({ venueId: 'practice', subAccount: account }, w.now())).toMatchObject([
        { is: 'move', who: `run-close:${runId}:1` },
      ]);
      const home = await caller.bringBack(mine);
      expect((await w.look(account)).positions).toEqual([]);
      expect(Number(home.amount)).toBeGreaterThan(900);
      expect(await caller.bringBack({ runId, signed: await signed(w, home.sign!) })).toEqual({ amount: null, sign: null });
      expect(await caller.get({ runId })).toMatchObject({ needsThem: false, open: [], worth: '0' });
    },
  );

  // Catches: a second order that closes the same position again, because the page asked twice or two of its windows did.
  it('gives the same order for the same question, and sends one order for one position', async () => {
    const w = world();
    const caller = callerOf(w);
    const { run } = await begin(w, caller, asked(w, { stopPercent: '9' }));
    const { runId } = run;
    await w.signal({ userId: w.userId, runId }, 'long');
    await w.first.runs.tick();
    await caller.stop({ runId, positions: 'keep' });
    const once = async () => (await caller.bringBack({ runId, closes: true })).sign!;
    const first = await once();
    expect(await once()).toEqual(first);
    w.wait(20_000);
    w.price(60_100);
    expect(await once()).toEqual(first);
    // At this price the first one would close nothing any more, so there is another. Whichever is sent, the other one is worth nothing after it.
    w.price(58_500);
    const second = await once();
    expect([first, second].map(({ actionKey }) => actionKey)).toEqual([`run-close:${runId}:1`, `run-close:${runId}:2`]);
    w.price(60_000);
    const sent: string[] = [];
    w.wire.submit = async ({ intent }, forward) => {
      sent.push(intent.kind);
      return forward();
    };
    w.wait(1_000);
    const answers = await Promise.allSettled(
      [second, first].map(async (one) => caller.bringBack({ runId, closes: true, signed: await signed(w, one) })),
    );
    expect(answers.filter(({ status }) => status === 'fulfilled').length).toBeLessThanOrEqual(1);
    w.wait(1_000);
    for (const one of [first, second])
      await caller.bringBack({ runId, closes: true, signed: await signed(w, one) }).catch((error: unknown) => {
        expect(error).toMatchObject({ code: 'CONFLICT' });
      });
    expect(sent).toEqual(['place_order']);
    const { positions, fills } = await w.look(run.account);
    expect(positions).toEqual([]);
    expect(fills).toHaveLength(2);
  });

  // Catches: "still in use" for the person who presses "close" and signs at once, because nobody has looked at the run since.
  it('lets its person close right after a stop, when its permission was gone by then', async () => {
    const w = world();
    const caller = callerOf(w);
    const { run } = await begin(w, caller, asked(w));
    const { runId } = run;
    await w.signal({ userId: w.userId, runId }, 'long');
    await w.first.runs.tick();
    await w.first.live.move(w.userId, runId, ['running'], { permissionUntil: w.now() });
    expect(await caller.stop({ runId, positions: 'close' })).toMatchObject({ needsThem: true });
    const { sign } = await caller.bringBack({ runId, closes: true });
    await caller.bringBack({ runId, closes: true, signed: await signed(w, sign!) });
    expect((await w.look(run.account)).positions).toEqual([]);
  });

  // Catches: a way out that is shut for as long as nobody knows whether money left the account, which can be days, while the price falls.
  it.each([{ closes: 'arrives' }, { closes: 'has no answer either' }])(
    'lets its person close while a move of money there has no answer, where the closing order $closes',
    async ({ closes }) => {
      const w = world();
      const caller = callerOf(w);
      const { run } = await begin(w, caller, asked(w));
      const { runId, account } = run;
      await w.signal({ userId: w.userId, runId }, 'long');
      await w.first.runs.tick();
      await caller.stop({ runId, positions: 'keep' });
      const silent = new Set(['sub_account_transfer', ...(closes === 'arrives' ? [] : ['place_order'])]);
      const late: (() => Promise<unknown>)[] = [];
      w.wire.submit = async ({ intent }, forward) => {
        if (!silent.has(intent.kind)) return forward();
        late.push(forward);
        return { definite: false, reason: 'timeout' };
      };
      const byHand = {
        kind: 'sub_account_transfer',
        subAccount: account,
        direction: 'out_of_sub_account',
        asset: subAccountTransferAssetOf({}, 'USDC'),
        amount: a('100'),
        moveKey: `own:move:${randomUUID()}`,
      } as const;
      await expect(w.press(byHand)).rejects.toThrow('timeout');
      const waits = { code: 'SERVICE_UNAVAILABLE', message: expect.stringContaining('last transfer') };
      const { sign, closing } = await caller.bringBack({ runId, closes: true });
      expect(closing).toMatchObject({ symbol: 'BTC-PERP', side: 'long' });
      expect((await caller.bringBack({ runId, closes: true })).sign).toEqual(sign);
      // It closes. Its money waits for that first move, so nothing of it moves twice.
      await expect(caller.bringBack({ runId, closes: true, signed: await signed(w, sign!) })).rejects.toMatchObject(waits);
      expect((await w.look(account)).positions).toHaveLength(closes === 'arrives' ? 0 : 1);
      await expect(caller.bringBack({ runId, closes: true })).rejects.toMatchObject(waits);
      await expect(caller.bringBack({ runId })).rejects.toMatchObject(waits);
      if (closes !== 'arrives') {
        // Also in the step that stores a signature, a second order that closes waits for the answer to this one.
        w.wait(1_000);
        const { prepared } = (await w.first.door.stored(w.person, sign!.actionKey))!;
        const second = { userId: w.userId, businessKey: `run-close:${runId}:9`, prepared, createdAt: w.now() };
        const touch = db.sql.begin(async (tx) => assertMayTouch(tx, second, { at: w.now(), sentBy: null, movesSeen: null }));
        await expect(touch).rejects.toBeInstanceOf(AccountInUse);
      }
      w.wire.submit = async (_prepared, forward) => forward();
      // What went out twice went out as it was, so it counts once.
      for (const arrive of late) await arrive().catch(() => undefined);
      const home = await caller.bringBack({ runId, closes: true });
      expect(home.sign?.actionKey).toContain('own:move:back:');
      expect(Number(home.amount)).toBeLessThan(901);
      expect(await caller.bringBack({ runId, signed: await signed(w, home.sign!) })).toEqual({ amount: null, sign: null });
      expect((await w.look(account)).fills).toHaveLength(2);
    },
  );

  // Catches: an amount that holds what the run before it lost, for as long as nobody has looked at the new one.
  it('says from its first moment what it began with, on an account that had another run before', async () => {
    const w = world();
    const caller = callerOf(w);
    const { run: first } = await begin(w, caller, asked(w));
    await trades(w, first.runId, 'long', 59_900);
    await caller.stop({ runId: first.runId, positions: 'close' });
    await w.first.runs.tick();
    const { equity } = await w.look(first.account);
    expect(formatAmount(equity)).not.toBe('1000');
    const { run } = await begin(w, caller, asked(w, { money: formatAmount(equity) }));
    expect(run.account).toBe(first.account);
    const before = await caller.result({ runId: run.runId });
    expect(before).toMatchObject({ money: formatAmount(equity), net: '0', trades: [] });
    await w.first.runs.tick();
    expect(await caller.result({ runId: run.runId })).toMatchObject({ money: before.money, net: '0' });
    expect((await caller.get({ runId: run.runId })).made).toMatchObject({ total: '0', worth: before.money });
  });

  // Catches: a result told of a start that was stopped in its last moment and never traded.
  it('tells nothing that a start made which was stopped right before it began', async () => {
    const w = world();
    const start = asked(w);
    const { signals } = w.first;
    const notes = signals.beginsWith.bind(signals);
    vi.spyOn(signals, 'beginsWith').mockImplementation(async (r) => {
      await notes(r);
      await callerOf(w, { on: w.process() }).stopEverything({ positions: 'close' });
    });
    await begin(w, callerOf(w), start).catch(() => null);
    expect((await w.first.store.terms({ userId: w.userId, runId: start.runId }))?.baseline).not.toBeNull();
    expect(await callerOf(w).get({ runId: start.runId })).toMatchObject({ state: 'over', trades: false, madeInAll: null });
  });

  // Catches: two pages with two figures for one strategy, because one of them lets its time end at a later start that never traded.
  it('tells the same of a strategy everywhere after a later start was stopped right before it began', async () => {
    const w = world();
    const caller = callerOf(w);
    const { run: first } = await begin(w, caller, asked(w));
    await caller.stop({ runId: first.runId, positions: 'keep' });
    w.wait(1_000);
    const { signals } = w.first;
    const notes = signals.beginsWith.bind(signals);
    vi.spyOn(signals, 'beginsWith').mockImplementationOnce(async (r) => {
      await notes(r);
      await callerOf(w, { on: w.process() }).stopEverything({ positions: 'keep' });
    });
    const second = asked(w);
    await begin(w, caller, second).catch(() => null);
    const never = await w.first.live.find(w.userId, second.runId);
    expect(never).toMatchObject({ subAccount: first.account, startedAt: null });
    expect((await w.first.store.terms(never!))?.baseline).not.toBeNull();
    w.wait(1_000);
    await w.press(w.byHand('buy', '0.01'), first.account);
    const { net } = await caller.result({ runId: first.runId });
    expect(Number(net)).toBeLessThan(0);
    expect((await caller.get({ runId: first.runId })).madeInAll).toBe(net);
  });

  // Catches: a result that takes the loss of the next run for what this one began with, and a gain that nobody made, kept for good.
  it.each([{ looks: 0 }, { looks: 1 }])(
    'keeps what a run began with, also when the next one traded there before anybody asked ($looks looks)',
    async ({ looks }) => {
      const w = world();
      const caller = callerOf(w);
      const { run: first } = await begin(w, caller, asked(w));
      for (let look = 0; look < looks; look += 1) await w.first.runs.tick();
      await caller.stop({ runId: first.runId, positions: 'keep' });
      w.wait(1_000);
      w.price(60_000);
      const { run: second } = await begin(w, caller, asked(w));
      expect(second.account).toBe(first.account);
      await trades(w, second.runId, 'long', 58_000);
      await caller.stop({ runId: second.runId, positions: 'close' });
      await w.first.runs.tick();
      for (let ask = 0; ask < 2; ask += 1) {
        expect(await caller.result({ runId: first.runId })).toMatchObject({ money: '1000', net: '0', trades: [] });
        expect((await caller.get({ runId: first.runId })).madeInAll).toBe('0');
      }
      const its = await caller.result({ runId: second.runId });
      expect(its.money).toBe('1000');
      expect((await caller.get({ runId: second.runId })).madeInAll).toBe(its.net);
    },
  );

  // Catches: the same for a run from before that figure was noted at the start: a guess from later is told, and never kept.
  it('notes no figure of a run that is over', async () => {
    const w = world();
    const caller = callerOf(w);
    const { run } = await begin(w, caller, asked(w));
    await caller.stop({ runId: run.runId, positions: 'keep' });
    const key = { userId: w.userId, runId: run.runId };
    await db.sql`UPDATE trade.quant_signal_runs SET baseline = NULL WHERE run_id = ${run.runId}`;
    await caller.result({ runId: run.runId });
    expect((await w.first.store.terms(key))?.baseline).toBeNull();
    w.wait(1_000);
    w.price(60_000);
    const { run: next } = await begin(w, caller, asked(w));
    await trades(w, next.runId, 'long', 58_000);
    expect(await caller.result({ runId: run.runId })).toMatchObject({ money: '1000' });
    expect((await w.first.store.terms(key))?.baseline).toBeNull();
  });

  // Catches: money that can't come home for two days, because a move that was made ready before the last one is offered again and again and refused.
  it('offers no move home that was made ready before something else went out from there', async () => {
    const w = world();
    const caller = callerOf(w);
    const { run: first } = await begin(w, caller, asked(w));
    await caller.stop({ runId: first.runId, positions: 'keep' });
    const left = (await caller.bringBack({ runId: first.runId })).sign!;
    expect((await caller.bringBack({ runId: first.runId })).sign?.actionKey).toBe(left.actionKey);
    w.wait(60_000);
    w.price(60_000);
    await w.press(
      {
        kind: 'sub_account_transfer',
        subAccount: first.account,
        direction: 'out_of_sub_account',
        asset: subAccountTransferAssetOf({}, 'USDC'),
        amount: a('100'),
        moveKey: 'own:move:TEST:1',
      },
      null,
    );
    const less = (await caller.bringBack({ runId: first.runId })).sign!;
    await caller.bringBack({ runId: first.runId, signed: await signed(w, less) });
    expect((await w.look(first.account)).equity).toBe(0n);
    w.wait(60_000);
    w.price(60_000);
    const { run: second } = await begin(w, caller, asked(w));
    expect(second.account).toBe(first.account);
    await caller.stop({ runId: second.runId, positions: 'keep' });
    const home = (await caller.bringBack({ runId: second.runId })).sign!;
    expect(home.actionKey).not.toBe(left.actionKey);
    await caller.bringBack({ runId: second.runId, signed: await signed(w, home) });
    expect((await w.look(second.account)).equity).toBe(0n);
  });

  // Catches: an order for a position that is gone, because its stop was faster than the signature.
  it('sends no order for a position that its stop has closed meanwhile, and brings the money home on the next question', async () => {
    const w = world();
    const caller = callerOf(w);
    const { run } = await begin(w, caller, asked(w));
    const { runId } = run;
    await w.signal({ userId: w.userId, runId }, 'long');
    await w.first.runs.tick();
    await caller.stop({ runId, positions: 'keep' });
    const { sign } = await caller.bringBack({ runId, closes: true });
    w.wait(1_000);
    w.price(56_500);
    expect((await w.look(run.account)).positions).toEqual([]);
    const before = w.sent.length;
    await expect(caller.bringBack({ runId, closes: true, signed: await signed(w, sign!) })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: expect.stringContaining('no longer open'),
    });
    expect(w.sent).toHaveLength(before);
    expect((await caller.bringBack({ runId, closes: true })).sign?.actionKey).toContain('own:move:back:');
  });

  // Catches: money that stays behind on an account nobody can reach, or that comes back twice.
  it('brings the money of a run back once it is over, and only once', async () => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    const { run } = await begin(w, caller, start);
    const { runId } = start;
    await trades(w, runId, 'long', 60_400);
    await expect(caller.bringBack({ runId })).rejects.toMatchObject({ code: 'CONFLICT' });
    await w.signal({ userId: w.userId, runId }, 'long');
    await w.first.runs.tick();
    // Stopped, and what it holds stays with its stop: that needs the money there.
    expect((await caller.stop({ runId, positions: 'keep' })).open).toHaveLength(1);
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    await expect(caller.bringBack({ runId })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: expect.stringContaining('still has an open position'),
    });
    await caller.stopEverything({ positions: 'close' });
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    const [stood, main] = [(await w.look(run.account)).equity, (await w.look(null)).equity];
    const first = await caller.bringBack({ runId });
    expect(await caller.bringBack({ runId })).toEqual(first);
    if (!first.sign) throw new Error('nothing to sign');
    const back = { runId, signed: await signed(w, first.sign) };
    expect(await caller.bringBack(back)).toEqual({ amount: null, sign: null });
    expect(await caller.bringBack(back)).toEqual({ amount: null, sign: null });
    expect(first.amount).toBe(formatAmount(stood));
    expect(formatAmount((await w.look(null)).equity)).toBe(formatAmount(main + stood));
    // What the run made still stands there after its money is gone.
    expect((await caller.result({ runId })).net).toBe(formatAmount(sub(stood, a('1000'))));
  });

  // Catches: a strategy that is measured by what another one made or lost on the same account earlier that day.
  it.each([
    { before: 'won', px: 61_800, at: '2026-12-30T12:00:00.000Z' },
    { before: 'lost', px: 59_000, at: '2026-12-30T12:00:00.000Z' },
    { before: 'lost', px: 59_000, at: '2026-12-30T23:50:00.000Z' },
  ])('begins its own day at nothing, also on an account where another one $before today ($at)', async ({ before, px, at }) => {
    const w = world({ at });
    const caller = callerOf(w);
    const limits = { ...asked(w).limits, dailyLoss: '30' };
    const first = asked(w, { stopPercent: '4', limits: { ...limits, dailyLoss: '100' } });
    const { run: one } = await begin(w, caller, first);
    await trades(w, first.runId, 'long', px);
    const { made } = await caller.get({ runId: first.runId });
    expect(Number(made!.total)).toEqual(before === 'won' ? expect.toSatisfy((x) => x > 25) : expect.toSatisfy((x) => x < -15));
    await caller.stop({ runId: first.runId, positions: 'close' });
    await w.first.runs.tick();
    const home = await caller.bringBack({ runId: first.runId });
    await caller.bringBack({ runId: first.runId, signed: await signed(w, home.sign!) });

    const second = asked(w, { limits });
    const { run: two } = await begin(w, caller, second);
    expect(two.account).toBe(one.account);
    expect(two.made).toMatchObject({ today: '0', total: '0' });
    // What the one before made stays its own, and is still known.
    expect(await caller.get({ runId: first.runId })).toMatchObject({ made: null, madeInAll: made!.total });
    // It loses about 11 a time, may lose 30 a day, and is stopped by just its own losses.
    const lossesOf = async () => Number((await caller.get({ runId: second.runId })).made!.today);
    await trades(w, second.runId, 'long', 59_500);
    const once = await lossesOf();
    expect(once).toBeLessThan(-8);
    expect(once).toBeGreaterThan(-15);
    expect(await caller.get({ runId: second.runId })).toMatchObject({
      state: 'running',
      signals: [{ outcome: 'closed' }, { outcome: 'opened' }],
    });
    await trades(w, second.runId, 'long', 59_500);
    await trades(w, second.runId, 'long', 59_500);
    expect(await caller.get({ runId: second.runId })).toMatchObject({ state: 'over', ended: { why: 'daily_loss' } });
    expect(await lossesOf()).toBeGreaterThan(-31);
    expect((await caller.get({ runId: first.runId })).madeInAll).toBe(made!.total);
  });

  // Catches: a strategy that trades with more than its person said, because the account it had asked for was given to another one meanwhile.
  it.each([{ first: 'trades' }, { first: 'is over' }])(
    'never gives a start more than was said on the account it opened itself, once another strategy had that one ($first)',
    async ({ first }) => {
      const w = world();
      const caller = callerOf(w);
      const small = asked(w, { money: '300' });
      const { sign } = await caller.start(small);
      expect(sign).toMatchObject({ step: 'open_account' });
      const opens = { ...small, signed: await signed(w, sign!) };
      // The account opens, and only the answer gets lost, and the look at the list as well. Meanwhile a larger one starts there.
      const list = vi.spyOn(w.venue, 'subAccounts').mockRejectedValue(new Error('TEST: nobody answers'));
      w.wire.submit = async (_prepared, forward) => {
        await forward();
        return { definite: false, reason: 'timeout' };
      };
      await expect(caller.start(opens)).rejects.toThrow('nobody answers');
      w.wire.submit = null;
      list.mockRestore();
      const large = asked(w, { money: '1100' });
      const { run, steps } = await begin(w, caller, large);
      expect(steps).not.toContain('open_account');
      if (first === 'is over') {
        await caller.stop({ runId: large.runId, positions: 'keep' });
        await w.first.runs.tick();
      }
      const over = { code: 'CONFLICT', message: expect.stringContaining('Start again') };
      for (const ask of [opens, small]) await expect(caller.start(ask)).rejects.toMatchObject(over);
      expect((await caller.list({})).runs).toHaveLength(1);
      expect((await w.look(run.account)).equity).toBe(a('1100'));
      // The money stays with whom it was given to, and a new start gets just what was said.
      if (first === 'is over') expect((await caller.bringBack({ runId: large.runId })).amount).toBe('1100');
      const next = await begin(w, caller, asked(w, { money: '300' }));
      expect(next.run.account).not.toBe(run.account);
      expect((await w.look(next.run.account)).equity).toBe(a('300'));
    },
  );

  // Catches: the late permission of a strategy that is over, which takes the place of the one that trades there now: that one could close nothing.
  it('gives an account to no strategy while a permission of another one is still on its way there', async () => {
    const w = world();
    const caller = callerOf(w);
    const first = asked(w);
    let late: (() => Promise<unknown>) | null = null;
    w.wire.submit = async (prepared, forward) => {
      if (prepared.intent.kind !== 'approve_agent') return forward();
      late = forward;
      return { definite: false, reason: 'timeout' };
    };
    let answer = await caller.start(first);
    while (answer.sign!.step !== 'let_it_trade') answer = await caller.start({ ...first, signed: await signed(w, answer.sign!) });
    const { account } = answer.run!;
    await expect(caller.start({ ...first, signed: await signed(w, answer.sign!) })).rejects.toThrow('hasn’t confirmed what you signed yet');
    w.wire.submit = null;
    await caller.stop({ runId: first.runId, positions: 'close' });
    // Its money comes home all the same.
    const { sign } = await caller.bringBack({ runId: first.runId });
    expect((await caller.bringBack({ runId: first.runId, signed: await signed(w, sign!) })).amount).toBeNull();

    const second = asked(w);
    const { run } = await begin(w, caller, second);
    expect(run.account).not.toBe(account);
    await late!();
    await w.signal({ userId: w.userId, runId: second.runId }, 'long');
    await w.first.runs.tick();
    await caller.stop({ runId: second.runId, positions: 'close' });
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    expect((await w.look(run.account)).positions).toEqual([]);
    // It arrived, so nothing of it is on its way any more, and the account is as good as any other.
    w.wait(1_000);
    const next = await begin(w, caller, asked(w));
    expect([account, run.account]).toContain(next.run.account);
    w.wait(1_000);
    expect([account, run.account]).toContain((await begin(w, caller, asked(w))).run.account);
  });

  // Catches: money of a start they took back that nobody shows any more, because another start was turned away on the same account.
  it('still shows the money of a start that was taken back after another one was turned away there', async () => {
    const w = world();
    const caller = callerOf(w);
    const first = asked(w);
    let answer = await caller.start(first);
    while (answer.sign!.step !== 'let_it_trade') answer = await caller.start({ ...first, signed: await signed(w, answer.sign!) });
    const { account } = answer.run!;
    await caller.stop({ runId: first.runId, positions: 'close' });
    const mine = { state: 'over', worth: '1000', made: { worth: '1000' } };
    expect(await caller.get({ runId: first.runId })).toMatchObject(mine);
    // They move a dollar there by hand, and while nobody knows whether it arrived, the account isn't given away.
    w.wire.submit = async () => ({ definite: false, reason: 'timeout' });
    const asset = subAccountTransferAssetOf({}, 'USDC');
    const move = {
      subAccount: account,
      direction: 'into_sub_account' as const,
      asset,
      amount: a('1'),
      moveKey: `own:move:${randomUUID()}`,
    };
    await expect(w.press({ kind: 'sub_account_transfer', ...move })).rejects.toThrow('timeout');
    w.wait(1_000);
    await expect(w.begin(w.asked(account))).rejects.toMatchObject({ code: 'quant.signal_account_in_use' });
    expect(await caller.get({ runId: first.runId })).toMatchObject(mine);
    expect((await caller.list({})).runs).toMatchObject([mine]);
  });

  // Catches: money that seems to be gone, because what it made today can't be counted.
  it('says what the account is worth also while its day can not be counted', async () => {
    const w = world({ at: '2026-12-30T23:55:00.000Z' });
    const caller = callerOf(w);
    const start = asked(w, { stopPercent: '4', money: '1000' });
    const { run } = await begin(w, caller, start);
    expect(run).toMatchObject({ made: { worth: '1000' }, worth: '1000' });
    await w.signal({ userId: w.userId, runId: start.runId }, 'long');
    await w.first.runs.tick();
    w.wait(6 * 60_000);
    await caller.stop({ runId: start.runId, positions: 'close' });
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    const left = formatAmount((await w.look(run.account)).equity);
    expect(await caller.get({ runId: start.runId })).toMatchObject({ open: [], made: null, worth: left });
    expect((await caller.bringBack({ runId: start.runId })).amount).toBe(left);
  });

  // Catches: a key somebody never saw and that still works, and one for a run that no alert decides for.
  it('gives a key for alerts to a signed-in person alone, tells it once, and ends it at any time', async () => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    const { runId } = start;
    expect((await begin(w, caller, start)).run.alertKeySince).toBeNull();
    const lost = await caller.newAlertKey({ runId });
    const { key, path, message } = await caller.newAlertKey({ runId });
    expect(key).not.toBe(lost.key);
    expect({ path, message: JSON.parse(message) }).toEqual({
      path: '/api/trade/hooks/strategy-alert',
      message: { key, want: '{{strategy.market_position}}', at: '{{timenow}}' },
    });
    const { alertKeySince, ...rest } = await caller.get({ runId });
    expect(alertKeySince).toBe(w.now().toISOString());
    expect(JSON.stringify(rest)).not.toContain(key);
    const program = callerOf(w, { who: { ...w.person, kid: randomUUID() } });
    await expect(program.newAlertKey({ runId })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await program.endAlertKey({ runId })).alertKeySince).toBeNull();
    expect((await caller.endAlertKey({ runId })).state).toBe('running');
    await caller.stop({ runId, positions: 'close' });
    await expect(caller.newAlertKey({ runId })).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    const { ask } = await lab(DONE);
    w.wait(1000);
    const ours = await begin(w, callerOf(w, { lab: ask }), asked(w, { testId: TEST_ID, source: 'strategy' }));
    await expect(caller.newAlertKey({ runId: ours.run.runId })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  const LOST = { definite: false, reason: 'timeout' } as const;
  /** A run that is over, its account, and the signature that brings its money home. Nothing of it was sent yet. */
  const over = async (w: SignalWorld, caller: Caller) => {
    const start = asked(w);
    const { run } = await begin(w, caller, start);
    const { runId } = start;
    await caller.stop({ runId, positions: 'close' });
    await w.first.runs.tick();
    const { sign } = await caller.bringBack({ runId });
    if (!sign) throw new Error('nothing to sign');
    return { runId, account: run.account, back: { runId, signed: await signed(w, sign) } };
  };

  // Catches: an account that is given away while its money is still on its way home, because another start on it was refused meanwhile.
  it.each([
    { refused: 'the same run started again with other terms', over: { orderValue: '999' } },
    { refused: 'the same run started again as it was', over: {} },
  ])('keeps an account for the move home that has no answer, whatever else is refused: $refused', async ({ over: other }) => {
    const w = world();
    const caller = callerOf(w);
    const first = asked(w);
    const { run } = await begin(w, caller, first);
    await caller.stop({ runId: first.runId, positions: 'close' });
    await w.first.runs.tick();
    const { sign } = await caller.bringBack({ runId: first.runId });
    const back = { runId: first.runId, signed: await signed(w, sign!) };
    let arrives = async (): Promise<unknown> => undefined;
    w.wire.submit = async (_prepared, forward) => {
      arrives = forward;
      return LOST;
    };
    await expect(caller.bringBack(back)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    w.wire.submit = null;
    expect((await caller.start(asked(w))).sign?.step).toBe('open_account');
    await caller.start({ ...first, ...other }).catch(() => undefined);
    const next = await begin(w, caller, asked(w));
    expect(next.run.account).not.toBe(run.account);
    await arrives();
    // Now that it arrived, the account is free again, and a start brings all of the money.
    expect(formatAmount((await w.look(run.account)).equity)).toBe('0');
    expect(formatAmount((await w.look(next.run.account)).equity)).toBe('1000');
    const later = await begin(w, caller, asked(w));
    expect(later.run.account).toBe(run.account);
    expect(formatAmount((await w.look(run.account)).equity)).toBe('1000');
  });

  // Catches: money that arrives late for a start that was taken back, on an account that says it is empty or that a second start brought money to.
  it('keeps an account for the money that is still on its way there, also once its start was taken back', async () => {
    const w = world();
    const caller = callerOf(w);
    const first = asked(w);
    let answer = await caller.start(first);
    while (answer.sign && answer.sign.step !== 'move_money')
      answer = await caller.start({ ...first, signed: await signed(w, answer.sign) });
    const account = answer.run!.account;
    const money = { ...first, signed: await signed(w, answer.sign!) };
    let arrives = async (): Promise<unknown> => undefined;
    w.wire.submit = async (_prepared, forward) => {
      arrives = forward;
      return LOST;
    };
    await expect(caller.start(money)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    w.wire.submit = null;
    expect((await caller.stop({ runId: first.runId, positions: 'close' })).state).toBe('over');
    const open = { code: 'SERVICE_UNAVAILABLE', message: expect.stringContaining('last transfer') };
    await expect(caller.bringBack({ runId: first.runId })).rejects.toMatchObject(open);
    const next = await begin(w, caller, asked(w));
    expect(next.run.account).not.toBe(account);
    await arrives();
    expect(formatAmount((await w.look(account)).equity)).toBe('1000');
    // It arrived, so it is told and can come home, once.
    const { amount, sign } = await caller.bringBack({ runId: first.runId });
    expect(amount).toBe('1000');
    expect(await caller.bringBack({ runId: first.runId, signed: await signed(w, sign!) })).toEqual({ amount: null, sign: null });
    expect(formatAmount((await w.look(account)).equity)).toBe('0');
    expect(w.sent.filter(({ intent }) => intent.kind === 'sub_account_transfer')).toHaveLength(3);
  });

  // Catches: money that is signed for a start that somebody took back in just that moment, in another tab.
  it('sends no money for a start that was taken back before its signature came', async () => {
    const w = world();
    const caller = callerOf(w);
    const first = asked(w);
    let answer = await caller.start(first);
    while (answer.sign && answer.sign.step !== 'move_money')
      answer = await caller.start({ ...first, signed: await signed(w, answer.sign) });
    const money = { ...first, signed: await signed(w, answer.sign!) };
    const submit = w.first.door.submit.bind(w.first.door);
    w.first.door.submit = async (...args) => {
      await caller.stop({ runId: first.runId, positions: 'close' });
      return submit(...args);
    };
    await expect(caller.start(money)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(w.sent.filter(({ intent }) => intent.kind === 'sub_account_transfer')).toEqual([]);
    expect(await caller.bringBack({ runId: first.runId })).toEqual({ amount: null, sign: null });
  });

  // Catches: a signature from before, that takes the money away under the strategy that trades on that account by now.
  it('takes no money from an account that a later strategy uses, whenever it was signed for', async () => {
    const w = world();
    const caller = callerOf(w);
    const { account, back } = await over(w, caller);
    const next = asked(w);
    const { run } = await begin(w, caller, next);
    expect(run.account).toBe(account);
    const [stood, main] = [(await w.look(account)).equity, (await w.look(null)).equity];
    const refused = { code: 'CONFLICT', message: expect.stringContaining('is still trading') };
    await expect(caller.bringBack(back)).rejects.toMatchObject(refused);
    // One that waits for its signature has the account as well.
    await caller.stop({ runId: next.runId, positions: 'close' });
    await w.first.runs.tick();
    const waits = asked(w);
    expect((await caller.start(waits)).run?.account).toBe(account);
    await expect(caller.bringBack(back)).rejects.toMatchObject(refused);
    expect([(await w.look(account)).equity, (await w.look(null)).equity]).toEqual([stood, main]);
    // Once nothing uses it, the same signature still does its work.
    await caller.stop({ runId: waits.runId, positions: 'close' });
    expect(await caller.bringBack(back)).toEqual({ amount: null, sign: null });
    expect(formatAmount(sub((await w.look(null)).equity, main))).toBe('1000');
  });

  // Catches: a strategy that starts on an account in the moment its money leaves, or while nobody knows whether it did.
  it('gives the account to no strategy while its money is on its way home', async () => {
    const w = world();
    const caller = callerOf(w);
    const { runId, account, back } = await over(w, caller);
    const [sends, goesOn] = [moment(), moment()];
    w.wire.submit = async (_prepared, forward) => {
      sends.now();
      await goesOn.is;
      await forward();
      return LOST;
    };
    const home = caller.bringBack(back);
    await sends.is;
    // Whoever only asks in between, or presses twice, lets nothing go and sends nothing more.
    for (const asks of [{ runId }, back]) await expect(caller.bringBack(asks)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    const start = w.asked(account);
    await expect(w.first.runs.start(w.person, {}, start, 'DE')).rejects.toMatchObject({ code: 'quant.signal_account_in_use' });
    goesOn.now();
    // Its answer got lost, and the exchange's own list says that it went through.
    expect(await home).toEqual({ amount: null, sign: null });
    w.wire.submit = null;
    expect(await caller.bringBack({ runId })).toEqual({ amount: null, sign: null });
    expect(formatAmount((await w.look(account)).equity)).toBe('0');
    const homeward = w.sent.filter(({ intent }) => intent.kind === 'sub_account_transfer' && intent.direction === 'out_of_sub_account');
    expect(homeward).toHaveLength(1);
    expect((await w.first.runs.start(w.person, {}, w.asked(account), 'DE')).state).toBe('signing');
  });

  // Catches: a second press in the moment before the first one's signature is stored, that lets the account go under it or asks for one more signature.
  it.each([
    { after: 'after the first press', again: false },
    { after: 'also when the second one is made again', again: true },
  ])('takes several presses at the same moment as one, and lets the account go: $after', async ({ again }) => {
    const w = world();
    const caller = callerOf(w);
    const { runId, account, back } = await over(w, caller);
    const [sends, goesOn] = [moment(), moment()];
    const submit = w.first.door.submit.bind(w.first.door);
    let presses = 0;
    w.first.door.submit = async (...args) => {
      presses += 1;
      if (presses > 1) throw new UserVenueDoorError('TEST: being sent now', 'idempotency.in_progress', 409);
      sends.now();
      await goesOn.is;
      return submit(...args);
    };
    const first = caller.bringBack(back);
    await sends.is;
    // The second press comes a moment later. The account goes with the first one's answer all the same.
    w.wait(1_000);
    await expect(caller.bringBack(back)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    goesOn.now();
    expect(await first).toEqual({ amount: null, sign: null });
    w.first.door.submit = submit;
    if (again) {
      expect(await caller.bringBack(back)).toEqual({ amount: null, sign: null });
      expect(await caller.bringBack({ runId })).toEqual({ amount: null, sign: null });
    }
    expect((await w.first.runs.start(w.person, {}, w.asked(account), 'DE')).state).toBe('signing');
  });

  // Catches: a strategy that gets the account in the moment before the signature of its move home is stored, and then loses the money it starts with.
  it('gives the account either to a new strategy or to the move home, whichever is stored first', async () => {
    const w = world();
    const caller = callerOf(w);
    const { account, back } = await over(w, caller);
    const submit = w.first.door.submit.bind(w.first.door);
    w.first.door.submit = async (...args) => {
      w.first.door.submit = submit;
      expect((await w.first.runs.start(w.person, {}, w.asked(account), 'DE')).state).toBe('signing');
      return submit(...args);
    };
    await expect(caller.bringBack(back)).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('is still trading') });
    expect(formatAmount((await w.look(account)).equity)).toBe('1000');
    expect(w.sent.filter(({ intent }) => intent.kind === 'sub_account_transfer' && intent.direction === 'out_of_sub_account')).toEqual([]);
  });

  // Catches: the money of one account asked for by two of its runs: a second signature while the first move has no answer, and both of them go through.
  it('moves the money of an account once, whichever of its runs is asked', async () => {
    const w = world();
    const caller = callerOf(w);
    const { runId, account, back } = await over(w, caller);
    const { run: next } = await begin(w, caller, asked(w, { money: '3000' }));
    expect(next.account).toBe(account);
    await caller.stop({ runId: next.runId, positions: 'close' });
    await w.first.runs.tick();
    const stood = Number(formatAmount((await w.look(account)).equity));
    w.wire.submit = async () => LOST;
    const open = { code: 'SERVICE_UNAVAILABLE', message: expect.stringContaining('last transfer') };
    await expect(caller.bringBack(back)).rejects.toMatchObject(open);
    for (const id of [next.runId, runId]) await expect(caller.bringBack({ runId: id })).rejects.toMatchObject(open);
    w.wire.submit = null;
    // The first one goes out as it was signed, and only the rest is asked for.
    const rest = await caller.bringBack({ runId: next.runId });
    expect(Number(rest.amount)).toBe(stood - 1000);
    // Asked from the other run it is the same move.
    expect((await caller.bringBack({ runId })).sign?.actionKey).toBe(rest.sign!.actionKey);
    expect(await caller.bringBack({ runId, signed: await signed(w, rest.sign!) })).toEqual({ amount: null, sign: null });
    expect(formatAmount((await w.look(account)).equity)).toBe('0');
    const homeward = w.sent.filter(({ intent }) => intent.kind === 'sub_account_transfer' && intent.direction === 'out_of_sub_account');
    expect(new Set(homeward.map(({ digest }) => digest)).size).toBe(2);
  });

  // Catches: money that leaves an account in the moment a new run is being given it, so that the run trades with nothing.
  it('moves no money from an account while a new run is being given it', async () => {
    const w = world();
    const caller = callerOf(w);
    const { account, back } = await over(w, caller);
    const [given, goesOn] = [moment(), moment()];
    const known = w.first.door.assertOwnerConnected.bind(w.first.door);
    w.first.door.assertOwnerConnected = async (...args) => {
      given.now();
      await goesOn.is;
      return known(...args);
    };
    const next = asked(w);
    const starting = caller.start(next);
    await given.is;
    await expect(caller.bringBack(back)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    goesOn.now();
    const { sign } = await starting;
    expect(sign?.step).toBe('let_it_trade');
    await expect(caller.bringBack(back)).rejects.toMatchObject({ code: 'CONFLICT' });
    const { run } = await caller.start({ ...next, signed: await signed(w, sign!) });
    expect(run).toMatchObject({ state: 'running', account });
    expect(formatAmount((await w.look(account)).equity)).toBe('1000');
  });

  // Catches: a run that trades on an empty account, because its money was taken out by hand between two of its steps.
  it.each([{ step: 'asks for the last signature' }, { step: 'takes the last signature' }])(
    'lets nothing trade whose money left again by hand before it $step',
    async ({ step }) => {
      const w = world();
      const caller = callerOf(w);
      const { account } = await over(w, caller);
      const next = asked(w);
      const byHand = () =>
        w.press({
          kind: 'sub_account_transfer',
          subAccount: account,
          direction: 'out_of_sub_account',
          asset: subAccountTransferAssetOf({}, 'USDC'),
          amount: a('1'),
          moveKey: `own:move:${randomUUID()}`,
        });
      const { sign } = await caller.start(next);
      expect(sign?.step).toBe('let_it_trade');
      await byHand();
      const again = step === 'asks for the last signature' ? next : { ...next, signed: await signed(w, sign!) };
      await expect(caller.start(again)).rejects.toMatchObject({ message: expect.stringContaining('no longer matches the amount you set') });
      expect((await caller.get({ runId: next.runId })).state).toBe('over');
      // Nothing holds the account any more: the next start brings the missing dollar.
      const { steps, run } = await begin(w, caller, asked(w));
      expect(steps).toEqual(['move_money', 'let_it_trade']);
      expect(run.account).toBe(account);
      expect(formatAmount((await w.look(account)).equity)).toBe('1000');
    },
  );

  // Catches: an exchange that keeps to itself how much may leave where nobody can pay out, so that a move home asks for too much.
  it('hears from the practice exchange what may leave, also where nothing is paid out', async () => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    await w.first.runs.tick();
    const { value } = await w.venue.accountSummary!({ ...w.main, subAccount: run.subAccount });
    const leaves = value.withdrawable ?? fail('it does not say');
    expect(leaves < value.equity).toBe(true);
    const takes = (amount: string) => w.atTheExchange(movedTo(run.subAccount, `-${amount}`), null);
    await expect(takes(formatAmount(add(leaves, a('0.000001'))))).rejects.toThrow('did not take');
    await takes(formatAmount(leaves));
    expect((await w.venue.accountSummary!(w.main)).value.withdrawable).toBeUndefined();
  });

  // Catches: money that never comes home, because each press asks for all of it while a part is still owed and the exchange lets less leave.
  it('brings home what may leave, and leaves behind what is still owed', async () => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w);
    const { run } = await begin(w, caller, start);
    const { runId } = start;
    await caller.stop({ runId, positions: 'close' });
    await w.first.runs.tick();
    const summary = w.venue.accountSummary!.bind(w.venue);
    vi.spyOn(w.venue, 'accountSummary').mockImplementation(async (account) => {
      const read = await summary(account);
      const { equity } = read.value;
      return { ...read, value: { ...read.value, withdrawable: equity > a('0.002043') ? sub(equity, a('0.002043')) : 0n } };
    });
    const { amount, sign } = await caller.bringBack({ runId });
    expect(amount).toBe('999.997957');
    await caller.bringBack({ runId, signed: await signed(w, sign!) });
    expect(formatAmount((await w.look(run.account)).equity)).toBe('0.002043');
    expect(await caller.bringBack({ runId })).toEqual({ amount: null, sign: null });
  });

  // Catches: an account that nobody gets any more, and money that stays there, because a press or a start died in the middle.
  it('lets go what a start left behind, and only after a minute', async () => {
    const w = world();
    const caller = callerOf(w);
    const { account, back } = await over(w, caller);
    const where = { venueId: 'practice', subAccount: account };
    expect(await w.first.store.hold(where, { userId: w.userId, runId: randomUUID(), at: w.now() })).toBe('held');
    await expect(caller.bringBack(back)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect((await caller.start(asked(w))).sign?.step).toBe('open_account');
    w.wait(61_000);
    expect((await caller.start(asked(w))).sign?.step).toBe('let_it_trade');
  });

  // Catches: the same after a press that signed for a move and died before it was sent: no time that passes tells what became of it.
  it('keeps the account for a move that a process left behind, until a press goes on with it', async () => {
    const w = world();
    const caller = callerOf(w);
    const { runId, account, back } = await over(w, caller);
    w.wire.submit = async () => {
      throw new Error('TEST: it died');
    };
    await expect(caller.bringBack(back)).rejects.toThrow();
    w.wire.submit = null;
    for (const wait of [0, 61_000, 24 * 60 * 60_000]) {
      w.wait(wait);
      expect((await caller.start(asked(w))).sign?.step).toBe('open_account');
    }
    expect(await caller.bringBack(back)).toEqual({ amount: null, sign: null });
    expect(await caller.bringBack({ runId })).toEqual({ amount: null, sign: null });
    expect((await w.first.runs.start(w.person, {}, w.asked(account), 'DE')).state).toBe('signing');
  });

  // Catches: a move that never arrived, and either its account is given away, or it is asked for once more under a second signature.
  it('sends a move that never arrived once more as it was signed, and until then the account is taken', async () => {
    const w = world();
    const caller = callerOf(w);
    const { runId, account, back } = await over(w, caller);
    const main = (await w.look(null)).equity;
    w.wire.submit = async () => LOST;
    for (const asks of [back, { runId }]) await expect(caller.bringBack(asks)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    await expect(w.first.runs.start(w.person, {}, w.asked(account), 'DE')).rejects.toMatchObject({ code: 'quant.signal_account_in_use' });
    expect((await caller.start(asked(w))).sign?.step).toBe('open_account');
    w.wire.submit = null;
    expect(await caller.bringBack({ runId })).toEqual({ amount: null, sign: null });
    expect(formatAmount(sub((await w.look(null)).equity, main))).toBe('1000');
    expect((await w.first.runs.start(w.person, {}, w.asked(account), 'DE')).state).toBe('signing');
  });

  // Catches: money that can't come home any more because a move of long ago was never answered, or was offered and never signed.
  it('offers a new move once the one from before can not go through any more', async () => {
    const w = world();
    const caller = callerOf(w);
    const { runId, back } = await over(w, caller);
    w.wire.submit = async () => LOST;
    await expect(caller.bringBack(back)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    w.wire.submit = null;
    w.wait(3 * 24 * 60 * 60_000);
    const again = await caller.bringBack({ runId });
    expect(again).toMatchObject({ amount: '1000' });
    expect(again.sign?.actionKey).not.toBe(back.signed.actionKey);
    w.wait(3 * 24 * 60 * 60_000);
    const { sign } = await caller.bringBack({ runId });
    if (!sign) throw new Error('nothing to sign');
    expect(sign.actionKey).not.toBe(again.sign?.actionKey);
    expect(await caller.bringBack({ runId, signed: await signed(w, sign) })).toEqual({ amount: null, sign: null });
  });

  // Catches: money that never comes home, because each press offers the same move again: one from before the last signature, which nobody sends any more.
  it('offers a new move home, or a new close, once something was signed there after the last one was made ready', async () => {
    const w = world();
    const caller = callerOf(w);
    const start = asked(w, { stopPercent: '9' });
    const { run } = await begin(w, caller, start);
    const { runId } = start;
    await w.signal({ userId: w.userId, runId }, 'long');
    await w.first.runs.tick();
    await caller.stop({ runId, positions: 'keep' });
    const refuses = async (call: Promise<unknown>) => {
      w.wire.submit = async () => ({ definite: true, accepted: false, refusal: REFUSED, asOf: w.now() });
      await call.catch(() => undefined);
      w.wire.submit = null;
      // An order that is only made ready keeps its market for a while.
      w.wait(HELD_FOR_MS);
    };
    const HELD_FOR_MS = 16_000;
    /** Two tabs ask, and the first one is signed last. The exchange refuses it. Then somebody asks again. */
    const again = async (closes: boolean, between: () => Promise<unknown>) => {
      const ask = { runId, closes };
      const first = (await caller.bringBack(ask)).sign ?? fail('nothing to sign');
      w.wait(HELD_FOR_MS);
      await between();
      const second = (await caller.bringBack(ask)).sign ?? fail('nothing to sign');
      expect(second.actionKey).not.toBe(first.actionKey);
      w.wait(HELD_FOR_MS);
      await refuses(caller.bringBack({ ...ask, signed: await signed(w, first) }));
      const third = (await caller.bringBack(ask)).sign ?? fail('nothing to sign');
      expect([first.actionKey, second.actionKey]).not.toContain(third.actionKey);
      await caller.bringBack({ ...ask, signed: await signed(w, third) });
    };
    await again(true, async () => w.price(58_500));
    expect((await w.look(run.account)).positions).toEqual([]);
    w.wait(1000);
    await again(false, async () => byHandTo(w, run.account, '7'));
    expect((await w.look(run.account)).equity).toBe(a('0'));
  });

  // Catches: money and positions that nobody can reach any more once strategies are switched off.
  it('closes, tells and brings the money home also while strategies are switched off', async () => {
    const w = world();
    const start = asked(w);
    const { run } = await begin(w, callerOf(w), start);
    const { runId } = start;
    await w.signal({ userId: w.userId, runId }, 'long');
    await w.first.runs.tick();
    expect((await w.look(run.account)).positions).toHaveLength(1);

    const off = callerOf(w, { isOn: false });
    const service = w.process({ signals: false });
    await expect(off.start(asked(w))).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(off.newAlertKey({ runId })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await off.list({})).runs).toMatchObject([{ runId, state: 'running', open: [{ side: 'long' }] }]);
    // What it is told now it doesn't open, and it still closes.
    w.wait(60_000);
    await w.signal({ userId: w.userId, runId }, 'short');
    await service.runs.tick();
    expect((await w.look(run.account)).positions).toEqual([]);
    expect((await w.first.store.latestSignal({ userId: w.userId, runId }))?.outcome).toBe('not opened: it is held back right now');
    await off.stop({ runId, positions: 'close' });
    await service.runs.tick();
    const { sign } = await off.bringBack({ runId });
    if (!sign) throw new Error('nothing to sign');
    expect(await off.bringBack({ runId, signed: await signed(w, sign) })).toEqual({ amount: null, sign: null });
    expect(formatAmount((await w.look(run.account)).equity)).toBe('0');
  });

  // Catches: a run of somebody else that can be seen, changed or stopped.
  it('knows nothing about the run of somebody else', async () => {
    const [mine, theirs] = [world(), world()];
    const start = asked(theirs);
    await begin(theirs, callerOf(theirs), start);
    const { runId } = start;
    const caller = callerOf(mine);
    for (const call of [
      () => caller.get({ runId }),
      () => caller.result({ runId }),
      () => caller.stop({ runId, positions: 'close' }),
      () => caller.limits({ runId, limits: start.limits }),
      () => caller.bringBack({ runId }),
      () => caller.newAlertKey({ runId }),
      () => caller.endAlertKey({ runId }),
    ])
      await expect(call()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await callerOf(theirs).get({ runId })).toMatchObject({ state: 'running' });
  });

  // Catches: a strategy that starts where they are switched off, or something that then can't be stopped any more.
  it('starts nothing while strategies are off, and still stops what runs', async () => {
    const w = world();
    const start = asked(w);
    await begin(w, callerOf(w), start);
    const off = callerOf(w, { isOn: false });
    await expect(off.start(asked(w))).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await off.now({})).toMatchObject({ canStart: false, largestOrder: null, isOff: false });
    expect(await off.stopEverything({ positions: 'close' })).toMatchObject({ isOff: true });
    expect((await w.state({ userId: w.userId, runId: start.runId }))?.state).toBe('stopped');
  });

  // Catches: an answer on the wire that leaves out what goes on, or asks about somebody without saying who they are.
  it('tells the person what only they can end, and asks for it as them', async () => {
    const w = world();
    const asked: unknown[] = [];
    const wallet = { kind: 'wallet_orders' as const, wallet: '0xTEST', orders: ['0x1'], ofOtherApps: [] };
    const payment = { kind: 'payment' as const, id: 'p', to: null, amount: '25', every: 'week', isStopping: false };
    const ask = (acts: readonly StillActs[]) => async (forwarded: Readonly<Record<string, string>>) => {
      asked.push(forwarded);
      return { known: true, acts };
    };
    const still = [
      { kind: wallet.kind, ask: ask([wallet]) },
      { kind: payment.kind, ask: ask([payment]) },
    ];
    const seen = { isOff: false, tradesNothing: false, stillActs: [wallet, payment], unread: [] };
    expect(await callerOf(w, { still }).now({})).toMatchObject(seen);
    expect(await callerOf(w, { still }).stopEverything({ positions: 'close' })).toMatchObject(seen);
    expect(asked).toHaveLength(4);
    for (const one of asked)
      expect(one).toMatchObject({ 'x-intafaced-principal': FORWARDED.raw, 'x-intafaced-principal-sig': FORWARDED.signature });
  });
});
