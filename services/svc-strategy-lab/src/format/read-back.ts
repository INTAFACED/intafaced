import { localInWords } from './local-time.js';
import { bellInWords } from './market-hours.js';
import { SCALE, formatAmount, mul, parseAmount } from '@intafaced/money-math';
import type { Expr, Interval, PriceSeries, Rules, Strategy } from '@intafaced/strategy-lab-contract';
import { HUNDRED } from '../fx.js';
import { nameOf } from './indicators.js';

const PRICE_WORDS: Record<PriceSeries, string> = {
  open: 'the opening price',
  high: 'the high',
  low: 'the low',
  close: 'the closing price',
  volume: 'the volume',
  hl2: 'the middle of high and low',
  hlc3: 'the average of high, low and close',
  ohlc4: 'the average of open, high, low and close',
};
export const INTERVAL_WORDS: Record<Interval, string> = {
  '1m': '1 minute',
  '5m': '5 minute',
  '15m': '15 minute',
  '1h': '1 hour',
  '4h': '4 hour',
  '1d': '1 day',
};
const COMPARE: Record<string, string> = {
  '>': 'is above',
  '>=': 'is at or above',
  '<': 'is below',
  '<=': 'is at or below',
  '==': 'equals',
  '!=': 'is not equal to',
};

/** Said as "5% below" and not as "0.95 times". */
const isNear = (share: bigint): boolean => share < SCALE / 2n && share > -SCALE / 2n;

/** "the closing price falls to more than 5% below where it was 24 candles earlier", which is a product in the format. */
function movedInWords(e: Expr): string | null {
  const [cross, a, b] = 'op' in e ? [null, e.a, e.b] : 'fn' in e ? [e.fn, e.args[0], e.args[1]] : [null, undefined, undefined];
  const up = cross === 'crossover' || ('op' in e && e.op === '>');
  if (!up && cross !== 'crossunder' && !('op' in e && e.op === '<')) return null;
  if (a === undefined || b === undefined || !('op' in b) || b.op !== '*' || 'num' in b.a || !('num' in b.b)) return null;
  const share = parseAmount(b.b.num) - SCALE;
  if (share === 0n || share > 0n !== up || !isNear(share)) return null;
  const percent = formatAmount(mul(up ? share : -share, HUNDRED));
  const verb = cross === null ? 'is' : up ? 'rises to' : 'falls to';
  const isItself = 'of' in b.a && b.a.ago > 0 && 'price' in b.a.of && 'price' in a && b.a.of.price === a.price;
  const from = isItself && 'of' in b.a ? `where it was ${b.a.ago} candle${b.a.ago === 1 ? '' : 's'} earlier` : wordsOf(b.a);
  return `${wordsOf(a)} ${verb} more than ${percent}% ${up ? 'above' : 'below'} ${from}`;
}

const HELD_WORDS = {
  entry: 'the price at the entry',
  highest: 'the highest price since the entry',
  lowest: 'the lowest price since the entry',
};
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const timeOf = (minute: string): string =>
  `${String(Math.floor(Number(minute) / 60)).padStart(2, '0')}:${String(Number(minute) % 60).padStart(2, '0')} UTC`;
/** "It is Monday, 00:00 UTC", said of the moment a candle closes. */
function clockInWords(e: Expr): string | null {
  if (!('op' in e) || !('clock' in e.a) || !('num' in e.b)) return null;
  const { num } = e.b;
  if (e.a.clock === 'minute') {
    const time = timeOf(num);
    return e.op === '==' ? `it is ${time}` : e.op === '>=' ? `it is ${time} or later` : e.op === '<' ? `it is before ${time}` : null;
  }
  if (e.a.clock === 'weekday') {
    if (e.op === '!=') return `it is not ${WEEKDAYS[Number(num) - 1] ?? num}`;
    if (e.op === '<=' && num === '5') return 'it is Monday to Friday';
    if (e.op === '>=' && num === '6') return 'it is Saturday or Sunday';
  }
  if (e.op !== '==') return null;
  if (e.a.clock === 'weekday') return `it is ${WEEKDAYS[Number(num) - 1] ?? num}`;
  return e.a.clock === 'date' ? `it is day ${num} of the month` : null;
}

/** Lines everybody knows by name, instead of the sums they are made of. */
function namedInWords(e: Expr): string | null {
  const known = nameOf(e) ?? clockInWords(e) ?? bellInWords(e) ?? localInWords(e);
  if (known !== null) return known;
  if (!('op' in e)) return null;
  if (e.op === 'and') {
    // "Three green candles in a row": the same of each candle before.
    const parts = (x: Expr): Expr[] => ('op' in x && x.op === 'and' ? [...parts(x.a), ...parts(x.b)] : [x]);
    const [now, ...before] = parts(e);
    const isRow = now !== undefined && before.every((x, i) => 'of' in x && x.ago === i + 1 && JSON.stringify(x.of) === JSON.stringify(now));
    return isRow && now !== undefined ? `${wordsOf(now)}, ${before.length + 1} candles in a row` : null;
  }
  if ('price' in e.a && 'price' in e.b && e.a.price === 'close' && e.b.price === 'open' && (e.op === '>' || e.op === '<'))
    return `the candle closes ${e.op === '>' ? 'higher' : 'lower'} than it opened`;
  const lengths = JSON.stringify(e).match(/"num":"[^"]+"/g) ?? [];
  const numbers = lengths.map((n) => n.slice(7, -1));
  const [first = '', second = '', third = ''] = numbers;
  const close: Expr = { price: 'close' };
  const line = (fn: 'ema' | 'sma' | 'stdev', n: string): Expr => ({ fn, args: [close, { num: n }] });
  const is = (other: Expr): boolean => JSON.stringify(e) === JSON.stringify(other);
  if (is({ op: '-', a: line('ema', first), b: line('ema', second) })) return `the MACD (averages of ${first} and ${second} candles)`;
  for (const [op, word] of [
    ['+', 'upper'],
    ['-', 'lower'],
  ] as const)
    if (first === second && is({ op, a: line('sma', first), b: { op: '*', a: line('stdev', second), b: { num: third } } }))
      return `the ${word} Bollinger band (${first} candles, ${third} deviations)`;
  if (e.op === '>=' && 'fn' in e.a && e.a.fn === 'lowest' && 'num' in e.b && e.b.num === '1') {
    const [held, over] = e.a.args;
    if (held !== undefined && over !== undefined && 'when' in held && 'position' in held.when && 'num' in over)
      return `it has held the ${held.when.position} position for ${over.num} candle${over.num === '1' ? '' : 's'}`;
  }
  // "3% below the average", "2 times the average volume".
  if (e.op !== '*' || !('num' in e.b) || 'num' in e.a) return null;
  const share = parseAmount(e.b.num) - SCALE;
  if (share === 0n || share <= -SCALE) return null;
  // A part of a difference is no price "below" it.
  const isSum = 'op' in e.a && (e.a.op === '-' || e.a.op === '+') && namedInWords(e.a) === null;
  return isNear(share) && !isSum
    ? `${formatAmount(mul(share < 0n ? -share : share, HUNDRED))}% ${share > 0n ? 'above' : 'below'} ${wordsOf(e.a)}`
    : `${e.b.num} times ${namedInWords(e.a) === null && 'op' in e.a ? `(${wordsOf(e.a)})` : wordsOf(e.a)}`;
}

/** An expression in words. Everything that could be read in two ways gets brackets. */
export function wordsOf(e: Expr): string {
  const inner = (x: Expr): string =>
    ('op' in x && namedInWords(x) === null) || 'when' in x || ('fn' in x && ['max', 'min', 'crossover', 'crossunder'].includes(x.fn))
      ? `(${wordsOf(x)})`
      : wordsOf(x);
  const named = movedInWords(e) ?? namedInWords(e);
  if (named !== null) return named;
  if ('num' in e) return e.num;
  if ('yes' in e) return e.yes ? 'always' : 'never';
  if ('position' in e) return e.position === 'flat' ? 'it holds no position' : `it holds a ${e.position} position`;
  if ('price' in e) return PRICE_WORDS[e.price];
  if ('input' in e) return e.input;
  if ('line' in e) return e.line;
  if ('not' in e && 'position' in e.not)
    return e.not.position === 'flat' ? 'it holds a position' : `it holds no ${e.not.position} position`;
  if ('not' in e) return `not ${inner(e.not)}`;
  if ('neg' in e) return `minus ${inner(e.neg)}`;
  if ('when' in e) return `if ${inner(e.when)} then ${inner(e.so)}, otherwise ${inner(e.else)}`;
  if ('of' in e && e.ago === 1 && 'fn' in e.of && /^(highest|lowest)$/.test(e.of.fn)) {
    const [of, over] = e.of.args;
    if (of !== undefined && over !== undefined && 'price' in of && 'num' in over)
      return `the ${e.of.fn} ${of.price === 'close' ? 'closing price' : of.price} of the ${over.num} candles before`;
  }
  if ('of' in e && e.ago === 1 && 'price' in e.of && /^(high|low|open|close)$/.test(e.of.price))
    return `${PRICE_WORDS[e.of.price]} of the candle before`;
  if ('of' in e) return e.ago === 0 ? wordsOf(e.of) : `${inner(e.of)} ${e.ago} candle${e.ago === 1 ? '' : 's'} earlier`;
  if ('op' in e)
    return COMPARE[e.op] === undefined ? `${inner(e.a)} ${e.op} ${inner(e.b)}` : `${inner(e.a)} ${COMPARE[e.op]} ${inner(e.b)}`;
  if ('held' in e) return HELD_WORDS[e.held];
  if ('atEntry' in e) return `${inner(e.atEntry)} as it was at the entry`;
  if ('clock' in e)
    return { minute: 'the minute of the day (UTC)', weekday: 'the weekday', date: 'the day of the month', month: 'the month' }[e.clock];
  if ('day' in e && e.day === 'vwap') return `the VWAP of ${e.ago === 0 ? 'the day so far' : 'the day before'} (UTC)`;
  if ('day' in e) return `the ${e.day} of ${e.ago === 0 ? 'the day so far' : 'the day before'} (UTC)`;
  const args = e.args.map(inner);
  const [a = '', n = ''] = args;
  switch (e.fn) {
    case 'sma':
      return `the simple average of ${a} over ${n} candles`;
    case 'ema':
      return `the exponential average of ${a} over ${n} candles`;
    case 'rma':
      return `the smoothed average (RMA) of ${a} over ${n} candles`;
    case 'wma':
      return `the weighted average of ${a} over ${n} candles`;
    case 'rsi':
      return `the RSI of ${a} over ${n} candles`;
    case 'stdev':
      return `the standard deviation of ${a} over ${n} candles`;
    case 'highest':
      return `the highest of ${a} over ${n} candles`;
    case 'lowest':
      return `the lowest of ${a} over ${n} candles`;
    case 'change':
      return `the change of ${a} over ${n} candles`;
    case 'atr':
      return `the average true range over ${a} candles`;
    case 'supertrend':
      return `the supertrend line (${a} candles, ${n} ranges)`;
    case 'max':
      return `the larger of ${a} and ${n}`;
    case 'min':
      return `the smaller of ${a} and ${n}`;
    case 'abs':
      return `the size of ${a} without its sign`;
    case 'crossover':
      return `${a} crosses above ${n}`;
    case 'crossunder':
      return `${a} crosses below ${n}`;
  }
}

function rulesInWords(rules: Rules): string[] {
  const out: string[] = [];
  for (const i of rules.inputs) out.push(`Setting ${i.name}: ${i.value}.`);
  for (const l of rules.lines) out.push(`${l.name} is ${wordsOf(l.is)}.`);
  if (rules.enterLong) out.push(`Buy (go long) when ${wordsOf(rules.enterLong)}.`);
  if (rules.exitLong) out.push(`Leave the long position when ${wordsOf(rules.exitLong)}.`);
  if (rules.enterShort) out.push(`Sell short when ${wordsOf(rules.enterShort)}.`);
  if (rules.exitShort) out.push(`Leave the short position when ${wordsOf(rules.exitShort)}.`);
  if (rules.enterLong && rules.enterShort) out.push('A signal the other way closes the position and opens the opposite one.');
  return out;
}

/** What the lab will do, written from the strict format alone. This is what the trader confirms. */
export function readBack(s: Strategy): string[] {
  const { signal } = s;
  const out = [`Market: ${s.coin}, on ${INTERVAL_WORDS[s.interval]} candles. It decides only when a candle closes.`];
  if (signal.kind === 'rules') out.push(...rulesInWords(signal));
  else {
    out.push(
      `Your own code (${signal.source.split('\n').length} lines of JavaScript) decides at every close: long, short, flat, or no change.`,
    );
    for (const i of signal.inputs) out.push(`Setting ${i.name}: ${i.value}.`);
  }
  out.push(
    'usd' in s.size
      ? `Each trade is $${s.size.usd}.`
      : `Each trade uses ${s.size.percentOfMoney === '100' ? 'all' : `${s.size.percentOfMoney}% of`} the money there is at that moment.`,
  );
  out.push(`Stop: ${s.stopPercent}% from the entry. It is always there.`);
  if (s.takeProfitPercent) out.push(`Target: it leaves at the first close that is ${s.takeProfitPercent}% or more in profit.`);
  if (signal.kind === 'rules' && !s.takeProfitPercent) {
    const only: string[] = [];
    if (signal.enterLong && !signal.exitLong && !signal.enterShort) only.push('long');
    if (signal.enterShort && !signal.exitShort && !signal.enterLong) only.push('short');
    if (only.length > 0) out.push(`Nothing but the stop ends a ${only[0]} position.`);
  }
  out.push('One position at a time. It never adds to one.');
  return out;
}
