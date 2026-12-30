import { SCALE, formatAmount, mul, parseAmount } from '@intafaced/money-math';
import { INTERVAL_MS, type Expr, type Interval, type Rules, type Strategy } from '@intafaced/strategy-lab-contract';
import { INTERVAL_WORDS } from '../format/read-back.js';
import { HUNDRED } from '../fx.js';
import { MACD, bandOf } from './words.js';

const CLOSE: Expr = { price: 'close' };
const same = (a: Expr | undefined, b: Expr): boolean => JSON.stringify(a) === JSON.stringify(b);
const HOUR = 3_600_000;

/** Writes rules as a sentence the reader of words can read. Null: there is no such sentence, and then nothing is offered. */
class Writer {
  constructor(private readonly interval: Interval) {}

  /** So many candles, as somebody would say it: "a day", "4 hours", "20 bars". */
  private span(candles: string): { readonly n: string; readonly unit: string } {
    const ms = Number(candles) * INTERVAL_MS[this.interval];
    for (const [unit, is] of [
      ['day', 24 * HOUR],
      ['hour', HOUR],
    ] as const)
      if (ms % is === 0) return { n: String(ms / is), unit };
    return { n: candles, unit: 'bar' };
  }
  private inTime(candles: string): string {
    const { n, unit } = this.span(candles);
    return n === '1' ? `${unit === 'hour' ? 'an' : 'a'} ${unit}` : `${n} ${unit}s`;
  }

  private value(e: Expr): string | null {
    if ('num' in e) return e.num;
    if ('price' in e) return e.price === 'close' ? 'the price' : e.price === 'volume' ? 'the volume' : null;
    if (same(e, MACD)) return 'the MACD';
    if (same(e, { fn: 'ema', args: [MACD, { num: '9' }] })) return 'the signal line';
    for (const isUpper of [true, false]) if (same(e, bandOf(isUpper))) return `the ${isUpper ? 'upper' : 'lower'} Bollinger band`;
    if ('fn' in e && (e.fn === 'sma' || e.fn === 'ema' || e.fn === 'rsi')) {
      const [of, n] = e.args;
      if (n === undefined || !('num' in n)) return null;
      if (same(of, CLOSE)) return `the ${n.num} ${e.fn.toUpperCase()}`;
      return e.fn === 'sma' && same(of, { price: 'volume' }) ? `the average volume over ${n.num} bars` : null;
    }
    if ('of' in e && e.ago === 1 && same(e.of, { price: 'volume' })) return "the previous candle's volume";
    if ('of' in e && e.ago === 1 && 'fn' in e.of && (e.of.fn === 'highest' || e.of.fn === 'lowest')) {
      const [of, n] = e.of.args;
      if (of === undefined || n === undefined || !('price' in of) || !('num' in n)) return null;
      const word = e.of.fn === 'highest' ? 'high' : 'low';
      const long = this.span(n.num);
      const isDay = long.unit === 'day' && long.n === '1' && this.interval !== '1d';
      const { n: many, unit } = isDay ? { n: '24', unit: 'hour' } : long.unit === 'day' ? long : { n: n.num, unit: 'bar' };
      if (of.price === word) return `the ${many} ${unit} ${word}`;
      return of.price === 'close' ? `the ${e.of.fn} close of the last ${many} ${unit}s` : null;
    }
    if ('op' in e && e.op === '*' && 'num' in e.b && this.share(e) === null) {
      const of = this.value(e.a);
      return of === null ? null : `${e.b.num} times ${of}`;
    }
    return null;
  }
  /** "5% below" something, where the format has "0.95 times" it. */
  private share(e: Expr): { readonly percent: string; readonly up: boolean; readonly of: Expr } | null {
    if (!('op' in e) || e.op !== '*' || !('num' in e.b)) return null;
    const by = parseAmount(e.b.num) - SCALE;
    if (by === 0n || by >= SCALE / 2n || by <= -SCALE) return null;
    return { percent: formatAmount(mul(by < 0n ? -by : by, HUNDRED)), up: by > 0n, of: e.a };
  }

  private joined(e: Expr): string | null {
    if (!('op' in e)) return null;
    const isUnless = e.op === 'and' && 'not' in e.b;
    const second = isUnless && 'not' in e.b ? e.b.not : e.b;
    const [a, b] = [this.condition(e.a), this.condition(second)];
    if (a === null || b === null) return null;
    const inside = (x: Expr, text: string): string => ('op' in x && (x.op === 'and' || x.op === 'or') ? `(${text})` : text);
    return `${inside(e.a, a)} ${isUnless ? 'unless' : e.op} ${inside(second, b)}`;
  }
  private condition(e: Expr): string | null {
    if ('op' in e && (e.op === 'and' || e.op === 'or')) return this.joined(e);
    const isCross = 'fn' in e && (e.fn === 'crossover' || e.fn === 'crossunder');
    if (!isCross && !('op' in e && /^[<>]=?$/.test(e.op))) return null;
    const [a, b] = 'op' in e ? [e.a, e.b] : 'fn' in e ? [e.args[0], e.args[1]] : [undefined, undefined];
    if (a === undefined || b === undefined) return null;
    const op = 'op' in e ? e.op : 'fn' in e && e.fn === 'crossover' ? '>' : '<';
    const up = op.startsWith('>');
    // So long held: "after 3 days".
    if ('fn' in a && a.fn === 'lowest') {
      const [held, over] = a.args;
      return held !== undefined && 'when' in held && over !== undefined && 'num' in over ? `after ${this.inTime(over.num)}` : null;
    }
    if (same(a, CLOSE) && same(b, { price: 'open' })) return isCross ? null : `there is a ${up ? 'green' : 'red'} candle`;
    const left = this.value(a);
    if (left === null) return null;
    const near = this.share(b);
    if (near !== null && near.up === up) {
      if (same(a, CLOSE) && 'of' in near.of && same(near.of.of, CLOSE))
        return `the price ${isCross ? (up ? 'rises' : 'falls') : `is ${up ? 'up' : 'down'}`} ${near.percent}% in ${this.inTime(String(near.of.ago))}`;
      const of = this.value(near.of);
      return of === null ? null : `${left} ${isCross ? 'gets' : 'is'} ${near.percent}% ${up ? 'above' : 'below'} ${of}`;
    }
    const right = this.value(b);
    if (right === null) return null;
    const side = up ? 'above' : 'below';
    return `${left} ${isCross ? `crosses ${side}` : op.length === 2 ? `is at or ${side}` : `is ${side}`} ${right}`;
  }

  rules(rules: Rules, coin: string): string | null {
    const parts: string[] = [];
    for (const [key, does] of [
      ['enterLong', `Buy ${coin}`],
      ['exitLong', rules.enterShort === undefined ? 'Sell' : 'Close the long'],
      ['enterShort', `Short ${coin}`],
      ['exitShort', rules.enterLong === undefined ? 'Cover' : 'Close the short'],
    ] as const) {
      const rule = rules[key];
      if (rule === undefined) continue;
      const when = this.condition(rule);
      if (when === null) return null;
      parts.push(`${does} ${when.startsWith('after ') ? '' : 'when '}${when}.`);
    }
    return parts.join(' ');
  }
}

/** The whole idea as a sentence. What the person never named is left out, so that it still counts as not named. */
export function inPlainWords(s: Strategy, notNamed: readonly string[]): string | null {
  if (s.signal.kind !== 'rules') return null;
  const rules = new Writer(s.interval).rules(s.signal, /^[A-Z0-9]+$/.test(s.coin) ? s.coin : `$${s.coin}`);
  if (rules === null) return null;
  return [
    rules,
    // "The 200 day average" chose the days itself, and written as "200 SMA" it no longer would.
    ...(notNamed.includes('interval') && s.interval !== '1d' ? [] : [`On the ${INTERVAL_WORDS[s.interval]} chart.`]),
    ...(notNamed.includes('size') ? [] : ['usd' in s.size ? `$${s.size.usd} per trade.` : `Use ${s.size.percentOfMoney}% of my money.`]),
    `Stop at ${s.stopPercent}%.`,
    ...(s.takeProfitPercent === undefined ? [] : [`Take profit at ${s.takeProfitPercent}%.`]),
  ].join(' ');
}
