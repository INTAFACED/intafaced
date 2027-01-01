import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { compare, formatAmount, parseAmount as a, sub } from '@intafaced/ledger-client/money';
import { subAccountTransferAssetOf, type VenueIntent } from '@intafaced/venue-contracts';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { COPY_HAS_IT } from '../../venue/account-use.js';
import { switchesOf } from '../../venue/by-itself.js';
import { SqlPreparedActionStore } from '../../venue/prepared-action-store.js';
import { madeUpTrader, moment, signalWorld, type SignalWorld } from './signal-runs.testkit.js';
import { exchangeOf, RunsJudge } from './runs-judge.testkit.js';
import type { RunKey } from './signal-store.js';
import type { TraderWants } from './trader-runs.js';

const COINS = ['BTC', 'ETH', 'SOL'];
const DAY = 24 * 60 * 60_000;
const LOST = { definite: false, reason: 'timeout' } as const;

describe('a run that follows a trader', () => {
  let db: TestDatabase;
  const worlds: SignalWorld[] = [];
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterEach(() => {
    for (const one of worlds.splice(0)) one.close();
  });
  afterAll(async () => db?.drop(), 30_000);

  const follows = async (over: Parameters<SignalWorld['follows']>[1] = {}, market: Parameters<typeof signalWorld>[1] = {}) => {
    const trader = madeUpTrader();
    const w = signalWorld(db.sql, { coins: COINS, trader, ...market });
    worlds.push(w);
    for (const coin of COINS) w.price(10_000, coin);
    const run = await w.follows(trader.followId, over);
    const looks = async (times = 1, on = w.first) => {
      for (let n = 0; n < times; n += 1) {
        w.wait(3_000);
        await on.runs.tick();
      }
      return w.look(run.subAccount);
    };
    const words = async () => (await w.said(run)).filter((one) => one.startsWith('copied') || one.startsWith('stopped'));
    return { w, trader, run, looks, words };
  };
  const isAdded = async (w: SignalWorld, { subAccount }: RunKey & { subAccount: string }) =>
    expect(formatAmount((await w.look(subAccount)).equity)).toBe(formatAmount(await w.fromTheTrades(subAccount, a('1000'))));

  // Catches: everything closed as "without a stop" because two positions were each between their stop and its trade, one look after the other. And the
  // other way round: one that really stands without its stop goes on.
  it('ends once the same position is without a stop twice in a row, not two of them after each other', async () => {
    const { w, trader, run, looks } = await follows();
    trader.holds('BTC', '0.03');
    trader.holds('ETH', '0.02');
    expect((await looks(2)).held).toEqual({ BTC: '0.03', ETH: '0.02' });
    const orders = w.venue.openOrders.bind(w.venue);
    const without = async (coin: string) => {
      const some = vi.spyOn(w.venue, 'openOrders').mockImplementation(async (account) => {
        const read = await orders(account);
        return { ...read, value: read.value.filter(({ symbol }) => symbol !== `${coin}-PERP`) };
      });
      await looks();
      some.mockRestore();
    };
    for (const coin of ['ETH', 'BTC', 'ETH']) await without(coin);
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
    expect((await looks()).held).toEqual({ BTC: '0.03', ETH: '0.02' });
    await without('BTC');
    await without('BTC');
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'unprotected' });
    expect((await looks(3)).held).toEqual({});
  });

  // Catches: a market that isn't followed, a position without its stop, a stop that doesn't fit what is held, or a cent that is on no trade.
  it('holds what the trader’s part is, in many markets at once, each with its stop', async () => {
    const { w, trader, run, looks } = await follows();
    trader.holds('BTC', '0.03');
    trader.holds('ETH', '-0.02');
    let now = await looks();
    expect(now.held).toEqual({ BTC: '0.03', ETH: '-0.02' });
    expect([now.stopsOf('BTC'), now.stopsOf('ETH')]).toEqual([['0.03 at 9000'], ['0.02 at 11000']]);
    trader.holds('BTC', '0.05');
    now = await looks();
    expect(now.held).toEqual({ BTC: '0.05', ETH: '-0.02' });
    expect(now.stopsOf('BTC').toSorted()).toEqual(['0.02 at 9000', '0.03 at 9000']);
    trader.holds('BTC', '0.01');
    now = await looks(2);
    expect(now.held).toEqual({ BTC: '0.01', ETH: '-0.02' });
    trader.holds('ETH', '0.04');
    trader.holds('BTC', '0');
    now = await looks(3);
    expect(now.held).toEqual({ ETH: '0.04' });
    expect([now.stopsOf('BTC'), now.stopsOf('ETH')]).toEqual([[], ['0.04 at 9000']]);
    trader.holds('ETH', '0');
    now = await looks(2);
    expect([now.held, now.stops]).toEqual([{}, []]);
    await isAdded(w, run);
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
  });

  // Catches: a second order for the same trade of theirs, after a lost answer, after a restart, or because two processes came to it together.
  it('sends one order for one trade of theirs, whatever became of the answer and whoever looks', async () => {
    const { w, trader, looks } = await follows();
    trader.holds('BTC', '0.03');
    w.wire.submit = async (_prepared, forward) => {
      await forward();
      return LOST;
    };
    await looks();
    w.wire.submit = null;
    const next = w.process();
    await Promise.all([w.first.runs.tick(), next.runs.tick()]);
    expect((await looks(2, next)).held).toEqual({ BTC: '0.03' });
    trader.holds('ETH', '0.02');
    w.wait(3_000);
    await Promise.all([w.first.runs.tick(), next.runs.tick()]);
    await Promise.all([w.first.runs.tick(), next.runs.tick()]);
    expect((await looks(2)).held).toEqual({ BTC: '0.03', ETH: '0.02' });
    expect(w.orders('place_orders')).toEqual({ left: 2, different: 2 });
  });

  // Catches: a way out that is sent twice and turns the position, or that is forgotten because its answer got lost.
  it('gets out once, also when that answer is lost and two processes look', async () => {
    const { w, trader, looks, run } = await follows();
    trader.holds('BTC', '0.03');
    await looks();
    trader.holds('BTC', '0.01');
    w.wire.submit = async (_prepared, forward) => {
      await forward();
      return LOST;
    };
    await looks();
    w.wire.submit = null;
    const next = w.process();
    for (let n = 0; n < 3; n += 1) {
      w.wait(3_000);
      await Promise.all([w.first.runs.tick(), next.runs.tick()]);
    }
    expect((await w.look(run.subAccount)).held).toEqual({ BTC: '0.01' });
    trader.holds('BTC', '0');
    expect((await looks(3, next)).held).toEqual({});
    await isAdded(w, run);
  });

  // Catches: a part that is closed twice, because one process still goes by the size from before the other one closed it.
  it('closes a part once when the other process closed it between two of its reads', async () => {
    const { w, trader, looks, run } = await follows();
    trader.holds('BTC', '0.08');
    await looks();
    trader.holds('BTC', '0.04');
    const other = w.process();
    const [reached, goesOn] = [moment(), moment()];
    const answeredOf = other.store.answeredOf.bind(other.store);
    const waits = vi.spyOn(other.store, 'answeredOf').mockImplementationOnce(async (...of) => {
      reached.now();
      await goesOn.is;
      return answeredOf(...of);
    });
    w.wait(3_000);
    const late = other.runs.tick();
    await reached.is;
    await w.first.runs.tick();
    expect((await w.look(run.subAccount)).held).toEqual({ BTC: '0.04' });
    w.wait(1_200);
    goesOn.now();
    await late;
    waits.mockRestore();
    expect((await looks(3, other)).held).toEqual({ BTC: '0.04' });
    expect(w.orders('place_order')).toEqual({ left: 1, different: 1 });
  });

  // Catches: the same after its last look at the exchange, right before the order is let through. Each process heard of another trade of theirs, so the
  // two orders have different names, and nothing but what is held by then can tell that both sell the same part.
  it('closes no part that was counted from what the other process has closed by now, and holds what they said last', async () => {
    const { w, trader, looks, run } = await follows();
    trader.holds('BTC', '0.09');
    await looks();
    trader.holds('BTC', '0.05');
    const other = w.process();
    const [reached, goesOn] = [moment(), moment()];
    const admitClosing = other.store.admitClosing.bind(other.store);
    const waits = vi.spyOn(other.store, 'admitClosing').mockImplementationOnce(async (...of) => {
      reached.now();
      await goesOn.is;
      return admitClosing(...of);
    });
    w.wait(3_000);
    const late = other.runs.tick();
    await reached.is;
    trader.holds('BTC', '0.06');
    await w.first.runs.tick();
    expect((await w.look(run.subAccount)).held).toEqual({ BTC: '0.06' });
    goesOn.now();
    await late;
    waits.mockRestore();
    expect((await w.look(run.subAccount)).held).toEqual({ BTC: '0.06' });
    trader.holds('BTC', '0.05');
    expect((await looks(2, other)).held).toEqual({ BTC: '0.05' });
  });

  // Catches: a second part that is let through while the first one is on its way. The exchange still shows all of it, so both would be counted from that.
  // The other process had already seen that nothing is on its way, and looks at the exchange right after the first part was let through.
  it('closes no part while another one is on its way and nothing shows it yet', async () => {
    const { w, trader, looks, run } = await follows();
    trader.holds('BTC', '0.09');
    await looks();
    trader.holds('BTC', '0.05');
    const other = w.process();
    const [looksThere, goesOn, leaves, arrives] = [moment(), moment(), moment(), moment()];
    const ordersSeen = other.store.ordersSeen.bind(other.store);
    vi.spyOn(other.store, 'ordersSeen').mockImplementationOnce(async (of) => {
      looksThere.now();
      await goesOn.is;
      return ordersSeen(of);
    });
    let closes = 0;
    w.wire.submit = async ({ intent }, forward) => {
      if (intent.kind !== 'place_order') return forward();
      closes += 1;
      if (closes === 1) {
        leaves.now();
        await arrives.is;
      }
      return forward();
    };
    w.wait(3_000);
    const late = other.runs.tick();
    await looksThere.is;
    const first = w.first.runs.tick();
    await leaves.is;
    trader.holds('BTC', '0.06');
    goesOn.now();
    await late;
    expect({ closes, held: (await w.look(run.subAccount)).held }).toEqual({ closes: 1, held: { BTC: '0.09' } });
    arrives.now();
    await first;
    expect((await w.look(run.subAccount)).held).toEqual({ BTC: '0.05' });
    w.wire.submit = null;
    expect((await looks(2, other)).held).toEqual({ BTC: '0.06' });
  });

  // Catches: a stop that went off since the look. No order of the copy says so, only the exchange does.
  it('closes no part once a stop has closed some of it in between', async () => {
    const { w, trader, looks, run } = await follows();
    trader.holds('BTC', '0.09');
    await looks();
    trader.holds('BTC', '0.05');
    const triesOf = w.first.store.triesOf.bind(w.first.store);
    vi.spyOn(w.first.store, 'triesOf').mockImplementationOnce(async (...of) => {
      await w.atTheExchange(w.byHand('sell', '0.03', { reduceOnly: true }), run.subAccount);
      return triesOf(...of);
    });
    expect((await looks()).held).toEqual({ BTC: '0.06' });
    expect((await looks(2)).held).toEqual({ BTC: '0.05' });
  });

  // Catches: an entry that filled while its stop was refused, and that stands without one until somebody looks again.
  it('closes at once what the exchange filled without taking its stop', async () => {
    const { w, trader, run } = await follows();
    trader.holds('BTC', '0.03');
    // The exchange takes the trade and refuses the stop that came with it.
    w.wire.submit = async ({ intent }, forward) => {
      const outcome = await forward();
      if (intent.kind !== 'place_orders' || !outcome.definite || !outcome.accepted) return outcome;
      const [entry, stop] = [outcome.legs?.[0], intent.orders[1]];
      if (!entry || !stop) throw new Error('it was sent without a stop');
      await w.atTheExchange({ kind: 'cancel_order', symbol: stop.symbol, clientOrderKey: stop.clientOrderKey }, run.subAccount);
      const refusal = { venueId: 'practice', code: 'venue_rejected' as const, detail: 'TEST: no stop' };
      return { ...outcome, legs: [entry, { definite: true, accepted: false, refusal, asOf: outcome.asOf }] };
    };
    w.wait(3_000);
    await w.first.runs.tick();
    w.wire.submit = null;
    expect(w.orders('place_orders').left).toBe(1);
    expect((await w.look(run.subAccount)).held).toEqual({});
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'unprotected' });
    await isAdded(w, run);
  });

  // Catches: a small part whose own stop the exchange refuses once its price is met, because it is less than its smallest order and not all that is held.
  it('opens no part whose stop would be too small to be taken once it is met', async () => {
    const { w, trader, run, looks } = await follows();
    // $10.50 today, and $8.51 where its stop may sell.
    trader.holds('BTC', '0.00105');
    await looks();
    trader.holds('BTC', '0.05');
    const { held, stopsOf } = await looks(2);
    expect([held, stopsOf('BTC')]).toEqual([{ BTC: '0.05' }, ['0.05 at 9000']]);
    expect((await w.said(run)).join(' ')).toMatch(
      /not copied, your part of it would be less than the smallest order of this market once its stop is met/,
    );
    // Straight through the stop, and nobody looks.
    w.price(8_990, 'BTC');
    expect((await w.look(run.subAccount)).held).toEqual({});
    // What they sell short is worth more at its stop, so the smallest order of today is enough.
    trader.holds('ETH', '-0.00105');
    expect((await looks(2)).held).toEqual({ ETH: '-0.00105' });
    trader.holds('ETH', '0');
    expect((await looks(2)).held).toEqual({});
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
    await isAdded(w, run);
  });

  /** The first one shares the account and lends enough. The exchange sets the second one apart, and hardly lends anything for the third. */
  const COINS_BESIDE = [
    { coin: 'ALT', maxLeverage: 20, onlyIsolated: false },
    { coin: 'APART', maxLeverage: 20, onlyIsolated: true },
    { coin: 'TIGHT', maxLeverage: 4, onlyIsolated: false },
  ].map((one) => ({ ...one, dex: null, szDecimals: 5, marginTiers: [{ from: '0', maxLeverage: one.maxLeverage }] }));
  const beside = async (over: Parameters<SignalWorld['follows']>[1] = {}) => {
    const trader = madeUpTrader();
    const w = signalWorld(db.sql, { coins: COINS_BESIDE.map(({ coin }) => coin), trader });
    worlds.push(w);
    w.venue.list(COINS_BESIDE);
    for (const { coin } of COINS_BESIDE) w.price(100, coin);
    const run = await w.follows(trader.followId, { mostLoss: '0.5', ...over });
    const looks = async (times = 1) => {
      for (let n = 0; n < times; n += 1) {
        w.wait(3_000);
        await w.first.runs.tick();
      }
      return w.look(run.subAccount);
    };
    const forced = async () => (await w.venue.liquidations({ ...w.main, subAccount: run.subAccount }, new Date(0))).value;
    return { w, trader, run, looks, forced };
  };

  // Catches: a trade in a coin where the exchange could close it by force before its stop, however small it is.
  it('leaves out a coin where a stop would not surely come first, and says so', async () => {
    const { w, trader, run, looks, forced } = await beside();
    trader.holds('ALT', '4');
    trader.holds('APART', '1');
    trader.holds('TIGHT', '1');
    const { held, stopsOf } = await looks(4);
    expect([held, stopsOf('ALT')]).toEqual([{ ALT: '4' }, ['4 at 90']]);
    const said = (await w.said(run)).join(' ');
    for (const coin of ['APART', 'TIGHT'])
      expect(said).toMatch(new RegExp(`${coin}-PERP: not copied, ${coin}-PERP isn’t copied: liquidation could come before the stop loss`));
    w.price(89.9, 'ALT');
    expect((await looks()).held).toEqual({});
    expect(await forced()).toEqual([]);
  });

  // Catches: a copy that borrows, for one trade or for all of them together, whatever its terms or its trader say.
  it('opens no more than its own money, all trades together', async () => {
    const { trader, looks, forced, w } = await beside();
    trader.holds('ALT', '60');
    const { held, stopsOf } = await looks(2);
    expect(Number(held.ALT)).toBeGreaterThan(9.9);
    expect(Number(held.ALT)).toBeLessThan(10);
    expect(stopsOf('ALT')).toEqual([`${held.ALT} at 90`]);
    // All but nothing is left behind it, and its stop still comes first.
    w.price(90.05, 'ALT');
    expect((await looks()).held.ALT).toBe(held.ALT);
    w.price(89.9, 'ALT');
    expect((await looks()).held).toEqual({});
    expect(await forced()).toEqual([]);
  });

  // Catches: what an open trade has made, spent on the next one as if it were money. It can be gone again a second later.
  it('opens nothing with what an open trade has made', async () => {
    // It may lose nearly all of it, so that only its own money is what holds it back.
    const { w, trader, looks } = await follows({ mostLoss: '0.95' });
    trader.holds('BTC', '0.08');
    await looks();
    w.price(20_000, 'BTC');
    trader.holds('ETH', '0.08');
    const { held } = await looks(2);
    expect(held.BTC).toBe('0.08');
    expect(Number(held.ETH)).toBeGreaterThan(0.018);
    expect(Number(held.ETH)).toBeLessThan(0.02);
  });

  // Catches: a trade that grew until all the money of the copy could no longer carry it, and that nobody makes smaller.
  it('sells a part once all of it is worth two and a half times its money', async () => {
    const { w, trader, looks, run } = await follows();
    trader.holds('BTC', '0.08');
    await looks();
    w.price(30_000, 'BTC');
    expect((await looks()).held).toEqual({ BTC: '0.08' });
    w.price(32_000, 'BTC');
    const { held } = await looks(2);
    expect(Number(held.BTC) * 32_000).toBeLessThanOrEqual(2_000);
    expect(Number(held.BTC) * 32_000).toBeGreaterThan(1_900);
    expect((await looks(3)).held).toEqual(held);
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
    trader.holds('BTC', '0');
    expect((await looks(2)).held).toEqual({});
    await isAdded(w, run);
  });

  // Catches: the copy that buys back at once what its own stop has just sold, and a stop left over from a position that is gone.
  it('stays out after its own stop until they trade again', async () => {
    const { w, trader, looks, run } = await follows();
    trader.holds('BTC', '0.03', 10 * 60_000);
    trader.holds('ETH', '0.03');
    await looks();
    w.price(8_990);
    const now = await looks(3);
    expect(now.held).toEqual({ ETH: '0.03' });
    expect(now.stopsOf('BTC')).toEqual([]);
    trader.holds('BTC', '0.02');
    expect((await looks()).held).toEqual({ BTC: '0.02', ETH: '0.03' });
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
    trader.holds('BTC', '0');
    trader.holds('ETH', '0');
    expect((await looks(2)).held).toEqual({});
    await isAdded(w, run);
  });

  // Catches: an old trade of theirs that is still opened, one opened on an old answer, and a way out that is left because it is old.
  it('opens nothing late or on old news, and closes however late it is', async () => {
    const { w, trader, looks, words } = await follows();
    trader.holds('BTC', '0.03', 2_000);
    expect((await looks()).held).toEqual({});
    expect((await words()).at(-1)).toBe('copied: BTC-PERP: not copied, too long after their trade.');
    trader.holds('ETH', '0.03', 10 * 60_000);
    trader.state.asOf = new Date(w.now().getTime() - 70_000);
    expect((await looks()).held).toEqual({});
    // Nobody had answered it, so the news that comes in time opens it.
    trader.state.asOf = null;
    expect((await looks()).held).toEqual({ ETH: '0.03' });
    trader.holds('ETH', '0', 0);
    trader.state.asOf = new Date(w.now().getTime() - 70_000);
    expect((await looks()).held).toEqual({});
  });

  // Catches: a trade of theirs that is copied after its time, because the exchange took seconds to say what stands on the account.
  it('opens nothing for a trade whose time ran out while the account was read', async () => {
    const { w, trader, looks, words } = await follows();
    const { store } = w.first;
    const admits = store.admitOpening.bind(store);
    store.admitOpening = async (...order) => {
      w.wait(2_000);
      return admits(...order);
    };
    trader.holds('BTC', '0.03', 4_500);
    expect((await looks()).held).toEqual({});
    store.admitOpening = admits;
    expect((await words()).at(-1)).toBe('copied: BTC-PERP: not copied, too long after their trade.');
    expect(w.orders('place_orders').left).toBe(0);
    // The next one, on an exchange that answers at once, is copied.
    trader.holds('BTC', '0.02');
    expect((await looks()).held).toEqual({ BTC: '0.02' });
  });

  // Catches: an order that was decided in time and leaves long after it, because its process stood still while it was made ready.
  it('sends nothing for a trade whose time ran out while the order was made ready', async () => {
    const { w, trader, looks, words, run } = await follows();
    const { door } = w.first;
    const prepares = door.prepare.bind(door);
    const slow = vi.spyOn(door, 'prepare').mockImplementationOnce(async (...order) => {
      w.wait(4_000);
      return prepares(...order);
    });
    trader.holds('BTC', '0.03', 4_500);
    expect((await looks()).held).toEqual({});
    expect(slow).toHaveBeenCalledOnce();
    slow.mockRestore();
    expect((await words()).at(-1)).toBe('copied: BTC-PERP: not copied, too long after their trade.');
    expect(w.orders('place_orders').left).toBe(0);
    trader.holds('BTC', '0.02');
    expect((await looks()).held).toEqual({ BTC: '0.02' });
    await looks(3);
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
  });

  // Catches: an opening past a limit, one that ends the whole copy because it doesn't fit, or one that is made smaller and nobody is told.
  it.each([
    { name: 'one market', over: { mostPerMarket: '0.2' }, wants: '0.03', holds: '0.01994' },
    { name: 'all of them', over: { mostLeverage: '0.5' }, wants: '0.3', holds: '0.04985' },
    { name: 'its own money', over: { mostLoss: '0.5' }, wants: '0.3', holds: '0.0996' },
    { name: 'what it may lose', over: { mostLoss: '0.1' }, wants: '0.3', holds: '0.0961' },
  ])('makes an opening smaller until it fits ($name), says so, and goes on', async ({ over, wants, holds }) => {
    const { w, trader, looks, words, run } = await follows(over);
    trader.holds('BTC', wants);
    const now = await looks(2);
    const [held] = Object.values(now.held);
    expect(Number(held)).toBeCloseTo(Number(holds), 3);
    expect(compare(a(held ?? '0'), a(wants))).toBe(-1);
    expect(now.stopsOf('BTC')).toEqual([`${held} at 9000`]);
    expect((await words()).at(-1)).toMatch(/^copied: BTC-PERP: copied smaller, /);
    trader.holds('BTC', '0');
    expect((await looks(2)).held).toEqual({});
    // The smallest one whose stop the exchange still takes: $12.40 today, $10.04 where that may sell.
    trader.holds('ETH', '0.00124');
    expect((await looks()).held).toEqual({ ETH: '0.00124' });
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
  });

  // Catches: a copy that ends because all it may lose is lent to its stops, and one that goes on when that much is really lost.
  it('goes on while the limit is only lent to its stops, and ends once it is lost', async () => {
    const { w, trader, looks, run, words } = await follows({ mostLoss: '0.1' });
    trader.holds('BTC', '0.3');
    await looks();
    trader.holds('ETH', '0.3');
    const now = await looks(2);
    // What the first one didn't need of its room is given to the next, and then there is none.
    expect(compare(a(now.held.ETH ?? '0'), a('0.005'))).toBe(-1);
    trader.holds('SOL', '0.3');
    expect((await looks(2)).held.SOL).toBeUndefined();
    expect((await words()).at(-1)).toMatch(/^copied: SOL-PERP: not copied, /);
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
    expect(trader.questions.at(-1)?.left).toBeLessThan(a('1'));
    w.price(8_990);
    expect(Object.keys((await looks(2)).held)).toEqual(['ETH']);
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
    // Not all of it is lost, but not even the smallest order fits into the rest, and nothing is open that could give room back.
    trader.holds('ETH', '0');
    await looks(2);
    trader.holds('SOL', '0.3');
    await looks(2);
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'total_loss' });
    expect((await w.look(run.subAccount)).held).toEqual({});
    await isAdded(w, run);
  });

  // Catches: a copy that ends on a day on which it gives back what it had made, though nothing of its person's money is lost.
  it('goes on when it loses in a day more than it may lose in all, as long as that was won before', async () => {
    const { w, trader, looks, run } = await follows({ mostLoss: '0.1' }, { at: '2026-12-30T23:55:00.000Z' });
    trader.holds('BTC', '0.09');
    expect((await looks()).held).toEqual({ BTC: '0.09' });
    w.price(13_000);
    let from = a('0');
    // Past midnight, so that all of it was won the day before.
    for (let minute = 0; minute < 7; minute += 1) {
      w.wait(60_000);
      from = (await looks()).equity;
    }
    w.price(11_000);
    const { equity, held } = await looks(2);
    expect(Number(formatAmount(sub(from, equity)))).toBeGreaterThan(170);
    expect(held).toEqual({ BTC: '0.09' });
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
  });

  // Catches: a copy that keeps its trade all day though nobody can count what its person may lose in a day, because the price from midnight never
  // comes. A copy has no limit for the day of its own, so without theirs it goes on.
  it('closes under a limit for the day of its person that nobody can count since midnight, and not without one', async () => {
    const { w, trader, looks, run, words } = await follows({}, { at: '2026-12-30T23:58:00.000Z' });
    trader.holds('BTC', '0.03');
    expect((await looks()).held).toEqual({ BTC: '0.03' });
    const minutes = async (many: number) => {
      for (let minute = 0; minute < many; minute += 1) {
        w.wait(57_000);
        await looks();
      }
    };
    await minutes(8);
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
    await w.setPersonLimit('5000');
    await looks(4);
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'day_unread' });
    expect((await looks(3)).held).toEqual({});
    expect((await words()).join('\n')).toContain('Today’s result couldn’t be read');
  });
  // Catches: the minutes counted from when somebody first looked, instead of from midnight, since when the price is missing.
  it('counts those minutes from midnight, not from its first look', async () => {
    const { w, trader, looks, run } = await follows({}, { at: '2026-12-30T23:58:00.000Z' });
    await w.setPersonLimit('5000');
    trader.holds('BTC', '0.03');
    expect((await looks()).held).toEqual({ BTC: '0.03' });
    // Nobody looked over midnight. Then four minutes after it, and a minute later.
    w.wait(6 * 60_000);
    await looks(2);
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
    w.wait(57_000);
    await looks(2);
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'day_unread' });
  });

  // Catches: a trader nobody can see any more, whose way out is missed while the copy keeps holding.
  it('closes and ends after five minutes in which nobody could see them, also when it was started again in between', async () => {
    const { w, trader, looks, run } = await follows();
    trader.holds('BTC', '0.03');
    await looks();
    trader.state.isSilent = true;
    expect((await looks(50)).held).toEqual({ BTC: '0.03' });
    const next = w.process();
    // Two and a half minutes are over already.
    expect((await looks(45, next)).held).toEqual({ BTC: '0.03' });
    expect((await looks(12, next)).held).toEqual({});
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'trader_unread' });
  });

  // Catches: a copy that ends as "nobody could see them" a second after they were seen, because another process bought something the last answer of this
  // one knows nothing about. That happens whenever a new version of the service starts beside the old one.
  it('goes on when another process opened something since it asked last', async () => {
    const { w, trader, looks, run } = await follows();
    trader.holds('BTC', '0.03');
    expect((await looks()).held).toEqual({ BTC: '0.03' });
    trader.holds('ETH', '0.02');
    w.wait(500);
    await w.process().runs.tick();
    w.wait(500);
    await w.first.runs.tick();
    expect((await w.look(run.subAccount)).held).toEqual({ BTC: '0.03', ETH: '0.02' });
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
    trader.state.isSilent = true;
    expect((await looks(98)).held).toEqual({ BTC: '0.03', ETH: '0.02' });
    expect((await looks(6)).held).toEqual({});
  });

  // Catches: a process that goes by what it heard before another one acted. It closes what that one has just opened, opens what the trader has left
  // already, and the next look turns all of it back: three orders and their fees for nothing. Its answer can lie there already, or still be on its way.
  it.each([
    { name: 'lies there', isLate: false },
    { name: 'is on its way', isLate: true },
  ])('does nothing by an answer that $name since before another process acted', async ({ isLate }) => {
    const trader = madeUpTrader();
    const waits: { readonly is: Promise<void>; readonly now: () => void }[] = [];
    let isSlow = false;
    const w = signalWorld(db.sql, {
      coins: COINS,
      trader,
      asksTrader: async (question) => {
        const answer = await trader.asks(question);
        if (isSlow) {
          const late = moment();
          waits.push(late);
          await late.is;
        }
        return answer;
      },
    });
    worlds.push(w);
    for (const coin of COINS) w.price(10_000, coin);
    const run = await w.follows(trader.followId);
    const other = w.process();
    trader.holds('ETH', '0.03');
    trader.holds('BTC', '0.02');
    w.wait(3_000);
    await w.first.runs.tick();
    w.wait(3_000);
    isSlow = isLate;
    await other.runs.tick();
    isSlow = false;
    trader.holds('ETH', '-0.02');
    trader.holds('BTC', '0.05');
    await w.first.runs.tick();
    const right = { ETH: '-0.02', BTC: '0.05' };
    expect((await w.look(run.subAccount)).held).toEqual(right);
    for (const late of waits) late.now();
    await new Promise(setImmediate);
    const [sent, asked] = [w.sent.length, trader.questions.length];
    w.wait(1_000);
    await other.runs.tick();
    expect((await w.look(run.subAccount)).held).toEqual(right);
    expect(w.sent.length).toBe(sent);
    expect(trader.questions.length).toBe(asked + 1);
    // What it hears now counts again.
    trader.holds('ETH', '0');
    trader.holds('BTC', '0');
    w.wait(3_000);
    await other.runs.tick();
    expect((await w.look(run.subAccount)).held).toEqual({});
    await isAdded(w, run);
  });

  // Catches: a copy that ends as unseen in the very look in which its trader is seen again: the service was away for hours, the first answer comes late,
  // and what was known before it is taken together with what is known after it.
  it('goes on when the first answer after hours comes while it already decides', async () => {
    const trader = madeUpTrader();
    const late = moment();
    let isLate = false;
    const w = signalWorld(db.sql, {
      coins: COINS,
      trader,
      asksTrader: async (question) => {
        if (isLate) await late.is;
        return trader.asks(question);
      },
    });
    worlds.push(w);
    for (const coin of COINS) w.price(10_000, coin);
    const run = await w.follows(trader.followId);
    trader.holds('BTC', '0.03');
    w.wait(3_000);
    await w.first.runs.tick();
    trader.holds('BTC', '0.02');
    isLate = true;
    const answered = w.first.store.answeredOf.bind(w.first.store);
    vi.spyOn(w.first.store, 'answeredOf').mockImplementation(async (...asked) => {
      late.now();
      await new Promise(setImmediate);
      return answered(...asked);
    });
    w.wait(3 * 60 * 60_000);
    await w.first.runs.tick();
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
    w.wait(3_000);
    await w.first.runs.tick();
    expect((await w.look(run.subAccount)).held).toEqual({ BTC: '0.02' });
  });

  // Catches: five minutes that begin anew with every restart, so that a copy holds for hours what nobody can see the end of. A service that is put up
  // new several times an hour never counts to five.
  it('counts the five minutes on through one restart after the other, and ends in time', async () => {
    const { w, trader, looks, run } = await follows();
    trader.holds('BTC', '0.03');
    await looks();
    trader.state.isSilent = true;
    for (const minute of [1, 2, 3, 4]) {
      const { held } = await looks(20, w.process());
      expect({ minute, held }).toEqual({ minute, held: { BTC: '0.03' } });
    }
    expect((await looks(25, w.process())).held).toEqual({});
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'trader_unread' });
  });

  // Catches: the same while somebody answers, but always with the same old reading: after a restart that isn't news either.
  it('counts the five minutes on through restarts also while only the same old answer comes', async () => {
    const { w, trader, looks, run } = await follows();
    trader.holds('BTC', '0.03');
    await looks(2);
    trader.state.asOf = w.now();
    for (const minute of [1, 2, 3, 4]) {
      const { held } = await looks(20, w.process());
      expect({ minute, held }).toEqual({ minute, held: { BTC: '0.03' } });
    }
    expect((await looks(25, w.process())).held).toEqual({});
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'trader_unread' });
  });

  // Catches: a restart after which a copy ends more than the ten seconds early that a new process can't know of, one that holds longer for it, and a
  // judge of the random stories who excuses more than that, or excuses it without a restart.
  it.each([
    { name: 'with a restart', isNew: true, after: 291 },
    { name: 'without one', isNew: false, after: 303 },
  ])('counts five minutes from when they were seen, at most ten seconds less after a restart ($name)', async ({ isNew, after }) => {
    const heard: ((says: TraderWants) => void)[] = [];
    const { w, trader, looks, run } = await follows(
      {},
      {
        asksTrader: async (question) => {
          const says = await trader.asks(question);
          for (const one of heard) one(says);
          return says;
        },
      },
    );
    const judge = new RunsJudge({ world: w, exchange: exchangeOf(w), sql: db.sql, mayArrive: () => false });
    heard.push((says) => judge.hears(trader.followId, says));
    trader.holds('BTC', '0.03');
    // What they were seen at first is written down, and the three looks after it are not.
    expect((await looks(4)).held).toEqual({ BTC: '0.03' });
    const seen = w.now().getTime();
    trader.state.isSilent = true;
    if (isNew) judge.begins();
    const on = isNew ? w.process() : w.first;
    while ((await w.state(run))?.state === 'running') await looks(1, on);
    expect((w.now().getTime() - seen) / 1_000).toBe(after);
    const says = async (early: number) => {
      const before = judge.wrong.length;
      await db.sql`UPDATE trade.quant_live_runs SET stopped_at = ${new Date(seen + after * 1_000 - early)} WHERE run_id = ${run.runId}`;
      await judge.stands();
      return judge.wrong.slice(before).filter((one) => one.includes('nobody sees their trader'));
    };
    expect(await says(0)).toEqual([]);
    expect(await says(after * 1_000 - 285_000)).toHaveLength(1);
    expect(await says(after * 1_000 - (isNew ? 289_999 : 299_999))).toHaveLength(1);
  });

  // Catches: the same after its permission was over for a while, when nothing says any more since when they aren't seen.
  it('counts the five minutes on through restarts also after a rest', async () => {
    const { w, trader, looks, run } = await follows();
    trader.holds('BTC', '0.03');
    await looks();
    const candles = vi.spyOn(w.venue, 'candles').mockImplementation(async (_symbol, _step, ask) => {
      const price = a('10000');
      const openAt = new Date((typeof ask === 'object' && ask.openBefore ? ask.openBefore : w.now()).getTime() - 60 * 60_000);
      const one = { openAt, openPrice: price, highPrice: price, lowPrice: price, closePrice: price, baseVolume: a('1') };
      return { venueId: 'practice', asOf: w.now(), value: [one] };
    });
    for (let day = 0; day < 91; day += 1) {
      w.wait(DAY);
      await w.first.runs.tick();
    }
    trader.state.isSilent = true;
    const asked = await w.first.runs.renew(w.person, run.runId, null);
    await w.first.runs.renew(w.person, run.runId, { actionKey: asked!.actionKey, signature: await w.sign(asked!.prepared) });
    for (const minute of [1, 2, 3, 4]) {
      const { held } = await looks(20, w.process());
      expect({ minute, held }).toEqual({ minute, held: { BTC: '0.03' } });
    }
    expect((await looks(25, w.process())).held).toEqual({});
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'trader_unread' });
    candles.mockRestore();
  });

  // Catches: a restart that ends a copy although its trader was seen just before it.
  it('goes on through restarts while they can be seen', async () => {
    const { w, trader, looks, run } = await follows();
    trader.holds('BTC', '0.03');
    for (let minute = 0; minute < 8; minute += 1) expect((await looks(20, w.process())).held).toEqual({ BTC: '0.03' });
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
  });

  // Catches: "never more than $1,000 together" that grows with every dollar the copy has made.
  it('holds no more than was said after it has made something, and less after it has lost', async () => {
    const { w, trader, looks } = await follows({ mostLoss: '0.5' });
    const worth = async (coin: string, price: number) => Number((await looks(2)).held[coin] ?? 0) * price;
    trader.holds('BTC', '0.2');
    expect(await worth('BTC', 10_000)).toBeGreaterThan(950);
    w.price(15_000, 'BTC');
    trader.holds('BTC', '0');
    expect(Number(formatAmount((await looks(2)).equity))).toBeGreaterThan(1_450);
    w.price(10_000, 'BTC');
    for (const coin of COINS) trader.holds(coin, '0.2');
    const { held } = await looks(4);
    const each = COINS.map((coin) => Number(held[coin] ?? 0) * 10_000);
    const all = each.reduce((sum, one) => sum + one, 0);
    expect(all).toBeLessThanOrEqual(1_000);
    expect(all).toBeGreaterThan(950);
  });

  // Catches: a trade in a market whose rules let the exchange close it by force before its stop.
  it.each([
    { market: { maxLeverage: 10, onlyIsolated: true }, held: {} },
    { market: { maxLeverage: 4 }, held: {} },
    { market: { maxLeverage: 5 }, held: { BTC: '0.09' } },
  ])('copies just where the widest stop comes first (%o)', async ({ market, held }) => {
    const { w, trader, run, looks } = await follows({ stop: '0.5', mostLoss: '0.75' }, { market });
    trader.holds('BTC', '0.09');
    expect((await looks(2)).held).toEqual(held);
    for (const price of [9_000, 7_000, 5_100]) {
      w.price(price, 'BTC');
      expect((await looks()).held).toEqual(held);
    }
    w.price(4_990, 'BTC');
    expect((await looks()).held).toEqual({});
    expect((await w.venue.liquidations({ ...w.main, subAccount: run.subAccount }, new Date(0))).value).toEqual([]);
  });

  // Catches: a silence with nothing open that ends a copy.
  it('waits out a silence while it holds nothing', async () => {
    const { w, trader, looks, run } = await follows();
    trader.state.isSilent = true;
    await looks(120);
    trader.state.isSilent = false;
    trader.holds('BTC', '0.03');
    expect((await looks()).held).toEqual({ BTC: '0.03' });
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
  });

  // Catches: a process that saw nothing while nothing was open, and counts those minutes against what another one has opened since.
  it('goes on when another process saw them again and opened something', async () => {
    const { w, trader, looks, run } = await follows();
    const other = w.process();
    trader.state.isSilent = true;
    await looks(2);
    w.wait(10 * 60_000);
    trader.state.isSilent = false;
    trader.holds('BTC', '0.03');
    expect((await looks(1, other)).held).toEqual({ BTC: '0.03' });
    trader.state.isSilent = true;
    expect((await looks()).held).toEqual({ BTC: '0.03' });
    expect(await w.state(run)).toEqual({ state: 'running', endReason: null });
    // From here on it counts: five minutes with something open, and it goes.
    expect((await looks(120)).held).toEqual({});
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'trader_unread' });
  });

  // Catches: a place that others wait for, kept for good by a copy that is over, or given away while the copy still holds something. And one word that
  // got lost on the way.
  it('gives the place of its trader back once its account is empty, and says so until it was heard', async () => {
    const [heard, answers] = [[] as string[], [false, true]];
    const tellsEnded = async (followId: string) => {
      heard.push(followId);
      return answers.shift() ?? true;
    };
    const { w, trader, looks, run } = await follows({}, { tellsEnded });
    trader.holds('BTC', '0.03');
    expect((await looks()).held).toEqual({ BTC: '0.03' });
    expect(await w.first.signals.stop((await w.first.live.find(run.userId, run.runId))!, 'user_stop', false)).toBe(true);
    expect((await looks(45)).held).toEqual({ BTC: '0.03' });
    expect(heard).toEqual([]);
    // Its stop goes off, so nothing is left. The first word isn't heard, and nobody says it a third time.
    w.price(8_900, 'BTC');
    expect((await looks(90)).held).toEqual({});
    expect(heard).toEqual([trader.followId, trader.followId]);
  });

  // Catches: a trader who is over, and a copy that keeps what it holds or says something else about why.
  it('closes and ends in the words of whoever knows that they are over', async () => {
    const { w, trader, looks, run, words } = await follows();
    trader.holds('BTC', '0.03');
    trader.holds('ETH', '-0.03');
    await looks();
    trader.state.over = 'They took all their money out.';
    expect((await looks(3)).held).toEqual({});
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'trader_over' });
    expect((await words()).at(-1)).toContain('They took all their money out.');
    expect(await w.first.store.endWords(run)).toBe('They took all their money out.');
  });

  // Catches: a stop button that a copy doesn't hear, one that opens again afterwards, or one that closes what should stay.
  it.each([{ closes: true }, { closes: false }])(
    'hears both stop buttons (closes: $closes) and opens nothing afterwards',
    async ({ closes }) => {
      const { w, trader, looks, run } = await follows();
      trader.holds('BTC', '0.03');
      trader.holds('ETH', '-0.03');
      await looks();
      await w.first.runs.all(w.person, { closes });
      trader.holds('SOL', '0.03');
      trader.holds('BTC', '0.05');
      const now = await looks(3);
      expect(now.held).toEqual(closes ? {} : { BTC: '0.03', ETH: '-0.03' });
      expect(now.stopsOf('BTC')).toEqual(closes ? [] : ['0.03 at 9000']);
      expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'user_stop' });
      await isAdded(w, run);
    },
  );

  // Catches: a person's own limit for the day that counts the desk and their ideas and forgets the copy, or the other way round.
  it('keeps to the person’s own limit for the day over the desk and the copy together', async () => {
    const { w, trader, looks, run } = await follows();
    await w.setPersonLimit('60');
    trader.holds('BTC', '0.3');
    let now = await looks(2);
    const first = a(now.held.BTC ?? '0');
    // A tenth away, and 60 dollars in all: about 0.06 of a coin at 10,000.
    expect(compare(first, a('0.06'))).toBe(-1);
    expect(compare(first, a('0.05'))).toBe(1);
    trader.holds('ETH', '0.3');
    now = await looks(2);
    expect(compare(a(now.held.ETH ?? '0'), a('0.002'))).toBe(-1);
    w.price(9_600);
    await w.press(w.byHand('buy', '0.5'));
    w.price(9_520);
    await looks(3);
    expect(await w.state(run)).toMatchObject({ state: 'stopped', endReason: 'person_daily_loss' });
    expect((await w.look(run.subAccount)).held).toEqual({});
  });

  // Catches: a hand in the account of a copy, which makes the sum of its own money wrong between two looks: an order either way, a stop that is taken
  // back, more leverage, money that comes or goes. And a person who can't get at their money after they stopped it.
  it('leaves the account to the copy while it trades, and to its person as soon as it was stopped and is empty', async () => {
    const { w, trader, looks, run } = await follows();
    trader.holds('BTC', '0.03');
    await looks();
    const account = { ...w.main, subAccount: run.subAccount };
    const move = (direction: 'into_sub_account' | 'out_of_sub_account'): VenueIntent => ({
      kind: 'sub_account_transfer',
      subAccount: run.subAccount,
      direction,
      asset: subAccountTransferAssetOf({}, 'USDC'),
      amount: a('10'),
      moveKey: `own:move:${randomUUID()}`,
    });
    const [stop] = (await w.venue.openOrders(account)).value;
    const cancel: VenueIntent = { kind: 'cancel_orders', orders: [{ symbol: 'BTC-PERP', venueClientOrderId: stop!.venueClientOrderId! }] };
    const within = (intent: VenueIntent) => w.press(intent, run.subAccount);
    const BY_HAND: Record<string, () => Promise<unknown>> = {
      'more of it': () => within(w.byHand('buy', '0.01')),
      'less of it': () => within(w.byHand('sell', '0.01', { reduceOnly: true })),
      'without its stop': () => w.press(cancel, run.subAccount, { removesStop: true }),
      'more leverage': () => within({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 200_000, marginMode: 'cross' }),
      'money out': () => w.press(move('out_of_sub_account')),
      'money in': () => w.press(move('into_sub_account')),
    };
    const before = await looks();
    for (const [what, press] of Object.entries(BY_HAND)) await expect(press(), what).rejects.toThrow(COPY_HAS_IT);
    const after = await looks();
    expect([after.held, after.stopsOf('BTC'), formatAmount(after.equity)]).toEqual([
      before.held,
      before.stopsOf('BTC'),
      formatAmount(before.equity),
    ]);

    // Something else that trades by itself doesn't take its stops away either, and what it signed before the copy began goes out no more.
    const actions = new SqlPreparedActionStore(db.sql);
    const assistant = { sender: 'assistant', id: 'TEST' } as const;
    const by = { ...assistant, stops: await actions.stopsOf(w.userId, switchesOf(assistant)) };
    const businessKey = `test:itself:${randomUUID()}`;
    const { prepared } = await w.first.door.prepare(w.person, {
      owner: w.owner,
      subAccount: run.subAccount,
      signer: { role: 'owner', address: w.owner },
      intent: cancel,
      actionKey: `test:cancel:${randomUUID()}`,
      removesStop: true,
    });
    await actions.insertOnce(w.userId, businessKey, prepared, w.now());
    await expect(actions.signOnce(w.userId, businessKey, await w.sign(prepared), w.now(), null, by)).rejects.toThrow(COPY_HAS_IT);
    const again = () => actions.mayGoAgain({ userId: w.userId, businessKey, prepared }, w.now());
    expect(await again()).toBe(false);

    await w.first.signals.stop((await w.first.live.find(run.userId, run.runId))!, 'user_stop', true);
    expect((await looks(2)).held).toEqual({});
    for (const what of ['money in', 'more leverage', 'more of it', 'less of it', 'money out']) await BY_HAND[what]!();
    expect(await again()).toBe(true);
  });

  // Catches: a copy that goes on opening or closing without the permission of its person, or that ends because of it.
  it('does nothing at all once its permission is over, and keeps its stops', async () => {
    const { w, trader, looks, run } = await follows();
    trader.holds('BTC', '0.03');
    await looks();
    const px = a('10000');
    vi.spyOn(w.venue, 'candles').mockImplementation(async (_symbol, _step, ask) => {
      const openAt = new Date((typeof ask === 'object' && ask.openBefore ? ask.openBefore : w.now()).getTime() - 60 * 60_000);
      const value = [{ openAt, openPrice: px, highPrice: px, lowPrice: px, closePrice: px, baseVolume: a('1') }];
      return { venueId: 'practice', asOf: w.now(), value };
    });
    for (let day = 0; day < 91; day += 1) {
      w.wait(DAY);
      await w.first.runs.tick();
    }
    trader.holds('BTC', '0');
    trader.holds('ETH', '0.03');
    const before = w.sent.length;
    const now = await looks(3);
    expect([now.held, now.stopsOf('BTC')]).toEqual([{ BTC: '0.03' }, ['0.03 at 9000']]);
    expect(w.sent).toHaveLength(before);
    expect(await w.state(run)).toMatchObject({ endReason: null });
    // It can't close what it holds either, so it keeps the place of its trader: a second copy would hold the same once more.
    await w.first.signals.stop((await w.first.live.find(run.userId, run.runId))!, 'user_stop', true);
    expect((await looks(2)).held).toEqual({ BTC: '0.03' });
    const [{ keeps }] = await db.sql<[{ keeps: boolean }]>`
      SELECT holds_trader IS NOT NULL AS keeps FROM trade.quant_signal_runs WHERE user_id = ${run.userId} AND run_id = ${run.runId}`;
    expect(keeps).toBe(true);
  });

  // Catches: anything that a copy opens although strategies are switched off here.
  it('opens nothing where strategies are switched off, and still gets out', async () => {
    const { w, trader, looks } = await follows();
    trader.holds('BTC', '0.03');
    await looks();
    const off = w.process({ signals: false });
    trader.holds('ETH', '0.03');
    trader.holds('BTC', '0');
    expect((await looks(3, off)).held).toEqual({});
  });
});
