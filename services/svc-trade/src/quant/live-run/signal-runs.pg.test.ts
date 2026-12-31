import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { compare, formatAmount, parseAmount as a } from '@intafaced/ledger-client/money';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { SqlDailyLossLimitStore } from '../../venue/daily-loss-limit-store.js';
import { Pause, signalWorld, type SignalWorld } from './signal-runs.testkit.js';

/** An answer nobody ever gets. */
const LOST = { definite: false, reason: 'timeout' } as const;

describe('a strategy that trades by itself on practice money', () => {
  let db: TestDatabase;
  const worlds: SignalWorld[] = [];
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
  });
  afterAll(async () => db?.drop(), 30_000);

  // Catches: a candle that is traded twice, an entry without its stop, a turn that leaves the old side open, or a cent that is on no trade.
  it('does not lose the trade or its stop when the optional recorder cannot write', async () => {
    const w = world();
    const run = await w.start();
    vi.spyOn(w.first.store, 'observe').mockRejectedValue(new Error('TEST recorder unavailable'));
    await w.signal(run, 'long');
    await w.first.runs.tick();
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [{ side: 'long' }], stops: [{ side: 'sell' }] });
    expect((await w.first.store.signals(run, 1))[0]?.quote).toBeUndefined();
  });
  it('opens once for a closed candle with its stop, turns, closes, and every cent is on a trade', async () => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    expect(await w.look(run.subAccount)).toMatchObject({
      positions: [{ side: 'long', size: '0.01661' }],
      stops: [{ side: 'sell', size: '0.01661', at: '59400' }],
      fills: { length: 1 },
    });
    await vi.waitFor(async () =>
      expect((await w.first.store.signals(run, 1))[0]?.quote).toMatchObject({
        stale: false,
        bid: { price: '59995', size: '100' },
        ask: { price: '60005', size: '100' },
      }),
    );
    expect(await w.first.store.signals({ ...run, userId: run.userId + '-other' }, 1)).toEqual([]);
    w.wait(60_000);
    w.price(60_500);
    await w.signal(run, 'short');
    await w.first.runs.tick();
    await w.first.runs.tick();
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [{ side: 'short' }], stops: [{ side: 'buy', at: '61105' }] });
    w.wait(60_000);
    await w.signal(run, 'flat');
    await w.first.runs.tick();
    const end = await w.look(run.subAccount);
    expect(end).toMatchObject({ positions: [], stops: [], fills: { length: 4 } });
    expect(formatAmount(end.equity)).toBe(formatAmount(await w.fromTheTrades(run.subAccount, a('1000'))));
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
  });

  // Catches: two processes of the service that each trade the same candle.
  it('sends one order when two processes come to the same candle at the same moment', async () => {
    const w = world();
    const second = w.process();
    const run = await w.start();
    await w.signal(run, 'long');
    await Promise.all([w.first.runs.tick(), second.runs.tick()]);
    await Promise.all([w.first.runs.tick(), second.runs.tick()]);
    expect(w.orders('place_orders')).toEqual({ left: 1, different: 1 });
    w.wait(60_000);
    await w.signal(run, 'flat');
    for (let look = 0; look < 3; look += 1) await Promise.all([w.first.runs.tick(), second.runs.tick()]);
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [], fills: { length: 2 } });
  });

  // Catches: a process that began its look before another one's order, and opens for the next candle beside it.
  it.each([
    ['whose answer is still out', false],
    ['that filled in the meantime', true],
  ])('opens nothing beside an order of another process %s', async (_which, arrives) => {
    const w = world();
    // It has read that nothing is open and nothing is on its way, and then stands still.
    const late = new Pause('UPDATE trade.quant_live_runs SET heartbeat_at = ?, strategy_');
    const second = w.process({ death: late });
    const run = await w.start();
    const looks = second.runs.tick();
    expect(await late.stands(looks)).toBe(true);
    await w.signal(run, 'long');
    if (!arrives) w.wire.submit = async () => LOST;
    await w.first.runs.tick();
    w.wire.submit = null;
    w.wait(60_000);
    await w.signal(run, 'long');
    late.goOn();
    await looks;
    expect(w.orders('place_orders')).toEqual(arrives ? { left: 1, different: 1 } : { left: 0, different: 0 });
    expect(await w.first.store.ordersOf(run)).toHaveLength(1);
  });

  // Catches: an entry that was held up on its way and still opens at the price of a candle that is long over.
  it('has the exchange refuse an entry that arrives after its time, and a close never', async () => {
    const w = world();
    const slow = new Pause('send place_orders');
    const second = w.process({ death: slow });
    const run = await w.start();
    await w.signal(run, 'long');
    const looks = second.runs.tick();
    expect(await slow.stands(looks)).toBe(true);
    w.wait(16_000);
    slow.goOn();
    await looks;
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [], fills: [] });
    expect(await w.first.store.unsettled(run)).toEqual([]);
    w.wait(44_000);
    await w.signal(run, 'long');
    await w.first.runs.tick();
    w.wait(60_000);
    await w.signal(run, 'flat');
    w.wire.submit = async (_prepared, forward) => {
      w.wait(16_000);
      return forward();
    };
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [], fills: { length: 2 } });
  });

  // Catches: a missing answer that is taken for a no, and the order is sent once more.
  it('asks what became of an order whose answer was lost, and opens nothing in between', async () => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    w.wire.submit = async (_prepared, forward) => {
      await forward();
      return LOST;
    };
    await w.first.runs.tick();
    w.wire.submit = null;
    expect(await w.first.store.unsettled(run)).toHaveLength(1);
    // The process ends here, and another one goes on.
    const next = w.process();
    await next.runs.tick();
    expect(await w.first.store.unsettled(run)).toEqual([]);
    expect(w.orders('place_orders')).toEqual({ left: 1, different: 1 });
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [{ side: 'long' }], stops: [{ side: 'sell' }] });
    expect((await w.first.store.latestSignal(run))?.outcome).toBe('opened');
  });

  // Catches: an order that never arrived and is believed to be open, or one that is given up while it can still arrive.
  it('gives up an entry that never arrived only when it can no longer arrive, and does not send it again', async () => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    w.wire.submit = async () => LOST;
    await w.first.runs.tick();
    w.wire.submit = null;
    w.wait(20_000);
    await w.first.runs.tick();
    expect(await w.first.store.unsettled(run)).toHaveLength(1);
    w.wait(160_000);
    await w.first.runs.tick();
    await w.first.runs.tick();
    expect(await w.first.store.unsettled(run)).toEqual([]);
    expect(w.orders('place_orders').left).toBe(0);
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [] });
    await w.signal(run, 'long');
    await w.first.runs.tick();
    expect(w.orders('place_orders')).toEqual({ left: 1, different: 1 });
  });

  // Catches: a close whose request was lost, and the position stays open; or a close that arrives twice and opens the other side.
  it('sends a lost close again as the same signed order, which counts once', async () => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    await w.first.runs.tick();
    w.wait(60_000);
    await w.signal(run, 'flat');
    let tries = 0;
    w.wire.submit = async (_prepared, forward) => {
      tries += 1;
      if (tries === 1) return LOST;
      const answer = await forward();
      await forward();
      return tries === 2 ? LOST : answer;
    };
    for (let look = 0; look < 5; look += 1) await w.first.runs.tick();
    expect(w.orders('place_order').different).toBe(1);
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [], fills: { length: 2 } });
    expect(await w.first.store.unsettled(run)).toEqual([]);
  });

  // Catches: a slow answer, during which another process sends the order again or takes it back.
  it('leaves an order alone while its answer is still on the way to another process', async () => {
    const w = world();
    const second = w.process();
    const run = await w.start();
    await w.signal(run, 'long');
    let answer = () => {};
    let arrived = () => {};
    const isThere = new Promise<void>((resolve) => (arrived = resolve));
    w.wire.submit = async (_prepared, forward) => {
      const outcome = await forward();
      arrived();
      await new Promise<void>((resolve) => (answer = resolve));
      return outcome;
    };
    const slow = w.first.runs.tick();
    await isThere;
    w.wait(30_000);
    await second.runs.tick();
    await second.runs.tick();
    answer();
    await slow;
    expect(w.orders('place_orders')).toEqual({ left: 1, different: 1 });
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [{ side: 'long' }], fills: { length: 1 } });
  });

  // Catches: a fill that arrives while the run is being stopped and stays open, seen by nobody.
  it('closes what fills while it is being stopped', async () => {
    const w = world();
    const second = w.process();
    const run = await w.start();
    await w.signal(run, 'long');
    w.wire.submit = async (_prepared, forward) => {
      w.wire.submit = null;
      expect((await second.runs.stop(w.person, run.runId, { seq: 1 })).state).toBe('stopped');
      return forward();
    };
    await w.first.runs.tick();
    for (let look = 0; look < 3; look += 1) await second.runs.tick();
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [], fills: { length: 2 } });
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'user_stop' });
    expect(await w.first.store.unfinished()).not.toContainEqual({ userId: run.userId, runId: run.runId });
  });

  // Catches: an order that was taken back because it took too long, and leaves after all.
  it('sends nothing that was taken back in the meantime', async () => {
    const w = world();
    const second = w.process();
    const run = await w.start();
    await w.signal(run, 'long');
    const { first } = w;
    const prepare = first.door.prepare.bind(first.door);
    // It is let through and then stands still, before anybody outside of the store has heard of it.
    first.door.prepare = async (...asked) => {
      w.wait(25_000);
      await second.runs.tick();
      return prepare(...asked);
    };
    await first.runs.tick();
    expect(w.orders('place_orders').left).toBe(0);
    expect((await first.store.order(run, `algo:order:${run.runId}:${Date.parse('2026-12-30T12:00:00Z')}:open`))?.state).toBe('refused');
  });

  // Catches: a position that a strategy no longer wants and that stays open, because its word about it was carried out late.
  it('closes what its strategy no longer wants, also when it is too late to open the other way', async () => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'short');
    await w.first.runs.tick();
    expect((await w.look(run.subAccount)).positions).toMatchObject([{ side: 'short' }]);
    w.wait(60_000);
    await w.signal(run, 'long');
    w.wait(40_000);
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    expect((await w.look(run.subAccount)).positions).toEqual([]);
    expect((await w.first.store.latestSignal(run))?.outcome).toBe('not opened: too long after the signal');
  });

  // Catches: an opening judged on a limit of the person's own that they lowered, or that was reached, in the moment between the look and the order.
  it.each([
    { what: 'nothing changes', change: async () => undefined, says: 'opened' },
    {
      what: 'the limit is lowered',
      change: async (w: SignalWorld) => void (await w.setPersonLimit('20')),
      says: 'of the $20 you may lose today with everything you trade',
    },
    {
      what: 'the desk sees it reached',
      change: async (w: SignalWorld) => {
        const since = new Date('2026-12-30T00:00:00Z');
        await new SqlDailyLossLimitStore(db.sql).noteReached({ userId: w.userId, venueId: 'practice', owner: w.owner }, w.now(), since);
      },
      says: 'you reached your own limit of $200 for today',
    },
  ])('reads their own limit again in the step that lets an order through: $what', async ({ change, says }) => {
    const w = world();
    await w.setPersonLimit('200');
    const run = await w.start({
      money: '2000',
      signal: { orderValue: '2000', stopPercent: '5' },
      limits: { maxOrder: '2500', maxOpen: '2500', maxLeverage: '5', dailyLoss: '500', totalLoss: '500' },
    });
    await w.signal(run, 'long');
    const { store } = w.first;
    const admit = store.admitOpening.bind(store);
    let isFirst = true;
    store.admitOpening = async (...asked) => {
      if (isFirst) await change(w);
      isFirst = false;
      return admit(...asked);
    };
    await w.first.runs.tick();
    expect((await store.latestSignal(run))?.outcome).toContain(says);
    expect((await w.look(run.subAccount)).positions).toHaveLength(says === 'opened' ? 1 : 0);
  });

  // Catches: an order for a candle that is long over, at a price nobody tested.
  it('opens nothing for an old candle and nothing at an old price', async () => {
    const w = world();
    const run = await w.start();
    const candle = await w.signal(run, 'long');
    w.wait(40_000);
    await w.first.runs.tick();
    expect((await w.first.store.latestSignal(run))?.outcome).toBe('not opened: too long after the signal');
    expect(await w.first.store.putSignal(run, { candle, target: 'short' }, w.now())).toBe('different');
    expect(w.orders('place_orders').left).toBe(0);
  });

  // Catches: the switch that is off, and a strategy starts, or one that was started goes on.
  it('starts nothing and trades nothing while strategies are off', async () => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    const off = w.process({ signals: false });
    const request = w.asked(await w.account('500'));
    await expect(off.runs.start(w.person, {}, request, 'DE')).rejects.toMatchObject({ code: 'quant.signal_runs_off' });
    expect(await w.first.live.find(w.userId, request.runId)).toBeNull();
    await off.runs.tick();
    expect(w.orders('place_orders').left).toBe(0);
  });

  // Catches: a start whose answer was lost, and the second try is another run.
  it('starts one run however often the same start is asked for, and no second one on its account', async () => {
    const w = world();
    const request = w.asked(await w.account('500'));
    await w.first.runs.start(w.person, {}, request, 'DE');
    const run = await w.begin(request, w.process());
    await expect(w.begin({ ...request, signal: { ...request.signal, stopPercent: '2' } })).rejects.toMatchObject({
      code: 'quant.live_run_reused',
    });
    await expect(w.begin({ ...request, runId: w.asked('').runId })).rejects.toMatchObject({ code: 'quant.signal_account_in_use' });
    expect((await w.first.runs.list(w.person)).filter((one) => one.state === 'running').map((one) => one.runId)).toEqual([run.runId]);
  });

  // Catches: a position that grew, and its close is refused because it is larger than one order may be.
  it('closes a position that is worth more than its largest order by now', async () => {
    const w = world();
    const run = await w.start({ limits: { maxOrder: '1000' } });
    await w.signal(run, 'long');
    await w.first.runs.tick();
    w.wait(60_000);
    w.price(69_000);
    await w.signal(run, 'flat');
    await w.first.runs.tick();
    const end = await w.look(run.subAccount);
    expect(end.positions).toEqual([]);
    expect(compare(end.equity, a('1140'))).toBeGreaterThan(0);
  });
});
