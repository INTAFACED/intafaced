import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { MemoryEventBus, type PayloadOf } from '@intafaced/events';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { observePositions } from './assistant-positions.js';
import { busRunEnded, tellEnded } from './run-ended-notice.js';
import { signalWorld, type SignalWorld } from './signal-runs.testkit.js';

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

const reachesItsLimit = async (w: SignalWorld) => {
  const run = await w.start({ limits: { dailyLoss: '20' } });
  await w.signal(run, 'long');
  await w.first.runs.tick();
  w.price(57_000);
  await w.first.runs.tick();
  expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'daily_loss' });
  return run;
};

// Catches: a strategy that stops while its person is away and says nothing, one that says it again and again, and a notice lost with its process.
it('tells the person once that their strategy stopped by itself, also when the first word is lost', async () => {
  const w = world();
  const run = await reachesItsLimit(w);
  const said: PayloadOf<'strategyRunEnded'>[] = [];
  await tellEnded(db.sql, async () => Promise.reject(new Error('TEST: nobody takes it')), w.now);
  const tell = async (one: PayloadOf<'strategyRunEnded'>) => void said.push(one);
  for (let look = 0; look < 3; look += 1) await tellEnded(db.sql, tell, w.now);
  expect(said).toEqual([
    {
      endKey: `strategy-run-ended:${run.runId}`,
      userId: run.userId,
      runId: run.runId,
      name: 'TEST trend',
      symbol: 'BTC-PERP',
      reason: 'daily_loss',
      endedAt: expect.any(String),
    },
  ]);
});

// Catches: a notice about something the person did themselves, or about a strategy that still trades.
it('says nothing about a strategy that runs or that its person stopped, and one that fails holds up no other', async () => {
  const [mine, other, stopped, runs] = [world(), world(), world(), world()];
  const ended = [await reachesItsLimit(mine), await reachesItsLimit(other)];
  const own = await stopped.start();
  await stopped.first.runs.all(stopped.person, { closes: true });
  expect((await stopped.state(own))?.endReason).toBe('user_stop');
  await runs.start();
  const said: string[] = [];
  let fails = true;
  const tell = async ({ runId }: PayloadOf<'strategyRunEnded'>) => {
    if (fails && runId === ended[0]?.runId) throw new Error('TEST: not this one');
    said.push(runId);
  };
  await tellEnded(db.sql, tell, mine.now);
  expect(said).toEqual([ended[1]?.runId]);
  fails = false;
  await tellEnded(db.sql, tell, mine.now);
  expect(said).toEqual([ended[1]?.runId, ended[0]?.runId]);
});

it('reads both positions and orders again before reporting that the practice account is clear', async () => {
  const w = world();
  const run = await w.start();
  await w.signal(run, 'long');
  await w.first.runs.tick();
  expect(await w.first.signals.exposureAtStop(run.userId, run.runId)).toBe('unknown');
  const running = await w.first.live.find(run.userId, run.runId);
  if (!running) throw new Error('expected a running strategy');
  await w.first.signals.stop(running, 'end_time', true);
  expect(await w.first.signals.exposureAtStop(run.userId, run.runId)).toBe('closing');
  const opening = (await w.first.store.ordersOf(run)).find((order) => !order.reduceOnly);
  if (!opening) throw new Error('expected an entry');
  vi.spyOn(w.first.store, 'unsettled').mockResolvedValueOnce([opening]);
  expect(await w.first.signals.exposureAtStop(run.userId, run.runId)).toBe('unknown');
  for (let i = 0; i < 3; i++) await w.first.runs.tick();
  expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [] });
  expect(await w.first.signals.exposureAtStop(run.userId, run.runId)).toBe('closed');
  expect(await w.first.signals.exposureAtStop(run.userId + '-other', run.runId)).toBe('unknown');
});

// Catches: "What it held is being closed" about an idea whose next trade no longer fitted into its limit, while it held nothing.
it('says that nothing is open where an idea reached its limit between two trades', async () => {
  const w = world();
  const run = await w.start({ limits: { dailyLoss: '1000', totalLoss: '25' }, signal: { source: 'alert', stopPercent: '1.5' } });
  await w.signal(run, 'long');
  await w.first.runs.tick();
  w.price(59_050);
  await w.first.runs.tick();
  w.price(60_000);
  w.wait(5 * 60_000);
  await w.signal(run, 'long');
  await w.first.runs.tick();
  expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'total_loss' });
  expect((await w.first.store.latestSignal(run))?.outcome).toMatch(
    /^not opened: this trade can lose \$\d+\.\d\d, and \$\d+\.\d\d is left of the \$25 you let it lose in total$/,
  );
  const bus = new MemoryEventBus('svc-trade');
  await tellEnded(db.sql, busRunEnded(bus, w.first.signals), w.now);
  const mine = bus.emitted('strategyRunEnded').filter(({ payload }) => payload.runId === run.runId);
  expect(mine.map(({ payload }) => payload.exposure?.state)).toEqual(['closed']);
});

it('keeps checking after a manual stop until the practice exchange confirms the close, then rests', async () => {
  const w = world();
  const start = w.asked(await w.account('1000'));
  const run = await w.begin({ ...start, runId: '11111111-0000-8000-8000-000000000001' });
  await w.signal(run, 'long');
  await w.first.runs.tick();
  const live = await w.first.live.find(run.userId, run.runId);
  if (!live) throw new Error('missing run');
  await w.first.signals.stop(live, 'user_stop', true);
  const reports: PayloadOf<'assistantRunObserved'>[] = [];
  const check = () => observePositions(db.sql, w.first.signals, { now: w.now, tell: async (report) => void reports.push(report) });
  await check();
  expect(reports).toMatchObject([{ reason: 'user_stop', exposure: { state: 'closing' } }]);
  for (let i = 0; i < 3; i++) await w.first.runs.tick();
  w.wait(10000);
  await check();
  w.wait(10000);
  await check();
  expect(reports.map((r) => r.exposure.state)).toEqual(['closing', 'closed']);
});
