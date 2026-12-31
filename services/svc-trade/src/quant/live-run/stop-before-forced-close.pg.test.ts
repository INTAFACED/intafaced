import { formatAmount, parseAmount as a } from '@intafaced/ledger-client/money';
import { widestStopAlone, type UserVenueMarket } from '@intafaced/venue-contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { signalWorld, type SignalWorld } from './signal-runs.testkit.js';

describe('a stop is met before the exchange closes by force', () => {
  let db: TestDatabase;
  const worlds: SignalWorld[] = [];
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterAll(async () => {
    for (const one of worlds) one.close();
    await db?.drop();
  }, 30_000);
  const world = (market: { readonly maxLeverage?: number; readonly onlyIsolated?: boolean }) => {
    const made = signalWorld(db.sql, { market });
    worlds.push(made);
    return made;
  };
  const listed = async (w: SignalWorld): Promise<UserVenueMarket> => {
    const [market] = (await w.venue.markets(null)).value;
    if (!market) throw new Error('no market is listed');
    return market;
  };
  const wideRoom = { maxOrder: '1100', maxLeverage: '5', dailyLoss: '900', totalLoss: '900' };
  /** Starts a run with this stop, lets it open, and says what is there. */
  const opened = async (w: SignalWorld, stopPercent: string, to: 'long' | 'short' = 'long') => {
    const run = await w.start({ signal: { stopPercent }, limits: wideRoom });
    await w.signal(run, to);
    await w.first.runs.tick();
    return { run, ...(await w.look(run.subAccount)) };
  };
  const forced = async (w: SignalWorld, subAccount: string) =>
    (await w.venue.liquidations({ ...w.main, subAccount }, new Date(0))).value.length;

  // Catches: a trade whose exchange closes it at 5% against it while its stop waits at 8% and the rest of the account lies unused.
  it.each([
    { is: 'every position stands alone', market: { maxLeverage: 10, onlyIsolated: true }, byHand: null },
    { is: 'the person set it so by hand', market: { maxLeverage: 40 }, byHand: 100_000 },
  ])('opens nothing with a wider stop where $is', async ({ market, byHand }) => {
    const w = world(market);
    const run = await w.start({ signal: { stopPercent: '8' }, limits: wideRoom });
    if (byHand !== null)
      await w.atTheExchange({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: byHand, marginMode: 'isolated' }, run.subAccount);
    await w.signal(run, 'long');
    await w.first.runs.tick();
    expect((await w.look(run.subAccount)).positions).toEqual([]);
    expect((await w.first.store.latestSignal(run))?.outcome).toContain(
      'not opened: in BTC-PERP only the money set aside for a trade stands behind it',
    );
  });

  // Catches: a widest stop that is told to a person and either opens nothing, or is overtaken by the forced close after all.
  it.each([3, 5, 10, 20, 40].flatMap((maxLeverage) => (['long', 'short'] as const).map((side) => ({ maxLeverage, side }))))(
    'holds the widest stop it names: $side, up to $maxLeverage x',
    async ({ maxLeverage, side }) => {
      const w = world({ maxLeverage, onlyIsolated: true });
      // The largest leverage of the market is the worst that anybody can set there.
      const widest = widestStopAlone(await listed(w), a('1000'));
      if (widest === null) throw new Error('it says that the whole account stands behind it');
      expect(widest > 0n).toBe(true);
      const run = await w.start({ signal: { stopPercent: formatAmount(widest) }, limits: wideRoom });
      await w.atTheExchange(
        { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: maxLeverage * 10_000, marginMode: 'isolated' },
        run.subAccount,
      );
      await w.signal(run, side);
      await w.first.runs.tick();
      const { positions, stops } = await w.look(run.subAccount);
      expect(positions).toMatchObject([{ side }]);
      const at = Number(stops[0]?.at);
      // A few dollars before its stop everything still stands; a few behind it the stop has closed it, and the exchange nothing by force.
      const off = side === 'long' ? 15 : -15;
      w.price(Math.round(at + off));
      expect((await w.look(run.subAccount)).positions).toHaveLength(1);
      w.price(Math.round(at - off));
      expect((await w.look(run.subAccount)).positions).toEqual([]);
      expect(await forced(w, run.subAccount)).toBe(0);
    },
  );

  // Catches: a rule for such markets that also shuts the ordinary ones, where the whole account stands behind a trade.
  it('leaves a wide stop alone where the whole account stands behind it', async () => {
    const w = world({ maxLeverage: 40 });
    expect(widestStopAlone(await listed(w), a('1000'))).toBeNull();
    const { run, positions } = await opened(w, '8');
    expect(positions).toHaveLength(1);
    w.price(56_400);
    expect((await w.look(run.subAccount)).positions).toHaveLength(1);
  });
});
