import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount as a } from '@intafaced/money-math';
import { INTERVAL_MS, type Strategy } from '@intafaced/strategy-lab-contract';
import { runEngine } from '../../src/engine/run.js';
import { starterOf } from '../../src/engine/work-out.js';
import { warmUpOf } from '../../src/format/check.js';
import { rowOf, type Candle } from '../../src/fx.js';
import { Wants } from '../../src/lab/wants.js';
import { decide, type Position } from '../../src/signal/signal.js';
import { randomCandles } from '../support/candles.js';

const SPAN = INTERVAL_MS['1m'];
const START = Date.UTC(2026, 0, 1);
const ema = (length: string) => ({ fn: 'ema' as const, args: [{ price: 'close' as const }, { num: length }] });
const base = { format: 'strategy-lab/1', name: 'TEST', coin: 'BTC', interval: '1m', size: { usd: '400' }, stopPercent: '0.6' } as const;
const RULES: Strategy = {
  ...base,
  takeProfitPercent: '1',
  signal: {
    kind: 'rules',
    inputs: [],
    // What it held some candles ago matters too, so a run that forgets it decides something else.
    lines: [{ name: 'was_out', is: { of: { position: 'flat' }, ago: 3 } }],
    enterLong: { op: 'and', a: { fn: 'crossover', args: [ema('5'), ema('13')] }, b: { line: 'was_out' } },
    exitLong: { fn: 'crossunder', args: [ema('5'), ema('13')] },
    enterShort: { op: 'and', a: { fn: 'crossunder', args: [ema('5'), ema('13')] }, b: { line: 'was_out' } },
    exitShort: { fn: 'crossover', args: [ema('5'), ema('13')] },
  },
};

/** The practice exchange's reader, as it stands at one moment. */
const reader = (bars: readonly Candle[]) => {
  const asked: number[] = [];
  const rows = bars.map(rowOf);
  const it = {
    time: 0,
    asked,
    lost: new Set<number>(),
    market: async () => ({ network: 'pretend' as const, time: it.time, sizeDecimals: 5, bid: null, ask: null }),
    candles: async (_coin: string, _interval: string, { from, to, now }: { from: number; to: number; now?: true }) => {
      if (!now) throw new Error('TEST: it stands in the line of those who only read');
      const found = rows.filter(([t]) => t >= from && t < to && t + SPAN <= it.time && !it.lost.has(t));
      asked.push(found.length);
      return found;
    },
  };
  return it;
};

/** Plays the test, and says for every close what was held, at which price, and what was decided. */
async function tested(strategy: Strategy, bars: readonly Candle[], tradeFrom: number) {
  const signal = await (await starterOf(strategy)).start();
  const seen: { until: number; side: Position; want: Position }[] = [];
  const result = await runEngine({
    bars,
    spanMs: SPAN,
    tradeFrom,
    signal: {
      next: async (candle, side) => {
        const wish = await signal.next(candle, side);
        // The target is put in below, from the price that was paid.
        const { open, close } = decide(side, wish, false);
        seen.push({ until: candle.t + SPAN, side, want: open ?? (close === null ? side : 'flat') });
        return wish;
      },
    },
    size: strategy.size,
    stopPercent: a(strategy.stopPercent),
    targetPercent: strategy.takeProfitPercent === undefined ? null : a(strategy.takeProfitPercent),
    money: a('1000'),
    costs: { venueFeeBps: a('4.5'), appFeeBps: a('2.5'), spreadBps: a('1'), slippageBps: a('1'), delayMs: 500 },
    funding: new Map(),
    sizeDecimals: 5,
    closeAtEnd: false,
  });
  return seen.slice(tradeFrom).map((one, i) => {
    const trade = result.trades.find((t) => t.entry.at < one.until && (t.exit === null || t.exit.at >= one.until));
    const [close] = result.decisions[i]?.split('/') ?? [];
    return { ...one, price: one.side === 'flat' || !trade ? null : formatAmount(trade.entry.price), byTarget: close === 'target' };
  });
}

describe('what a strategy wants right now', () => {
  const bars = randomCandles(7, 700, SPAN, START);

  // Catches: a run that trades something else than what was tested, because it reads other candles, forgets what it held, or decides in its own way.
  it('is at every close exactly what the test decided there, whoever answers', async () => {
    const tradeFrom = warmUpOf(RULES);
    const all = await tested(RULES, bars, tradeFrom);
    const market = reader(bars);
    const since = START + (tradeFrom + 1) * SPAN;
    let one = new Wants(market);
    const seen = new Set<string>();
    for (const [i, { until, side, price, want, byTarget }] of all.entries()) {
      market.time = until + 900;
      // A new process in between knows nothing and says the same.
      if (i % 50 === 25) one = new Wants(market);
      const before = all.slice(0, i).map((x) => ({ at: x.until, is: x.side }));
      const held = side === 'flat' || price === null ? null : { side, price };
      const said = await one.ask({ strategy: RULES, until, since, held, before });
      expect({ until, want: said.want }).toEqual({ until, want: byTarget ? 'flat' : want });
      seen.add(`${side} ${said.want}`);
    }
    // It really was in every situation.
    expect([...seen].toSorted()).toEqual(
      expect.arrayContaining(['flat flat', 'flat long', 'flat short', 'long flat', 'long long', 'short flat', 'short short']),
    );
    expect(all.some((x) => x.byTarget)).toBe(true);
  });

  // Catches: a run that has to wait for its averages first, or that begins with averages which are not the ones of the test.
  it('knows its averages at the very first close', async () => {
    const all = await tested(RULES, bars, warmUpOf(RULES));
    const entries = all.filter((x) => x.side === 'flat' && x.want !== 'flat');
    expect(entries.length).toBeGreaterThan(5);
    const market = reader(bars);
    for (const { until, want } of entries) {
      market.time = until + 900;
      expect(await new Wants(market).ask({ strategy: RULES, until, since: until, held: null, before: [] })).toMatchObject({ until, want });
    }
  });

  // Catches: thousands of candles read again for every candle and every run, which would crowd out live prices.
  it('reads the past once, then only what is new, and once for everybody who asks at the same moment', async () => {
    const market = reader(bars);
    const wants = new Wants(market);
    const since = START + 100 * SPAN;
    const ask = (n: number) => {
      market.time = START + n * SPAN + 1000;
      return wants.ask({ strategy: RULES, until: START + n * SPAN, since, held: null, before: [] });
    };
    await ask(300);
    const [first] = market.asked;
    expect(first).toBeGreaterThan(200);
    market.asked.length = 0;
    await Promise.all([ask(301), ask(301), ask(301)]);
    expect(market.asked.length).toBeLessThanOrEqual(3);
    market.asked.length = 0;
    await Promise.all([ask(301), ask(301)]);
    expect(market.asked).toEqual([]);
    await ask(302);
    // The last quarter of an hour once more: over there a candle may still get some of its trades.
    expect(market.asked).toEqual([15]);
  });

  // Catches: a decision on a candle that is missing or still going on.
  it('says nothing about a candle that is not there, and goes on once it is', async () => {
    const market = reader(bars);
    const wants = new Wants(market);
    const until = START + 300 * SPAN;
    const asked = { strategy: RULES, until, since: until - 20 * SPAN, held: null, before: [] };
    market.time = until - 1;
    await expect(wants.ask(asked)).rejects.toMatchObject({ code: 'lab.input_invalid' });
    market.time = until + 100;
    market.lost.add(until - SPAN);
    await expect(wants.ask(asked)).rejects.toMatchObject({ code: 'lab.candles_missing' });
    market.lost.clear();
    expect(await wants.ask(asked)).toMatchObject({ until });
    await expect(wants.ask({ ...asked, until: until + 1 })).rejects.toMatchObject({ code: 'lab.input_invalid' });
    await expect(wants.ask({ ...asked, strategy: { ...RULES, stopPercent: '90' } })).rejects.toMatchObject({ code: 'lab.format_invalid' });
  });

  it('plays code in its sandbox, from what was really held', async () => {
    const code: Strategy = {
      ...base,
      signal: {
        kind: 'code',
        language: 'javascript',
        inputs: [],
        source: `let n = 0; function onBar(bar, { position }) { if (position === 'long') n += 1; return n >= 2 ? 'flat' : 'long'; }`,
      },
    };
    const market = reader(randomCandles(9, 1_300, SPAN, START));
    const until = START + 1_200 * SPAN;
    market.time = until + 500;
    const ask = (held: { side: 'long'; price: string } | null, before: { at: number; is: Position }[]) =>
      new Wants(market).ask({ strategy: code, until, since: until - 5 * SPAN, held, before });
    expect(await ask(null, [])).toMatchObject({ want: 'long' });
    expect(await ask({ side: 'long', price: '50000' }, [])).toMatchObject({ want: 'long' });
    expect(await ask({ side: 'long', price: '50000' }, [{ at: until - SPAN, is: 'long' }])).toMatchObject({ want: 'flat', why: 'signal' });
  });
});
