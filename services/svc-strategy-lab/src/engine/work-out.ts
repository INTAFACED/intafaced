import { formatAmount, max, parseAmount, type Amount } from '@intafaced/money-math';
import { MAX_LENGTH, type Expr, type MoneyReport, type Rules, type Strategy, type Trade } from '@intafaced/strategy-lab-contract';
import { childrenOf, exprsOf, lengthPlace } from '../format/check.js';
import { approx, need, type Candle } from '../fx.js';
import { CodeProcess, TEST_LIMITS, datesIn, type CodeLimits } from '../signal/code.js';
import { rulesSignal } from '../signal/rules.js';
import type { Signal } from '../signal/signal.js';
import { luckIn100, type Setting } from './chance.js';
import { weekendPaper } from './weekend.js';
import { dice, lossOf, type Loss } from './loss.js';
import { lookForPeeking } from './peek.js';
import { curveOf, moneyReport, tradeRows } from './report.js';
import { runEngine, type Costs, type EngineResult, type Funding } from './run.js';
import { LEAST_DELAY_MS, LEAST_SLIPPAGE_BPS, LEAST_SPREAD_BPS, PUBLISHED_FEE_BPS, factsOf, type Facts } from './trust.js';

export interface TestSpec {
  readonly kind: 'try' | 'final';
  readonly strategy: Strategy;
  /** Closed candles, oldest first. Those before `tradeFrom` only warm the signal up. */
  readonly bars: readonly Candle[];
  readonly tradeFrom: number;
  readonly spanMs: number;
  readonly funding: Funding;
  readonly sizeDecimals: number;
  readonly money: Amount;
  readonly costs: Costs;
}

export interface WorkedOut {
  readonly report: MoneyReport;
  readonly trades: Trade[];
  readonly skipped: { at: string; why: string }[];
  /** How many there were. `skipped` ends after 200. */
  readonly skippedCount: number;
  /** At most 500 points, for the picture only. Nothing is worked out from it. */
  readonly curve: { at: string; money: string; held: string }[];
  /** The money at every candle's close, for everything about risk that is worked out later. */
  readonly equity: string[];
  readonly facts: Facts;
  readonly loss: Loss;
}

/** A strategy that can be started from nothing as often as needed. Ends its process, if it has one. */
export interface Starter {
  start(strategy?: Strategy): Promise<Signal>;
  end(): void;
}
/** The moved versions of rules are rules too. */
function rulesOf({ signal }: Strategy): Rules {
  if (signal.kind !== 'rules') throw new Error('lab: rules were to be played, and this is code');
  return signal;
}
export async function starterOf(strategy: Strategy, limits?: CodeLimits): Promise<Starter> {
  if (strategy.signal.kind === 'rules') {
    return { start: async (s = strategy) => rulesSignal(rulesOf(s)), end: () => undefined };
  }
  const code = strategy.signal;
  const process = await CodeProcess.start(limits);
  return { start: () => process.signal(code), end: () => process.end() };
}

/** Looking back this far is a length like any other. Less is the shape of a few candles, which 20% would break and not test. */
const FAR_BACK = 5;
/** The same rules with every length moved by a factor, at least by one candle. null: there is none. */
export function withLengths(rules: Rules, factor: number): Rules | null {
  const move = (text: string): string => {
    const n = Number(text);
    const moved = Math.round(n * factor);
    return String(Math.min(2 * MAX_LENGTH, Math.max(1, moved === n ? n + (factor < 1 ? -1 : 1) : moved)));
  };
  const lengths = new Set<string>();
  let found = false;
  const at = (e: Expr): number => ('fn' in e ? lengthPlace(e.fn) : -1);
  const visit = (e: Expr): void => {
    if ('fn' in e && at(e) >= 0) {
      found = true;
      const length = need(e.args[at(e)]);
      if ('input' in length) lengths.add(length.input);
    }
    if ('of' in e && e.ago >= FAR_BACK) found = true;
    childrenOf(e).forEach(visit);
  };
  exprsOf(rules).forEach(visit);
  if (!found) return null;
  const change = (e: Expr): Expr => {
    if ('fn' in e) return { fn: e.fn, args: e.args.map((x, i) => (i === at(e) ? ('num' in x ? { num: move(x.num) } : x) : change(x))) };
    if ('op' in e) return { op: e.op, a: change(e.a), b: change(e.b) };
    if ('not' in e) return { not: change(e.not) };
    if ('neg' in e) return { neg: change(e.neg) };
    if ('when' in e) return { when: change(e.when), so: change(e.so), else: change(e.else) };
    if ('of' in e) return { of: change(e.of), ago: e.ago >= FAR_BACK ? Number(move(String(e.ago))) : e.ago };
    return e;
  };
  return {
    ...rules,
    inputs: rules.inputs.map((i) => (lengths.has(i.name) ? { ...i, value: move(i.value) } : i)),
    lines: rules.lines.map((l) => ({ ...l, is: change(l.is) })),
    ...(rules.enterLong && { enterLong: change(rules.enterLong) }),
    ...(rules.exitLong && { exitLong: change(rules.exitLong) }),
    ...(rules.enterShort && { enterShort: change(rules.enterShort) }),
    ...(rules.exitShort && { exitShort: change(rules.exitShort) }),
  };
}

/**
 * Twice nothing would still be nothing, so it starts from the published fee and a little of everything else at least. The price runs with
 * the root of the time, so four times the delay costs twice as much; longer than a candle it cannot be.
 */
export const doubled = (c: Costs, spanMs: number): Costs => ({
  venueFeeBps: 2n * max(c.venueFeeBps, PUBLISHED_FEE_BPS),
  appFeeBps: 2n * c.appFeeBps,
  spreadBps: 2n * max(c.spreadBps, LEAST_SPREAD_BPS),
  slippageBps: 2n * max(c.slippageBps, LEAST_SLIPPAGE_BPS),
  delayMs: Math.min(4 * Math.max(c.delayMs, LEAST_DELAY_MS), spanMs - 1),
});
const RAW = ['open', 'high', 'low', 'close', 'hl2', 'hlc3', 'ohlc4'];
/** What the trader may have read off the chart: dates in code, price levels in rules, and how many different numbers there are in all. */
export function writtenIn({ signal }: Strategy): Pick<Facts, 'datesInCode' | 'priceLevels' | 'numbers'> {
  if (signal.kind === 'code') {
    return {
      datesInCode: datesIn(signal.source),
      priceLevels: 0,
      numbers: new Set(signal.source.replaceAll(/\/\/.*$/gm, '').match(/\d+(\.\d+)?/g)).size,
    };
  }
  const fixed = (e: Expr): boolean => 'num' in e || 'input' in e || ('neg' in e && fixed(e.neg));
  const lines = new Map(signal.lines.map((l) => [l.name, l.is]));
  const price = (e: Expr): boolean => {
    if ('price' in e) return RAW.includes(e.price);
    if ('line' in e) return price(need(lines.get(e.line)));
    if ('of' in e) return price(e.of);
    return 'fn' in e && ['sma', 'ema', 'rma', 'wma', 'highest', 'lowest', 'max', 'min', 'abs'].includes(e.fn) && e.args.some(price);
  };
  const numbers = new Set(signal.inputs.map((i) => i.value));
  let priceLevels = 0;
  const visit = (e: Expr): void => {
    if ('num' in e) numbers.add(e.num);
    const pair =
      'op' in e && !['+', '-', '*', '/', 'and', 'or'].includes(e.op) ? [e.a, e.b] : 'fn' in e && e.fn.startsWith('cross') ? e.args : null;
    if (pair !== null && pair.some(fixed) && pair.some(price)) priceLevels += 1;
    childrenOf(e).forEach(visit);
  };
  exprsOf(signal).forEach(visit);
  return { datesInCode: [], priceLevels, numbers: numbers.size };
}

/** The same market with every candle moved by up to a tenth of an ordinary candle's height. Always the same way for the same seed. */
export function nudged(bars: readonly Candle[], seed: number): Candle[] {
  const heights = bars.map((b) => approx(b.h - b.l) / approx(b.c)).sort((a, b) => a - b);
  const most = (heights[Math.floor(heights.length / 2)] ?? 0) / 10;
  const roll = dice(seed);
  return bars.map((b) => {
    const by = BigInt(Math.round((1 + (2 * roll() - 1) * most) * 1e9));
    const move = (p: Amount): Amount => (p * by) / 1_000_000_000n;
    return { t: b.t, o: move(b.o), h: move(b.h), l: move(b.l), c: move(b.c), v: b.v };
  });
}

const same = (a: EngineResult, b: EngineResult): boolean =>
  a.end === b.end &&
  a.decisions.length === b.decisions.length &&
  a.decisions.every((d, i) => d === b.decisions[i]) &&
  a.trades.length === b.trades.length;

/** One whole test: the strategy itself, and the same again in every way that could show it up. */
export async function workOut(spec: TestSpec): Promise<WorkedOut> {
  const { strategy, spanMs, tradeFrom, money, bars } = spec;
  const starter = await starterOf(strategy, TEST_LIMITS);
  const isCode = strategy.signal.kind === 'code';
  const setting: Setting = {
    bars,
    spanMs,
    tradeFrom,
    size: strategy.size,
    stopPercent: parseAmount(strategy.stopPercent),
    targetPercent: strategy.takeProfitPercent === undefined ? null : parseAmount(strategy.takeProfitPercent),
    money,
    costs: spec.costs,
    funding: spec.funding,
    sizeDecimals: spec.sizeDecimals,
    closeAtEnd: true,
  };
  const play = async (shown: readonly Candle[], costs = spec.costs, other?: Strategy): Promise<EngineResult> =>
    runEngine({ ...setting, bars: shown, costs, signal: await starter.start(other) });
  try {
    const result = await play(bars);
    const again = await play(bars);
    // Each cut plays the candles once more, and code takes about a second for 5,000 of them.
    const peek = await lookForPeeking(play, { bars, tradeFrom, truth: result, most: isCode ? 7 : 12 });
    const doubleCosts = await play(bars, doubled(spec.costs, spanMs));
    let neighbours: EngineResult[] | null = null;
    if (strategy.signal.kind === 'rules') {
      const moved = [withLengths(strategy.signal, 0.8), withLengths(strategy.signal, 1.2)];
      const versions = moved.filter((m) => m !== null);
      if (versions.length === moved.length) {
        neighbours = [];
        for (const signal of versions) neighbours.push(await play(bars, spec.costs, { ...strategy, signal }));
      }
    }
    return {
      report: moneyReport(result, money, { bars, tradeFrom }),
      trades: tradeRows(result, spanMs),
      skipped: result.skipped.slice(0, 200).map((s) => ({ at: new Date(s.at + spanMs).toISOString(), why: s.why })),
      skippedCount: result.skipped.length,
      curve: curveOf(result, spanMs, { start: money, open: need(bars[tradeFrom]).o, bars }),
      equity: result.equity.map((p) => formatAmount(p.money)),
      loss: await lossOf({
        result,
        start: money,
        bars,
        spanMs,
        stopPercent: parseAmount(strategy.stopPercent),
        size: strategy.size,
        costs: spec.costs,
      }),
      facts: factsOf({
        weekend: weekendPaper(spec)?.words ?? null,
        kind: spec.kind,
        start: money,
        bars,
        spanMs,
        tradeFrom,
        result,
        same: same(result, again),
        peek,
        doubleCosts,
        neighbours,
        nudged: [await play(nudged(bars, 1)), await play(nudged(bars, 2))],
        luck: await luckIn100(result, setting),
        code: isCode,
        costs: spec.costs,
        ...writtenIn(strategy),
      }),
    };
  } finally {
    starter.end();
  }
}
