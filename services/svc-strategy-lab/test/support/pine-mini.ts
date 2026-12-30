import { dice } from './candles.js';

/**
 * Random Pine scripts that know what they do. Every part is made once, as its text and as a function that works it out the way TradingView
 * does: candle by candle, statements in order, in plain JavaScript numbers. Nothing here comes from the lab's own reader or rules.
 *
 * Left out, because the lab says in a note that it does these its own way: functions and `(sum)[n]` that TradingView reaches only on some
 * candles (inside a branch, in an `else if`, after `?`, in version 6 after `and` and `or`), and `ta.stoch`. Left out, because it is not
 * certain what TradingView does: a function over a value that is na in the middle, and a constant whole number out of an `if` with a
 * constant condition. `strategy.exit` becomes a setting, not a wish, and has its own tests.
 */

export interface Bar {
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
}
export type Side = 'long' | 'short';
export interface Wishes {
  enterLong: boolean;
  exitLong: boolean;
  enterShort: boolean;
  exitShort: boolean;
}

type Value = number | boolean | null;
type Type = 'int' | 'float' | 'bool';
interface Node {
  readonly text: string;
  readonly level: number;
  readonly type: Type;
  /** A constant of the text itself, which an input is not. Version 5 divides two whole ones without their rest. */
  readonly fixed: boolean;
  readonly value: () => Value;
}
interface Variable {
  readonly name: string;
  readonly type: Type;
  readonly fixed: boolean;
  readonly isGlobal: boolean;
  /** Another value may still come. */
  open: boolean;
  now: Value;
  readonly past: Value[];
}
interface Block {
  readonly lines: readonly string[];
  readonly run: () => Value;
}

const LEVEL: Record<string, number> = {
  '?': 0,
  or: 1,
  and: 2,
  '==': 3,
  '!=': 3,
  '<': 4,
  '<=': 4,
  '>': 4,
  '>=': 4,
  '+': 5,
  '-': 5,
  '*': 6,
  '/': 6,
};
const [UNARY, WORD] = [7, 8];
const PRICES: Record<string, (b: Bar) => number> = {
  open: (b) => b.open,
  high: (b) => b.high,
  low: (b) => b.low,
  close: (b) => b.close,
  volume: (b) => b.volume,
  hl2: (b) => (b.high + b.low) / 2,
  hlc3: (b) => (b.high + b.low + b.close) / 3,
  ohlc4: (b) => (b.open + b.high + b.low + b.close) / 4,
};
const indented = (lines: readonly string[]): string[] => lines.map((l) => (l === '' ? l : `    ${l}`));
const sumOf = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0);

/** The plain average of the first `n`, then `share` of the way to each new value. */
function moving(n: number, share: number): (x: number) => number | null {
  const first: number[] = [];
  let value: number | null = null;
  return (x) => {
    if (value !== null) return (value += (x - value) * share);
    first.push(x);
    return first.length < n ? null : (value = sumOf(first) / n);
  };
}
/** What each function gives for the values so far, the newest last. */
const SERIES: Record<string, (n: number) => (seen: readonly number[]) => number | null> = {
  sma: (n) => (seen) => (seen.length < n ? null : sumOf(seen.slice(-n)) / n),
  wma: (n) => (seen) => (seen.length < n ? null : sumOf(seen.slice(-n).map((x, i) => x * (i + 1))) / ((n * (n + 1)) / 2)),
  stdev: (n) => (seen) => {
    const last = seen.slice(-n);
    const middle = sumOf(last) / n;
    return seen.length < n ? null : Math.sqrt(sumOf(last.map((x) => (x - middle) ** 2)) / n);
  },
  highest: (n) => (seen) => (seen.length < n ? null : Math.max(...seen.slice(-n))),
  lowest: (n) => (seen) => (seen.length < n ? null : Math.min(...seen.slice(-n))),
  change: (n) => (seen) => (seen.length <= n ? null : (seen[seen.length - 1] as number) - (seen[seen.length - 1 - n] as number)),
  mom: (n) => (SERIES.change as (typeof SERIES)[string])(n),
  ema: (n) =>
    (
      (next) => (seen: readonly number[]) =>
        next(seen[seen.length - 1] as number)
    )(moving(n, 2 / (n + 1))),
  rma: (n) =>
    (
      (next) => (seen: readonly number[]) =>
        next(seen[seen.length - 1] as number)
    )(moving(n, 1 / n)),
  rsi: (n) => {
    const [up, down] = [moving(n, 1 / n), moving(n, 1 / n)];
    return (seen) => {
      if (seen.length < 2) return null;
      const move = (seen[seen.length - 1] as number) - (seen[seen.length - 2] as number);
      const [u, d] = [up(Math.max(move, 0)), down(Math.max(-move, 0))];
      return u === null || d === null ? null : d === 0 ? 100 : 100 - 100 / (1 + u / d);
    };
  },
};

export class RandomPine {
  readonly text: string;
  readonly version: 5 | 6;
  /** A branch inside a branch, and three or more variables of outside changed in it. */
  nested = false;
  /** An `if` with `else if`, or a `switch`, that can end without any branch, and changes two or more. */
  openEnded = false;

  private readonly roll: () => number;
  private readonly steps: Block[] = [];
  private readonly globals: Variable[] = [];
  private visible = new Map<string, Variable>();
  private own = new Set<string>();
  private changed = new Set<Variable>();
  private deepest = 0;
  /** Only what no later line changes: for functions that remember. */
  private calm = false;
  private readonly lengths: [string, number][] = [];
  private readonly texts: [string, string][] = [];
  private readonly ids = { long: [] as string[], short: [] as string[] };

  // While it runs.
  private bar: Bar = { open: 0, high: 0, low: 0, close: 0, volume: 0 };
  private held: Side | 'flat' = 'flat';
  /** The id of the entry that opened it: one that has asked for it before, when there is one. */
  private opener = '';
  private readonly asked = new Set<string>();
  private readonly sizes: number[] = [];
  private wish: Wishes = { enterLong: false, exitLong: false, enterShort: false, exitShort: false };
  private unsure = false;

  constructor(seed: number) {
    this.roll = dice(seed);
    this.version = this.chance(0.5) ? 5 : 6;
    this.script();
    const lines = this.steps.flatMap((s) => s.lines).flatMap((l) => this.written(l));
    this.text = [`//@version=${this.version}`, 'strategy("random")', ...lines, ''].join('\n');
  }

  get sides(): Side[] {
    return (['long', 'short'] as const).filter((s) => this.ids[s].length > 0);
  }

  /** What it asks for at this close. null from the candle on where two values were too near to each other for plain numbers. */
  next(bar: Bar, held: Side | 'flat'): Wishes | null {
    if (held !== this.held && held !== 'flat') {
      const asked = this.ids[held].filter((id) => this.asked.has(id));
      // Of two entries that never asked, one may stand where nothing ever comes: then nobody can say which one opened it.
      if (asked.length === 0 && this.ids[held].length > 1) this.unsure = true;
      this.opener = this.pick(asked.length > 0 ? asked : this.ids[held]);
    }
    [this.bar, this.held] = [bar, held];
    this.bars.push(bar);
    this.sizes.push(held === 'long' ? 3 : held === 'short' ? -3 : 0);
    this.wish = { enterLong: false, exitLong: false, enterShort: false, exitShort: false };
    for (const s of this.steps) s.run();
    for (const v of this.globals) v.past.push(v.now);
    return this.unsure ? null : this.wish;
  }

  // ---- dice ----

  private chance(p: number): boolean {
    return this.roll() < p;
  }
  private upTo(n: number): number {
    return Math.floor(this.roll() * n);
  }
  private pick<T>(from: readonly T[]): T {
    return from[this.upTo(from.length)] as T;
  }

  // ---- the whole script ----

  private script(): void {
    const add = (b: Block): unknown => this.steps.push(b);
    if (this.chance(0.6)) add(this.lengthInput());
    if (this.chance(0.3)) add(this.textInput());
    if (this.chance(0.4)) add(this.plainInput('bool'));
    if (this.chance(0.4)) add(this.plainInput(this.pick(['int', 'float'])));
    for (let i = this.upTo(2); i > 0; i -= 1) add(this.define(false));
    if (this.chance(0.25)) add(this.tuple());
    for (let i = 3 + this.upTo(2); i > 0; i -= 1) add(this.define(true));
    for (let i = this.chance(0.3) ? 2 : 1; i > 0; i -= 1) {
      add(this.chance(0.1) ? this.change() : this.branches(0, true, null));
      if (this.chance(0.3)) add(this.define(this.chance(0.5)));
    }
    for (const v of this.globals) v.open = false;
    for (let i = this.upTo(2); i > 0; i -= 1) add(this.define(false));
    const first = this.pick(['long', 'short'] as const);
    add(this.ordered(first));
    if (this.chance(0.6)) add(this.ordered(first === 'long' ? 'short' : 'long'));
    for (let i = this.upTo(3); i > 0; i -= 1) add(this.under(this.close()));
  }

  /** Written over two lines, with a comment or an empty line, as people do. */
  private written(line: string): string[] {
    const at = line.search(/ (and|or|\+|\*) /);
    const broken =
      at > 0 && this.chance(0.1)
        ? [line.slice(0, line.indexOf(' ', at + 1)), `${/^ */.exec(line)?.[0] ?? ''}      ${line.slice(line.indexOf(' ', at + 1) + 1)}`]
        : [line];
    if (this.chance(0.05)) broken[broken.length - 1] += ' // else a := 1';
    return this.chance(0.05) ? [...broken, ''] : broken;
  }

  // ---- values ----

  private node(text: string, level: number, type: Type, fixed: boolean, value: () => Value): Node {
    return { text, level, type, fixed, value };
  }
  private in(n: Node, least: number): string {
    return n.level < least || this.chance(0.06) ? `(${n.text})` : n.text;
  }
  private join(op: string, a: Node, b: Node, type: Type, work: (x: Value, y: Value) => Value): Node {
    const level = LEVEL[op] as number;
    return this.node(`${this.in(a, level)} ${op} ${this.in(b, level + 1)}`, level, type, a.fixed && b.fixed, () => {
      const [x, y] = [a.value(), b.value()];
      return work(x, y);
    });
  }
  private compared(op: string, x: Value, y: Value): boolean {
    if (typeof x !== 'number' || typeof y !== 'number') return false;
    // Quarters and the like are exact on both sides. Only a difference of two thirds of a price (`hlc3`) that lands on one is not: one false
    // alarm in 20,000 scripts, and none among the seeds of the test.
    const exact = Number.isInteger(x * 64) && Number.isInteger(y * 64);
    if (!exact && Math.abs(x - y) <= 1e-7 * Math.max(1, Math.abs(x))) this.unsure = true;
    return { '<': x < y, '<=': x <= y, '>': x > y, '>=': x >= y, '==': x === y, '!=': x !== y }[op] as boolean;
  }

  private variables(type: Type): Variable[] {
    return [...this.visible.values()].filter((v) => (v.type === type || (type === 'float' && v.type === 'int')) && !(this.calm && v.open));
  }
  private read(v: Variable): Node {
    return this.node(v.name, WORD, v.type, v.fixed, () => v.now);
  }
  /** `x[n]` of a name of the outer level. Of one that still changes the lab refuses it, so that is rare. */
  private earlier(type: Type): Node | null {
    const known = this.variables(type).filter((v) => v.isGlobal && v.type === type && (!v.open || this.chance(0.03)));
    const n = this.upTo(4);
    const back = (text: string, values: () => Value): Node => this.node(`${text}[${n}]`, WORD, type, false, values);
    if (type === 'float' && this.chance(0.5)) {
      const name = this.pick(Object.keys(PRICES));
      const past = this.priceHistory(name);
      return back(name, () => past(n));
    }
    if (known.length === 0) return null;
    const v = this.pick(known);
    return back(v.name, () => (n === 0 ? v.now : (v.past[v.past.length - n] ?? null)));
  }
  private readonly bars: Bar[] = [];
  private priceHistory(name: string): (n: number) => Value {
    return (n) => {
      const b = this.bars[this.bars.length - 1 - n];
      return b === undefined ? null : (PRICES[name] as (b: Bar) => number)(b);
    };
  }

  private literal(type: Type): Node {
    if (type === 'bool') {
      const yes = this.chance(0.5);
      return this.node(String(yes), WORD, type, true, () => yes);
    }
    if (type === 'int') {
      const n = this.upTo(9) - 2;
      return this.node(String(n), n < 0 ? UNARY : WORD, type, true, () => n);
    }
    const [text, n] = this.pick([
      ['0.0', 0],
      ['1.5', 1.5],
      ['.5', 0.5],
      ['25e-1', 2.5],
      ['5e4', 50_000],
      ['50000.0', 50_000],
      ['7.', 7],
      ['3.0', 3],
    ] as const);
    return this.node(text, WORD, type, true, () => n);
  }

  private number(type: 'int' | 'float', depth: number, always: boolean): Node {
    const known = this.variables(type);
    const leaf = (): Node => {
      if (known.length > 0 && this.chance(0.65)) return this.read(this.pick(known));
      if (type === 'int' || this.chance(0.3)) return this.literal(type);
      const name = this.pick(Object.keys(PRICES));
      return this.node(name, WORD, type, false, () => (PRICES[name] as (b: Bar) => number)(this.bar));
    };
    if (depth <= 0 || this.chance(0.35)) return leaf();
    const inner = (t: 'int' | 'float' = type): Node => this.number(t, depth - 1, always);
    const plain = (f: (x: number, y: number) => number) => (x: Value, y: Value) =>
      x === null || y === null ? null : f(x as number, y as number);
    switch (this.upTo(always ? 9 : 6)) {
      case 0:
        return this.join(
          '+',
          inner(),
          inner(),
          type,
          plain((x, y) => x + y),
        );
      case 1:
        return this.join(
          '-',
          inner(),
          inner(),
          type,
          plain((x, y) => x - y),
        );
      case 2: {
        const [a, b] = [inner(), this.chance(0.6) ? this.literal('int') : this.number('int', 0, always)];
        return this.join(
          '*',
          a,
          b,
          type,
          plain((x, y) => x * y),
        );
      }
      case 3:
        return this.divided(type, inner());
      case 4: {
        const [when, a, b] = [this.yesNo(depth - 1, always), this.number(type, depth - 1, false), this.number(type, depth - 1, false)];
        return this.node(`${this.in(when, 1)} ? ${a.text} : ${b.text}`, 0, type, when.fixed && a.fixed && b.fixed, () =>
          (when.value() === true ? a : b).value(),
        );
      }
      case 5: {
        const a = inner();
        if (this.chance(0.3)) {
          return this.node(`-${a.level < UNARY || a.text.startsWith('-') ? `(${a.text})` : a.text}`, UNARY, type, a.fixed, () =>
            ((v) => (v === null ? null : -(v as number)))(a.value()),
          );
        }
        if (this.chance(0.2))
          return this.node(`math.abs(${a.text})`, WORD, type, a.fixed, () =>
            ((v) => (v === null ? null : Math.abs(v as number)))(a.value()),
          );
        if (this.chance(0.5)) return this.earlier(type) ?? a;
        const [name, b] = [this.pick(['max', 'min'] as const), inner()];
        const work = plain((x, y) => Math[name](x, y));
        return this.node(`math.${name}(${a.text}, ${b.text})`, WORD, type, a.fixed && b.fixed, () => {
          const [x, y] = [a.value(), b.value()];
          return work(x, y);
        });
      }
      default:
        return type === 'int' ? leaf() : this.chance(0.15) ? this.earlierSum() : this.remembering();
    }
  }

  /** By a constant that leaves nothing for rounding, or by a price. */
  private divided(type: 'int' | 'float', a: Node): Node {
    const share = (cut: boolean) => (x: Value, y: Value) =>
      x === null || y === null || y === 0 ? null : cut ? Math.trunc((x as number) / (y as number)) : (x as number) / (y as number);
    const n = this.pick([2, 4, 8]);
    const by = this.node(String(n), WORD, 'int', true, () => n);
    if (this.version === 5 && a.type === 'int' && a.fixed) return this.join('/', a, by, 'int', share(true));
    if (type === 'int') return a;
    return this.join(
      '/',
      a,
      this.chance(0.7)
        ? by
        : this.pick([this.node('open', WORD, 'float', false, () => this.bar.open), this.node('4.0', WORD, 'float', true, () => 4)]),
      'float',
      share(false),
    );
  }

  /** What only lines that TradingView reaches on every candle may do. */
  private quietly<T>(work: () => T): T {
    const before = this.calm;
    this.calm = true;
    const out = work();
    this.calm = before;
    return out;
  }
  private earlierSum(): Node {
    const [a, n] = [this.quietly(() => this.number('float', 1, true)), this.upTo(4)];
    const seen: Value[] = [];
    return this.node(`${/^[a-z_]\w*$|\)$/.test(a.text) && a.level === WORD ? a.text : `(${a.text})`}[${n}]`, WORD, 'float', false, () => {
      seen.push(a.value());
      return seen[seen.length - 1 - n] ?? null;
    });
  }
  private length(): readonly [string, number] {
    if (this.lengths.length > 0 && this.chance(0.5)) {
      const [name, n] = this.pick(this.lengths);
      return this.chance(0.3) ? [`${name} + 2`, n + 2] : [name, n];
    }
    const n = 1 + this.upTo(7);
    return [String(n), n];
  }
  private over(source: Node, step: (seen: readonly number[]) => number | null): () => number | null {
    const seen: number[] = [];
    return () => {
      const x = source.value() as number | null;
      if (x === null) {
        if (seen.length > 0) this.unsure = true;
        return null;
      }
      seen.push(x);
      return step(seen);
    };
  }
  private range(): (isFirstKnown: boolean) => number | null {
    let last: number | null = null;
    return (isFirstKnown) => {
      const { high, low, close } = this.bar;
      const out = last === null ? (isFirstKnown ? high - low : null) : Math.max(high - low, Math.abs(high - last), Math.abs(low - last));
      last = close;
      return out;
    };
  }
  private remembering(): Node {
    const [text, n] = this.length();
    if (this.chance(0.1)) {
      const [range, smooth] = [this.range(), moving(n, 1 / n)];
      return this.node(`ta.atr(${text})`, WORD, 'float', false, () => smooth(range(true) as number));
    }
    if (this.chance(0.05)) {
      const [range, isKnown] = [this.range(), this.chance(0.5)];
      return this.node(isKnown ? 'ta.tr(true)' : 'ta.tr', WORD, 'float', false, () => range(isKnown));
    }
    const name = this.pick(Object.keys(SERIES));
    if ((name === 'highest' || name === 'lowest') && this.chance(0.2)) {
      const price = name === 'highest' ? 'high' : 'low';
      const source = this.node(price, WORD, 'float', false, () => this.bar[price]);
      return this.node(`ta.${name}(${text})`, WORD, 'float', false, this.over(source, (SERIES[name] as (typeof SERIES)[string])(n)));
    }
    const source = this.quietly(() => this.number('float', 1, true));
    return this.node(
      `ta.${name}(${source.text}, ${text})`,
      WORD,
      'float',
      false,
      this.over(source, (SERIES[name] as (typeof SERIES)[string])(n)),
    );
  }

  private yesNo(depth: number, always: boolean): Node {
    const known = this.variables('bool');
    if (known.length > 0 && this.chance(0.2)) return this.read(this.pick(known));
    if (depth > 0 && this.chance(0.45)) {
      const inner = (reached = always): Node => this.yesNo(depth - 1, reached);
      switch (this.upTo(5)) {
        case 0:
        case 1:
          return this.join('and', inner(), inner(always && this.version === 5), 'bool', (x, y) => x === true && y === true);
        case 2:
          return this.join('or', inner(), inner(always && this.version === 5), 'bool', (x, y) => x === true || y === true);
        case 3: {
          const a = inner();
          return this.node(`not ${this.in(a, UNARY)}`, UNARY, 'bool', a.fixed, () => a.value() !== true);
        }
        default: {
          const [when, a, b] = [inner(), inner(false), inner(false)];
          return this.node(`${this.in(when, 1)} ? ${a.text} : ${b.text}`, 0, 'bool', when.fixed && a.fixed && b.fixed, () =>
            (when.value() === true ? a : b).value(),
          );
        }
      }
    }
    if (this.chance(0.04)) return this.literal('bool');
    if (this.chance(0.08)) return this.positionIs();
    if (this.texts.length > 0 && this.chance(0.1)) {
      const [[name, is], asked, op] = [this.pick(this.texts), this.pick(['one', 'two']), this.pick(['==', '!='])];
      return this.node(`${name} ${op} "${asked}"`, LEVEL[op] as number, 'bool', false, () => (is === asked) === (op === '=='));
    }
    if (this.chance(0.05)) return this.earlier('bool') ?? this.literal('bool');
    if (always && this.chance(0.15)) return this.crossing();
    const type = this.chance(0.35) ? 'int' : 'float';
    const op = this.pick(['<', '<=', '>', '>=', '<', '>', '==', '!=']);
    const side = (): Node => (type === 'int' && this.chance(0.2) ? this.literal('int') : this.number(type, Math.min(depth, 2), always));
    return this.join(op, side(), side(), 'bool', (x, y) => this.compared(op, x, y));
  }
  private positionIs(): Node {
    const [op, n] = [this.pick(['<', '<=', '>', '>=', '==', '!=']), this.chance(0.3) ? this.upTo(3) : null];
    const name = `strategy.position_size${n === null ? '' : `[${n}]`}`;
    const isLeft = this.chance(0.8);
    return this.node(isLeft ? `${name} ${op} 0` : `0 ${op} ${name}`, LEVEL[op] as number, 'bool', false, () => {
      const size = this.sizes[this.sizes.length - 1 - (n ?? 0)] ?? null;
      return isLeft ? this.compared(op, size, 0) : this.compared(op, 0, size);
    });
  }
  private crossing(): Node {
    const [a, b] = this.quietly(() => [this.number('float', 1, true), this.number('float', 1, true)] as const);
    const name = this.pick(['crossover', 'crossunder', 'cross']);
    let [px, py]: [Value, Value] = [null, null];
    return this.node(`ta.${name}(${a.text}, ${b.text})`, WORD, 'bool', false, () => {
      const [x, y] = [a.value(), b.value()];
      const up = this.compared('>', x, y) && this.compared('<=', px, py);
      const down = this.compared('<', x, y) && this.compared('>=', px, py);
      [px, py] = [x, y];
      return name === 'crossover' ? up : name === 'crossunder' ? down : up || down;
    });
  }
  private any(type: Type, depth: number, always: boolean): Node {
    return type === 'bool' ? this.yesNo(depth, always) : this.number(type, depth, always);
  }

  // ---- statements ----

  private newVariable(type: Type, fixed: boolean, open: boolean, isGlobal: boolean): Variable {
    const free = 'abcdefgh'
      .split('')
      .flatMap((n) => [n, `${n}_2`])
      .filter((n) => !this.own.has(n));
    const unused = free.filter((n) => !this.visible.has(n));
    // A name of outside, used again inside a branch, is another variable.
    const name = this.pick(unused.length > 0 && !this.chance(0.05) ? unused : free);
    const v: Variable = { name, type, fixed, isGlobal, open, now: null, past: [] };
    this.own.add(name);
    this.visible.set(name, v);
    if (isGlobal) this.globals.push(v);
    return v;
  }
  private set(v: Variable, is: Node | Block): () => Value {
    return () => {
      v.now = 'run' in is ? is.run() : is.value();
      return null;
    };
  }

  private lengthInput(): Block {
    const [name, n] = [`len${this.lengths.length}`, 2 + this.upTo(5)];
    this.lengths.push([name, n]);
    return { lines: [`${name} = input.int(${n}, "Length", minval=1)`], run: () => null };
  }
  private textInput(): Block {
    const is = this.pick(['one', 'two']);
    this.texts.push(['kind', is]);
    return { lines: [`kind = input.string("${is}", "Kind", options=["one", "two"])`], run: () => null };
  }
  private plainInput(type: Type): Block {
    const is = this.literal(type);
    const v = this.newVariable(type, false, false, true);
    return { lines: [`${v.name} = ${this.pick([`input.${type}`, 'input'])}(${is.text}, "Some")`], run: this.set(v, is) };
  }

  private define(open: boolean, isGlobal = true): Block {
    const type = this.pick(['int', 'float', 'float', 'bool'] as const);
    if (this.chance(0.25)) {
      const is = this.branches(this.deepest === 0 && isGlobal ? 0 : 1, isGlobal, type);
      const v = this.newVariable(type, false, open, isGlobal);
      return { lines: [`${type === 'float' ? 'float ' : ''}${v.name} = ${is.lines[0]}`, ...is.lines.slice(1)], run: this.set(v, is) };
    }
    if (type === 'float' && open && this.chance(0.02)) {
      const v = this.newVariable(type, false, open, isGlobal);
      return { lines: [`float ${v.name} = na`], run: () => (v.now = null) };
    }
    const is = !isGlobal || (open && this.chance(0.5)) ? this.literal(type) : this.any(type, 1 + this.upTo(2), isGlobal);
    const v = this.newVariable(type, is.fixed && !open, open, isGlobal);
    return { lines: [`${is.type !== type || this.chance(0.2) ? `${type} ` : ''}${v.name} = ${is.text}`], run: this.set(v, is) };
  }

  private change(): Block {
    const open = [...this.visible.values()].filter((v) => v.open);
    if (open.length === 0) return this.define(true, false);
    const v = this.pick(open);
    this.changed.add(v);
    const always = this.steps.length > 0 && this.deepest === 0;
    if (v.type !== 'bool' && this.chance(0.3)) {
      const op = this.pick(v.type === 'int' ? ['+', '-', '*'] : ['+', '-', '*', '/']);
      const by =
        op === '+' || op === '-'
          ? this.number(v.type, 1, always)
          : this.pick([2, 4].map((n) => this.node(String(n), WORD, 'int', true, () => n)));
      return {
        lines: [`${v.name} ${op}= ${by.text}`],
        run: () => {
          const [x, y] = [v.now, by.value()] as [number | null, number | null];
          v.now = x === null || y === null ? null : op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : x / y;
          return null;
        },
      };
    }
    if (this.deepest < 2 && this.chance(0.1)) {
      const is = this.branches(this.deepest, always, v.type);
      return { lines: [`${v.name} := ${is.lines[0]}`, ...is.lines.slice(1)], run: this.set(v, is) };
    }
    const is = this.any(v.type, this.upTo(2), always);
    return { lines: [`${v.name} := ${is.text}`], run: this.set(v, is) };
  }

  private tuple(): Block {
    const [text, n] = this.length();
    const names = [0, 1, 2].map(() => this.newVariable('float', false, false, true));
    const close = this.node('close', WORD, 'float', false, () => this.bar.close);
    const of = (name: string, length: number) => this.over(close, (SERIES[name] as (typeof SERIES)[string])(length));
    const left = names.map((v) => v.name).join(', ');
    const give = (values: readonly (number | null)[]): null => {
      names.forEach((v, i) => (v.now = values[i] ?? null));
      return null;
    };
    if (this.chance(0.5)) {
      const [middle, away] = [of('sma', n), of('stdev', n)];
      return {
        lines: [`[${left}] = ta.bb(close, ${text}, 1.5)`],
        run: () => {
          const [m, d] = [middle(), away()];
          return give(m === null || d === null ? [m, null, null] : [m, m + 1.5 * d, m - 1.5 * d]);
        },
      };
    }
    const [fast, slow, smooth] = [of('ema', n), of('ema', 6), moving(3, 0.5)];
    return {
      lines: [`[${left}] = ta.macd(close, ${text}, 6, 3)`],
      run: () => {
        const [f, s] = [fast(), slow()];
        const macd = f === null || s === null ? null : f - s;
        const signal = macd === null ? null : smooth(macd);
        return give([macd, signal, macd === null || signal === null ? null : macd - signal]);
      },
    };
  }

  // ---- branches ----

  private block(depth: number, gives: Type | null): Block {
    const [visible, own, deepest] = [this.visible, this.own, this.deepest];
    [this.visible, this.own, this.deepest] = [new Map(visible), new Set(), depth];
    const steps: Block[] = [];
    for (let i = gives === null ? 1 + this.upTo(depth === 1 ? 4 : 3) : this.upTo(2); i > 0; i -= 1) {
      const kind = this.roll();
      const step =
        kind < (depth === 1 ? 0.3 : 0.1) && depth < 3
          ? this.branches(depth, false, null)
          : kind < 0.3
            ? this.define(this.chance(0.5), false)
            : kind < 0.35 && gives === null
              ? this.order()
              : this.change();
      const last = steps[steps.length - 1];
      const canJoin = (b: Block | undefined): boolean =>
        b?.lines.length === 1 && !/^(if|switch)|= (if|switch)\b/.test(b.lines[0] as string);
      if (last !== undefined && canJoin(last) && canJoin(step) && this.chance(0.1)) {
        steps[steps.length - 1] = {
          lines: [`${last.lines[0]}, ${step.lines[0]}`],
          run: () => {
            last.run();
            return step.run();
          },
        };
      } else steps.push(step);
    }
    if (gives !== null) {
      const is = depth < 2 && this.chance(0.15) ? this.branches(depth, false, gives) : this.any(gives, this.upTo(2), false);
      steps.push('run' in is ? is : { lines: [is.text], run: is.value });
    }
    [this.visible, this.own, this.deepest] = [visible, own, deepest];
    return { lines: steps.flatMap((s) => s.lines), run: () => steps.reduce<Value>((_, s) => s.run(), null) };
  }

  private branches(depth: number, always: boolean, gives: Type | null): Block {
    const [outside, before] = [new Set(this.visible.values()), this.changed];
    this.changed = new Set();
    const isSwitch = this.chance(0.35);
    const tests = 1 + this.upTo(3);
    const hasElse = this.chance(gives === null ? 0.45 : 0.99);
    const number = this.number('int', 1, always);
    const subject =
      !isSwitch || this.chance(0.5) ? null : this.texts.length > 0 && this.chance(0.4) ? 'text' : number.fixed ? null : number;
    const [text, is] = subject === 'text' ? this.pick(this.texts) : ['', ''];
    // Worked out once a candle, before the cases.
    let on: Value = null;
    const cases: { test: Node | null; body: Block }[] = [];
    for (let i = 0; i < tests + (hasElse ? 1 : 0); i += 1) {
      const reached = always && i === 0;
      let test: Node | null = null;
      if (i < tests && subject === null) test = this.moving(() => this.yesNo(this.upTo(2), reached));
      else if (i < tests && subject === 'text') {
        const asked = this.pick(['one', 'two']);
        test = this.node(`"${asked}"`, WORD, 'bool', false, () => is === asked);
      } else if (i < tests) {
        const asked = this.literal('int');
        test = this.node(asked.text, 0, 'bool', false, () => this.compared('==', on, asked.value()));
      }
      cases.push({ test, body: this.block(depth + 1, gives) });
    }
    const lines: string[] = [];
    if (isSwitch) lines.push(subject === null ? 'switch' : `switch ${subject === 'text' ? text : subject.text}`);
    cases.forEach(({ test, body }, i) => {
      if (isSwitch) {
        const head = `${test === null ? '' : `${test.text} `}=>`;
        const isShort = body.lines.length === 1 && this.chance(0.5);
        lines.push(...indented(isShort ? [`${head} ${body.lines[0]}`] : [head, ...indented(body.lines)]));
      } else lines.push(test === null ? 'else' : `${i === 0 ? '' : 'else '}if ${test.text}`, ...indented(body.lines));
    });
    const mine = [...this.changed].filter((v) => outside.has(v));
    if (mine.length >= 3 && cases.some((c) => c.body.lines.some((l) => /^(\S+ :?= )?(if|switch)\b/.test(l)))) this.nested = true;
    if (!hasElse && tests > 1 && mine.length >= 2) this.openEnded = true;
    this.changed = new Set([...before, ...mine]);
    const run = (): Value => {
      if (subject !== null && subject !== 'text') on = subject.value();
      return cases.find((c) => c.test === null || c.test.value() === true)?.body.run() ?? null;
    };
    return { lines, run };
  }
  /** Not a constant. */
  private moving(work: () => Node): Node {
    for (let i = 0; i < 20; i += 1) {
      const n = work();
      if (!n.fixed) return n;
    }
    return this.positionIs();
  }

  // ---- orders ----

  private order(): Block {
    return this.chance(0.5) ? this.entry(this.pick(['long', 'short'])) : this.close();
  }
  private when(always: boolean): Node | null {
    return this.version === 5 && this.chance(0.3) ? this.yesNo(1, always) : null;
  }
  private entry(side: Side): Block {
    const id = this.chance(0.03) ? 'B' : side === 'long' ? 'L' : 'S';
    if (!this.ids[side].includes(id)) this.ids[side].push(id);
    const when = this.when(false);
    return {
      lines: [
        `strategy.entry(${this.pick([`"${id}", strategy.${side}`, `id="${id}", direction=strategy.${side}`])}${when === null ? '' : `, when=${when.text}`})`,
      ],
      run: () => {
        if (when !== null && when.value() !== true) return null;
        this.asked.add(id);
        this.wish[side === 'long' ? 'enterLong' : 'enterShort'] = true;
        return null;
      },
    };
  }
  private close(): Block {
    const id = this.chance(0.4) ? null : this.pick(['L', 'S', 'L', 'S', 'none']);
    const when = this.when(false);
    const args = [
      ...(id === null ? [] : [`"${id}"`]),
      ...(this.chance(0.2) ? ['comment="bye"'] : []),
      ...(when === null ? [] : [`when=${when.text}`]),
    ];
    return {
      lines: [`strategy.${id === null ? 'close_all' : 'close'}(${args.join(', ')})`],
      run: () => {
        if (this.held !== 'flat' && (id === null || id === this.opener) && (when === null || when.value() === true))
          this.wish[this.held === 'long' ? 'exitLong' : 'exitShort'] = true;
        return null;
      },
    };
  }
  private under(step: Block): Block {
    const test = this.chance(0.8) ? this.aboutChanged() : this.yesNo(1, true);
    return { lines: [`if ${test.text}`, ...indented(step.lines)], run: () => (test.value() === true ? step.run() : null) };
  }
  /** Asks for one of the values the branches changed: a wrong branch must show in an order. */
  private aboutChanged(): Node {
    const changed = [...this.changed].filter((v) => v.isGlobal);
    if (changed.length === 0) return this.yesNo(1, true);
    const v = this.pick(changed);
    const is = this.read(v);
    if (v.type === 'bool') return this.chance(0.5) ? is : this.node(`not ${is.text}`, UNARY, 'bool', false, () => is.value() !== true);
    const others = changed.filter((o) => o !== v && o.type === v.type).map((o) => this.read(o));
    const op = this.pick(['<', '<=', '>', '>=', '==', '!=']);
    const other =
      others.length > 0 && this.chance(0.4) ? this.pick(others) : v.type === 'int' ? this.literal('int') : this.number('float', 0, true);
    return this.join(op, is, other, 'bool', (x, y) => this.compared(op, x, y));
  }
  private ordered(side: Side): Block {
    return this.under(this.entry(side));
  }
}
