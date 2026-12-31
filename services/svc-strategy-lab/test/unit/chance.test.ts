import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount as a } from '@intafaced/money-math';
import { VERSIONS, luckIn100, type Luck, type Setting } from '../../src/engine/chance.js';
import { curveOf, moneyReport } from '../../src/engine/report.js';
import { runEngine, type EngineResult } from '../../src/engine/run.js';
import type { Candle } from '../../src/fx.js';
import type { Signal } from '../../src/signal/signal.js';
import { dice, randomCandles } from '../support/candles.js';

const HOUR = 3_600_000;
const bars = randomCandles(11, 2_000, HOUR);
const costs = { venueFeeBps: a('4.5'), appFeeBps: a('2'), spreadBps: a('1'), slippageBps: a('1'), delayMs: 1_000 };
const SETTING: Setting = {
  bars,
  spanMs: HOUR,
  tradeFrom: 0,
  size: { usd: '500' },
  stopPercent: a('20'),
  targetPercent: null,
  money: a('1000'),
  costs,
  funding: new Map(),
  sizeDecimals: 5,
  closeAtEnd: true,
};
const play = (signal: Signal, more: Partial<Setting> = {}): Promise<EngineResult> => runEngine({ ...SETTING, ...more, signal });
/** The answer, and every version that was played for it. The first are the strategy's own trades again. */
async function versions(result: EngineResult, more: Partial<Setting> = {}): Promise<{ luck: Luck; seen: EngineResult[] }> {
  const seen: EngineResult[] = [];
  const found = await luckIn100(result, { ...SETTING, ...more }, async (input) => {
    const one = await runEngine(input);
    seen.push(one);
    return one;
  });
  return { luck: found, seen };
}
const luck = async (result: EngineResult): Promise<number | null> => (await versions(result)).luck.asGood;

/** Side and length of every trade in candles, from the close it was decided at to the one it was over at, however they are ordered. */
const lengthsOf = (r: EngineResult): string[] =>
  r.trades.map((t) => `${t.long ? 'long' : 'short'} ${((t.exitDecidedAt ?? t.exit?.at ?? 0) - t.decidedAt) / HOUR}`).sort();

/** Holds or doesn't, as `at` says for each candle. */
const holding = (at: (i: number) => boolean | null): Signal => {
  let i = -1;
  return {
    next: () => {
      i += 1;
      const now = at(i);
      return { enterLong: now === true, exitLong: now !== true, enterShort: now === false, exitShort: now !== false };
    },
  };
};

describe('versions that began at random moments', () => {
  it('none of them does as well as one that knows the future, and all do as well as one that knows it and is always wrong', async () => {
    const rises = (i: number): boolean => (bars[Math.min(bars.length - 1, i + 6)] as Candle).c > (bars[i] as Candle).c;
    const block = (i: number): number => Math.floor(i / 6) * 6;
    expect(await luck(await play(holding((i) => rises(block(i)))))).toBe(0);
    expect(await luck(await play(holding((i) => !rises(block(i)))))).toBe(100);
  });

  it('stand on both sides of ones that know nothing, and the same test always gives the same number', async () => {
    const found: number[] = [];
    for (let seed = 1; seed <= 8; seed += 1) {
      const roll = dice(seed);
      const side = Array.from({ length: 100 }, () => (roll() < 0.4 ? null : roll() < 0.5));
      const result = await play(holding((i) => side[Math.floor(i / 20)] ?? null));
      const n = await luck(result);
      expect(await luck(result)).toBe(n);
      found.push(n ?? -1);
    }
    expect(Math.min(...found)).toBeGreaterThan(0);
    // Not one kind of answer: luck is spread out, and in the middle it is about even.
    const middle = found.reduce((s, n) => s + n, 0) / found.length;
    expect([middle > 20, middle < 80]).toEqual([true, true]);
  }, 60_000);

  it('strategies that know nothing pass about as rarely as luck allows, also with a tight stop and in again at once', async () => {
    const found: number[] = [];
    for (let seed = 1; seed <= 60; seed += 1) {
      const market = randomCandles(1_000 + seed, 200, HOUR);
      const roll = dice(seed * 7 + 3);
      const more = { bars: market, stopPercent: a('0.4'), size: { usd: '900' } };
      const { luck: one } = await versions(
        await play(
          holding(() => (roll() < 0.15 ? null : true)),
          more,
        ),
        more,
      );
      if (one.asGood !== null) found.push(one.asGood);
    }
    expect(found.length).toBeGreaterThan(50);
    // Up to 5 in 100 is what the lab wants to see, and 6 in 100 of these would get there by chance: 3 or 4 of 60.
    expect(found.filter((n) => n <= 5).length).toBeLessThanOrEqual(8);
    expect(found.filter((n) => n > 50).length).toBeGreaterThan(15);
  }, 60_000);

  it('trade exactly as often, the same way and for as long', async () => {
    const result = await play(holding((i) => (i % 40 < 13 ? true : i % 40 >= 25 && i % 40 < 32 ? false : null)));
    const { luck: found, seen } = await versions(result);
    expect(found).toEqual({ asGood: expect.any(Number), why: null });
    expect(seen).toHaveLength(1 + VERSIONS);
    for (const r of seen) expect(lengthsOf(r)).toEqual(lengthsOf(result));
    expect(new Set(seen.map((r) => r.trades[0]?.decidedAt)).size).toBeGreaterThan(10);
  });

  /** Every candle falls and rises by 2% on its way, so a stop of 1% ends any trade in its first candle. */
  const wild = randomCandles(4, 120, HOUR).map((b) => ({ ...b, h: (b.o * 102n) / 100n, l: (b.o * 98n) / 100n, c: b.o }));
  it.each([
    [120, 'long only', (): boolean => true, 'alike'],
    [119, 'either way', (i: number): boolean => i % 3 === 0, null],
    [90, 'long only', (i: number): boolean | null => (i % 4 === 3 ? null : true), null],
    [60, 'long only', (i: number): boolean | null => (i % 2 === 1 ? null : true), null],
  ] as [number, string, (i: number) => boolean | null, string | null][])(
    'with a stop in every candle and in again at its very close, %i trades %s: none comes out shorter',
    async (count, _way, at, why) => {
      const setting = { bars: wild, stopPercent: a('1'), money: a('10000') };
      const result = await play(holding(at), setting);
      expect(result.trades.length).toBeGreaterThanOrEqual(Math.min(count, 119));
      expect(result.trades.every((t) => t.exitKind === 'stop')).toBe(true);
      const { luck: found, seen } = await versions(result, setting);
      expect(found.why).toBe(why);
      expect(found.asGood === null).toBe(why !== null);
      for (const r of seen) expect(lengthsOf(r)).toEqual(lengthsOf(result));
    },
  );

  it('a version that lost much trades on with the same dollars, as the strategy did', async () => {
    // $900 of $1,000: after a loss of $100 there would be no next order, and only the lucky versions would be left to compare with.
    const more = { size: { usd: '900' } };
    const rises = (i: number): boolean => (bars[Math.min(bars.length - 1, i + 6)] as Candle).c > (bars[i] as Candle).c;
    const result = await play(
      holding((i) => rises(Math.floor(i / 6) * 6)),
      more,
    );
    const { luck: found, seen } = await versions(result, more);
    expect([found, seen.length]).toEqual([{ asGood: 0, why: null }, 1 + VERSIONS]);
  });

  it('one that came out shorter is never counted, and when that happens too often there is no number', async () => {
    const result = await play(holding((i) => i % 20 < 10));
    const { luck: whole } = await versions(result);
    /** Every `each`-th version misses a trade. It ends far ahead, so it would be seen in the number. */
    const spoilt = async (each: number): Promise<{ found: Luck; asked: number; short: number }> => {
      let [asked, short] = [0, 0];
      const found = await luckIn100(result, SETTING, async (input) => {
        asked += 1;
        const one = await runEngine(input);
        if (asked === 1 || asked % each !== 0) return one;
        short += 1;
        return { ...one, trades: one.trades.slice(1), end: 2n * one.end };
      });
      return { found, asked, short };
    };
    const some = await spoilt(3);
    expect([some.short > 40, some.asked]).toEqual([true, 1 + VERSIONS + some.short]);
    expect(Math.abs((some.found.asGood ?? 1_000) - (whole.asGood ?? 0))).toBeLessThan(25);
    expect((await spoilt(1)).found).toEqual({ asGood: null, why: 'money' });
  });

  it('say nothing about fewer than 30 trades', async () => {
    const { luck: found, seen } = await versions(await play(holding((i) => (i % 100 < 50 ? true : null))));
    expect([found, seen]).toEqual([{ asGood: null, why: 'trades' }, []]);
  });
});

it('holding the coin ends where the report says the coin ended, without a cost', async () => {
  const start = a('1000');
  const result = await play(holding((i) => i % 10 < 5));
  const report = moneyReport(result, start, { bars, tradeFrom: 0 });
  const curve = curveOf(result, HOUR, { start, open: (bars[0] as Candle).o, bars });
  const last = a(curve.at(-1)?.held ?? '');
  // Both are cut off after 18 digits, one of them before it is multiplied.
  const said = start + (start * a(report.coinPercent)) / a('100');
  expect(last - said >= -100n && last - said <= 100n, `${formatAmount(last)} and ${formatAmount(said)}`).toBe(true);
});
