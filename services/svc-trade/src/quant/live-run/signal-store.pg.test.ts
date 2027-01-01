import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { add, formatAmount, parseAmount as a, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { createTradeDatabase, ideasLogin } from '../../trade-database.testkit.js';
import { openingRefusal, type PersonFigures, type RunLimits } from './run-limits.js';
import {
  RAISE_WAITS_MS,
  SignalStore,
  type Admitted,
  type NewOrder,
  type PersonKey,
  type RunKey,
  type SignalTerms,
} from './signal-store.js';
import { SqlLiveRunStore } from './sql-store.js';
import type { LiveRunState } from './store.js';

const T0 = new Date('2026-12-30T12:00:00.000Z');
const after = (ms: number): Date => new Date(T0.getTime() + ms);
const address = (): string => `0x${randomUUID().replaceAll('-', '')}00000000`;

const LIMITS: RunLimits = {
  maxOrder: a('1000'),
  maxOpen: a('5000'),
  maxLeverage: a('5'),
  dailyLoss: a('500'),
  totalLoss: a('500'),
  ordersPerMinute: 60,
  markets: ['BTC-PERP'],
};

describe('the orders of a run that trades on signals, on Postgres', () => {
  let db: TestDatabase;
  /** Two processes of the service. */
  let first: SignalStore;
  let second: SignalStore;
  let runs: SqlLiveRunStore;

  beforeAll(async () => {
    db = await createTradeDatabase();
    first = new SignalStore(ideasLogin(db.sql), db.sql);
    second = new SignalStore(ideasLogin(db.sql), db.sql);
    runs = new SqlLiveRunStore(db.sql);
  }, 120_000);
  afterAll(async () => db?.drop(), 30_000);

  const newPerson = (): PersonKey => ({ userId: randomUUID(), venueId: 'test-venue', owner: address() });

  async function newRow(person: PersonKey, { state, subAccount }: { state: LiveRunState; subAccount: string }): Promise<RunKey> {
    const run = { userId: person.userId, runId: randomUUID() };
    await runs.insertOnce({
      ...run,
      strategyId: 'trend',
      strategyVersion: 1,
      strategyName: 'TEST trend',
      venueId: person.venueId,
      region: 'DE',
      owner: person.owner,
      subAccount,
      agentAddress: address(),
      asset: 'USDC',
      cap: a('2000'),
      plan: [],
      restartAttempts: 0,
      statePolicy: 'keep',
      liveControl: false,
      state,
      endReason: null,
      permission: 'active',
      permissionUntil: null,
      permissionNo: 0,
      restarts: 0,
      nextSeq: 1,
      strategyState: { ticks: 0 },
      heartbeatAt: T0,
      createdAt: T0,
      startedAt: T0,
      stoppedAt: null,
      stopSeq: null,
    });
    return run;
  }
  async function newRun(
    person: PersonKey,
    { limits = LIMITS, state = 'running' as LiveRunState, subAccount = address() } = {},
  ): Promise<RunKey> {
    const run = await newRow(person, { state, subAccount });
    const begun = await first.begin(termsFor(run), limits, { venueId: person.venueId, subAccount });
    if (begun !== 'stored') throw new Error(JSON.stringify(begun));
    return run;
  }
  const termsFor = (run: RunKey) => ({
    ...run,
    symbol: 'BTC-PERP',
    intervalMs: 60_000,
    orderValue: a('100'),
    stopPercent: a('2'),
    source: 'strategy' as const,
    testId: null,
    createdAt: T0,
  });

  const opening = (run: RunKey, step: string, loss: string): NewOrder => ({
    ...run,
    actionKey: `algo:order:${run.runId}:${step}:open`,
    kind: 'strategy',
    symbol: 'BTC-PERP',
    side: 'buy',
    size: a('0.001'),
    price: a('100000'),
    reduceOnly: false,
    stopPrice: a('98000'),
    lossAtStop: a(loss),
    createdAt: T0,
  });
  const endOf = (stored: SignalTerms | null) => (stored && stored.source !== 'trader' ? stored.endsAt : null);
  it.each([false, true])('answers both devices with one set of terms when both first reads saw no start (timed %s)', async (timed) => {
    const person = newPerson();
    const account = { venueId: person.venueId, subAccount: address() };
    const run = await newRow(person, { state: 'signing', subAccount: account.subAccount });
    const terms = { ...termsFor(run), testId: randomUUID(), ...(timed ? { endsAt: after(3600000) } : {}) };
    const a = new SignalStore(ideasLogin(db.sql), db.sql),
      b = new SignalStore(ideasLogin(db.sql), db.sql);
    vi.spyOn(a, 'terms').mockResolvedValueOnce(null);
    vi.spyOn(b, 'terms').mockResolvedValueOnce(null);
    expect(await Promise.all([a.begin(terms, LIMITS, account), b.begin(terms, LIMITS, account)])).toEqual(['stored', 'stored']);
    expect(await second.begin({ ...terms, endsAt: after(7200000) }, LIMITS, account)).toBe('different');
    expect(await second.begin(terms, { ...LIMITS, ordersPerMinute: 1 }, account)).toBe('different');
    expect(endOf(await first.terms(run))).toEqual(terms.endsAt);
  });

  it('keeps the chosen end on retry and checks it again between admission and dispatch, without blocking exits', async () => {
    const person = newPerson();
    const subAccount = address();
    const run = await newRow(person, { state: 'running', subAccount });
    const terms = { ...termsFor(run), endsAt: new Date(Date.now() + 3600000) };
    const account = { venueId: person.venueId, subAccount };
    expect(await first.begin(terms, LIMITS, account)).toBe('stored');
    expect(await second.begin(termsFor(run), LIMITS, account)).toBe('different');
    expect(endOf(await second.terms(run))).toEqual(terms.endsAt);
    const before = await ask(first, opening(run, '1', '1'), person);
    if (before.is !== 'admitted') throw new Error(before.is);
    await db.sql`UPDATE trade.quant_signal_runs SET ends_at=clock_timestamp() WHERE user_id=${run.userId} AND run_id=${run.runId}`;
    expect(await second.mayLeave(before.order)).toBe(false);
    expect((await ask(first, opening(run, '2', '1'), person)).is).toBe('not_running');
    const out = await second.admitClosing(closing(run, '3'), person, { seen: await second.ordersSeen(run) });
    if (out.is !== 'admitted') throw new Error(out.is);
    expect(await first.mayLeave(out.order)).toBe(true);
  });

  const closing = (run: RunKey, step: string): NewOrder => ({
    ...opening(run, step, '1'),
    actionKey: `algo:order:${run.runId}:${step}:close`,
    side: 'sell',
    reduceOnly: true,
    stopPrice: null,
    lossAtStop: null,
  });

  async function ask(
    store: SignalStore,
    order: NewOrder,
    person: PersonKey,
    { day = ZERO, limit = null as Amount | null, revision = undefined as string | undefined, readAt = T0, now = T0 } = {},
  ): Promise<Admitted> {
    const held = await store.limits(order, now);
    if (!held) throw new Error('no limits');
    const whole: PersonFigures = { limit, reached: false, day, lossAtStops: ZERO };
    return store.admitOpening(order, person, {
      revision: revision ?? (await store.person(person)).revision,
      limitsVersion: held.version,
      at: readAt,
      now: () => now,
      isStill: () => true,
      judge: ({ ofRun, ...reserved }) =>
        openingRefusal(
          held.limits,
          {
            run: { equity: a('1000'), day: ZERO, total: ZERO, open: [] },
            person: whole,
            reserved: { ...reserved, ofRun: ofRun.map((one) => ({ ...one, marketLeverage: a('40') })) },
          },
          { symbol: order.symbol, notional: a('100'), lossAtStop: order.lossAtStop ?? ZERO, marketLeverage: a('40'), alone: null },
        ),
    });
  }

  // Catches: two runs, or two processes, that each see the last room free and both take it.
  // Catches: two runs of one test, because two devices looked in the same moment and neither saw the other.
  it('stores one run of a test when several begin at once, and each of the others hears which one stands', async () => {
    const person = newPerson();
    const testId = randomUUID();
    const mine = await Promise.all([1, 2, 3, 4].map(async () => newRow(person, { state: 'signing', subAccount: address() })));
    // Whoever has looked goes on once another one has looked as well, or waits for its turn to look.
    let looks = 0;
    const waits = async () =>
      (
        await db.sql`
          SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
            AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`
      ).length > 0;
    const slow = [first, second].map((store) => {
      const look = store.ofSame.bind(store);
      return vi.spyOn(store, 'ofSame').mockImplementation(async (...asked) => {
        const stands = await look(...asked);
        looks += 1;
        while (looks < 2 && !(await waits()));
        return stands;
      });
    });
    const begin = async (run: RunKey, at: number, beside: readonly string[] = []) =>
      (at % 2 === 0 ? first : second).begin({ ...termsFor(run), testId }, LIMITS, {
        venueId: person.venueId,
        subAccount: address(),
        beside,
      });
    const became = await Promise.all(mine.map(async (run, at) => begin(run, at)));
    for (const one of slow) one.mockRestore();
    const stands = mine[became.indexOf('stored')]?.runId;
    expect(became.filter((one) => one === 'stored')).toHaveLength(1);
    expect(became.filter((one) => one !== 'stored')).toEqual([{ stands }, { stands }, { stands }]);
    const [more, last] = mine.filter(({ runId }) => runId !== stands);
    // One more beside the one that they saw, from two devices at once: the other one gets the answer that there are two now.
    const again = await Promise.all([more!, last!].map(async (run, at) => begin(run, at, [stands!])));
    const twice = [more!, last!][again.indexOf('stored')]?.runId;
    expect(again.filter((one) => one !== 'stored')).toEqual([{ stands: twice }]);
    const third = [more!, last!].find(({ runId }) => runId !== twice)!;
    expect(await begin(third, 0, [twice!])).toEqual({ stands });
    expect(await begin(third, 0, [stands!, twice!])).toBe('stored');
  });

  it('lets one of two orders have the last room, however they meet', async () => {
    for (let round = 0; round < 25; round++) {
      const person = newPerson();
      const [a1, b1] = [await newRun(person), await newRun(person)];
      const { revision } = await first.person(person);
      const terms = { limit: a('100'), day: a('-85'), revision };
      const answers = await Promise.all([
        ask(first, opening(a1, '1', '10'), person, terms),
        ask(second, opening(b1, '1', '10'), person, terms),
      ]);
      expect(answers.map((one) => one.is).sort()).toEqual(['admitted', 'stale']);
      // It reads again, as the run does.
      const loser = answers[0]?.is === 'stale' ? opening(a1, '1', '10') : opening(b1, '1', '10');
      expect(await ask(first, loser, person, { ...terms, revision: undefined })).toMatchObject({
        is: 'refused',
        refusal: { limit: 'person_daily_loss' },
      });
      expect((await first.reserved(person)).reduce((sum, o) => add(sum, o.lossAtStop ?? ZERO), ZERO)).toBe(a('10'));
    }
  });

  // Catches: one candle that gives two orders because two processes, or a restart, both act on it.
  it('gives one order for one step, however many ask at once', async () => {
    const person = newPerson();
    const run = await newRun(person);
    const { revision } = await first.person(person);
    const answers = await Promise.all(
      Array.from({ length: 8 }, (_, i) => ask(i % 2 ? first : second, opening(run, '1', '1'), person, { revision })),
    );
    expect(answers.filter((one) => one.is === 'admitted')).toHaveLength(1);
    expect(answers.filter((one) => one.is === 'existing')).toHaveLength(7);
    expect(await first.ordersOf(run)).toHaveLength(1);
  });

  // Catches: an order judged on an account as it was some seconds ago, or under a limit that has been lowered since.
  it('judges nothing on old figures or on a limit that has changed', async () => {
    const person = newPerson();
    const run = await newRun(person);
    expect((await ask(first, opening(run, '1', '1'), person, { now: after(3_001) })).is).toBe('stale');
    const { revision } = await first.person(person);
    const read = { revision, limitsVersion: 1, at: T0, now: () => T0, isStill: () => true, judge: () => null };
    await second.changeLimits(run, { ...LIMITS, dailyLoss: a('1') }, T0);
    expect((await first.admitOpening(opening(run, '1', '1'), person, read)).is).toBe('stale');
    expect(await first.ordersOf(run)).toEqual([]);
  });

  // Catches: room that is given back before anybody has read what became of the order, or that is never given back.
  it('keeps the room of an order until its end is read', async () => {
    const person = newPerson();
    const [run, other] = [await newRun(person), await newRun(person)];
    const limit = a('100');
    const one = await ask(first, opening(run, '1', '95'), person, { limit });
    if (one.is !== 'admitted') throw new Error(one.is);
    expect(await first.mayLeave(one.order)).toBe(true);
    expect((await ask(first, opening(other, '2', '10'), person, { limit })).is).toBe('refused');
    await first.settle(one.order, 'refused', T0);
    expect((await ask(first, opening(other, '2', '10'), person, { limit })).is).toBe('admitted');
  });

  // Catches: a second opening of one run while nobody knows what became of the first, so that both arrive.
  it('lets one opening of a run be on its way, however many processes ask, until its answer is read', async () => {
    const person = newPerson();
    const run = await newRun(person);
    for (let round = 0; round < 25; round++) {
      const asks = [first, second].map((store, at) => ask(store, opening(run, `${round}.${at}`, '1'), person));
      const answers = await Promise.all(asks);
      const through = answers.find((one) => one.is === 'admitted');
      if (through?.is !== 'admitted') throw new Error(JSON.stringify(answers.map((one) => one.is)));
      expect(answers.filter((one) => one.is === 'admitted')).toHaveLength(1);
      expect((await ask(second, opening(run, `${round}.more`, '1'), person)).is).toBe('waits');
      expect(await first.mayLeave(through.order)).toBe(true);
      // It has left, and its answer is still out.
      expect((await ask(second, opening(run, `${round}.more`, '1'), person)).is).toBe('waits');
      await first.settle(through.order, round % 2 ? 'accepted' : 'refused', T0);
    }
    expect((await ask(second, opening(run, 'last', '1'), person)).is).toBe('admitted');
    // Another run of theirs has its own.
    expect((await ask(second, opening(await newRun(person), 'other', '1'), person)).is).toBe('admitted');
  });

  // Catches: an order that ends between the look at the account and the decision: its loss is in neither the figures nor the reservations.
  it('judges nothing on an account that was read before an order ended', async () => {
    const person = newPerson();
    const [one, two] = [await newRun(person), await newRun(person)];
    const sent = await ask(first, opening(one, '1', '95'), person);
    if (sent.is !== 'admitted') throw new Error(sent.is);
    const { revision } = await second.person(person);
    await first.settle(sent.order, 'accepted', T0);
    expect((await ask(second, opening(two, '1', '10'), person, { limit: a('100'), revision })).is).toBe('stale');
  });

  // Catches: an order that was taken back by one process and still sent by another.
  it('either sends an order or takes it back, never both', async () => {
    const person = newPerson();
    const run = await newRun(person);
    for (let round = 0; round < 25; round++) {
      const one = await ask(first, opening(run, String(round), '1'), person);
      if (one.is !== 'admitted') throw new Error(one.is);
      const [left, back] = await Promise.all([first.mayLeave(one.order), second.callOff(one.order)]);
      expect(left).toBe(!back);
      await first.settle(one.order, 'refused', T0);
    }
  });

  // Catches: a run that is stopped without a word that its position is still to be closed, and one that is forgotten after a stop.
  it('remembers after a stop what is left to do', async () => {
    const person = newPerson();
    const run = await newRun(person);
    const waits = async () => (await second.unfinished()).some((one) => one.runId === run.runId);
    const one = await ask(first, opening(run, '1', '1'), person);
    if (one.is !== 'admitted') throw new Error(one.is);
    expect(await first.mayLeave(one.order)).toBe(true);
    expect(await waits()).toBe(false);
    expect(await first.stop(run, { reason: 'daily_loss', at: T0, wantsFlat: true })).toBe(true);
    expect(await second.stop(run, { reason: 'user_stop', at: T0, wantsFlat: false })).toBe(false);
    expect((await runs.find(run.userId, run.runId))?.endReason).toBe('daily_loss');
    await first.wantFlat(run, false);
    expect(await waits()).toBe(true);
    await first.settle(one.order, 'refused', T0);
    expect(await waits()).toBe(false);
  });

  // Catches: an opening that was let through before the stop and leaves after it, or a close that the stop holds back.
  it('turns away with the stop every opening that has not left, and none of the closes', async () => {
    const person = newPerson();
    const [run, slow] = [await newRun(person), await newRun(person)];
    const [waits, left] = [await ask(first, opening(slow, '1', '1'), person), await ask(first, opening(run, '2', '1'), person)];
    const close = await first.admitClosing(closing(run, '3'), person, { seen: await first.ordersSeen(run) });
    if (waits.is !== 'admitted' || left.is !== 'admitted' || close.is !== 'admitted') throw new Error('nothing was let through');
    expect(await second.mayLeave(left.order)).toBe(true);
    for (const one of [run, slow]) await first.stop(one, { reason: 'user_stop', at: T0, wantsFlat: true });
    expect((await first.unsettled(run)).map((one) => one.seq)).toEqual([left.order.seq, close.order.seq]);
    expect(await first.unsettled(slow)).toEqual([]);
    expect(await first.reserved(person)).toHaveLength(1);
    expect(await second.mayLeave(waits.order)).toBe(false);
    expect(await second.mayLeave(close.order)).toBe(true);
    // Stopped some other way, the last look before sending says no as well.
    const other = await newRun(person);
    const one = await ask(first, opening(other, '1', '1'), person);
    if (one.is !== 'admitted') throw new Error(one.is);
    await runs.move(other.userId, other.runId, ['running'], { state: 'stopped', endReason: 'account_frozen', stoppedAt: T0 });
    expect(await second.mayLeave(one.order)).toBe(false);
  });

  // Catches: a stopped run that opens once more, or one that can no longer close.
  it('opens nothing once a run was stopped, and still closes', async () => {
    const person = newPerson();
    const run = await newRun(person);
    await runs.move(run.userId, run.runId, ['running'], { state: 'stopped', endReason: 'daily_loss', stoppedAt: T0 });
    expect((await ask(first, opening(run, '1', '1'), person)).is).toBe('not_running');
    expect((await first.admitClosing(closing(run, '1'), person, { seen: await first.ordersSeen(run) })).is).toBe('admitted');
    // It reserves nothing: it can only make a position smaller.
    expect(await first.reserved(person)).toEqual([]);
  });

  // Catches: two processes that both saw the same position each close it, or close what was opened after that.
  it('lets a close go only while nothing went out or was answered in its market since the look it stands on', async () => {
    const person = newPerson();
    const run = await newRun(person);
    const stale = await second.ordersSeen(run);
    const one = await first.admitClosing(closing(run, '1'), person, { seen: await first.ordersSeen(run) });
    if (one.is !== 'admitted') throw new Error(one.is);
    expect((await second.admitClosing(closing(run, '2'), person, { seen: stale })).is).toBe('stale');
    const beforeItsAnswer = await second.ordersSeen(run);
    await first.settle(one.order, 'accepted', T0);
    expect((await second.admitClosing(closing(run, '2'), person, { seen: beforeItsAnswer })).is).toBe('stale');
    // What it saw of another market says nothing about this one, and its own close there doesn't hold back the next.
    const now = await second.ordersSeen(run);
    expect((await second.admitClosing({ ...closing(run, '4'), symbol: 'ETH-PERP' }, person, { seen: now })).is).toBe('admitted');
    // Two that close all of it still close it once. One that closes some of it waits for the answer of the other.
    expect((await second.admitClosing(closing(run, '2'), person, { seen: now })).is).toBe('admitted');
    const seen = await second.ordersSeen(run);
    expect((await second.admitClosing(closing(run, '3'), person, { seen, isPart: true })).is).toBe('stale');
    for (const waits of await first.unsettled(run)) await first.settle(waits, 'accepted', T0);
    expect((await second.admitClosing(closing(run, '3'), person, { seen: await second.ordersSeen(run), isPart: true })).is).toBe(
      'admitted',
    );
  });

  // Catches: a pace that counts closes, so that a run with many orders can't get out.
  it('counts the orders of the last minute, without the closes', async () => {
    const person = newPerson();
    const run = await newRun(person, { limits: { ...LIMITS, ordersPerMinute: 2 } });
    for (const asks of [
      async () => first.admitClosing(closing(run, '0'), person, { seen: await first.ordersSeen(run) }),
      () => ask(first, opening(run, '1', '1'), person),
      () => ask(first, opening(run, '2', '1'), person),
    ]) {
      const one = await asks();
      if (one.is !== 'admitted') throw new Error(one.is);
      await first.settle(one.order, 'accepted', T0);
    }
    expect(await ask(first, opening(run, '3', '1'), person)).toMatchObject({ is: 'refused', refusal: { limit: 'pace' } });
    expect((await ask(first, opening(run, '3', '1'), person, { now: after(60_000), readAt: after(60_000) })).is).toBe('admitted');
  });

  // Catches: a raise that counts before its day has passed, or one that outlives a lower limit set after it.
  it('lowers at once, raises after 24 hours, and a lower limit ends a raise that still waits', async () => {
    const run = await newRun(newPerson());
    const raised = await first.changeLimits(run, { ...LIMITS, dailyLoss: a('900'), maxOrder: a('50') }, T0);
    expect(raised?.limits).toEqual({ ...LIMITS, maxOrder: a('50') });
    expect(raised?.waiting?.effectiveAt).toEqual(after(RAISE_WAITS_MS));
    expect((await first.limits(run, after(RAISE_WAITS_MS - 1)))?.limits.dailyLoss).toBe(LIMITS.dailyLoss);
    expect((await first.limits(run, after(RAISE_WAITS_MS)))?.limits.dailyLoss).toBe(a('900'));
    await first.changeLimits(run, { ...LIMITS, dailyLoss: a('20') }, after(1000));
    const later = await first.limits(run, after(3 * RAISE_WAITS_MS));
    expect(formatAmount(later?.limits.dailyLoss ?? ZERO)).toBe('20');
    // The maximum per order was lowered to 50 before, so going back to 1,000 waits as well.
    expect((await first.limits(run, after(2000)))?.limits.maxOrder).toBe(a('50'));
  });

  // Catches: two changes at once that leave the looser one standing.
  it('ends with the tightest of two changes made at the same moment', async () => {
    const run = await newRun(newPerson());
    await Promise.all([
      first.changeLimits(run, { ...LIMITS, dailyLoss: a('20') }, T0),
      second.changeLimits(run, { ...LIMITS, dailyLoss: a('30') }, T0),
    ]);
    expect((await first.limits(run, T0))?.limits.dailyLoss).toBe(a('20'));
  });

  // Catches: a second word about a candle that turns the run round.
  it('takes the first word about a candle and stays with it', async () => {
    const run = await newRun(newPerson());
    expect(await first.putSignal(run, { candle: T0, target: 'long' }, T0)).toBe('new');
    expect(await second.putSignal(run, { candle: T0, target: 'long' }, T0)).toBe('same');
    expect(await second.putSignal(run, { candle: T0, target: 'short' }, T0)).toBe('different');
    await first.acted(run, T0, { at: after(5), outcome: 'opened' });
    await second.acted(run, T0, { at: after(9), outcome: 'again' });
    expect(await first.latestSignal(run)).toEqual({ candle: T0, target: 'long', receivedAt: T0, actedAt: after(5), outcome: 'opened' });
  });

  // Catches: a start that is sent twice and quietly takes the limits of the second one.
  it('starts once, and says so when the same run is asked for with other terms', async () => {
    const on = { venueId: 'test-venue', subAccount: address() };
    const run = await newRun(newPerson(), on);
    expect(await second.begin(termsFor(run), LIMITS, on)).toBe('stored');
    expect(await second.begin(termsFor(run), { ...LIMITS, totalLoss: a('501') }, on)).toBe('different');
    expect((await first.limits(run, T0))?.limits).toEqual(LIMITS);
  });

  // Catches: two runs on one account, where each takes the position of the other for its own.
  it('gives an account to one run at a time, and to the next one only when nothing of the last is left', async () => {
    const [person, subAccount] = [newPerson(), address()];
    const run = await newRun(person, { subAccount });
    await expect(newRun(person, { subAccount })).rejects.toThrow('in_use');
    const one = await ask(first, opening(run, '1', '1'), person);
    if (one.is !== 'admitted') throw new Error(one.is);
    expect(await first.mayLeave(one.order)).toBe(true);
    await first.stop(run, { reason: 'user_stop', at: T0, wantsFlat: true });
    await expect(newRun(person, { subAccount })).rejects.toThrow('in_use');
    await first.wantFlat(run, false);
    await expect(newRun(person, { subAccount })).rejects.toThrow('in_use');
    await first.settle(one.order, 'refused', T0);
    const both = await Promise.allSettled([newRun(person, { subAccount }), newRun(person, { subAccount })]);
    expect(both.filter((asked) => asked.status === 'fulfilled')).toHaveLength(1);
  });

  // Catches: the runs or limits of one person that answer to another.
  it('answers only the person a run belongs to', async () => {
    const run = await newRun(newPerson());
    const other = { ...run, userId: randomUUID() };
    expect(await first.terms(other)).toBeNull();
    expect(await first.limits(other, T0)).toBeNull();
    expect(await first.changeLimits(other, LIMITS, T0)).toBeNull();
    expect(await first.ordersOf(other)).toEqual([]);
  });
});
