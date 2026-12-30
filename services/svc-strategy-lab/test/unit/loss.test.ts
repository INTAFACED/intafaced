import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/money-math';
import { lossOf, shuffle, type Cards, type LossInput } from '../../src/engine/loss.js';
import { runEngine, type Costs, type EngineResult, type EngineTrade } from '../../src/engine/run.js';
import type { Candle } from '../../src/fx.js';
import type { Signal } from '../../src/signal/signal.js';
import { dice, randomCandles } from '../support/candles.js';

const HOUR = 3_600_000;
const a = parseAmount;
const FREE: Costs = { venueFeeBps: 0n, appFeeBps: 0n, spreadBps: 0n, slippageBps: 0n, delayMs: 0 };
const REAL: Costs = { venueFeeBps: a('10'), appFeeBps: a('5'), spreadBps: a('20'), slippageBps: a('30'), delayMs: 0 };
const bar = (i: number, o: string, h: string, l: string, c: string): Candle => ({
  t: i * HOUR,
  o: a(o),
  h: a(h),
  l: a(l),
  c: a(c),
  v: a('100'),
});
const flat = (count: number): Candle[] => Array.from({ length: count }, (_, i) => bar(i, '100', '100', '100', '100'));

/** A result with this money at each close and a trade in every candle that nets what the candle did. */
const resultOf = (start: string, money: readonly string[], long = true): EngineResult => ({
  trades: money.map((m, i) => {
    const fill = {
      at: i * HOUR,
      buy: long,
      size: a('1'),
      base: a('100'),
      price: a('100'),
      cash: 0n,
      venueFee: 0n,
      appFee: 0n,
      spread: 0n,
      slippage: 0n,
      delay: 0n,
    };
    return {
      decidedAt: 0,
      long,
      entry: fill,
      exit: fill,
      exitKind: 'signal',
      exitDecidedAt: null,
      funding: 0n,
      net: a(m) - a(money[i - 1] ?? start),
    } as EngineTrade;
  }),
  skipped: [],
  equity: money.map((m, i) => ({ t: i * HOUR, money: a(m) })),
  decisions: [],
  end: a(money.at(-1) ?? start),
  hoursWithoutFunding: 0,
  ranOutAt: null,
});
const inputOf = (result: EngineResult, more: Partial<LossInput> = {}): LossInput => ({
  result,
  start: a('1000'),
  bars: flat(result.equity.length),
  spanMs: HOUR,
  stopPercent: a('3'),
  size: { usd: '500' },
  costs: FREE,
  ...more,
});
/** Money after each step, from $1,000. */
const walk = (steps: readonly number[], compounds: boolean): string[] => {
  let money = 1_000;
  return steps.map((s) => (money = compounds ? money * (1 + s) : money + s).toFixed(10));
};

describe('what the test saw', () => {
  it('falls, time under a high, worst trade and longest row, by hand', async () => {
    // High of 1200, down to 1080 (120 dollars, 10%), back at 1200 after 4 candles. Then 2000 down to 1850: more dollars, only 7.5%.
    const { seen } = await lossOf(inputOf(resultOf('1000', ['1200', '1150', '1080', '1190', '1200', '2000', '1850', '1900'])));
    expect(seen).toEqual({
      deepestFall: { usd: '150', percent: '10' },
      longestUnderMs: 4 * HOUR,
      stillUnder: false,
      worstTrade: { usd: '150', percent: '15' },
      longestLosingRow: { trades: 2, usd: '120' },
      // It never stood under the 1000 that its only day began with.
      worstDay: null,
    });
  });

  // Catches: a worst day counted from midnight's first candle, or from the start of the test, instead of from what was there when the day began.
  it('the worst day, from what the money was when that day began', async () => {
    // Day one begins at 1000 and ends at 1100 after 24 candles. Day two falls to 1045 and comes back to 1090. Day three only rises.
    const days = [
      ...Array.from({ length: 23 }, () => '990'),
      '1100',
      '1080',
      '1045',
      ...Array.from({ length: 22 }, () => '1090'),
      ...Array.from({ length: 24 }, () => '1200'),
    ];
    const { seen } = await lossOf(inputOf(resultOf('1000', days)));
    expect(seen.worstDay).toEqual({ usd: '55', percent: '5', day: '1970-01-02T00:00:00.000Z' });
  });

  it('counts from the start money, and says when the money never came back', async () => {
    const { seen, says } = await lossOf(inputOf(resultOf('1000', ['990', '1000', '950', '960', '940'])));
    // Back at 1000 at the second close; three candles under it since.
    expect(seen).toMatchObject({ deepestFall: { usd: '60', percent: '6' }, longestUnderMs: 3 * HOUR, stillUnder: true });
    expect(says[0]).toContain('at the end it still was');
  });

  it('a series that only rises has no fall, in the test or in any shuffle', async () => {
    const steps = Array.from({ length: 200 }, (_, i) => (i % 3 === 0 ? 0 : 0.001));
    const { seen, wholeTest, says } = await lossOf(inputOf(resultOf('1000', walk(steps, true)), { size: { percentOfMoney: '50' } }));
    expect(seen).toMatchObject({
      deepestFall: { usd: '0', percent: '0' },
      longestUnderMs: 0,
      worstTrade: null,
      longestLosingRow: { trades: 0, usd: '0' },
      worstDay: null,
    });
    expect(wholeTest).toMatchObject({
      oneIn2: { percent: '0.00' },
      oneIn100: { usd: '0.00', percent: '0.00' },
      endedBelowStartPercent: '0.0',
    });
    expect(says[0]).toContain('No single trade lost money');
  });
});

describe('what one trade can lose', () => {
  it('at the stop, with every cost, by hand and as the engine books it', async () => {
    // $500 in: 0.4% of spread and slippage is 502 paid, fee 0.753. Out at 97%: 485 less 1.94 is 483.06, fee 0.72459.
    const bars = [bar(0, '100', '100', '100', '100'), bar(1, '100', '100', '96', '96'), bar(2, '96', '96', '96', '96')];
    let first = true;
    const signal: Signal = { next: () => ({ enterLong: first, exitLong: (first = false), enterShort: false, exitShort: false }) };
    const result = await runEngine({
      bars,
      spanMs: HOUR,
      tradeFrom: 0,
      signal,
      size: { usd: '500' },
      stopPercent: a('3'),
      targetPercent: null,
      money: a('1000'),
      costs: REAL,
      funding: new Map(),
      sizeDecimals: 5,
      closeAtEnd: true,
    });
    const { oneTrade } = await lossOf(inputOf(result, { bars, costs: REAL }));
    expect(oneTrade).toMatchObject({ side: 'long', usd: '500', atStop: { usd: '20.41759', percent: '2.041759' } });
    expect(formatAmount(-(result.trades[0]?.net ?? 0n))).toBe('20.41759');
  });

  it('counts the delay the tested trades paid at their entries', async () => {
    const result = resultOf('1000', ['1000']);
    // 0.5 on an order of 100 is half a percent: 2.5 on 500, on top of the 15 at the stop.
    const trades = result.trades.map((t) => ({ ...t, entry: { ...t.entry, delay: a('0.5') } }));
    expect((await lossOf(inputOf({ ...result, trades }))).oneTrade?.atStop.usd).toBe('17.5');
  });

  it('when the price jumps past the stop: a long ends at nothing, a short does not end there', async () => {
    const jump = { stopPercent: a('30'), size: { percentOfMoney: '100' } };
    const long = await lossOf(inputOf(resultOf('1000', ['1000']), jump));
    expect(long.oneTrade).toMatchObject({ atStop: { usd: '300' }, atTwice: { usd: '600' }, atFiveTimes: { usd: '1000', percent: '100' } });
    expect(long.says.at(-1)).toContain('buying loses at most what you put in');
    const short = await lossOf(inputOf(resultOf('1000', ['1000'], false), jump));
    expect(short.oneTrade).toMatchObject({ side: 'short', atFiveTimes: { usd: '1500', percent: '150' } });
    expect(short.says.at(-1)).toContain('up about 100%, and beyond that more than you have');
  });

  it('with every cost and all the money in it, a long loses all of it and no more', async () => {
    for (const costs of [REAL, { ...REAL, spreadBps: a('1000'), slippageBps: a('1000') }]) {
      const { oneTrade } = await lossOf(
        inputOf(resultOf('1000', ['1000']), { stopPercent: a('30'), size: { percentOfMoney: '100' }, costs }),
      );
      expect(Number(oneTrade?.usd)).toBeLessThan(1_000);
      expect(Number(oneTrade?.atFiveTimes.usd)).toBeCloseTo(1_000, 9);
      expect(Number(oneTrade?.atFiveTimes.usd)).toBeLessThanOrEqual(1_000);
    }
  });

  it('a fall under a cent is printed as it is, not as 0', async () => {
    const steps = Array.from({ length: 400 }, (_, i) => (i % 2 ? 0.0004 : -0.0004));
    const { says, wholeTest } = await lossOf(inputOf(resultOf('1000', walk(steps, false))));
    expect(says[0]).toContain('up to $0.0004, or up to 0.00004%, below an earlier high');
    expect(Number(wholeTest?.oneIn2.percent)).toBeGreaterThan(0);
  });

  it('finds the worst open past a stop that was still waiting', async () => {
    const bars = [
      bar(0, '110', '110', '100', '100'), // Its stop at 106.7 is hit in the same candle, so it is not waiting any more.
      bar(1, '100', '101', '98', '99'), // Stop at 97.
      bar(2, '99', '99', '98', '98'), // Stop at 96.03.
      bar(3, '90', '95', '89', '94'), // 10% under 100: 7 past the stop. Both stops are hit.
      bar(4, '80', '80', '80', '80'), // 11.11% under 90: 8.11 past the stop.
      bar(5, '88', '88', '88', '88'), // 10% over 80: 7 past a short's stop.
    ];
    // A candle that only warmed the signal up does not count.
    const warm = bar(-1, '500', '500', '499', '499');
    const money = bars.map(() => '1000');
    const long = (await lossOf(inputOf(resultOf('1000', money), { bars: [warm, ...bars] }))).oneTrade;
    expect(long).toMatchObject({ gapPercent: '8.111111', atGap: { usd: '55.555555' } });
    expect((await lossOf(inputOf(resultOf('1000', money.slice(0, 4)), { bars: bars.slice(0, 4) }))).oneTrade).toMatchObject({
      gapPercent: '7',
      atGap: { usd: '50' },
    });
    expect((await lossOf(inputOf(resultOf('1000', money, false), { bars }))).oneTrade).toMatchObject({
      gapPercent: '7',
      atGap: { usd: '50' },
    });
    expect((await lossOf(inputOf(resultOf('1000', money.slice(0, 3)), { bars: bars.slice(0, 3) }))).oneTrade?.gapPercent).toBe('0');
  });

  it('is nothing when the lab would not send the order', async () => {
    const { oneTrade, says } = await lossOf(inputOf(resultOf('1000', ['1000']), { size: { usd: '1001' } }));
    expect(oneTrade).toBeNull();
    expect(says[1]).toContain('does not borrow');
  });
});

/** As many steps up as down, in a random order. */
function coin(count: number, step: number, seed: number): number[] {
  const roll = dice(seed);
  return Array.from({ length: count }, (_, i) => ({ s: i % 2 ? step : -step, by: roll() }))
    .sort((x, y) => x.by - y.by)
    .map((x) => x.s);
}

describe('the same days in another order', () => {
  it('the same input gives the same answer, another input another one', async () => {
    const steps = coin(800, 0.01, 1);
    const one = inputOf(resultOf('1000', walk(steps, true)), { size: { percentOfMoney: '100' } });
    const first = await lossOf(one);
    expect(await lossOf(one)).toEqual(first);
    expect(first.wholeTest?.candles).toBe(800);
    expect(first.days30?.candles).toBe(720);
    const other = inputOf(resultOf('1000', walk([...steps].reverse(), true)), { size: { percentOfMoney: '100' } });
    expect((await lossOf(other)).wholeTest).not.toEqual(first.wholeTest);
  });

  it.each([
    ['a share of the money', { percentOfMoney: '100' }, 0.01],
    ['fixed dollars', { usd: '10' }, 5],
  ] as const)('coin flips with %s: as deep as real coin flips, within 15%%', async (_name, size, step) => {
    const compounds = 'percentOfMoney' in size;
    const count = 3_000;
    // The truth, without any of the code under test: 3,000 new series of coin flips.
    const roll = dice(77);
    const falls = Array.from({ length: 3_000 }, () => {
      let [money, top, deepest] = [1_000, 1_000, 0];
      for (let k = 0; k < count && money >= 10; k += 1) {
        const change = roll() < 0.5 ? step : -step;
        money = compounds ? money * (1 + change) : money + change;
        top = Math.max(top, money);
        deepest = Math.max(deepest, 1 - money / top);
      }
      return 100 * deepest;
    }).sort((x, y) => x - y);
    const truth = falls[Math.floor(0.95 * falls.length)] as number;
    const { wholeTest } = await lossOf(inputOf(resultOf('1000', walk(coin(count, step, 5), compounds)), { size }));
    // The shuffle only ever sees one series of 3,000 flips. This one is off by 2%; of 12 others the worst was off by 16%.
    expect(Math.abs(Number(wholeTest?.oneIn20.percent) / truth - 1)).toBeLessThan(0.15);
  });

  it('a share of the money compounds, fixed dollars do not', async () => {
    // Every candle the same, so the order cannot matter and the answer is exact.
    const down = async (compounds: boolean, size: LossInput['size']) =>
      (await lossOf(inputOf(resultOf('1000', walk(Array<number>(200).fill(compounds ? -0.01 : -4), compounds)), { size }))).wholeTest;
    // 1 - 0.99^200, and 200 times $4.
    expect(await down(true, { percentOfMoney: '100' })).toMatchObject({
      oneIn2: { usd: '866.02', percent: '86.60' },
      endedBelowStartPercent: '100.0',
    });
    expect(await down(false, { usd: '100' })).toMatchObject({ oneIn2: { usd: '800.00', percent: '80.00' }, oneIn100: { usd: '800.00' } });
    // With $598 left an order of $600 is refused, so it loses nothing more.
    expect(await down(false, { usd: '600' })).toMatchObject({ oneIn2: { usd: '404.00' }, oneIn100: { usd: '404.00' } });
  });

  it('losses that come together fall deeper in blocks than one by one', async () => {
    const steps = Array.from({ length: 1_000 }, (_, i) => (Math.floor(i / 50) % 2 ? 0.01 : -0.01));
    const cards: Cards = {
      start: 1_000,
      changes: Float64Array.from(steps),
      compounds: true,
      begins: new Uint8Array(steps.length).fill(1),
      least: 10,
      block: 1,
      seed: 1,
    };
    const { wholeTest } = await lossOf(inputOf(resultOf('1000', walk(steps, true)), { size: { percentOfMoney: '100' } }));
    const single = await shuffle(cards, steps.length);
    expect(Number(wholeTest?.oneIn20.percent)).toBeGreaterThan(1.3 * Number(single.oneIn20.percent));
    expect(Number(wholeTest?.oneIn2.percent)).toBeGreaterThan(1.3 * Number(single.oneIn2.percent));
  });

  it('gives no number for too few trades, too few candles, or 30 days from a shorter test', async () => {
    const good = resultOf('1000', walk(coin(400, 1, 2), false));
    const few = await lossOf(inputOf({ ...good, trades: good.trades.slice(0, 29) }));
    expect([few.wholeTest, few.days30]).toEqual([null, null]);
    expect(few.says.join(' ')).toContain('another order is not known');
    expect((await lossOf(inputOf({ ...good, trades: good.trades.slice(0, 30) }))).wholeTest).not.toBeNull();
    expect((await lossOf(inputOf(resultOf('1000', walk(coin(99, 1, 2), false))))).wholeTest).toBeNull();
    const short = await lossOf(inputOf(good));
    expect([short.wholeTest?.candles, short.days30]).toEqual([400, null]);
    expect(short.says.join(' ')).toContain('too short to say this for 30 days');
  });
});

it('5,000 candles of a real engine run: quick, in at most 5 sentences without a hopeful word', async () => {
  const bars = randomCandles(3, 5_000, HOUR);
  const roll = dice(4);
  const signal: Signal = {
    next: (_b, now) => ({
      enterLong: now === 'flat' && roll() < 0.05,
      exitLong: roll() < 0.05,
      enterShort: now === 'flat' && roll() < 0.05,
      exitShort: roll() < 0.05,
    }),
  };
  const size = { percentOfMoney: '50' };
  const result = await runEngine({
    bars,
    spanMs: HOUR,
    tradeFrom: 0,
    signal,
    size,
    stopPercent: a('3'),
    targetPercent: null,
    money: a('1000'),
    costs: { ...REAL, delayMs: 2_000 },
    funding: new Map(),
    sizeDecimals: 5,
    closeAtEnd: true,
  });
  const began = performance.now();
  const loss = await lossOf(inputOf(result, { bars, size, costs: { ...REAL, delayMs: 2_000 } }));
  const took = performance.now() - began;
  expect(loss.says.length).toBeLessThanOrEqual(5);
  expect(loss.says.join(' ')).not.toMatch(/safe|guarantee|promise|expected|profit|gain|earn|should|NaN|undefined/i);
  // About 130 ms; the limit leaves room for a busy one.
  expect(took).toBeLessThan(2_000);
});
