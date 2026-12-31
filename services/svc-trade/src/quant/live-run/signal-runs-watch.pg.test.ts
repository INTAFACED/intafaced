import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { signalWorld, type SignalWorld } from './signal-runs.testkit.js';

describe('what ends a strategy is looked at every time', () => {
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
    vi.restoreAllMocks();
    for (const one of worlds.splice(0)) one.close();
  });
  afterAll(async () => db?.drop(), 30_000);

  type Run = Awaited<ReturnType<SignalWorld['start']>>;
  const tick = async (w: SignalWorld, times = 1) => {
    for (let look = 0; look < times; look += 1) await w.first.runs.tick();
  };
  const holding = async (w: SignalWorld, over?: Parameters<SignalWorld['start']>[0]) => {
    const run = await w.start(over);
    await w.signal(run, 'long');
    await tick(w);
    expect((await w.look(run.subAccount)).positions).toHaveLength(1);
    return run;
  };
  const tighten = async (w: SignalWorld, run: Run, to: { readonly totalLoss?: string; readonly dailyLoss?: string }) => {
    const held = (await w.first.store.limits(run, w.now()))?.limits;
    if (!held) throw new Error('no limits');
    const { totalLoss = held.totalLoss, dailyLoss = held.dailyLoss } = to;
    const read = (value: string | typeof held.totalLoss) => (typeof value === 'string' ? a(value) : value);
    await w.first.store.changeLimits(run, { ...held, totalLoss: read(totalLoss), dailyLoss: read(dailyLoss) }, w.now());
  };
  const ends = async (w: SignalWorld, run: Run) => {
    await tick(w, 3);
    return { ...(await w.state(run)), holds: (await w.look(run.subAccount)).positions.length };
  };
  const OVER = { state: 'stopped', endReason: 'person_daily_loss', holds: 0 };
  const WIDE = { limits: { dailyLoss: '500', totalLoss: '500' }, signal: { stopPercent: '9' } };

  // Catches: a person who lowers their own limit below what is lost by now, and strategies that go on under the old one.
  it('ends at once under a limit that its person lowered below what is lost', async () => {
    const w = world();
    await w.setPersonLimit('200');
    const runs = [await holding(w, WIDE), await holding(w, WIDE)];
    w.price(58_200);
    w.wait(1_000);
    await tick(w);
    for (const run of runs) expect((await w.state(run))?.state).toBe('running');
    await w.setPersonLimit('30');
    for (const run of runs) expect(await ends(w, run)).toEqual(OVER);
  });

  // Catches: half a minute in which nobody looks while a limit is nearly used up.
  it('looks again within seconds once half of the limit is lost', async () => {
    const w = world();
    await w.setPersonLimit('200');
    const run = await holding(w, WIDE);
    await w.setPersonLimit('50');
    w.price(58_000);
    w.wait(31_000);
    await tick(w);
    expect((await w.state(run))?.state).toBe('running');
    w.price(56_500);
    w.wait(4_000);
    expect(await ends(w, run)).toEqual(OVER);
  });

  // Catches: a strategy that uses room which a trade by hand can still lose down to its stop.
  it.each([
    { handStop: '57000', opens: false },
    { handStop: '59500', opens: true },
    // Without a stop nobody can say how much of it is still to be lost, so it counts at the price of now.
    { handStop: null, opens: true },
  ])('counts what a trade by hand can lose at its stop at $handStop: it opens $opens', async ({ handStop, opens }) => {
    const w = world();
    await w.agree();
    await w.setPersonLimit('100');
    await w.press(w.byHand('buy', '0.03'));
    if (handStop !== null)
      await w.press(w.byHand('sell', '0.03', { reduceOnly: true, trigger: { price: a(handStop), source: 'mark', role: 'stop_loss' } }));
    const run = await w.start({ signal: { stopPercent: '4' } });
    await w.signal(run, 'long');
    await tick(w);
    expect((await w.look(run.subAccount)).positions).toHaveLength(opens ? 1 : 0);
    const said = (await w.first.store.latestSignal(run))?.outcome;
    expect(said).toEqual(opens ? 'opened' : expect.stringContaining('you may lose today with everything you trade'));
  });

  describe('while what it made today can not be read', () => {
    /** It holds something over midnight, and the exchange has no price from when the day began. */
    const overnight = async (over: { readonly limits?: object; readonly signal?: object }) => {
      const w = world({ at: '2026-12-30T23:55:00.000Z' });
      const run = await holding(w, over);
      w.wait(10 * 60_000);
      return { w, run };
    };
    const withoutItsStop = async (w: SignalWorld, run: Run) => {
      const clientOrderKey = `${(await w.first.store.ordersOf(run))[0]?.actionKey}:stop_loss`;
      const { prepared, actionKey } = await w.first.door.prepare(w.person, {
        owner: w.owner,
        subAccount: run.subAccount,
        signer: { role: 'owner', address: w.owner },
        actionKey: `test:cancel:${run.runId}`,
        intent: { kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey },
        removesStop: true,
      });
      await w.first.door.submit(w.person, actionKey, await w.sign(prepared));
    };

    // Catches: one figure that is missing, and with it every other reason to stop goes unseen.
    it('still closes at its loss in total', async () => {
      const { w, run } = await overnight({ signal: { source: 'alert', stopPercent: '9' } });
      await tighten(w, run, { totalLoss: '60' });
      w.price(56_000);
      expect(await ends(w, run)).toEqual({ state: 'stopped', endReason: 'total_loss', holds: 0 });
    });
    it('still closes what stands without a stop', async () => {
      const { w, run } = await overnight({ signal: { source: 'alert', stopPercent: '9' } });
      await withoutItsStop(w, run);
      expect(await ends(w, run)).toEqual({ state: 'stopped', endReason: 'unprotected', holds: 0 });
    });
    it('still closes a strategy that went silent', async () => {
      const w = world({ at: '2026-12-30T23:48:00.000Z' });
      const run = await holding(w, { signal: { stopPercent: '9' } });
      const looks = async (minutes: number) => {
        for (let look = 0; look < minutes; look += 1) {
          w.wait(60_000);
          await tick(w);
        }
      };
      await looks(14);
      expect((await w.state(run))?.state).toBe('running');
      await looks(2);
      expect(await ends(w, run)).toEqual({ state: 'stopped', endReason: 'strategy_failed', holds: 0 });
    });
    it('still closes once its person reached their own limit', async () => {
      const { w, run } = await overnight({ signal: { source: 'alert', stopPercent: '9' } });
      await w.setPersonLimit('50');
      await w.personLimits.noteReached(
        { userId: w.userId, venueId: 'practice', owner: w.owner },
        w.now(),
        new Date(w.now().getTime() - 60_000),
      );
      expect(await ends(w, run)).toEqual(OVER);
    });

    // Catches: a daily limit that watches nothing for a whole day, because the price from when the day began never comes.
    it('closes when the price from midnight is still missing minutes later, and says why', async () => {
      const w = world({ at: '2026-12-30T23:55:00.000Z' });
      const run = await holding(w, { signal: { source: 'alert', stopPercent: '9' } });
      w.wait(5 * 60_000 + 1_000);
      await tick(w, 2);
      w.wait(4 * 60_000);
      await tick(w, 2);
      expect((await w.state(run))?.state).toBe('running');
      w.wait(60_000);
      expect(await ends(w, run)).toEqual({ state: 'stopped', endReason: 'day_unread', holds: 0 });
      expect((await w.said(run)).join('\n')).toContain('nobody could say what was made today');
    });
    it('goes on where the price comes in time, or on the second look', async () => {
      const w = world({ at: '2026-12-30T23:55:00.000Z' });
      const run = await holding(w, { signal: { source: 'alert', stopPercent: '9' } });
      const openAt = new Date('2026-12-30T23:00:00.000Z');
      w.wait(10 * 60_000);
      await tick(w);
      const [px, baseVolume] = [a('60000'), a('1')];
      const value = [{ openAt, openPrice: px, highPrice: px, lowPrice: px, closePrice: px, baseVolume }];
      vi.spyOn(w.venue, 'candles').mockResolvedValue({ venueId: 'practice', asOf: w.now(), value });
      w.wait(10 * 60_000);
      expect(await ends(w, run)).toEqual({ state: 'running', endReason: null, holds: 1 });
    });
    it('ends nothing while nothing is open', async () => {
      const { w, run } = await overnight({ signal: { source: 'alert', stopPercent: '9' } });
      await w.signal(run, 'flat');
      await tick(w);
      w.wait(10 * 60_000);
      expect(await ends(w, run)).toEqual({ state: 'running', endReason: null, holds: 0 });
    });
    // Catches: their own limit for the day that can't be counted, because something else of theirs has no price from midnight.
    it('closes under a limit of its person that nobody can count, and not without one', async () => {
      const w = world({ at: '2026-12-30T23:55:00.000Z' });
      await w.agree();
      await w.press(w.byHand('buy', '0.01'));
      const run = await w.start({ signal: { source: 'alert', stopPercent: '9' } });
      w.wait(6 * 60_000);
      await w.signal(run, 'long');
      await tick(w);
      expect((await w.look(run.subAccount)).positions).toHaveLength(1);
      w.wait(5 * 60_000);
      expect(await ends(w, run)).toEqual({ state: 'running', endReason: null, holds: 1 });
      await w.setPersonLimit('100');
      expect(await ends(w, run)).toEqual({ state: 'stopped', endReason: 'day_unread', holds: 0 });
    });
    // Catches: one that began today closed for a figure that its own day doesn't need: all it made since it began is its day.
    it('goes on under its own limit on the day it began, and still stops there', async () => {
      const w = world();
      const run = await holding(w, WIDE);
      vi.spyOn(w.venue, 'fundingPayments').mockRejectedValue(new Error('TEST: no answer'));
      await tick(w);
      w.wait(10 * 60_000);
      expect(await ends(w, run)).toEqual({ state: 'running', endReason: null, holds: 1 });
      await tighten(w, run, { dailyLoss: '20' });
      w.price(58_000);
      expect(await ends(w, run)).toEqual({ state: 'stopped', endReason: 'daily_loss', holds: 0 });
    });
    // Catches: one figure of the day that fails for a while, or for one look, taken for a price that never comes.
    it('gives any other figure of the day minutes to come back', async () => {
      const w = world();
      const run = await holding(w, WIDE);
      await w.setPersonLimit('5000');
      const { venue } = w;
      const paid = vi.spyOn(venue, 'fundingPayments').mockRejectedValue(new Error('TEST: no answer'));
      await tick(w);
      w.wait(4 * 60_000);
      await tick(w);
      expect((await w.state(run))?.state).toBe('running');
      paid.mockRestore();
      await tick(w);
      vi.spyOn(venue, 'fundingPayments').mockRejectedValue(new Error('TEST: no answer'));
      w.wait(4 * 60_000);
      await tick(w);
      w.wait(4 * 60_000);
      expect(await ends(w, run)).toMatchObject({ state: 'running', holds: 1 });
      w.wait(60_000);
      expect(await ends(w, run)).toEqual({ state: 'stopped', endReason: 'day_unread', holds: 0 });
    });

    // Catches: a trade that is opened on a day nobody can count.
    it('opens nothing, and gets out when it is told to', async () => {
      const { w, run } = await overnight({ signal: { source: 'alert', stopPercent: '9' } });
      const before = w.orders('place_orders').left;
      await w.signal(run, 'short');
      await tick(w, 3);
      expect(w.orders('place_orders').left).toBe(before);
      expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [] });
      expect((await w.state(run))?.state).toBe('running');
    });
  });

  // Catches: an order whose end can't be read, and its run watches no limit until it can.
  it('still closes at its limit while the end of an order can not be read', async () => {
    const w = world();
    const run = await holding(w, { signal: { stopPercent: '9' } });
    await tighten(w, run, { dailyLoss: '40' });
    vi.spyOn(w.first.store, 'unsettled').mockRejectedValue(new Error('TEST: no answer'));
    w.price(56_500);
    expect(await ends(w, run)).toEqual({ state: 'stopped', endReason: 'daily_loss', holds: 0 });
  });
});
