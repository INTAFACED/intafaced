import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { compare, formatAmount, parseAmount as a, sub } from '@intafaced/ledger-client/money';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { madeUpTrader, signalWorld, type SignalWorld } from './signal-runs.testkit.js';
import type { RunKey } from './signal-store.js';

const COINS = ['BTC', 'ETH', 'SOL'];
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

  const follows = async (over: Parameters<SignalWorld['follows']>[1] = {}) => {
    const trader = madeUpTrader();
    const w = signalWorld(db.sql, { coins: COINS, trader });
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
});
