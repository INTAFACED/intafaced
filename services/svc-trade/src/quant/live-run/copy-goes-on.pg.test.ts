import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Context } from '@intafaced/contracts/trpc';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import type { PreparedVenueAction } from '@intafaced/venue-contracts';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { EverythingOff } from './everything-off.js';
import { BUILDER, madeUpTrader, signalWorld, type SignalWorld } from './signal-runs.testkit.js';
import { StrategyDoor } from './strategy-door.js';
import { strategyRunsRouter } from './strategy-runs-router.js';
import type { AskTrader } from './trader-wants.js';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** What a person sees who lets a copy go on after its permission has ended. Nobody asked about the trader in between. */
describe('a copy that gets the next permission', () => {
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

  /** It holds 0.03 BTC, its permission ended a day ago, and now its person signs the next one. */
  const goesOn = async () => {
    const trader = madeUpTrader();
    const late: (() => void)[] = [];
    let isLate = false;
    const asksTrader: AskTrader = async (question) => {
      const answer = await trader.asks(question);
      if (isLate) await new Promise<void>((arrives) => late.push(arrives));
      return answer;
    };
    const w = signalWorld(db.sql, { coins: ['BTC'], trader, asksTrader });
    worlds.push(w);
    w.price(10_000, 'BTC');
    const px = a('10000');
    vi.spyOn(w.venue, 'candles').mockImplementation(async (_symbol, _step, ask) => {
      const openAt = new Date((typeof ask === 'object' && ask.openBefore ? ask.openBefore : w.now()).getTime() - HOUR);
      const value = [{ openAt, openPrice: px, highPrice: px, lowPrice: px, closePrice: px, baseVolume: a('1') }];
      return { venueId: 'practice', asOf: w.now(), value };
    });
    const run = await w.follows(trader.followId);
    trader.holds('BTC', '0.03');
    w.wait(3_000);
    await w.first.runs.tick();
    for (let day = 0; day < 91; day += 1) {
      w.wait(DAY);
      await w.first.runs.tick();
    }
    const { door, runs, signals, live } = w.first;
    const everything = new EverythingOff({ paired: async () => [], byItself: door.byItself, runs, others: [], still: [] });
    const deps = { door, live: runs, runs: live, signals, everything, lab: null, builder: BUILDER, asset: 'USDC', now: w.now };
    const forwardedPrincipal = { raw: 'TEST who asks', signature: 'TEST signed by the front door', region: 'DE' };
    const context = { principal: w.person, service: null, region: 'DE', requestId: 'r', forwardedPrincipal } as Context;
    const caller = strategyRunsRouter(new StrategyDoor(deps)).createCaller(context);
    const { sign } = await caller.renew({ runId: run.runId });
    if (!sign) throw new Error('nothing to sign');
    const { actionKey, digest, typedData } = sign;
    isLate = true;
    const signature = await w.sign({ digest, typedData } as PreparedVenueAction);
    expect((await caller.renew({ runId: run.runId, signed: { actionKey, signature } })).run.permission).toMatchObject({ isOver: false });
    const looks = async (seconds: number) => {
      w.wait(seconds * 1_000);
      await w.first.runs.tick();
      return { ...(await w.state(run)), held: (await w.look(run.subAccount)).held };
    };
    const arrives = () => {
      isLate = false;
      for (const one of late.splice(0)) one();
    };
    return { w, trader, looks, arrives };
  };

  // Catches: "Let it go on" that ends the copy in the same moment, with words that nobody could see the trader, although nobody had asked.
  it('waits for the first word about the trader, and then does what they did meanwhile', async () => {
    const { trader, looks, arrives } = await goesOn();
    expect(await looks(3)).toEqual({ state: 'running', endReason: null, held: { BTC: '0.03' } });
    arrives();
    trader.holds('BTC', '0');
    await looks(3);
    expect(await looks(3)).toEqual({ state: 'running', endReason: null, held: {} });
  });

  // Catches: the same after the exchange, or this service, was away for longer than the trader may be silent.
  it.each(['the exchange was away', 'nobody looked'])('waits for the first word also after %s', async (what) => {
    const { w, trader, looks, arrives } = await goesOn();
    arrives();
    await looks(3);
    const away = what === 'nobody looked' ? null : vi.spyOn(w.venue, 'positions').mockRejectedValue(new Error('TEST: no answer'));
    const silent = trader.asks;
    trader.asks = async () => new Promise(() => undefined);
    if (away) for (let look = 0; look < 14; look += 1) await w.first.runs.tick().then(() => w.wait(30_000));
    else w.wait(400_000);
    away?.mockRestore();
    expect(await looks(3)).toMatchObject({ state: 'running', endReason: null, held: { BTC: '0.03' } });
    trader.asks = silent;
  });

  // Catches: a copy that holds for hours what nobody can see the end of, because the exchange stumbles once every few minutes and the silence begins anew.
  it('adds up the silence of a trader over the moments in which the exchange was away', async () => {
    const { w, trader, looks, arrives } = await goesOn();
    arrives();
    await looks(3);
    trader.asks = async () => Promise.reject(new Error('TEST: nobody can see them'));
    let silent = 0;
    let state: string | undefined = 'running';
    for (; silent < 1_800 && state === 'running'; silent += 30) {
      const away = silent % 120 === 90 ? vi.spyOn(w.venue, 'positions').mockRejectedValue(new Error('TEST: no answer')) : null;
      ({ state } = await looks(30).catch(() => ({ state: 'running' })));
      away?.mockRestore();
    }
    expect(await looks(3)).toMatchObject({ endReason: 'trader_unread', held: {} });
    expect(silent).toBeGreaterThanOrEqual(300);
    expect(silent).toBeLessThanOrEqual(600);
  });

  // Catches: a copy that holds on for ever because the word never comes.
  it('closes and ends when that word does not come for five minutes', async () => {
    const { looks } = await goesOn();
    for (let look = 0; look < 12; look += 1) expect((await looks(27)).state).toBe('running');
    expect(await looks(3)).toEqual({ state: 'stopped', endReason: 'trader_unread', held: {} });
  });
});
