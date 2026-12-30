import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/money-math';
import {
  FUNCTIONS,
  MAX_LENGTH,
  MAX_LINES,
  MAX_NODES,
  type Expr,
  type FunctionName,
  type Rules,
  type Strategy,
} from '@intafaced/strategy-lab-contract';
import { workOut } from '../../src/engine/work-out.js';
import { exprsOf, tooLarge } from '../../src/format/check.js';
import { draftFrom } from '../../src/intake/intake.js';
import { CodeProcess } from '../../src/signal/code.js';
import { rulesSignal } from '../../src/signal/rules.js';
import { randomCandles } from '../support/candles.js';

/** Rules and Pine are worked out in the lab's own process, beside everybody's requests and runs. So no strategy may keep it busy. */

const close: Expr = { price: 'close' };
const HOUR = 3_600_000;
const candles = randomCandles(3, 5_000, HOUR);

const squares = (count: number): Rules['lines'] => [
  { name: 'x0', is: { op: '*', a: close, b: { num: '999999999999999' } } },
  ...Array.from({ length: count }, (_, i) => ({ name: `x${i + 1}`, is: { op: '*' as const, a: { line: `x${i}` }, b: { line: `x${i}` } } })),
];
const strategyOf = (signal: Rules) => ({
  format: 'strategy-lab/1',
  name: 'x',
  coin: 'BTC',
  interval: '1h',
  signal,
  size: { usd: '100' },
  stopPercent: '5',
});

/**
 * How long something kept this process busy. On a crowded computer the clock also counts the time in which others were served, and the
 * processor's own count also holds what other threads did meanwhile. Work that keeps the lab busy is in both, so the smaller one counts.
 */
const stopwatch = (): (() => number) => {
  const [clock, processor] = [performance.now(), process.cpuUsage()];
  return () => {
    const { user, system } = process.cpuUsage(processor);
    return Math.min(performance.now() - clock, (user + system) / 1_000);
  };
};

/** The longest time in which nobody else got a turn. */
async function longestBlock(work: () => Promise<unknown>): Promise<{ block: number; all: number }> {
  let block = 0;
  let since = stopwatch();
  let on = true;
  const look = (): void => {
    block = Math.max(block, since());
    since = stopwatch();
    if (on) setImmediate(look);
  };
  look();
  const began = performance.now();
  await work();
  const all = performance.now() - began;
  await new Promise((resolve) => setImmediate(resolve));
  on = false;
  return { block, all };
}

/** As much as the format allows: `MAX_LINES` lines and `MAX_NODES` parts, the longest lookbacks, and the largest numbers that are not refused. */
function heaviest(fns: readonly FunctionName[]): Rules {
  const lines: Rules['lines'] = [];
  const signal: Expr = { op: '>', a: close, b: { line: 'l0' } };
  let left = MAX_NODES - 3;
  for (let i = 0; i < MAX_LINES && left >= 6; i += 1) {
    let e: Expr = { op: '*', a: { price: 'volume' }, b: { op: '*', a: close, b: { num: '999999999999999' } } };
    left -= 5;
    const most = Math.floor((left + 5) / (MAX_LINES - i)) - 5;
    for (let used = 0; used + 2 <= most; used += 2) {
      const fn = fns[(i + used) % fns.length] as FunctionName;
      const takes = FUNCTIONS[fn] as readonly string[];
      e = { fn, args: takes.map((t) => (t === 'length' ? { num: String(MAX_LENGTH) } : e)) } as Expr;
      left -= 2;
    }
    lines.push({ name: `l${i}`, is: e });
  }
  return { kind: 'rules', inputs: [], lines, enterLong: signal };
}

it('the stopwatch sees work that keeps the process busy, and not the time in which it stood still', async () => {
  const waited = stopwatch();
  // Stands still without working, as when the computer serves somebody else.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
  expect(waited()).toBeLessThan(250);
  const block = await longestBlock(async () => {
    const until = process.cpuUsage().user + 400_000;
    while (process.cpuUsage().user < until);
  });
  expect(block.block).toBeGreaterThan(250);
});

describe('numbers without end', () => {
  it('a line that multiplies itself is refused with its name, on the first candle and at once', () => {
    const { strategy } = draftFrom({
      from: 'format',
      text: JSON.stringify(
        strategyOf({ kind: 'rules', inputs: [], lines: squares(30), enterLong: { op: '>', a: close, b: { line: 'x30' } } }),
      ),
    });
    const signal = rulesSignal(strategy.signal as Rules);
    const busy = stopwatch();
    expect(() => signal.next(candles[0] as (typeof candles)[number], 'flat')).toThrow(
      /lab.number_too_big: x1: at the candle of .* above 10\^30/,
    );
    expect(busy()).toBeLessThan(50);
  });
  it.each(['*', '/', '+'] as const)('the same with %s, in Pine and before the first candle', (op) => {
    const next = { '*': 'a * a', '/': 'a / 0.00000001', '+': 'a * 900000000000000.0 + a' }[op];
    const lines = Array.from({ length: 40 }, (_, i) => `x${i + 1} = ${next.replaceAll(/\ba\b/g, `x${i}`)}`);
    const text = [
      '//@version=6',
      'strategy("s")',
      'x0 = 999999999999999.0',
      ...lines,
      'if close > x40',
      '    strategy.entry("L", strategy.long)',
      'strategy.exit("X", "L", stop=strategy.position_avg_price * 0.97)',
    ].join('\n');
    const busy = stopwatch();
    expect(() => draftFrom({ from: 'pine', text, settings: { coin: 'BTC', interval: '1h', size: { usd: '100' } } })).toThrow(
      expect.objectContaining({ problems: expect.arrayContaining([expect.objectContaining({ why: expect.stringContaining('10^30') })]) }),
    );
    expect(busy()).toBeLessThan(1_000);
  });
  it('squares of prices and of volumes are still numbers', () => {
    const big: Rules = {
      kind: 'rules',
      inputs: [],
      lines: [{ name: 'v', is: { op: '*', a: { price: 'volume' }, b: { price: 'volume' } } }],
      enterLong: { op: '>', a: { line: 'v' }, b: { op: '*', a: close, b: close } },
    };
    expect(
      rulesSignal(big).next({ t: 0, o: 1n, h: 1n, l: 1n, c: parseAmount('200000'), v: parseAmount('900000000000') }, 'flat'),
    ).toMatchObject({ enterLong: true });
  });
  it('very long numbers, exponents and chains are refused quickly', () => {
    for (const bad of ['9'.repeat(19_000), '1e999999', `1e${'9'.repeat(5_000)}`, `0.${'0'.repeat(18_000)}1`, `${'1+'.repeat(9_000)}1`]) {
      const busy = stopwatch();
      expect(() =>
        draftFrom({
          from: 'pine',
          text: `//@version=6\nstrategy("s")\nx = ${bad}\nif close > x\n    strategy.entry("L", strategy.long)`,
          settings: { coin: 'BTC', interval: '1h', size: { usd: '100' }, stopPercent: '3' },
        }),
      ).toThrow();
      expect(busy()).toBeLessThan(1_000);
    }
  });
});

describe('the heaviest strategy the format allows', () => {
  it.each([
    ['long lookbacks', ['highest', 'lowest', 'wma']],
    ['averages and spreads', ['stdev', 'sma', 'rsi']],
  ] as [string, FunctionName[]][])('%s: a whole test of 5,000 candles never keeps the others waiting', async (what, fns) => {
    const rules = heaviest(fns);
    expect(tooLarge(exprsOf(rules))).toBe(false);
    const costs = {
      venueFeeBps: parseAmount('4.5'),
      appFeeBps: 0n,
      spreadBps: parseAmount('1'),
      slippageBps: parseAmount('1'),
      delayMs: 1_000,
    };
    const strategy = strategyOf(rules) as Strategy;
    // Everything a test does: the strategy played about twenty times, and all that is worked out from it.
    const { block, all } = await longestBlock(() =>
      workOut({
        kind: 'try',
        strategy,
        bars: candles,
        tradeFrom: 0,
        spanMs: HOUR,
        funding: new Map(),
        sizeDecimals: 5,
        money: parseAmount('1000'),
        costs,
      }),
    );
    console.log(
      `${what}: ${rules.lines.length} lines; the others waited at most ${block.toFixed(0)} ms, ${candles.length} candles took ${all.toFixed(0)} ms in all`,
    );
    expect(block).toBeLessThan(250);
  });
});

describe('what code throws', () => {
  it.each([
    'let x = {a: 1}; for (let i = 0; i < 40; i++) x = {l: x, r: x}; throw x;',
    "throw 'just a text';",
    'throw {get message() { while (true) {} }};',
    'throw null;',
  ])('is never written out whole: %s', async (thrown) => {
    const code = await CodeProcess.start();
    try {
      const signal = await code.signal({ kind: 'code', language: 'javascript', source: `function onBar() { ${thrown} }`, inputs: [] });
      const began = performance.now();
      const next = async (): Promise<unknown> => signal.next(candles[0] as (typeof candles)[number], 'flat');
      const said = await next().catch((error: unknown) => error);
      expect(said).toMatchObject({ code: expect.stringMatching(/^lab\.code_/) });
      // What the code itself worked, as its own process counted it: on a crowded computer the clock says more. Written out whole, the first
      // would take for ever, and the second would never end.
      const worked = Number(/worked for (\d+) ms/.exec(String(said))?.[1] ?? 0);
      expect(worked).toBeLessThan(1_000);
      expect(performance.now() - began).toBeLessThan(15_000);
    } finally {
      code.end();
    }
  });
});
