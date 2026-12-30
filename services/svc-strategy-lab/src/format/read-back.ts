import { SCALE, formatAmount, mul, parseAmount } from '@intafaced/money-math';
import type { Expr, Interval, PriceSeries, Rules, Strategy } from '@intafaced/strategy-lab-contract';
import { HUNDRED } from '../fx.js';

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

/** "the closing price falls to more than 5% below where it was 24 candles earlier", which is a product in the format. */
function movedInWords(e: Expr): string | null {
  const [cross, a, b] = 'op' in e ? [null, e.a, e.b] : 'fn' in e ? [e.fn, e.args[0], e.args[1]] : [null, undefined, undefined];
  const up = cross === 'crossover' || ('op' in e && e.op === '>');
  if (!up && cross !== 'crossunder' && !('op' in e && e.op === '<')) return null;
  if (a === undefined || b === undefined || !('price' in a) || !('op' in b) || b.op !== '*' || !('of' in b.a) || !('num' in b.b))
    return null;
  const { of, ago } = b.a;
  const share = parseAmount(b.b.num) - SCALE;
  if (!('price' in of) || of.price !== a.price || ago === 0 || share === 0n || share > 0n !== up) return null;
  const percent = formatAmount(mul(up ? share : -share, HUNDRED));
  const verb = cross === null ? 'is' : up ? 'rises to' : 'falls to';
  return `${PRICE_WORDS[a.price]} ${verb} more than ${percent}% ${up ? 'above' : 'below'} where it was ${ago} candle${ago === 1 ? '' : 's'} earlier`;
}

/** An expression in words. Everything that could be read in two ways gets brackets. */
export function wordsOf(e: Expr): string {
  const inner = (x: Expr): string =>
    'op' in x || 'when' in x || ('fn' in x && ['max', 'min', 'crossover', 'crossunder'].includes(x.fn)) ? `(${wordsOf(x)})` : wordsOf(x);
  const moved = movedInWords(e);
  if (moved !== null) return moved;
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
  if ('of' in e) return e.ago === 0 ? wordsOf(e.of) : `${inner(e.of)} ${e.ago} candle${e.ago === 1 ? '' : 's'} earlier`;
  if ('op' in e)
    return COMPARE[e.op] === undefined ? `${inner(e.a)} ${e.op} ${inner(e.b)}` : `${inner(e.a)} ${COMPARE[e.op]} ${inner(e.b)}`;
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
