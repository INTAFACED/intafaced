import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import { principalFor } from '../../spot/testing.js';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { strategySwitch } from '../../venue/by-itself.js';
import { EverythingOff } from './everything-off.js';
import { StrategyHaltDesk } from './halts.js';
import { ends } from './run-ends.js';
import { moment, signalWorld, type SignalWorld } from './signal-runs.testkit.js';
import type { LiveRunEndReason } from './store.js';

const [FOUNDER, OTHER_FOUNDER] = ['33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'];

type Process = SignalWorld['first'];
type Run = Awaited<ReturnType<SignalWorld['start']>>;
/** One way in which a run ends. `before`: what has to be so for it, and it changes nothing by itself. */
interface Way {
  readonly what: string;
  readonly before?: (w: SignalWorld, run: Run) => Promise<void> | void;
  readonly by: (on: Process, w: SignalWorld, run: Run) => Promise<unknown>;
  /** Only a look of another process can bring this end while the first one is still at its own. */
  readonly isALook?: true;
}

const recordOf = async (w: SignalWorld, run: Run) => {
  const r = await w.first.live.find(run.userId, run.runId);
  if (!r) throw new Error('no such run');
  return r;
};
const everything = async ({ door, runs }: Process, w: SignalWorld, closes: boolean) =>
  new EverythingOff({ paired: async () => [], byItself: door.byItself, runs, others: [], still: [] }).stop(w.person, { closes }, {});
/** It lost about 12 before, and its person lowers the limit below that. */
const lowers = (limit: 'dailyLoss' | 'totalLoss') => async (w: SignalWorld, run: Run) => {
  const held = await w.first.store.limits(run, w.now());
  if (!held) throw new Error('no limits');
  await w.first.store.changeLimits(run, { ...held.limits, [limit]: a('5') }, w.now());
};
const looks: Way['by'] = async ({ runs }) => runs.tick();
/** The look that finds this waits for the order on its way, or for a position that is open. So the two don't meet, and its last step is taken alone here. */
const writes =
  (reason: LiveRunEndReason): Way['by'] =>
  async ({ signals }, w, run) =>
    signals.stop(await recordOf(w, run), reason, true);

/** Every end there is. A new reason makes this incomplete, and then it doesn't compile. */
const ENDS: Record<Exclude<LiveRunEndReason, 'attempts_exhausted'>, readonly Way[]> = {
  user_stop: [
    { what: 'its person stops it', by: async ({ runs }, w, run) => runs.stop(w.person, run.runId, { seq: 1, positions: 'close' }) },
    { what: 'its person stops everything', by: async (on, w) => everything(on, w, false) },
    { what: 'its person stops and closes everything', by: async (on, w) => everything(on, w, true) },
  ],
  liquidated: [{ what: 'its person closes it', by: async ({ runs }, w, run) => runs.liquidate(w.person, run.runId, { seq: 1 }) }],
  account_frozen: [
    { what: 'the word of the freeze comes', by: async ({ runs }, w) => runs.applySelfFreeze(w.userId) },
    {
      what: 'a look finds the account frozen',
      before: (w) => void w.freeze.frozenUsers.add(w.userId),
      by: async (on, w, run) => {
        await looks(on, w, run);
        // Lifted again before the first process goes on, so that nothing but the end holds it back.
        w.freeze.frozenUsers.clear();
      },
      isALook: true,
    },
  ],
  daily_loss: [{ what: 'it reaches its limit for a day', before: lowers('dailyLoss'), by: looks, isALook: true }],
  total_loss: [{ what: 'it reaches its limit in total', before: lowers('totalLoss'), by: looks, isALook: true }],
  person_daily_loss: [
    { what: 'its person reaches their own limit', before: (w) => w.setPersonLimit('5').then(() => undefined), by: looks, isALook: true },
  ],
  strategy_failed: [{ what: 'its strategy went silent', by: writes('strategy_failed') }],
  end_time: [{ what: 'the chosen end arrived', by: writes('end_time') }],
  service_away: [{ what: 'nobody ran it for more than a day', before: (w) => w.wait(25 * 60 * 60_000), by: looks, isALook: true }],
  unprotected: [{ what: 'its position stood without a stop', by: writes('unprotected') }],
  day_unread: [{ what: 'nobody can say what was made today', by: writes('day_unread') }],
  trader_over: [{ what: 'the trader it copies is gone', by: writes('trader_over') }],
  trader_unread: [{ what: 'nobody can say what the trader holds', by: writes('trader_unread') }],
};
const WAYS = Object.entries(ENDS).flatMap(([reason, ways]) => ways.map((way) => ({ reason, ...way })));

describe('however a run ends, an order that is on its way opens nothing any more', () => {
  let db: TestDatabase;
  const worlds: SignalWorld[] = [];
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterEach(() => {
    vi.restoreAllMocks();
    for (const one of worlds.splice(0)) one.close();
  });
  afterAll(async () => db?.drop(), 30_000);

  /** It lost a trade before, and now it is about to open the next one. Nothing is open. */
  const about = async () => {
    const w = signalWorld(db.sql);
    worlds.push(w);
    const run = await w.start();
    await w.signal(run, 'long');
    await w.first.runs.tick();
    w.price(59_400);
    w.wait(60_000);
    await w.signal(run, 'flat');
    await w.first.runs.tick();
    w.price(60_000);
    w.wait(60_000);
    expect((await w.look(run.subAccount)).positions).toEqual([]);
    await w.signal(run, 'long');
    return { w, run, left: w.orders('place_orders').left };
  };
  /** The first process waits: `deciding` in the middle of its look, or `sending` with its order decided and signed, right before that is stored. */
  const held = (w: SignalWorld, at: 'deciding' | 'sending') => {
    const [reached, goes] = [moment(), moment()];
    let isFirst = true;
    const stand = async () => {
      if (!isFirst) return;
      isFirst = false;
      reached.now();
      await goes.is;
    };
    if (at === 'deciding') {
      const book = w.venue.book.bind(w.venue);
      vi.spyOn(w.venue, 'book').mockImplementation(async (...asked) => {
        await stand();
        return book(...asked);
      });
    } else {
      const { door } = w.first;
      const submit = door.submit.bind(door);
      vi.spyOn(door, 'submit').mockImplementation(async (...sent) => {
        await stand();
        return submit(...sent);
      });
    }
    return { reached: reached.is, goes: goes.now };
  };
  const opened = async (w: SignalWorld, run: Run) => ({
    left: w.orders('place_orders').left,
    open: (await w.look(run.subAccount)).positions.length,
  });

  // The control: without an end that same order opens.
  it.each(['deciding', 'sending'] as const)('opens it where nothing ends the run while it is %s', async (at) => {
    const { w, run, left } = await about();
    const order = held(w, at);
    const look = w.first.runs.tick();
    await order.reached;
    order.goes();
    await look;
    expect(await opened(w, run)).toEqual({ left: left + 1, open: 1 });
  });

  // Catches: a position that opens after a run is over, because one of its ends didn't turn away what was on its way, or waited for the look that sends it.
  for (const { reason, what, before, by, isALook } of WAYS)
    it.each(['deciding', 'sending'] as const)(`${reason}: ${what}, while an order is %s`, async (at) => {
      const { w, run, left } = await about();
      const order = held(w, at);
      const look = w.first.runs.tick();
      await order.reached;
      await before?.(w, run);
      // The beta is one process, and there the look that sends holds the lock of the run.
      await by(isALook ? w.process() : w.first, w, run);
      expect(await w.state(run)).toEqual({ state: 'stopped', endReason: reason });
      order.goes();
      await look;
      await w.process().runs.tick();
      expect(await opened(w, run)).toEqual({ left, open: 0 });
    });

  // Catches: a position that opens after the risk desk stopped a strategy, because its look had asked for that before. Restored, it trades again.
  for (const how of ['this one', 'all of them'] as const)
    it.each(['deciding', 'sending'] as const)(`opens nothing after ${how} was halted while an order is %s`, async (at) => {
      const { w, run, left } = await about();
      const { strategyId } = await recordOf(w, run);
      const approvals = { consume: async () => ({ ok: true as const, approverId: OTHER_FOUNDER, requesterId: FOUNDER }) };
      const { byItself } = w.first.door;
      const desk = new StrategyHaltDesk({ sql: db.sql, approvals, byItself, now: w.now });
      const [asks, confirms] = [
        principalFor(FOUNDER, ['admin:read', 'admin:write']),
        principalFor(OTHER_FOUNDER, ['admin:read', 'admin:write']),
      ];
      const [requestId, reason] = [randomUUID(), 'TEST the venue misprices BTC'];
      const order = held(w, at);
      const look = w.first.runs.tick();
      await order.reached;
      if (how === 'this one') await desk.halt(asks, { requestId, userId: run.userId, strategyId, reason });
      else {
        await desk.propose(asks, { requestId, op: 'halt_all', haltId: null, reason, approvalId: 'approval-1' });
        await desk.confirm(confirms, { requestId, operationId: 'confirm-1' });
      }
      order.goes();
      await look;
      expect(await opened(w, run)).toEqual({ left, open: 0 });
      expect((await w.state(run))?.state).toBe('running');
      const restores = randomUUID();
      await desk.propose(asks, { requestId: restores, op: 'restore_all', haltId: null, reason, approvalId: 'approval-2' });
      await desk.confirm(confirms, { requestId: restores, operationId: 'confirm-2' });
      w.wait(60_000);
      await w.signal(run, 'long');
      await w.first.runs.tick();
      expect(await opened(w, run)).toEqual({ left: left + 1, open: 1 });
    });

  // Catches: "stopped" pressed in the moment in which a start begins to trade, and a strategy that trades on.
  it.each(['before', 'during'] as const)('stops a start that is stopped $0 its last signature', async (when) => {
    const w = signalWorld(db.sql);
    worlds.push(w);
    const request = w.asked(await w.account('1000'));
    const run = { userId: w.userId, runId: request.runId, subAccount: request.subAccount };
    const { next } = await w.first.runs.start(w.person, {}, request, 'DE');
    if (!next?.prepared) throw new Error('nothing to sign');
    const signature = await w.sign(next.prepared);
    const stopping = w.process();
    if (when === 'during') {
      const terms = stopping.store.terms.bind(stopping.store);
      vi.spyOn(stopping.store, 'terms').mockImplementationOnce(async (...asked) => {
        await w.first.runs.submit(w.person, run.runId, next.actionKey, signature);
        return terms(...asked);
      });
    }
    const said = await stopping.runs.stop(w.person, run.runId, { seq: 1, positions: 'close' });
    expect(said).toMatchObject({ state: when === 'during' ? 'stopped' : 'ended', endReason: 'user_stop' });
    if (when === 'before') await expect(w.first.runs.submit(w.person, run.runId, next.actionKey, signature)).rejects.toThrow();
    await w.signal(run, 'long');
    await w.first.runs.tick();
    expect(await opened(w, run)).toEqual({ left: 0, open: 0 });
  });

  // Catches: an order that was decided after the first "off" and before the end stood written. It had counted that "off" already.
  it('turns away an order that is decided while its end is being written', async () => {
    const { w, run } = await about();
    const { byItself } = w.first.door;
    const r = await recordOf(w, run);
    const isOn = async () => (await recordOf(w, run)).state === 'running';
    let decided: Awaited<ReturnType<typeof byItself.decide>> = null;
    await ends(byItself, r, async () => {
      decided = await byItself.decide(run.userId, strategySwitch(run), isOn);
      await w.first.live.move(run.userId, run.runId, ['running'], { state: 'stopped', endReason: 'user_stop' });
    });
    const intent = w.byHand('buy', '0.01');
    const trade = await (await w.ourKey(null))(intent);
    expect(decided).not.toBeNull();
    expect(await trade.send(decided)).toMatchObject({ definite: true, accepted: false });
    expect((await w.look(null)).positions).toEqual([]);
  });

  // Catches: a strategy that somebody started after they lifted their freeze, ended by the word of that freeze, which came late.
  it.each([
    { now: 'lifted', newer: { state: 'running', endReason: null } },
    { now: 'still on', newer: { state: 'stopped', endReason: 'account_frozen' } },
    { now: 'unreadable', newer: { state: 'stopped', endReason: 'account_frozen' } },
  ])('a late word of a freeze that is $now by then', async ({ now, newer }) => {
    const w = signalWorld(db.sql);
    worlds.push(w);
    const older = await w.start();
    w.wait(60_000);
    const since = w.now();
    w.wait(60_000);
    const later = await w.start();
    if (now === 'still on') w.freeze.frozenUsers.add(w.userId);
    w.freeze.down = now === 'unreadable';
    await w.first.runs.applySelfFreeze(w.userId, since);
    expect(await w.state(older)).toEqual({ state: 'stopped', endReason: 'account_frozen' });
    expect(await w.state(later)).toEqual(newer);
  });

  // Catches: a signal of a strategy that is over, with nothing beside it for ever, because the process ended between the end of its order and its answer.
  it('still says what became of a signal when the process ended right before that', async () => {
    const { w, run } = await about();
    w.wire.submit = async () => ({ definite: false, reason: 'timeout' });
    await w.first.runs.tick();
    w.wire.submit = null;
    await w.first.runs.stop(w.person, run.runId, { seq: 1, positions: 'keep' });
    // The order can't arrive any more, and the look that reads this ends before it says so.
    w.wait(3 * 24 * 60 * 60_000);
    vi.spyOn(w.first.store, 'answerSignals').mockRejectedValue(new Error('TEST: the process ended here'));
    await w.first.runs.tick();
    expect(await w.first.store.unsettled(run)).toEqual([]);
    expect((await w.first.store.latestSignal(run))?.outcome ?? null).toBeNull();
    await w.process().runs.tick();
    expect((await w.first.store.latestSignal(run))?.outcome).toContain('not opened');
    expect((await w.first.store.unfinished()).filter(({ runId }) => runId === run.runId)).toEqual([]);
  });

  // Catches: a start whose last signature arrives with the freeze, and that trades on because the freeze still saw it signing.
  it('ends a start that began to trade in the moment of the freeze', async () => {
    const w = signalWorld(db.sql);
    worlds.push(w);
    const request = w.asked(await w.account('1000'));
    const run = { userId: w.userId, runId: request.runId, subAccount: request.subAccount };
    const { next } = await w.first.runs.start(w.person, {}, request, 'DE');
    if (!next?.prepared) throw new Error('nothing to sign');
    const signature = await w.sign(next.prepared);
    const move = w.first.live.move.bind(w.first.live);
    const freezing = w.process();
    const itsMove = freezing.live.move.bind(freezing.live);
    vi.spyOn(freezing.live, 'move').mockImplementationOnce(async (...asked) => {
      await w.first.runs.submit(w.person, run.runId, next.actionKey, signature);
      return itsMove(...asked);
    });
    await freezing.runs.applySelfFreeze(w.userId);
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'account_frozen' });
    await expect(move(run.userId, run.runId, ['running'], {})).resolves.toMatchObject({ moved: false });
    await w.signal(run, 'long');
    await w.first.runs.tick();
    expect(await opened(w, run)).toEqual({ left: 0, open: 0 });
  });

  // Catches: a new end that is written past the door. What never traded has decided nothing, so the ends of a start and of what is over already stay here.
  it('writes every end of a run that trades through the one door', () => {
    const NEVER_TRADED_OR_OVER = /\[\s*'signing'\s*\]|\[\s*'stopped', 'ended'\s*\]/;
    const found = ['live-runs.ts', 'signal-runs.ts', 'strategy-door.ts', 'halts.ts'].flatMap((file) => {
      const text = readFileSync(path.join(import.meta.dirname, file), 'utf8');
      return [...text.matchAll(/(?:store|live|runs)\.(?:move|stop)\([^;]*?\{[^;]*?(?:endReason|reason[:,]|\.\.\.end\b)/g)].map((one) => ({
        file,
        is: text.slice(Math.max(0, one.index - 90), one.index).includes('ends(') || NEVER_TRADED_OR_OVER.test(one[0]),
        said: one[0].slice(0, 90),
      }));
    });
    expect(found.length).toBeGreaterThanOrEqual(6);
    expect(found.filter((one) => !one.is)).toEqual([]);
  });
});
