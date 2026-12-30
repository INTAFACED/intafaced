/**
 * The numbers of an idea that somebody can change and test again. Words become rules in which the numbers lie deep inside, so they are found there, and
 * one that the rules say twice (the same average to get in and to get out) is one number. What only the sums need, such as a times 100, isn't offered.
 */
import { FORMAT, strategySchema, type Expr, type Strategy } from '@intafaced/strategy-lab-contract';
import type { LabNumber } from '../../plug/lab';

const STOP = 'stop',
  TARGET = 'target',
  SIZE = 'size',
  INPUT = 'in:';
/** More would be a form, and nobody learns anything from a form. */
const MOST = 6;

const LENGTHS: Readonly<Partial<Record<Extract<Expr, { fn: string }>['fn'], string>>> = {
  sma: 'Average',
  ema: 'Average',
  rma: 'Average',
  wma: 'Average',
  rsi: 'RSI',
  stdev: 'Swings',
  highest: 'Highest',
  lowest: 'Lowest',
  change: 'Change',
  atr: 'Range',
};
const BELOW = new Set(['<', '<=']),
  ABOVE = new Set(['>', '>=']);
const FLIPPED: Readonly<Record<string, string>> = { '<': '>', '<=': '>=', '>': '<', '>=': '<=' };

type Found = (key: string, of: Omit<LabNumber, 'key' | 'value'>, value: string) => string;
const has = (e: Expr, name: string): boolean => JSON.stringify(e).includes(`"fn":"${name}"`);
/** The same rules, with each number that has a meaning of its own handed to `on` and replaced by what comes back. */
function through(e: Expr, on: Found): Expr {
  if ('fn' in e) {
    const said = LENGTHS[e.fn];
    return {
      ...e,
      args: e.args.map((arg, i) =>
        said && i === e.args.length - 1 && 'num' in arg
          ? { num: on(`${said}:${arg.num}`, { name: `${said} over`, unit: 'candles' }, arg.num) }
          : through(arg, on),
      ),
    };
  }
  if ('op' in e) {
    const side = (x: Expr, other: Expr, op: string): Expr => {
      const [inner, back] = 'neg' in x && 'num' in x.neg ? [x.neg, (n: Expr): Expr => ({ neg: n })] : [x, (n: Expr): Expr => n];
      if (!('num' in inner) || !(BELOW.has(op) || ABOVE.has(op))) return through(x, on);
      const what = has(other, 'rsi') ? 'RSI' : 'Level',
        way = BELOW.has(op) ? 'below' : 'above';
      return back({ num: on(`${what}:${way}:${inner.num}`, { name: `${what} ${way}`, unit: '' }, inner.num) });
    };
    return { ...e, a: side(e.a, e.b, FLIPPED[e.op] ?? e.op), b: side(e.b, e.a, e.op) };
  }
  if ('not' in e) return { not: through(e.not, on) };
  if ('neg' in e) return { neg: through(e.neg, on) };
  if ('when' in e) return { when: through(e.when, on), so: through(e.so, on), else: through(e.else, on) };
  if ('of' in e) {
    if (e.ago < 2) return { ...e, of: through(e.of, on) };
    const ago = Number(on(`ago:${e.ago}`, { name: 'Looks back', unit: 'candles' }, String(e.ago)));
    return { of: through(e.of, on), ago };
  }
  return e;
}
type Rules = Extract<Strategy['signal'], { kind: 'rules' }>;
const WAYS = ['enterLong', 'enterShort', 'exitLong', 'exitShort'] as const;
function throughRules(s: Rules, on: Found): Rules {
  const lines = s.lines.map((one) => ({ ...one, is: through(one.is, on) }));
  return { ...s, lines, ...Object.fromEntries(WAYS.flatMap((way) => (s[way] ? [[way, through(s[way], on)]] : []))) };
}

/** "fall_percent" is "Fall" in percent, "candles_back" is "Candles back". */
function spoken(name: string): Pick<LabNumber, 'name' | 'unit'> {
  const words = name
      .replace(/_/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .trim(),
    bare = words.replace(/ percent$/, '');
  return { name: bare.slice(0, 1).toUpperCase() + bare.slice(1), unit: bare === words ? '' : '%' };
}
export function numbersOf(s: Strategy): LabNumber[] {
  const inside = new Map<string, LabNumber>();
  if (s.signal.kind === 'rules')
    throughRules(s.signal, (key, of, value) => {
      if (!inside.has(key)) inside.set(key, { key, value, ...of });
      return value;
    });
  const averages = [...inside.values()].filter((one) => one.key.startsWith('Average:')).sort((a, b) => Number(a.value) - Number(b.value));
  const named = (one: LabNumber): LabNumber =>
    averages.length === 2 && averages.includes(one) ? { ...one, name: averages[0] === one ? 'Quick average' : 'Slow average' } : one;
  return [
    ...[
      ...s.signal.inputs.map((one): LabNumber => ({ key: INPUT + one.name, value: one.value, ...spoken(one.name) })),
      ...[...inside.values()].map(named),
    ].slice(0, MOST),
    ...(s.takeProfitPercent === undefined
      ? []
      : [{ key: TARGET, name: 'Take profit', value: s.takeProfitPercent, unit: '%' } satisfies LabNumber]),
    { key: STOP, name: 'Stop', value: s.stopPercent, unit: '%' },
    'usd' in s.size
      ? { key: SIZE, name: 'Per trade', value: s.size.usd, unit: '$' }
      : { key: SIZE, name: 'Per trade', value: s.size.percentOfMoney, unit: '%' },
  ];
}
/** Null: one of the numbers is none this idea can take. */
export function changed(s: Strategy, numbers: Readonly<Record<string, string>>): Strategy | null {
  const { signal } = s,
    inputs = signal.inputs.map((one) => ({ ...one, value: numbers[INPUT + one.name] ?? one.value })),
    size = numbers[SIZE];
  const checked = strategySchema.safeParse({
    ...s,
    signal:
      signal.kind === 'rules' ? { ...throughRules(signal, (key, _of, value) => numbers[key] ?? value), inputs } : { ...signal, inputs },
    stopPercent: numbers[STOP] ?? s.stopPercent,
    ...(s.takeProfitPercent === undefined ? {} : { takeProfitPercent: numbers[TARGET] ?? s.takeProfitPercent }),
    ...(size ? { size: 'usd' in s.size ? { usd: size } : { percentOfMoney: size } } : {}),
    format: FORMAT,
  });
  return checked.success ? checked.data : null;
}
const sorted = (x: unknown): unknown =>
  Array.isArray(x)
    ? x.map(sorted)
    : x && typeof x === 'object'
      ? Object.fromEntries(
          Object.entries(x)
            .filter(([, v]) => v !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, v]) => [k, sorted(v)]),
        )
      : x;
const written = (x: unknown): string => JSON.stringify(sorted(x));
/** Whether the service read back exactly what was sent. Only then may a changed number be tested without asking once more. */
export const isSame = (a: Strategy, b: Strategy): boolean => written(a) === written(b);

/** What set this try apart from the one before it: the numbers that differ. Null: the idea itself was said in another way. */
export function apart(now: Strategy, was: Strategy): readonly LabNumber[] | null {
  const mine = numbersOf(now),
    theirs = numbersOf(was);
  if (mine.length !== theirs.length || mine.some((one, i) => one.unit !== theirs[i]!.unit)) return null;
  const back = changed(now, Object.fromEntries(mine.map((one, i) => [one.key, theirs[i]!.value])));
  if (!back || written(back.signal) !== written(was.signal)) return null;
  return mine.filter((one, i) => one.value !== theirs[i]!.value);
}
