import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { formatAmount, parseAmount as a } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type UserVenuePosition, type VenueSubmitOutcome } from '@intafaced/venue-contracts';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { requestLane } from '../../venue/venue-lane.js';
import { signalWorld, type SignalWorld, type Steps } from './signal-runs.testkit.js';

const MINUTE = 60_000;
const FLAT = { positions: [], stops: [] };
const NO: VenueSubmitOutcome = {
  definite: true,
  accepted: false,
  refusal: { venueId: 'practice', code: 'venue_rejected', detail: 'TEST no' },
  asOf: new Date(0),
};
const LOST: VenueSubmitOutcome = { definite: false, reason: 'timeout' };
const busy = () => new VenueRefusalError({ venueId: 'practice', code: 'venue_down', detail: 'TEST busy', retryAfterSeconds: 10 });

/** A database that fails at one exact step and answers again right after it. Before: nothing was written. After: it was, and nobody hears so. */
class OneFailure implements Steps {
  readonly isDead = false;
  count = 0;
  constructor(
    private readonly at: number,
    private readonly when: 'before' | 'after',
  ) {}
  async step<T>(name: string, does: () => PromiseLike<T>): Promise<T> {
    this.count += 1;
    const isHere = this.count === this.at && !name.startsWith('send');
    const fails = () => Object.assign(new Error('TEST'), { code: this.when === 'before' ? '40P01' : 'CONNECTION_CLOSED' });
    if (isHere && this.when === 'before') throw fails();
    const done = await does();
    if (isHere) throw fails();
    return done;
  }
}

describe('a strategy while the exchange or the database has a bad moment', () => {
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
  const looks = async (w: SignalWorld, times: number, every = 3_000) => {
    for (let look = 0; look < times; look += 1) {
      w.wait(every);
      await w.first.runs.tick();
    }
  };
  const holding = async (w: SignalWorld, over?: Parameters<SignalWorld['start']>[0]) => {
    const run = await w.start(over);
    await w.signal(run, 'long');
    await w.first.runs.tick();
    expect((await w.look(run.subAccount)).positions).toHaveLength(1);
    return run;
  };
  /** It may lose only so much from now on. Set after it opened, so that its stop is farther away than that. */
  const mayLose = async (w: SignalWorld, run: Run, dailyLoss: string) => {
    const held = (await w.first.store.limits(run, w.now()))?.limits;
    if (!held) throw new Error('no limits');
    await w.first.store.changeLimits(run, { ...held, dailyLoss: a(dailyLoss) }, w.now());
  };
  const exact = async (w: SignalWorld, run: Run) =>
    expect(formatAmount((await w.look(run.subAccount)).equity)).toBe(formatAmount(await w.fromTheTrades(run.subAccount, a('1000'))));
  const stop = (w: SignalWorld, run: Run) => w.first.runs.stop(w.person, run.runId, { seq: 1 });
  const book = (w: SignalWorld, { bid = '100', ask = '100' }) =>
    w.venue.onBook({ coin: 'BTC', timeMs: w.now().getTime(), bids: [{ px: '59995', sz: bid }], asks: [{ px: '60005', sz: ask }] });
  const WIDE = { signal: { stopPercent: '9' } };

  // Catches: a busy exchange that is taken for an empty account, so that a run is called closed or a loss goes unseen.
  it('takes no silence for "nothing is open", and closes once it hears again', async () => {
    const w = world();
    const [limited, stopped] = [await holding(w, WIDE), await holding(w)];
    await mayLose(w, limited, '30');
    await stop(w, stopped);
    w.price(57_500);
    const read = vi.spyOn(w.venue, 'positions').mockRejectedValue(busy());
    const before = w.sent.length;
    await looks(w, 4);
    expect(w.sent.length).toBe(before);
    expect((await w.state(limited))?.state).toBe('running');
    expect((await w.said(stopped)).join('\n')).not.toContain('Nothing of this run is open');
    read.mockRestore();
    await looks(w, 3);
    expect(await w.state(limited)).toEqual({ state: 'stopped', endReason: 'daily_loss' });
    for (const run of [limited, stopped]) expect(await w.look(run.subAccount)).toMatchObject(FLAT);
  });

  // Catches: one account that can't be read, and because of it nobody looks at the limits of the others.
  it('closes one at its limit while another account can not be read', async () => {
    const w = world();
    const [unread, limited] = [await holding(w), await holding(w, WIDE)];
    await mayLose(w, limited, '30');
    const ask = w.venue.positions.bind(w.venue);
    vi.spyOn(w.venue, 'positions').mockImplementation(async (account) => {
      if (account.subAccount?.toLowerCase() === unread.subAccount) throw busy();
      return ask(account);
    });
    w.price(57_500);
    await looks(w, 3);
    expect(await w.state(limited)).toEqual({ state: 'stopped', endReason: 'daily_loss' });
    expect(await w.look(limited.subAccount)).toMatchObject(FLAT);
  });

  // Catches: a position that can't be closed right now, and every other one of the same account stays open behind it.
  it('closes the others while one position has no market to close it in, and does not call that flat', async () => {
    const w = world();
    const run = await holding(w);
    const ask = w.venue.positions.bind(w.venue);
    const away = (one: UserVenuePosition): UserVenuePosition => ({ ...one, symbol: 'AWAY-PERP' });
    const [real] = (await ask({ ...w.main, subAccount: run.subAccount })).value;
    if (!real) throw new Error('nothing is open');
    vi.spyOn(w.venue, 'positions').mockImplementation(async (account) => {
      const seen = await ask(account);
      return account.subAccount?.toLowerCase() === run.subAccount ? { ...seen, value: [away(real), ...seen.value] } : seen;
    });
    await stop(w, run);
    await looks(w, 3);
    vi.restoreAllMocks();
    expect(await w.look(run.subAccount)).toMatchObject(FLAT);
    expect(w.orders('place_order')).toEqual({ left: 1, different: 1 });
    expect((await w.said(run)).join('\n')).not.toContain('Nothing of this run is open');
  });

  // Catches: a small part that filled and stands without its stop, or one that is too small to be closed again.
  it.each(['0.004', '0.00001'])('protects and closes an entry of which only %s filled', async (size) => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    book(w, { ask: size });
    await w.first.runs.tick();
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [{ side: 'long', size }], stops: [{ side: 'sell' }] });
    await looks(w, 3);
    expect((await w.state(run))?.state).toBe('running');
    w.wait(MINUTE);
    await w.signal(run, 'flat');
    await looks(w, 2);
    expect(await w.look(run.subAccount)).toMatchObject({ ...FLAT, fills: { length: 2 } });
    await exact(w, run);
  });

  // Catches: a close that fills in parts and leaves the rest open, without its stop, or sells more than there is.
  it('closes in as many parts as the market takes, with its stop until the last one', async () => {
    const w = world();
    const run = await holding(w);
    w.wait(MINUTE);
    await w.signal(run, 'flat');
    const left: string[] = [];
    for (let part = 0; part < 4; part += 1) {
      w.wait(20_000);
      book(w, { bid: '0.005' });
      await w.first.runs.tick();
      const { positions, stops } = await w.look(run.subAccount);
      expect(stops).toHaveLength(positions.length);
      left.push(positions[0]?.size ?? 'none');
    }
    expect(left).toEqual(['0.01161', '0.00661', '0.00161', 'none']);
    await exact(w, run);
  });

  // Catches: a position without a stop that the exchange won't close, given up after some tries, or asked for a hundred times a minute.
  it('goes on trying to close what stands without a stop, and floods nobody', async () => {
    const w = world();
    const run = await holding(w);
    const clientOrderKey = `${(await w.first.store.ordersOf(run))[0]?.actionKey}:stop_loss`;
    await w.atTheExchange({ kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey }, run.subAccount);
    let tries = 0;
    w.wire.submit = async () => {
      tries += 1;
      return NO;
    };
    await looks(w, 60);
    expect(tries).toBeGreaterThan(4);
    expect(tries).toBeLessThan(12);
    w.wire.submit = null;
    await looks(w, 21);
    expect(await w.look(run.subAccount)).toMatchObject({ ...FLAT, fills: { length: 2 } });
    await exact(w, run);
  });

  // Catches: a close that is forgotten because a new day began, or a new day on which a run trades again that reached its limit on the old one.
  it('goes on closing over midnight, and opens nothing on the new day', async () => {
    const w = world({ at: '2026-12-30T23:58:00.000Z' });
    const run = await holding(w, WIDE);
    await mayLose(w, run, '30');
    w.price(57_500);
    w.wire.submit = async () => NO;
    await looks(w, 3);
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'daily_loss' });
    w.wait(5 * MINUTE);
    await looks(w, 2);
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [{ side: 'long' }], stops: [{ side: 'sell' }] });
    w.wire.submit = null;
    w.wait(MINUTE);
    await looks(w, 2);
    expect(await w.look(run.subAccount)).toMatchObject({ ...FLAT, fills: { length: 2 } });
    expect(w.orders('place_orders').different).toBe(1);
    await exact(w, run);
  });

  // Catches: an entry without an answer whose stop was hit at once. Nothing is open, so it is taken for one that never came, and goes again.
  it('opens once where the answer was lost and the stop closed it before anybody looked', async () => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    w.wire.submit = async (_prepared, forward) => {
      await forward();
      w.price(59_000);
      return LOST;
    };
    await w.first.runs.tick();
    w.wire.submit = null;
    await looks(w, 4);
    expect(w.orders('place_orders')).toEqual({ left: 1, different: 1 });
    expect(await w.first.store.unsettled(run)).toEqual([]);
    expect(await w.look(run.subAccount)).toMatchObject({ ...FLAT, fills: { length: 2 } });
    await exact(w, run);
  });

  // Catches: a close that turns the position around, because its person closed it themselves a moment before.
  it('never goes the other way where its person closed it at the exchange first', async () => {
    const w = world();
    const run = await holding(w);
    const size = (await w.look(run.subAccount)).positions[0]?.size ?? '0';
    w.wait(MINUTE);
    await w.signal(run, 'flat');
    w.wire.submit = async (_prepared, forward) => {
      w.wire.submit = null;
      await w.atTheExchange(w.byHand('sell', size, { reduceOnly: true }), run.subAccount);
      return forward();
    };
    await looks(w, 3);
    expect(await w.look(run.subAccount)).toMatchObject({ ...FLAT, fills: { length: 2 } });
    await exact(w, run);
  });

  // Catches: a deposit that pays for a loss, so that the limit isn't seen, or a withdrawal that is taken for one.
  it('counts what was lost, whatever money comes in or leaves', async () => {
    const w = world();
    const run = await holding(w, { ...WIDE, money: '3000' });
    await mayLose(w, run, '40');
    const moved = w.sent.map(({ intent }) => intent).find((intent) => intent.kind === 'sub_account_transfer');
    if (!moved) throw new Error('no money was moved to it');
    const move = (direction: typeof moved.direction, amount: string) =>
      w.atTheExchange({ ...moved, direction, amount: a(amount), moveKey: `test:move:${run.runId}:${direction}` }, null);
    await move('out_of_sub_account', '500');
    await looks(w, 2);
    expect((await w.state(run))?.state).toBe('running');
    await move('into_sub_account', '60');
    w.price(57_300);
    await looks(w, 2);
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'daily_loss' });
  });

  const READS = ['positions', 'openOrders', 'accountSummary', 'fills', 'ownMoves', 'fundingPayments'] as const;
  type Read = (typeof READS)[number];
  /** From now on the exchange answers these about this account as it would have until now, and says so. Returns what ends that. */
  const standsStill = async (w: SignalWorld, run: Run, which: readonly Read[] = READS, value?: unknown) => {
    const account = { ...w.main, subAccount: run.subAccount };
    const spies = await Promise.all(
      which.map(async (name) => {
        const real = w.venue[name];
        const ask = async (...args: unknown[]): Promise<unknown> => Reflect.apply(real, w.venue, args);
        const was = await ask(account, new Date(0));
        return vi.spyOn(w.venue, name).mockImplementation((async (...args: unknown[]) => {
          const [of] = args as [{ subAccount: string | null }];
          if (of.subAccount?.toLowerCase() !== run.subAccount) return ask(...args);
          return value === undefined ? was : { ...((await ask(...args)) as object), value };
        }) as never);
      }),
    );
    return () => spies.forEach((spy) => spy.mockRestore());
  };
  const opened = (w: SignalWorld) => w.orders('place_orders').different;

  // Catches: a second position for one wish, because every answer of the exchange is from before the first one.
  it('opens nothing more on answers from before its last order, and goes on once they are newer', async () => {
    const w = world();
    const run = await w.start();
    const moves = await standsStill(w, run);
    await w.signal(run, 'long');
    await w.first.runs.tick();
    expect(opened(w)).toBe(1);
    w.wait(1_000);
    await w.signal(run, 'long', w.now());
    await looks(w, 3, 1_000);
    expect(opened(w)).toBe(1);
    moves();
    await looks(w, 1);
    expect(opened(w)).toBe(1);
    expect((await w.first.store.latestSignal(run))?.outcome).toBe('held');
  });

  // Catches: a trade that opens although the last one lost what the day had left, because the exchange doesn't list that one yet.
  it('opens nothing while the exchange does not list its last trade, and then counts it', async () => {
    const w = world();
    const run = await holding(w);
    const lists = await standsStill(w, run, ['fills'], []);
    w.price(59_000);
    expect((await w.look(run.subAccount)).positions).toEqual([]);
    w.price(60_000);
    w.wait(MINUTE);
    await w.signal(run, 'long');
    await looks(w, 3);
    expect(opened(w)).toBe(1);
    lists();
    await looks(w, 1);
    expect(opened(w)).toBe(2);
  });

  // Catches: money that came in and isn't listed yet, taken for what the idea made, so that its loss of today isn't seen.
  it('opens nothing while money is on its account that the exchange does not explain', async () => {
    const w = world();
    const run = await w.start({ money: '3000' });
    const lists = await standsStill(w, run, ['ownMoves']);
    const moved = w.sent.map(({ intent }) => intent).find((intent) => intent.kind === 'sub_account_transfer');
    if (!moved) throw new Error('no money was moved to it');
    await w.atTheExchange({ ...moved, amount: a('60'), moveKey: `test:move:${run.runId}` }, null);
    await w.signal(run, 'long');
    await looks(w, 3);
    expect(opened(w)).toBe(0);
    lists();
    await looks(w, 1);
    expect(opened(w)).toBe(1);
  });

  // Catches: a limit that is reached and closes nothing, or a trade on an old price, because the exchange's clock is not ours.
  it.each([-16_000, 16_000])('closes at the last price there is and opens nothing while the exchange’s clock is %s ms off', async (off) => {
    const w = world();
    const [limited, waits] = [await holding(w, WIDE), await w.start()];
    await mayLose(w, limited, '30');
    const ask = w.venue.book.bind(w.venue);
    const clock = vi.spyOn(w.venue, 'book').mockImplementation(async (...args) => {
      const told = await ask(...args);
      const at = new Date(w.now().getTime() + off);
      return { ...told, asOf: at, reportedAt: at };
    });
    w.price(57_500);
    await w.signal(waits, 'long');
    await looks(w, 3);
    expect(await w.state(limited)).toEqual({ state: 'stopped', endReason: 'daily_loss' });
    expect(await w.look(limited.subAccount)).toMatchObject(FLAT);
    await exact(w, limited);
    expect((await w.look(waits.subAccount)).fills).toEqual([]);
    clock.mockRestore();
    w.wait(MINUTE);
    await w.signal(waits, 'long');
    await looks(w, 1);
    expect((await w.look(waits.subAccount)).positions).toHaveLength(1);
  });

  // Catches: an idea that is called over while an order placed by hand on its account can still open something that nobody closes.
  it.each(['fills', 'is cancelled'] as const)('is over only once an order placed by hand there %s', async (how) => {
    const w = world();
    const run = await holding(w);
    const order = w.byHand('buy', '0.01', { type: 'limit', timeInForce: 'GTC', price: a('50000') });
    await w.atTheExchange(order, run.subAccount);
    // A quick list lacks what was placed there by hand.
    const whole = w.venue.openOrders.bind(w.venue);
    vi.spyOn(w.venue, 'openOrders').mockImplementation(async (of) => {
      const read = await whole(of);
      return requestLane() === 'exit' ? { ...read, value: read.value.filter((one) => one.reduceOnly) } : read;
    });
    await stop(w, run);
    await looks(w, 3);
    const said = async () => (await w.said(run)).join('\n');
    expect((await w.look(run.subAccount)).positions).toEqual([]);
    expect(await said()).toContain('is still open on its account');
    expect(await said()).not.toContain('Nothing of this run is open');
    if (how === 'fills') w.price(49_900);
    else await w.atTheExchange({ kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey: order.clientOrderKey }, run.subAccount);
    await looks(w, 3);
    expect(await w.look(run.subAccount)).toMatchObject({ ...FLAT, fills: { length: how === 'fills' ? 4 : 2 } });
    expect(await said()).toContain('Nothing of this run is open');
    await exact(w, run);
  });

  // Catches: a close that waits behind whatever only looks, or behind a new order, while the exchange has little room for questions.
  it('asks for a way out before everything else, and opens before whatever only looks', async () => {
    const w = world();
    const lanes: (string | null)[] = [];
    w.wire.submit = async ({ intent }, forward) => {
      lanes.push(`${intent.kind}: ${requestLane()}`);
      return forward();
    };
    const [out, stopped] = [await holding(w), await holding(w)];
    w.wait(MINUTE);
    await w.signal(out, 'flat');
    await stop(w, stopped);
    const ask = w.venue.book.bind(w.venue);
    vi.spyOn(w.venue, 'book').mockImplementation(async (...args) => {
      lanes.push(`price: ${requestLane()}`);
      return ask(...args);
    });
    lanes.splice(0, lanes.length, ...lanes.filter((one) => one?.startsWith('place_orders')));
    await looks(w, 2);
    expect(lanes.slice(0, 2)).toEqual(['place_orders: order', 'place_orders: order']);
    expect(new Set(lanes.slice(2))).toEqual(new Set(['price: exit', 'place_order: exit']));
  });

  // Catches: an order as large as an old limit allowed, sent after its person made that limit tighter.
  it.each(['its own', 'the day of its person'] as const)('sends nothing that was judged by a limit changed since: %s', async (which) => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    const held = (await w.first.store.limits(run, w.now()))?.limits;
    if (!held) throw new Error('no limits');
    const ask = w.venue.prepare.bind(w.venue);
    vi.spyOn(w.venue, 'prepare').mockImplementation(async (...args) => {
      if (which === 'its own') await w.first.store.changeLimits(run, { ...held, maxOrder: a('100') }, w.now());
      else await w.setPersonLimit('5');
      return ask(...args);
    });
    await looks(w, 2);
    expect(opened(w)).toBe(0);
    expect((await w.first.store.latestSignal(run))?.outcome).toContain('a limit was changed right before it was sent');
    expect(await w.first.store.unsettled(run)).toEqual([]);
  });

  // Catches: any one question to the database that fails once, and after it a second order, a position without its stop, or one that nobody closes.
  it.each(['before', 'after'] as const)(
    'trades once, protected and exact, whichever step fails %s it was written',
    async (when) => {
      vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      const w = world();
      const run = await w.start({ limits: { dailyLoss: '900', totalLoss: '900' } });
      const nextCandle = () => w.wait(MINUTE - (w.now().getTime() % MINUTE));
      let rounds = 0;
      for (let isWhole = false; !isWhole;) {
        const at = (rounds += 1);
        const failure = new OneFailure(at, when);
        const { runs } = w.process({ death: failure });
        const until = async (isThere: (seen: Awaited<ReturnType<SignalWorld['look']>>) => boolean) => {
          for (let look = 0; look < 30; look += 1) {
            await runs.tick();
            const seen = await w.look(run.subAccount);
            expect([at, seen.stops.length]).toEqual([at, seen.positions.length]);
            const answered = (await w.first.store.latestSignal(run))?.outcome;
            if (answered && isThere(seen) && (await w.first.store.unsettled(run)).length === 0) return;
            w.wait(3_000);
          }
          throw new Error(`step ${at} never came to its end`);
        };
        nextCandle();
        const entries = w.orders('place_orders').different;
        await w.signal(run, 'long');
        // An entry that failed on its way may stay out. A second one may never leave.
        await until(() => true);
        expect(w.orders('place_orders').different - entries).toBeLessThanOrEqual(1);
        nextCandle();
        await w.signal(run, 'flat');
        await until((seen) => seen.positions.length === 0);
        // Until a round has fewer steps than that: then every one of them failed once.
        isWhole = failure.count < at;
      }
      expect(rounds).toBeGreaterThan(15);
      expect((await w.state(run))?.state).toBe('running');
      expect(w.orders('place_orders').different).toBeGreaterThan(rounds / 2);
      await exact(w, run);
    },
    180_000,
  );
});
