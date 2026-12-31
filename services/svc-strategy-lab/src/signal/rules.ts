import { parseAmount } from '@intafaced/money-math';
import { MAX_LENGTH, type Expr, type FunctionName, type Operator, type PriceSeries, type Rules } from '@intafaced/strategy-lab-contract';
import { inputsOf, lengthOf } from '../format/check.js';
import { TooBig, bounded, iso, need, over, rootOf, times, whole, type Candle } from '../fx.js';
import { Refusal } from '../refusal.js';
import type { Position, Signal, Wish } from './signal.js';

/** null: not known yet, because too few candles have closed. */
type Value = bigint | boolean | null;
type Step = (candle: Candle) => Value;
type Num = bigint | null;

const PRICES: Record<PriceSeries, (b: Candle) => bigint> = {
  open: (b) => b.o,
  high: (b) => b.h,
  low: (b) => b.l,
  close: (b) => b.c,
  volume: (b) => b.v,
  hl2: (b) => (b.h + b.l) / 2n,
  hlc3: (b) => (b.h + b.l + b.c) / 3n,
  ohlc4: (b) => (b.o + b.h + b.l + b.c) / 4n,
};

/** The last `n` known values. However long it is, a candle costs the same. */
class Window {
  private readonly values: bigint[] = [];
  private next = 0;
  constructor(readonly n: number) {}
  /** Returns the value that fell out. */
  push(x: bigint): bigint | undefined {
    const out = this.values[this.next];
    this.values[this.next] = x;
    this.next = (this.next + 1) % this.n;
    return out;
  }
  get full(): boolean {
    return this.values.length === this.n;
  }
  get oldest(): bigint {
    return need(this.values[this.next]);
  }
}

/** The highest or lowest of the last `n`: only values that can still become it are kept, the best one first. */
function extremeOf(n: number, isHighest: boolean): (x: Num) => Num {
  let best: { readonly at: number; readonly x: bigint }[] = [];
  let first = 0;
  let count = 0;
  return (x) => {
    if (x === null) return null;
    for (let last = best.at(-1); best.length > first && last !== undefined && (isHighest ? last.x <= x : last.x >= x); last = best.at(-1))
      best.pop();
    best.push({ at: count, x });
    count += 1;
    if (need(best[first]).at <= count - 1 - n) first += 1;
    if (first > n) {
      best = best.slice(first);
      first = 0;
    }
    return count < n ? null : need(best[first]).x;
  };
}

/** Starts as the plain average of the first `n` values, then moves by `part`/`of` of the distance: how Pine does it. */
function smoothed(n: number, part: number, of: number): (x: Num) => Num {
  let seen = 0;
  let total = 0n;
  let value: bigint | null = null;
  return (x) => {
    if (x === null) return value;
    if (value !== null) return (value += ((x - value) * BigInt(part)) / BigInt(of));
    total += x;
    seen += 1;
    if (seen === n) value = total / BigInt(n);
    return value;
  };
}
const rma = (n: number) => smoothed(n, 1, n);

function averageTrueRange(n: number): (b: Candle) => Num {
  const smooth = rma(n);
  let last: bigint | null = null;
  return (b) => {
    const top = last !== null && last > b.h ? last : b.h;
    const bottom = last !== null && last < b.l ? last : b.l;
    last = b.c;
    return smooth(top - bottom);
  };
}

/** The line that follows a trend at so many average ranges, and changes sides when the close is through it: how Pine does it. */
function superTrend(n: number, factor: (b: Candle) => Num): Step {
  const range = averageTrueRange(n);
  let last: { readonly top: bigint; readonly bottom: bigint; readonly close: bigint; readonly up: boolean } | null = null;
  return (b) => {
    const [r, by] = [range(b), factor(b)];
    if (r === null || by === null) return null;
    const middle = (b.h + b.l) / 2n;
    const away = times(r, by);
    let [top, bottom] = [middle + away, middle - away];
    if (last !== null) {
      if (last.close <= last.top && top > last.top) top = last.top;
      if (last.close >= last.bottom && bottom < last.bottom) bottom = last.bottom;
    }
    const up: boolean = last === null ? false : last.up ? b.c >= bottom : b.c > top;
    last = { top, bottom, close: b.c, up };
    return up ? bottom : top;
  };
}

/** One value a candle from one series, with the memory it needs. */
function lengthFunction(name: FunctionName, n: number): (x: Num) => Num {
  const window = new Window(name === 'change' ? n + 1 : n);
  let sum = 0n;
  let squares = 0n;
  let weighted = 0n;
  const [up, down] = [rma(n), rma(n)];
  let last: Num = null;
  switch (name) {
    case 'ema':
      return smoothed(n, 2, n + 1);
    case 'rma':
      return rma(n);
    case 'rsi':
      return (x) => {
        if (x === null) return null;
        const move = last === null ? null : x - last;
        last = x;
        if (move === null) return null;
        const u = up(move > 0n ? move : 0n);
        const d = down(move < 0n ? -move : 0n);
        if (u === null || d === null) return null;
        if (d === 0n) return whole(100);
        return whole(100) - need(over(whole(100), whole(1) + need(over(u, d))));
      };
    case 'wma':
      return (x) => {
        if (x === null) return null;
        // Every value moves down by one weight, and the new one comes in with the highest. Whole numbers, so it stays exact.
        weighted += x * BigInt(n) - sum;
        sum += x - (window.push(x) ?? 0n);
        return window.full ? weighted / BigInt((n * (n + 1)) / 2) : null;
      };
    case 'highest':
    case 'lowest':
      return extremeOf(n, name === 'highest');
    case 'change':
      return (x) => {
        if (x === null) return null;
        window.push(x);
        return window.full ? x - window.oldest : null;
      };
    default:
      // sma and stdev: running sums stay exact because they are whole numbers.
      return (x) => {
        if (x === null) return null;
        const out = window.push(x);
        sum += x - (out ?? 0n);
        squares += x * x - (out ?? 0n) * (out ?? 0n);
        if (!window.full) return null;
        const count = BigInt(n);
        return name === 'sma' ? sum / count : rootOf((count * squares - sum * sum) / (count * count));
      };
  }
}

const most = (a: bigint, b: bigint): bigint => (a > b ? a : b);
const least = (a: bigint, b: bigint): bigint => (a < b ? a : b);

interface Day {
  readonly open: bigint;
  readonly high: bigint;
  readonly low: bigint;
  readonly close: bigint;
  /** null: nothing was traded yet. */
  readonly vwap: Num;
}
/** The UTC day a candle is in, and the one before. A day of which the beginning was not seen has no price. */
class Days {
  now: Day | null = null;
  before: Day | null = null;
  clock = { minute: 0, weekday: 1, date: 1, month: 1 };
  private started: number | null = null;
  private traded = 0n;
  private paid = 0n;
  private lastOpen: number | null = null;

  next({ t, o, h, l, c, v }: Candle): void {
    const closes = new Date(t + (this.lastOpen === null ? 0 : t - this.lastOpen));
    this.lastOpen = t;
    this.clock = {
      minute: closes.getUTCHours() * 60 + closes.getUTCMinutes(),
      weekday: closes.getUTCDay() === 0 ? 7 : closes.getUTCDay(),
      date: closes.getUTCDate(),
      month: closes.getUTCMonth() + 1,
    };
    const day = Math.floor(t / DAY_MS);
    if (this.started !== day) {
      this.before = this.started === day - 1 ? this.now : null;
      this.now = t % DAY_MS === 0 ? { open: o, high: h, low: l, close: c, vwap: null } : null;
      this.started = day;
      this.traded = 0n;
      this.paid = 0n;
    }
    // Whole numbers, so nothing is lost however long the day is.
    this.traded += v;
    this.paid += ((h + l + c) / 3n) * v;
    if (this.now === null) return;
    const vwap = this.traded === 0n ? null : this.paid / this.traded;
    this.now = { ...this.now, high: most(this.now.high, h), low: least(this.now.low, l), close: c, vwap };
  }
}
const DAY_MS = 86_400_000;

const isYes = (v: Value): boolean => v === true;
function numberOf(v: Value): Num {
  if (typeof v === 'boolean') throw new Error('lab: a yes or no where a number has to be');
  return v;
}

/**
 * Turns the rules into steps that are fed one candle at a time. Every step runs on every candle, also inside `and` and `or`, because an
 * average that skipped a candle would be a different average.
 */
export function rulesSignal(rules: Rules): Signal {
  const inputs = inputsOf(rules);
  const known = new Map<string, Value>();
  /** What is held at the close being looked at, and what the market did since it began. */
  let holds: Position = 'flat';
  let since: { readonly entry: bigint; highest: bigint; lowest: bigint } | null = null;
  let isFirst = false;
  const days = new Days();

  const compile = (e: Expr): Step => {
    if ('num' in e) return constant(parseAmount(e.num));
    if ('yes' in e) return constant(e.yes);
    if ('input' in e) return constant(parseAmount(need(inputs.get(e.input))));
    if ('price' in e) return PRICES[e.price];
    if ('line' in e) return () => known.get(e.line) ?? null;
    if ('fn' in e) return callOf(e.fn, e.args);
    if ('position' in e) return () => holds === e.position;
    if ('op' in e) {
      const [left, right] = [compile(e.a), compile(e.b)];
      return (b) => calculate(e.op, left(b), right(b));
    }
    if ('not' in e) {
      const inner = compile(e.not);
      return (b) => !isYes(inner(b));
    }
    if ('neg' in e) {
      const inner = numbers(e.neg);
      return (b) => {
        const v = inner(b);
        return v === null ? null : -v;
      };
    }
    if ('when' in e) {
      const [when, yes, no] = [compile(e.when), compile(e.so), compile(e.else)];
      return (b) => {
        const [w, y, n] = [when(b), yes(b), no(b)];
        return isYes(w) ? y : n;
      };
    }
    if ('held' in e) return () => since?.[e.held] ?? null;
    if ('clock' in e) return () => whole(days.clock[e.clock]);
    if ('day' in e) return () => (e.ago === 0 ? days.now : days.before)?.[e.day] ?? null;
    if ('atEntry' in e) {
      const inner = compile(e.atEntry);
      let last: Value = null;
      let kept: Value = null;
      return (b) => {
        // The position is seen for the first time one candle after the close that decided it.
        if (isFirst) kept = last;
        last = inner(b);
        return holds === 'flat' ? null : kept;
      };
    }
    const inner = compile(e.of);
    const past: Value[] = [];
    return (b) => {
      past.push(inner(b));
      if (past.length > e.ago + 1) past.shift();
      return past.length === e.ago + 1 ? (past[0] ?? null) : null;
    };
  };

  /** Checked before the first candle (`kindOf`), so a yes or no never comes here. */
  const numbers = (e: Expr): ((candle: Candle) => Num) => {
    const step = compile(e);
    return (b) => numberOf(step(b));
  };

  const callOf = (name: FunctionName, args: readonly Expr[]): Step => {
    if (name === 'atr') return averageTrueRange(lengthOf(need(args[0]), inputs, { where: name, most: 2 * MAX_LENGTH }));
    if (name === 'supertrend')
      return superTrend(lengthOf(need(args[0]), inputs, { where: name, most: 2 * MAX_LENGTH }), numbers(need(args[1])));
    const a = numbers(need(args[0]));
    if (name === 'abs') return (b) => ((v) => (v === null ? null : v < 0n ? -v : v))(a(b));
    if (name === 'max' || name === 'min' || name === 'crossover' || name === 'crossunder') {
      const second = numbers(need(args[1]));
      if (name === 'max' || name === 'min') {
        return (b) => {
          const [x, y] = [a(b), second(b)];
          if (x === null || y === null) return null;
          return (name === 'max' ? x > y : x < y) ? x : y;
        };
      }
      let before: readonly [Num, Num] = [null, null];
      return (b) => {
        const [x, y] = [a(b), second(b)];
        const [px, py] = before;
        before = [x, y];
        if (x === null || y === null || px === null || py === null) return false;
        return name === 'crossover' ? x > y && px <= py : x < y && px >= py;
      };
    }
    const step = lengthFunction(name, lengthOf(need(args[1]), inputs, { where: name, most: 2 * MAX_LENGTH }));
    return (b) => step(a(b));
  };

  const lines = rules.lines.map((l) => [l.name, compile(l.is)] as const);
  const never = constant(false);
  const of = (e: Expr | undefined): Step => (e === undefined ? never : compile(e));
  const [enterLong, exitLong, enterShort, exitShort] = [of(rules.enterLong), of(rules.exitLong), of(rules.enterShort), of(rules.exitShort)];

  return {
    next(candle, position): Wish {
      isFirst = position !== 'flat' && position !== holds;
      holds = position;
      since =
        position === 'flat'
          ? null
          : isFirst || since === null
            ? { entry: candle.o, highest: candle.h, lowest: candle.l }
            : { ...since, highest: most(since.highest, candle.h), lowest: least(since.lowest, candle.l) };
      days.next(candle);
      let where = '';
      try {
        for (const [name, step] of lines) {
          where = name;
          known.set(name, step(candle));
        }
        where = 'the signal';
        return {
          enterLong: isYes(enterLong(candle)),
          exitLong: isYes(exitLong(candle)),
          enterShort: isYes(enterShort(candle)),
          exitShort: isYes(exitShort(candle)),
        };
      } catch (error) {
        if (error instanceof TooBig)
          throw new Refusal('lab.number_too_big', `${where}: at the candle of ${iso(candle.t)} ${error.message}`);
        throw error;
      }
    },
  };
}

const constant =
  (value: Value): Step =>
  () =>
    value;

/** Every step on two values, also for the parts of a script that can be worked out before the first candle. */
export function calculate(op: Operator, a: Value, b: Value): Value {
  if (op === 'and') return isYes(a) && isYes(b);
  if (op === 'or') return isYes(a) || isYes(b);
  const numeric = op === '+' || op === '-' || op === '*' || op === '/';
  // Nothing is above, below or equal to a value that is not known yet.
  if (a === null || b === null) return numeric ? null : false;
  // Only a script whose parts were not checked yet compares two of these. Then there is no number to work out.
  if (typeof a === 'boolean' || typeof b === 'boolean') return op === '==' ? a === b : op === '!=' ? a !== b : null;
  const [x, y] = [a, b];
  switch (op) {
    case '+':
      return bounded(x + y);
    case '-':
      return bounded(x - y);
    case '*':
      return bounded(times(x, y));
    case '/': {
      const share = over(x, y);
      return share === null ? null : bounded(share);
    }
    case '>':
      return x > y;
    case '>=':
      return x >= y;
    case '<':
      return x < y;
    case '<=':
      return x <= y;
    case '==':
      return x === y;
    default:
      return x !== y;
  }
}
