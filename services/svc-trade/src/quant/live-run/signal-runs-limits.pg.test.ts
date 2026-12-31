import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { compare, formatAmount, parseAmount as a, sub } from '@intafaced/ledger-client/money';
import { VenueRefusalError } from '@intafaced/venue-contracts';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { signalWorld, type SignalWorld } from './signal-runs.testkit.js';

describe('the limits of a strategy that trades by itself, and how it stops', () => {
  let db: TestDatabase;
  const worlds: SignalWorld[] = [];
  const world = (over?: Parameters<typeof signalWorld>[1]) => {
    const made = signalWorld(db.sql, over);
    worlds.push(made);
    return made;
  };
  /** So many minutes in which somebody looks at every run, as the service does. */
  const looks = async (w: SignalWorld, minutes: number, runs = w.first.runs) => {
    for (let look = 0; look < minutes; look += 1) {
      w.wait(60_000);
      await runs.tick();
    }
  };
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterEach(() => {
    for (const one of worlds.splice(0)) one.close();
  });
  afterAll(async () => db?.drop(), 30_000);

  const outcome = async (w: SignalWorld, run: { userId: string; runId: string }) => (await w.first.store.latestSignal(run))?.outcome;

  // Catches: a strategy that loses more in a day than its person allowed, or that goes on after it reached the limit.
  it('reaches $50 in a day, stops, holds nothing, and the books match to the cent', async () => {
    const w = world();
    const run = await w.start({ limits: { dailyLoss: '50' } });
    for (let trade = 0; trade < 12 && (await w.state(run))?.state === 'running'; trade += 1) {
      await w.signal(run, 'long');
      await w.first.runs.tick();
      w.price(59_350);
      await w.first.runs.tick();
      w.price(60_000);
      w.wait(60_000);
    }
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'daily_loss' });
    const end = await w.look(run.subAccount);
    expect(end).toMatchObject({ positions: [], stops: [] });
    const lost = sub(a('1000'), end.equity);
    expect(compare(lost, a('50'))).toBeLessThanOrEqual(0);
    expect(compare(lost, a('35'))).toBeGreaterThan(0);
    expect(formatAmount(end.equity)).toBe(formatAmount(await w.fromTheTrades(run.subAccount, a('1000'))));
    const before = w.sent.length;
    await w.signal(run, 'long');
    await w.first.runs.tick();
    expect(w.sent.length).toBe(before);
  });

  // Catches: a day whose worst loss nobody has put a number on, or a strategy that goes on after the market jumped past its stop. A limit is no
  // guarantee: a stop sells at the next price there is, and after a jump that one is far away. The limit then ends the run, and nothing opens.
  it.each([
    { jump: 'onto its stop, 1%', to: 59_400, atMost: '50', atLeast: '20', ends: null },
    // $2,000 fell 5 percent, and both fees: $52.16 more than the $50 of the day.
    { jump: 'far past its stop, 5%', to: 57_000, atMost: '102.50', atLeast: '100', ends: 'daily_loss' },
  ])('loses no more than its order lost when the market jumps $jump', async ({ to, atMost, atLeast, ends }) => {
    const w = world();
    const run = await w.start({ signal: { orderValue: '2000' }, limits: { dailyLoss: '50', maxOrder: '2500', maxOpen: '2500' } });
    await w.signal(run, 'long');
    await w.first.runs.tick();
    w.price(to);
    await w.first.runs.tick();
    const end = await w.look(run.subAccount);
    expect(end).toMatchObject({ positions: [], stops: [] });
    const lost = sub(a('1000'), end.equity);
    expect(compare(lost, a(atMost))).toBeLessThanOrEqual(0);
    expect(compare(lost, a(atLeast))).toBeGreaterThan(0);
    expect(formatAmount(end.equity)).toBe(formatAmount(await w.fromTheTrades(run.subAccount, a('1000'))));
    expect(await w.state(run)).toMatchObject({ endReason: ends });
    if (ends === null) return;
    w.wait(60_000);
    const before = w.sent.length;
    await w.signal(run, 'long');
    await w.first.runs.tick();
    expect(w.sent.length).toBe(before);
  });

  // Catches: a loss of the desk and of one strategy that the next strategy doesn't know about.
  it.each([
    { stopPercent: '1.8', opens: false },
    { stopPercent: '0.3', opens: true },
  ])(
    'counts the whole person: with about $11 left of $100, a trade whose stop is $stopPercent percent away: $opens',
    async ({ stopPercent, opens }) => {
      const w = world();
      const one = await w.start({ limits: { dailyLoss: '100' }, signal: { stopPercent: '5' } });
      const two = await w.start({ limits: { dailyLoss: '100' }, signal: { stopPercent } });
      await w.signal(one, 'long');
      await w.first.runs.tick();
      await w.press(w.byHand('buy', '0.0365'));
      w.price(58_400);
      await w.press(w.byHand('sell', '0.0365', { reduceOnly: true }));
      w.wait(60_000);
      await w.signal(one, 'flat');
      await w.first.runs.tick();
      await w.setPersonLimit('100');
      await w.signal(two, 'long');
      await w.first.runs.tick();
      const { positions } = await w.look(two.subAccount);
      expect({ opens: positions.length === 1, said: await outcome(w, two) }).toEqual({
        opens,
        said: opens ? 'opened' : expect.stringContaining('you may lose today with everything you trade'),
      });
    },
  );

  // Catches: a day that never turns, or a limit in total that turns with it.
  it('may lose again on the next day, and never more than its total', async () => {
    const w = world({ at: '2026-12-30T23:50:00.000Z' });
    const run = await w.start({ limits: { dailyLoss: '1000', totalLoss: '40' }, signal: { source: 'alert', stopPercent: '1.5' } });
    await w.setPersonLimit('25');
    const lose = async () => {
      await w.signal(run, 'long');
      await w.first.runs.tick();
      const said = await outcome(w, run);
      w.price(59_050);
      await w.first.runs.tick();
      w.price(60_000);
      w.wait(5 * 60_000);
      return said;
    };
    expect(await lose()).toBe('opened');
    expect(await lose()).toContain('you may lose today with everything you trade');
    expect(await lose()).toBe('opened');
    expect((await w.state(run))?.state).toBe('running');
    expect(await lose()).toContain('of the $40 this run may lose in total');
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'total_loss' });
  });

  // Catches: two strategies that each see the last room of a person as free and both take it.
  it('gives the last room of a person to one of two strategies that ask at the same moment', async () => {
    const w = world();
    const [one, two] = [await w.start({ signal: { stopPercent: '4' } }), await w.start({ signal: { stopPercent: '4' } })];
    const [first, second] = [w.process({ only: () => one }), w.process({ only: () => two })];
    await w.setPersonLimit('60');
    await Promise.all([w.signal(one, 'long'), w.signal(two, 'long')]);
    await Promise.all([first.runs.tick(), second.runs.tick()]);
    await w.first.runs.tick();
    const open = [...(await w.look(one.subAccount)).positions, ...(await w.look(two.subAccount)).positions];
    expect(open).toHaveLength(1);
  });

  // Catches: a day that is over for the person while a strategy of theirs goes on losing, or opens once more because the price came back.
  it('closes what it holds once the person reached their limit, leaves alone what they opened by hand, and nothing opens for the day', async () => {
    const w = world();
    const run = await w.start({ signal: { stopPercent: '5' } });
    await w.setPersonLimit('60');
    await w.signal(run, 'long');
    await w.first.runs.tick();
    await w.press(w.byHand('buy', '0.05'));
    w.price(59_000);
    w.wait(31_000);
    await w.first.runs.tick();
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'person_daily_loss' });
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [] });
    expect((await w.look(null)).positions).toEqual([{ side: 'long', size: '0.05' }]);
    // One that they start later that day has nothing to close. It waits for the next day.
    w.price(60_400);
    const later = await w.start();
    w.wait(29_000);
    await w.signal(later, 'short');
    for (let look = 0; look < 2; look += 1) await w.first.runs.tick();
    expect(await outcome(w, later)).toBe('not opened: you reached your own limit of $60 for today');
    expect((await w.look(later.subAccount)).positions).toEqual([]);
    expect((await w.state(later))?.state).toBe('running');
  });

  // Catches: a position whose stop is gone, and nobody notices.
  it('closes a position that stands without its stop', async () => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    await w.first.runs.tick();
    const stop = `${(await w.first.store.ordersOf(run))[0]?.actionKey}:stop_loss`;
    const { prepared, actionKey } = await w.first.door.prepare(w.person, {
      owner: w.owner,
      subAccount: run.subAccount,
      signer: {
        role: 'owner',
        address: w.owner,
      },
      actionKey: `test:cancel:${run.runId}`,
      intent: {
        kind: 'cancel_order',
        symbol: 'BTC-PERP',
        clientOrderKey: stop,
      },
      removesStop: true,
    });
    await w.first.door.submit(w.person, actionKey, await w.sign(prepared));
    expect((await w.look(run.subAccount)).stops).toEqual([]);
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'unprotected' });
    expect((await w.look(run.subAccount)).positions).toEqual([]);
  });

  // Catches: a strategy that went silent with a position open, or an alert that is stopped for being quiet, as alerts are.
  it.each([
    { source: 'strategy', ends: { state: 'stopped', endReason: 'strategy_failed' }, left: 0 },
    { source: 'alert', ends: { state: 'running', endReason: null }, left: 1 },
  ])('after 16 quiet minutes a run from a $source is $ends.state', async ({ source, ends, left }) => {
    const w = world();
    const run = await w.start({ signal: { source } });
    await w.signal(run, 'long');
    await w.first.runs.tick();
    await looks(w, 17);
    expect(await w.state(run)).toEqual(ends);
    expect((await w.look(run.subAccount)).positions).toHaveLength(left);
  });

  // Catches: a strategy that is ended for its silence, although nobody could ask it: its permission was gone, or the exchange was away.
  it.each([
    { what: 'its permission was gone', by: 'the same process' },
    { what: 'its permission was gone', by: 'another process' },
    { what: 'the exchange was away', by: 'the same process' },
    { what: 'the exchange was away', by: 'another process' },
    { what: 'no process looked at it', by: 'another process' },
    // The first one looked, and was gone before the strategy answered it. What it knew of the time before went with it.
    { what: 'no process looked at it', by: 'the second of two processes' },
  ])('counts no silence while $what, looked at by $by afterwards, and counts it again from then on', async ({ what, by }) => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    await w.first.runs.tick();
    const away = what === 'the exchange was away' ? vi.spyOn(w.venue, 'positions').mockRejectedValue(new Error('TEST: no answer')) : null;
    const isGone = what === 'its permission was gone';
    if (isGone) await w.first.live.move(run.userId, run.runId, ['running'], { permissionUntil: w.now() });
    for (let look = 0; look < 30; look += 1) {
      w.wait(50_000);
      if (away || isGone) await w.first.runs.tick();
    }
    away?.mockRestore();
    const r = (await w.first.live.find(run.userId, run.runId))!;
    if (isGone) {
      const prompt = await w.first.runs.renew(w.person, run.runId, null);
      await w.first.runs.renew(w.person, run.runId, { actionKey: prompt!.actionKey, signature: await w.sign(prompt!.prepared) });
      expect((await w.first.live.find(run.userId, run.runId))?.agentAddress).not.toBe(r.agentAddress);
    }
    w.wait(10_000);
    if (by === 'the second of two processes') {
      await w.process().runs.tick();
      w.wait(2_000);
    }
    const { runs } = by === 'the same process' ? w.first : w.process();
    await runs.tick();
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
    expect((await w.look(run.subAccount)).positions).toHaveLength(1);
    await looks(w, 17, runs);
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'strategy_failed' });
    expect((await w.look(run.subAccount)).positions).toEqual([]);
  });

  // Catches: a strategy that is ended for its silence, and what it holds closed, because our own process stood still in the middle of a look.
  it.each(['before it noted that it looked', 'after that'])('counts no silence while a look stood still for hours %s', async (where) => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    await w.first.runs.tick();
    await looks(w, 2);
    const { live, store } = w.first;
    const [beat, limits] = [live.beat.bind(live), store.limits.bind(store)];
    if (where === 'after that')
      vi.spyOn(store, 'limits').mockImplementationOnce(async (...asked) => {
        w.wait(5 * 60 * 60_000);
        return limits(...asked);
      });
    else
      vi.spyOn(live, 'beat').mockImplementationOnce(async (...asked) => {
        w.wait(5 * 60 * 60_000);
        return beat(...asked);
      });
    await w.first.runs.tick();
    await w.first.runs.tick();
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
    expect((await w.look(run.subAccount)).positions).toHaveLength(1);
    // From then on it is asked again, and its silence counts.
    await looks(w, 17);
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'strategy_failed' });
  });

  it('notices that a strategy went silent also while the exchange misses a look now and then', async () => {
    // Catches: a single look that fails and begins the count anew, so that whoever is silent is never noticed.
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    await w.first.runs.tick();
    const positions = w.venue.positions.bind(w.venue);
    let isAway = false;
    vi.spyOn(w.venue, 'positions').mockImplementation(async (of) => {
      if (isAway) throw new Error('TEST: no answer');
      return positions(of);
    });
    for (let look = 0; look < 48; look += 1) {
      w.wait(20_000);
      isAway = look % 3 === 0;
      await w.first.runs.tick();
    }
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'strategy_failed' });
    expect((await w.look(run.subAccount)).positions).toEqual([]);
  });

  // Catches: a run that wakes up after days and trades on as if nothing had been.
  it('ends a run that nobody could run for more than a day, and closes what it held', async () => {
    const w = world();
    const run = await w.start({ signal: { source: 'alert' } });
    await w.signal(run, 'long');
    await w.first.runs.tick();
    w.wait(25 * 60 * 60_000);
    await w.process().runs.tick();
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'service_away' });
    expect((await w.look(run.subAccount)).positions).toEqual([]);
  });

  it('closes an open position at the chosen end after a restart, with venue permission still active', async () => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    await w.first.runs.tick();
    expect((await w.look(run.subAccount)).positions).toHaveLength(1);
    await db.sql`UPDATE trade.quant_signal_runs SET ends_at=${w.now()} WHERE user_id=${run.userId} AND run_id=${run.runId}`;
    await w.process().runs.tick();
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'end_time' });
    expect((await w.look(run.subAccount)).positions).toEqual([]);
  });

  // Catches: a stop that says "stopped" and leaves something open without a word, or a person who can't choose to keep it.
  it('keeps the position with its stop when the person says so, and closes it when they ask for that later', async () => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    await w.first.runs.tick();
    for (let press = 1; press <= 3; press += 1) await w.first.runs.stop(w.person, run.runId, { seq: press, positions: 'keep' });
    await w.first.runs.tick();
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [{ side: 'long' }], stops: [{ side: 'sell' }] });
    expect((await w.said(run)).filter((line) => line.startsWith('stopped'))).toEqual([
      'stopped: You stopped it. What is open stays open, with its stop at the exchange.',
    ]);
    for (let press = 1; press <= 3; press += 1) await w.first.runs.liquidate(w.person, run.runId, { seq: press });
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [], fills: { length: 2 } });
  });

  // Catches: a run that the risk desk holds back, and with it the limits that would have closed it.
  it('still closes at its limit while it is held back from opening', async () => {
    const w = world();
    const held = w.process({ halted: true });
    const run = await w.start({ limits: { dailyLoss: '30' }, signal: { stopPercent: '2.5' } });
    await w.signal(run, 'long');
    await held.runs.tick();
    expect(await outcome(w, run)).toBe('not opened: this run is held back right now');
    w.wait(60_000);
    await w.signal(run, 'long');
    await w.first.runs.tick();
    expect((await w.look(run.subAccount)).positions).toHaveLength(1);
    // Its stop is taken away, so only the limit is left.
    w.price(58_100);
    for (let look = 0; look < 3; look += 1) await held.runs.tick();
    expect((await w.state(run))?.state).toBe('stopped');
    expect((await w.look(run.subAccount)).positions).toEqual([]);
  });

  // Catches: a strategy that goes on by itself after its person froze the account, because the exchange was away until the freeze was lifted again.
  it.each([{ by: 'a look' }, { by: 'the word of the freeze' }, { by: 'that word, which came only after it was lifted' }])(
    'ends with a freeze that was lifted before the exchange answered, told by $by',
    async ({ by }) => {
      const w = world();
      const run = await w.start();
      await w.signal(run, 'long');
      await w.first.runs.tick();
      const away = (['positions', 'openOrders', 'accountSummary'] as const).map((read) =>
        vi
          .spyOn(w.venue, read)
          .mockRejectedValue(new VenueRefusalError({ venueId: 'practice', code: 'venue_down', detail: 'TEST: no answer' })),
      );
      if (!by.startsWith('that')) w.freeze.frozenUsers.add(w.userId);
      if (by === 'a look') await w.first.runs.tick();
      else await w.first.runs.applySelfFreeze(w.userId);
      w.freeze.frozenUsers.clear();
      for (const one of away) one.mockRestore();
      const before = w.sent.length;
      w.wait(60_000);
      await w.signal(run, 'short');
      for (let look = 0; look < 2; look += 1) await w.first.runs.tick();
      expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'account_frozen' });
      expect((await w.first.live.find(run.userId, run.runId))?.permission).toBe('revoked');
      expect(w.sent.length).toBe(before);
      expect(await w.look(run.subAccount)).toMatchObject({ positions: [{ side: 'long' }], stops: [{ side: 'sell' }] });
    },
  );

  // Catches: a frozen account on which something is still sent.
  it('sends nothing for a frozen account, and leaves the stop where it is', async () => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    await w.first.runs.tick();
    w.freeze.frozenUsers.add(w.userId);
    const before = w.sent.length;
    w.wait(60_000);
    await w.signal(run, 'short');
    for (let look = 0; look < 2; look += 1) await w.first.runs.tick();
    expect(w.sent.length).toBe(before);
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'account_frozen' });
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [{ side: 'long' }], stops: [{ side: 'sell' }] });
  });
});
