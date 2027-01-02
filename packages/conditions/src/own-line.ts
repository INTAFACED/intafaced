/**
 * A line somebody writes for their own chart: "ema(close, 20) - ema(close, 50)". It is the language of "Test an idea" (`Expr` in strategy-lab-contract), one
 * formula of it, and its words are those of Pine. The text is read into a small tree and that tree is worked out here: nothing somebody typed or was sent ever
 * runs as code.
 */
import { OWN_NAME_LENGTH, ownOf } from './own-id.js';
import { each as step } from './running.js';
import { atr, type Columns, deviation, ema, highest, type Line, lowest, rsi, sma, type Study, supertrend, wilder, wma } from './studies.js';

const PRICES = ['open', 'high', 'low', 'close', 'volume', 'hl2', 'hlc3', 'ohlc4'] as const;
const OVER = ['sma', 'ema', 'rma', 'wma', 'rsi', 'stdev', 'highest', 'lowest', 'change'] as const;
const TWO = ['max', 'min', 'crossover', 'crossunder'] as const;
const SIGNS = ['+', '-', '*', '/', '>', '>=', '<', '<=', '==', '!=', 'and', 'or'] as const;
type Price = (typeof PRICES)[number];
type Over = (typeof OVER)[number];
type Two = (typeof TWO)[number];
type Sign = (typeof SIGNS)[number];
/** A part of `Expr`, in its very shape: `chart-and-lab.test.ts` in the lab holds the two together. */
export type Formula =
  | { readonly num: string }
  | { readonly price: Price }
  | { readonly fn: Over | Two | 'atr' | 'supertrend' | 'abs'; readonly args: readonly Formula[] }
  | { readonly op: Sign; readonly a: Formula; readonly b: Formula }
  | { readonly not: Formula }
  | { readonly neg: Formula }
  | { readonly when: Formula; readonly so: Formula; readonly else: Formula }
  | { readonly of: Formula; readonly ago: number };

/** As in the lab: the longest memory, and how much one formula may hold. */
const MOST = 500;
const PARTS = 120;
export const FORMULA_LENGTH = 400;

/**
 * What a value is. `level`: how many prices it is worth, so that an average of two prices (1) stands on the price and the distance between two (0) below it.
 * Null: no number of prices any more, as a volume or a price times a price.
 */
interface Kind {
  readonly yes: boolean;
  readonly level: number | null;
  /** It is a plain number, known before the first candle. */
  readonly fixed?: number;
}
const NUMBER: Kind = { yes: false, level: 0 };
const YES: Kind = { yes: true, level: 0 };
const AMOUNT: Kind = { yes: false, level: null };
interface Read {
  readonly is: Formula;
  readonly kind: Kind;
}
class Wrong extends Error {}
const wrong = (words: string): never => {
  throw new Wrong(words);
};

type Token = { readonly is: 'number' | 'name' | 'sign' | 'end'; readonly text: string };
const TOKEN = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|((?:ta\.)?[A-Za-z_]\w*)|(>=|<=|==|!=|[-+*/<>()[\],?:]))/y;
function tokensOf(text: string): Token[] {
  const out: Token[] = [];
  const said = text.replace(/[−–]/g, '-').replace(/×/g, '*').replace(/÷/g, '/').trimEnd();
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < said.length) {
    const from = TOKEN.lastIndex;
    const hit = TOKEN.exec(said);
    if (!hit) return wrong(`“${said.slice(from).trim().slice(0, 12)}” can’t be read.`);
    const [, number, name, sign] = hit;
    if (number) out.push({ is: 'number', text: number.startsWith('.') ? `0${number}` : number });
    else if (name) out.push({ is: 'name', text: name.toLowerCase().replace(/^ta\./, '') });
    else out.push({ is: 'sign', text: sign ?? '' });
  }
  return out;
}

const isOne = <T extends string>(all: readonly T[], text: string): text is T => all.some((one) => one === text);
/** Which binds tighter, from the loosest on. */
const ORDER: readonly (readonly Sign[])[] = [['or'], ['and'], ['==', '!='], ['>', '>=', '<', '<='], ['+', '-'], ['*', '/']];

function joined(op: Sign, a: Read, b: Read): Read {
  const is: Formula = { op, a: a.is, b: b.is };
  const [x, y] = [a.kind, b.kind];
  if (op === 'and' || op === 'or') return x.yes && y.yes ? { is, kind: YES } : wrong(`“${op}” stands between two conditions.`);
  if (x.yes || y.yes) return wrong(`“${op}” stands between two numbers, and one of these is a condition.`);
  if (op === '+' || op === '-') {
    const level = x.level === null || y.level === null ? null : op === '+' ? x.level + y.level : x.level - y.level;
    return { is, kind: { yes: false, level } };
  }
  if (op === '*') {
    const [by, of] = x.fixed !== undefined ? [x.fixed, y] : [y.fixed, x];
    return { is, kind: of.level === 0 ? NUMBER : by === undefined || of.level === null ? AMOUNT : { yes: false, level: of.level * by } };
  }
  if (op === '/') {
    if (y.fixed === 0) return wrong('Nothing can be divided by 0.');
    if (y.fixed !== undefined) return { is, kind: x.level === null ? AMOUNT : { yes: false, level: x.level / y.fixed } };
    return { is, kind: x.level !== null && x.level === y.level ? NUMBER : AMOUNT };
  }
  return { is, kind: YES };
}

function parse(text: string): Read {
  const tokens = tokensOf(text);
  let at = 0;
  let parts = 0;
  const END: Token = { is: 'end', text: '' };
  const next = (): Token => tokens[at] ?? END;
  const has = (sign: string): boolean => next().is !== 'number' && next().text === sign && (at++, true);
  const must = (sign: string, where: string): void => {
    if (!has(sign)) wrong(next().is === 'end' ? `“${sign}” is missing ${where}.` : `“${sign}” is missing before “${next().text}”.`);
  };
  const made = (one: Read): Read => (++parts > PARTS ? wrong('That is more than one line can hold.') : one);
  const number = (one: Read, name: string): Read => (one.kind.yes ? wrong(`${name} needs a number, not a condition.`) : one);

  const choice = (): Read => {
    const when = binary(0);
    if (!has('?')) return when;
    if (!when.kind.yes) wrong('Before “?” stands a condition.');
    const so = choice();
    must(':', 'after the first value');
    const other = choice();
    if (so.kind.yes !== other.kind.yes) wrong('On both sides of “:” stands the same kind of value.');
    const level = so.kind.level === other.kind.level ? so.kind.level : null;
    return made({ is: { when: when.is, so: so.is, else: other.is }, kind: { yes: so.kind.yes, level } });
  };
  const binary = (order: number): Read => {
    const signs = ORDER[order];
    if (!signs) return unary();
    let left = binary(order + 1);
    for (;;) {
      const sign = next();
      if (sign.is === 'number' || !isOne(signs, sign.text)) return left;
      at++;
      left = made(joined(sign.text, left, binary(order + 1)));
    }
  };
  const unary = (): Read => {
    // Each of these goes one deeper, and a formula of nothing but signs has an end too.
    if (has('-')) {
      const { is, kind } = made(number(unary(), '“-”'));
      const level = kind.level === null ? null : -kind.level;
      return { is: { neg: is }, kind: { yes: false, level, ...(kind.fixed === undefined ? {} : { fixed: -kind.fixed }) } };
    }
    if (has('not')) {
      const one = made(unary());
      return one.kind.yes ? { is: { not: one.is }, kind: YES } : wrong('After “not” stands a condition.');
    }
    return earlier(first());
  };
  /** "close[1]": so many candles before. A later one can't be written. */
  const earlier = (one: Read): Read => {
    if (!has('[')) return one;
    const { is, text: ago } = next();
    if (is !== 'number' || !/^\d+$/.test(ago) || Number(ago) > MOST) wrong(`In “[ ]” stands a whole number of candles, up to ${MOST}.`);
    at++;
    must(']', 'after the number of candles');
    return earlier(made({ is: { of: one.is, ago: Number(ago) }, kind: { yes: one.kind.yes, level: one.kind.level } }));
  };
  const first = (): Read => {
    const token = next();
    at++;
    if (token.is === 'number') {
      if (!/^\d{1,15}(\.\d{1,18})?$/.test(token.text)) wrong(`${token.text.slice(0, 20)} is too long a number.`);
      return made({ is: { num: token.text }, kind: { yes: false, level: 0, fixed: Number(token.text) } });
    }
    if (token.text === '(') {
      parts++;
      const inside = parts > PARTS ? wrong('That is more than one line can hold.') : choice();
      must(')', 'at the end');
      return inside;
    }
    if (token.is === 'end') return wrong('The formula stops in the middle.');
    if (token.is !== 'name' || isOne(SIGNS, token.text)) return wrong(`“${token.text}” can’t stand there.`);
    if (isOne(PRICES, token.text))
      return made({ is: { price: token.text }, kind: token.text === 'volume' ? AMOUNT : { yes: false, level: 1 } });
    return call(token.text);
  };
  const call = (name: string): Read => {
    const known = name === 'atr' || name === 'supertrend' || name === 'abs' || isOne(OVER, name) || isOne(TWO, name);
    if (!known) return wrong(`“${name}” isn’t known here.`);
    must('(', `after ${name}`);
    const args: Read[] = [];
    do args.push(number(choice(), name));
    while (has(','));
    must(')', `after what ${name} is given`);
    const wanted = name === 'atr' || name === 'abs' ? 1 : 2;
    if (args.length !== wanted)
      wrong(`${name} takes ${wanted === 1 ? 'one value' : 'two values'}: ${name}(${EXAMPLE[name] ?? 'close, 20'}).`);
    const is: Formula = { fn: name, args: args.map((one) => one.is) };
    const [a = NUMBER, b] = args.map((one) => one.kind);
    const length = (kind: Kind | undefined): void => {
      const n = kind?.fixed;
      if (n === undefined || !Number.isInteger(n) || n < 1 || n > MOST) wrong(`The length in ${name} is a whole number from 1 to ${MOST}.`);
    };
    const plain = (kind: Kind): Kind => ({ yes: false, level: kind.level });
    if (name === 'atr') {
      length(a);
      return made({ is, kind: NUMBER });
    }
    if (name === 'supertrend') {
      length(a);
      if (!b?.fixed || b.fixed <= 0) wrong('supertrend takes its length and how many ranges away it stands: supertrend(10, 3).');
      return made({ is, kind: { yes: false, level: 1 } });
    }
    if (name === 'abs') return made({ is, kind: a.level === 0 ? NUMBER : plain(a) });
    if (isOne(TWO, name)) {
      if (name === 'crossover' || name === 'crossunder') return made({ is, kind: YES });
      return made({ is, kind: { yes: false, level: a.level === b?.level ? a.level : null } });
    }
    length(b);
    if (name === 'rsi') return made({ is, kind: NUMBER });
    if (name === 'stdev' || name === 'change') return made({ is, kind: a.level === null ? AMOUNT : NUMBER });
    return made({ is, kind: plain(a) });
  };

  const all = choice();
  if (next().is !== 'end') wrong(next().text === ')' ? 'There is a “)” too many.' : `“${next().text}” can’t stand there.`);
  return all;
}
const EXAMPLE: Readonly<Record<string, string>> = {
  atr: '14',
  abs: 'close - open',
  max: 'high, close[1]',
  min: 'low, close[1]',
  supertrend: '10, 3',
};

export type OwnFormula =
  | {
      readonly is: Formula;
      /** A condition: 1 while it holds, 0 while it doesn't. */
      readonly yes: boolean;
      readonly on: Study['on'];
    }
  | { readonly wrong: string };
export type OwnLine = { readonly is: Formula; readonly on: Study['on'] } | { readonly wrong: string };
const read = new Map<string, OwnFormula>();
/** What a formula says, or in words why it can't be read. The same text is read once. */
export function ownFormula(text: string): OwnFormula {
  const known = read.get(text);
  if (known) return known;
  let one: OwnFormula;
  try {
    if (!text.trim()) wrong('Write a formula, as ema(close, 20) - ema(close, 50).');
    if (text.length > FORMULA_LENGTH) wrong(`A formula has up to ${FORMULA_LENGTH} characters.`);
    const { is, kind } = parse(text);
    // "close * 1.05" is a price too, five percent higher. Twice a price would squeeze the candles flat.
    const price = kind.level !== null && kind.level > 0.5 && kind.level < 1.5;
    one = { is, yes: kind.yes, on: price ? 'price' : 'lane' };
  } catch (error) {
    if (!(error instanceof Wrong)) throw error;
    one = { wrong: error.message };
  }
  // Every key somebody presses makes another text.
  if (read.size > 200) read.clear();
  read.set(text, one);
  return one;
}
/** The same for a line on a chart, which needs a number. */
export function ownLine(text: string): OwnLine {
  const one = ownFormula(text);
  return 'yes' in one && one.yes ? { wrong: 'This is a condition. A line needs a number: put “? 1 : 0” behind it.' } : one;
}

const NONE = Number.NaN;
/** Yes is 1 and no is 0. What isn't known yet is above, below and equal to nothing. */
const SUM: Record<Sign, (x: number, y: number) => number> = {
  '+': (x, y) => x + y,
  '-': (x, y) => x - y,
  '*': (x, y) => x * y,
  '/': (x, y) => (y === 0 ? NONE : x / y),
  '>': (x, y) => +(x > y),
  '>=': (x, y) => +(x >= y),
  '<': (x, y) => +(x < y),
  '<=': (x, y) => +(x <= y),
  '==': (x, y) => +(x === y),
  '!=': (x, y) => +(x === x && y === y && x !== y),
  and: (x, y) => +(x === 1 && y === 1),
  or: (x, y) => +(x === 1 || y === 1),
};
const LENGTHS: Record<Exclude<Over, 'change'>, (x: Line, n: number) => Line> = {
  sma,
  ema,
  rma: wilder,
  wma,
  rsi,
  stdev: deviation,
  highest,
  lowest,
};
const before = (x: Line, ago: number): Line => step(x.length, (i) => x[i - ago] ?? NONE);
/** The formula on every candle. */
export function workedOut(is: Formula, c: Columns): Line {
  const each = (f: (i: number) => number): Line => step(c.n, f);
  const at = (x: Line, i: number): number => x[i] ?? NONE;
  const fixed = (e: Formula | undefined): number => (e && 'num' in e ? Number(e.num) : e && 'neg' in e ? -fixed(e.neg) : NONE);
  const go = (e: Formula): Line => {
    if ('num' in e) return each(() => Number(e.num));
    if ('price' in e)
      switch (e.price) {
        case 'open':
          return c.o;
        case 'high':
          return c.h;
        case 'low':
          return c.l;
        case 'close':
          return c.c;
        case 'volume':
          return c.v;
        case 'hl2':
          return each((i) => (at(c.h, i) + at(c.l, i)) / 2);
        case 'hlc3':
          return each((i) => (at(c.h, i) + at(c.l, i) + at(c.c, i)) / 3);
        case 'ohlc4':
          return each((i) => (at(c.o, i) + at(c.h, i) + at(c.l, i) + at(c.c, i)) / 4);
      }
    if ('op' in e) {
      const [x, y, sum] = [go(e.a), go(e.b), SUM[e.op]];
      return each((i) => sum(at(x, i), at(y, i)));
    }
    if ('neg' in e) {
      const x = go(e.neg);
      return each((i) => -at(x, i));
    }
    if ('not' in e) {
      const x = go(e.not);
      return each((i) => +(x[i] !== 1));
    }
    if ('when' in e) {
      const [when, so, other] = [go(e.when), go(e.so), go(e.else)];
      return each((i) => at(when[i] === 1 ? so : other, i));
    }
    if ('of' in e) return before(go(e.of), e.ago);
    const [first, second] = e.args;
    if (e.fn === 'atr') return atr(c, fixed(first));
    if (e.fn === 'supertrend') return supertrend(c, fixed(first), fixed(second));
    const given = (one: Formula | undefined): Line => (one ? go(one) : each(() => NONE));
    const x = given(first);
    if (e.fn === 'abs') return each((i) => Math.abs(at(x, i)));
    if (e.fn === 'max' || e.fn === 'min' || e.fn === 'crossover' || e.fn === 'crossunder') {
      const y = given(second);
      if (e.fn === 'max') return each((i) => Math.max(at(x, i), at(y, i)));
      if (e.fn === 'min') return each((i) => Math.min(at(x, i), at(y, i)));
      const up = e.fn === 'crossover';
      return each((i) => {
        const [now, was] = [at(x, i) - at(y, i), at(x, i - 1) - at(y, i - 1)];
        return +(up ? now > 0 && was <= 0 : now < 0 && was >= 0);
      });
    }
    const n = fixed(second);
    if (e.fn === 'change') {
      const was = before(x, n);
      return each((i) => at(x, i) - at(was, i));
    }
    return LENGTHS[e.fn](x, n);
  };
  return go(is);
}

/** So many candles before the first one in sight a formula needs there: an average that weighs what is past carries its beginning three lengths far. */
export function needs(e: Formula): number {
  if ('num' in e || 'price' in e) return 0;
  if ('op' in e) return Math.max(needs(e.a), needs(e.b));
  if ('neg' in e) return needs(e.neg);
  if ('not' in e) return needs(e.not);
  if ('when' in e) return Math.max(needs(e.when), needs(e.so), needs(e.else));
  if ('of' in e) return e.ago + needs(e.of);
  const under = Math.max(0, ...e.args.map(needs));
  if (e.fn === 'abs' || e.fn === 'max' || e.fn === 'min') return under;
  if (e.fn === 'crossover' || e.fn === 'crossunder') return under + 1;
  const long = e.fn === 'atr' || e.fn === 'supertrend' ? e.args[0] : e.args[1];
  return under + 3 * (long && 'num' in long ? Number(long.num) : 0);
}

const under = (e: Formula): readonly Formula[] =>
  'op' in e
    ? [e.a, e.b]
    : 'neg' in e
      ? [e.neg]
      : 'not' in e
        ? [e.not]
        : 'when' in e
          ? [e.when, e.so, e.else]
          : 'of' in e
            ? [e.of]
            : 'fn' in e
              ? e.args
              : [];
const lengthOf = (e: Formula): number => {
  if (!('fn' in e) || e.fn === 'abs' || isOne(TWO, e.fn)) return 0;
  const long = e.fn === 'atr' || e.fn === 'supertrend' ? e.args[0] : e.args[1];
  return long && 'num' in long ? Number(long.num) : 0;
};
/** So many candles pass before every part of it is known. Until then a condition says no where nobody can tell. */
export const startsAt = (e: Formula): number =>
  Math.max(0, ...under(e).map(startsAt)) + lengthOf(e) + ('of' in e ? e.ago : 'fn' in e && e.fn.startsWith('cross') ? 1 : 0);
/** How many candles are looked at again for each one: these two go back over their whole length every time. */
export const looksBack = (e: Formula): number =>
  under(e).reduce((sum, one) => sum + looksBack(one), 'fn' in e && (e.fn === 'wma' || e.fn === 'stdev') ? lengthOf(e) : 0);

/** A line of somebody's own as a study, drawn like any other. Undefined: it can't be read. */
export function ownStudy(id: string): (Study & { readonly needs: number }) | undefined {
  const own = ownOf(id);
  if (!own?.name.trim() || own.name.length > OWN_NAME_LENGTH) return undefined;
  const { name, text } = own;
  const one = ownLine(text);
  if ('wrong' in one) return undefined;
  return {
    id,
    needs: needs(one.is),
    name,
    short: name,
    on: one.on,
    inputs: [],
    traces: [{ name, ink: 'sky' }],
    run: (c) => [workedOut(one.is, c)],
  };
}
