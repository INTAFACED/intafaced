import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Context } from '@intafaced/contracts/trpc';
import type { TestDatabase } from '@intafaced/db';
import { moment, signalWorld, type SignalWorld } from '../quant/live-run/signal-runs.testkit.js';
import { createTradeDatabase } from '../trade-database.testkit.js';
import { CopiesSeen } from './account-copy.js';
import { practiceRunsRouter } from './practice-runs.js';
import { ReachedByAccount } from './reached-by-account.js';

describe('a daily limit that was reached on one practice account', () => {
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

  const toldOf = (w: SignalWorld) => new ReachedByAccount(db.sql, w.now);
  const runsOf = (w: SignalWorld, told = toldOf(w)) => {
    const context = { principal: w.person, service: null, region: 'XX', requestId: 'r' } as Context;
    const strategies = (whose: { userId: string; venueId: string; owner: string }) => w.first.store.working(whose);
    const deps = { working: async () => 0, strategies, told };
    const caller = practiceRunsRouter(w.first.door, deps, new CopiesSeen(async () => undefined)).createCaller(context);
    const now = async () => caller.get({ owner: w.owner });
    return {
      now,
      caller,
      again: async () => caller.start({ owner: w.owner, turn: (await now()).turn, start: '10000' }),
      back: async (run: string) => caller.back({ owner: w.owner, turn: (await now()).turn, run }),
    };
  };
  const buys = (w: SignalWorld) => w.press(w.byHand('buy', '0.01'));
  const SHUT = { code: 'trade.daily_loss_limit_reached' };

  /** Their limit is reached by hand while a strategy looks on, and then the price comes back, so that the loss alone would stop nothing. */
  const reached = async (w: SignalWorld) => {
    await w.agree();
    const run = await w.start({ signal: { orderValue: '1000', stopPercent: '5' } });
    await w.setPersonLimit('50');
    await w.press(w.byHand('buy', '0.05'));
    w.price(58_800);
    w.wait(31_000);
    await w.first.runs.tick();
    w.price(60_100);
    await w.press(w.byHand('sell', '0.05', { reduceOnly: true }));
    await w.first.runs.all(w.person, { closes: true }, run.runId);
    await w.first.runs.tick();
    await expect(buys(w)).rejects.toMatchObject(SHUT);
  };

  // Catches: beginning again and coming back on the same day as a way around a limit that was reached: by hand, and with a strategy.
  it('stays reached there for the day, also after a fresh account in between', async () => {
    const w = world();
    await reached(w);
    const { now, again, back } = runsOf(w);
    const { stands: first } = await now();
    const fresh = await again();
    expect(fresh).toMatchObject({ refused: null });
    // A fresh account lost nothing yet, so its day is open.
    await w.setPersonLimit('50');
    await buys(w);
    await w.press(w.byHand('sell', '0.01', { reduceOnly: true }));

    expect(await back(first)).toMatchObject({ refused: null, stands: first });
    await expect(buys(w)).rejects.toMatchObject(SHUT);
    const run = await w.start({ signal: { orderValue: '1000', stopPercent: '1' } });
    w.wait(29_000);
    await w.signal(run, 'long');
    await w.first.runs.tick();
    expect((await w.look(run.subAccount)).positions).toEqual([]);
    expect((await w.first.store.latestSignal(run))?.outcome).toBe('not opened: you reached your own limit of $50 for today');

    // The next day is a new one there too.
    w.wait(24 * 60 * 60 * 1000);
    await buys(w);
  });

  // Catches: a limit that is lifted because the service ended between the exchange's change and its own note.
  it('counts on either account while nobody has said which one stands there', async () => {
    const w = world();
    await reached(w);
    const { now, again } = runsOf(w);
    const { stands: first } = await now();
    await again();
    const told = toldOf(w);
    vi.spyOn(told, 'stands').mockRejectedValue(new Error('TEST: the process ended here'));
    expect(await runsOf(w, told).back(first)).toMatchObject({ stands: first });
    await expect(buys(w)).rejects.toMatchObject(SHUT);
  });

  // Catches: a change that the exchange doesn't make, and a limit of another account that stays behind on this one.
  it('is let go again where the way back was refused', async () => {
    const w = world();
    await reached(w);
    const { now, again, back } = runsOf(w);
    const { stands: first } = await now();
    const fresh = await again();
    await buys(w);
    expect(await back(first)).toMatchObject({ refused: 'still_open', stands: fresh.stands });
    await buys(w);
  });

  // Catches: the same press twice at once, whose second half notes the fresh account's open day on the one that was left.
  it('is kept once under two presses at the same moment', async () => {
    const w = world();
    await reached(w);
    const { now, back } = runsOf(w);
    const { stands: first, turn } = await now();
    const told = toldOf(w);
    const whose = { userId: w.userId, venueId: 'practice', owner: w.owner };
    const { again } = runsOf(w, told);
    await again();
    // The late half of the other press.
    await told.leaves(whose, { from: first, to: null });
    await told.stands(whose, { account: (await now()).stands, isFresh: true });
    expect((await now()).turn).not.toBe(turn);
    await back(first);
    await expect(buys(w)).rejects.toMatchObject(SHUT);
  });

  // Catches: an account that a copy took the place of, so nobody noted how it was left, and that comes back with an open day.
  it('counts where nobody noted how an account was left', async () => {
    const w = world();
    await reached(w);
    const told = toldOf(w);
    const whose = { userId: w.userId, venueId: 'practice', owner: w.owner };
    await told.leaves(whose, { from: 'the copy', to: null });
    await told.stands(whose, { account: 'fresh', isFresh: true });
    await buys(w);
    await told.leaves(whose, { from: 'fresh', to: 'the one before the copy' });
    await told.stands(whose, { account: 'the one before the copy', isFresh: false });
    await expect(buys(w)).rejects.toMatchObject(SHUT);
  });

  // Catches: two tabs that change the account at the same moment, and the slower one lifts a limit that was reached on the one that stands there.
  it.each([
    { slow: 'its own change', at: 'exchange' as const },
    { slow: 'its own note', at: 'note' as const },
  ])('stays reached whichever tab is slower with $slow', async ({ at }) => {
    const w = world();
    await reached(w);
    const { now, caller, again, back } = runsOf(w);
    const { stands: first } = await now();
    await again();
    await buys(w);
    await w.press(w.byHand('sell', '0.01', { reduceOnly: true }));
    const { turn } = await now();
    const [waits, goesOn] = [moment(), moment()];
    if (at === 'exchange') {
      const start = w.venue.startRun.bind(w.venue);
      vi.spyOn(w.venue, 'startRun').mockImplementationOnce(async (...asked) => {
        waits.now();
        await goesOn.is;
        return start(...asked);
      });
      const slow = caller.start({ owner: w.owner, turn, start: '10000' });
      await waits.is;
      expect(await caller.back({ owner: w.owner, turn, run: first })).toMatchObject({ stands: first });
      goesOn.now();
      expect(await slow).toMatchObject({ stands: first });
    } else {
      const told = toldOf(w);
      const stands = told.stands.bind(told);
      vi.spyOn(told, 'stands').mockImplementationOnce(async (...asked) => {
        waits.now();
        await goesOn.is;
        return stands(...asked);
      });
      const slow = runsOf(w, told).again();
      await waits.is;
      expect(await back(first)).toMatchObject({ stands: first });
      goesOn.now();
      await slow;
    }
    expect((await now()).stands).toBe(first);
    await expect(buys(w)).rejects.toMatchObject(SHUT);
    expect((await w.first.store.person({ userId: w.userId, venueId: 'practice', owner: w.owner })).reachedAt).not.toBeNull();
  });

  // Catches: a second press that arrives late and lifts what was reached meanwhile on the very account it began.
  it('stays reached on a fresh account under a late second press', async () => {
    const w = world();
    await w.agree();
    await w.setPersonLimit('50');
    const { now, caller } = runsOf(w);
    await buys(w);
    await w.press(w.byHand('sell', '0.01', { reduceOnly: true }));
    const { turn } = await now();
    const [waits, goesOn] = [moment(), moment()];
    const start = w.venue.startRun.bind(w.venue);
    vi.spyOn(w.venue, 'startRun').mockImplementationOnce(async (...asked) => {
      waits.now();
      await goesOn.is;
      return start(...asked);
    });
    const press = () => caller.start({ owner: w.owner, turn, start: '10000' });
    const slow = press();
    await waits.is;
    const { stands } = await press();
    await reached(w);
    goesOn.now();
    expect(await slow).toMatchObject({ stands });
    for (let more = 0; more < 2; more += 1) {
      w.wait(1_000);
      await toldOf(w).stands({ userId: w.userId, venueId: 'practice', owner: w.owner }, { account: stands, isFresh: true });
      await expect(buys(w)).rejects.toMatchObject(SHUT);
      expect((await w.first.store.person({ userId: w.userId, venueId: 'practice', owner: w.owner })).reachedAt).not.toBeNull();
    }
  });
});
