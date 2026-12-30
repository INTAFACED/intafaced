import { approx, type Candle } from '../../src/fx.js';
import { dice } from './candles.js';

/** A random condition as people write it, and what it says at each candle, worked out from the same tree in plain numbers. */
export function randomSentence(
  seed: number,
  bars: readonly Candle[],
  /** Brackets wherever an "and" stands beside an "or", and not only where the meaning would change without them. */
  hasAllBrackets = false,
): { text: string; isClear: boolean; at: (i: number) => boolean } {
  type Line = (number | null)[];
  /** `open`: the words that join its parts outside of brackets. `isClear`: nowhere an "and" beside an "or" without them. */
  type Tree = { text: string; join: 'and' | 'or' | null; open: ReadonlySet<string>; isClear: boolean; at: (i: number) => boolean };
  const roll = dice(seed);
  const pick = <T>(from: readonly T[]): T => from[Math.floor(roll() * from.length)] as T;
  const series = (name: 'o' | 'h' | 'l' | 'c' | 'v'): number[] => bars.map((b) => approx(b[name]));
  const over = (xs: number[], n: number, work: (w: number[]) => number, ago = 0): Line =>
    xs.map((_, i) => (i - ago - n + 1 < 0 ? null : work(xs.slice(i - ago - n + 1, i - ago + 1))));
  const mean = (w: number[]): number => w.reduce((s, x) => s + x, 0) / w.length;
  const ema = (xs: number[], n: number): Line => {
    let now: number | null = null;
    return xs.map((x, i) => (now = i < n - 1 ? null : now === null ? mean(xs.slice(0, n)) : now + ((x - now) * 2) / (n + 1)));
  };
  const value = (): readonly [string, Line] => {
    const n = 2 + Math.floor(roll() * 6);
    const close = series('c');
    const [name, key] = pick([
      ['close', 'c'],
      ['high', 'h'],
      ['low', 'l'],
      ['open', 'o'],
    ] as const);
    const isTop = roll() < 0.5;
    const most = (xs: number[]): Line => over(xs, n, (w) => (isTop ? Math.max(...w) : Math.min(...w)), 1);
    return pick([
      () => [`the ${n} SMA`, over(close, n, mean)] as const,
      () => [`the ${n} EMA`, ema(close, n)] as const,
      () => [`${isTop ? 'the highest' : 'the lowest'} ${name} of the last ${n} bars`, most(series(key))] as const,
      () => [`the ${n} bar ${isTop ? 'high' : 'low'}`, most(series(isTop ? 'h' : 'l'))] as const,
      () => [`the ${name === 'close' ? 'price' : name}`, series(key)] as const,
      () => [pick(['50,000', '50000', '$50,000']), bars.map(() => 50_000)] as const,
    ])();
  };
  const leaf = (): Tree => {
    const [[a, x], [b, y]] = [value(), value()];
    const [words, op] = pick([
      ['is above', '>'],
      ['is below', '<'],
      ['is at least', '>='],
      ['is at or below', '<='],
      ['crosses above', 'up'],
      ['falls below', 'down'],
    ] as const);
    const than = (i: number): number | null =>
      ((p, q) => (p === null || p === undefined || q === null || q === undefined ? null : Math.abs(p - q) < 1e-6 ? 0 : p - q))(x[i], y[i]);
    const at = (i: number): boolean => {
      const [now, before] = [than(i), than(i - 1)];
      if (now === null) return false;
      if (op === 'up') return before !== null && now > 0 && before <= 0;
      if (op === 'down') return before !== null && now < 0 && before >= 0;
      return op === '>' ? now > 0 : op === '<' ? now < 0 : op === '>=' ? now >= 0 : now <= 0;
    };
    return { text: `${a} ${words} ${b}`, join: null, open: new Set(), isClear: true, at };
  };
  const tree = (depth: number): Tree => {
    if (depth === 0 || roll() < 0.2) return leaf();
    const [join, a, b] = [pick(['and', 'or'] as const), tree(depth - 1), tree(depth - 1)];
    // Brackets where the tree needs them, and now and then where it does not.
    const part = (t: Tree): Pick<Tree, 'text' | 'open'> =>
      roll() < 0.15 || (join === 'and' && t.join === 'or') || (hasAllBrackets && [...t.open].some((other) => other !== join))
        ? { text: `(${t.text})`, open: new Set() }
        : t;
    const [first, second] = [part(a), part(b)];
    const open = new Set([join, ...first.open, ...second.open]);
    return {
      text: `${first.text} ${join} ${second.text}`,
      join,
      open,
      isClear: a.isClear && b.isClear && open.size === 1,
      at: (i) => (join === 'and' ? a.at(i) && b.at(i) : a.at(i) || b.at(i)),
    };
  };
  return tree(3);
}
