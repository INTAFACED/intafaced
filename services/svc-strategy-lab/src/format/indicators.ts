import type { Expr, FunctionName, PriceSeries } from '@intafaced/strategy-lab-contract';

/**
 * Lines everybody knows by name, made of what the strict format can work out. Both the reader of words and what is read back use these, so a
 * name always stands for one sum. Each is the usual one, as charts draw it.
 */

export const num = (n: string | number): Expr => ({ num: String(n) });
export const price = (of: PriceSeries): Expr => ({ price: of });
export const CLOSE = price('close');
export const over = (fn: FunctionName, of: Expr, n: string): Expr => ({ fn, args: [of, num(n)] });
export const ago = (of: Expr, candles: number): Expr => (candles === 0 ? of : { of, ago: candles });
export const plus = (a: Expr, b: Expr): Expr => ({ op: '+', a, b });
export const minus = (a: Expr, b: Expr): Expr => ({ op: '-', a, b });
export const times = (a: Expr, by: string | number): Expr => ({ op: '*', a, b: num(by) });
export const by = (a: Expr, b: Expr): Expr => ({ op: '/', a, b });
export const and = (a: Expr, b: Expr): Expr => ({ op: 'and', a, b });
export const or = (a: Expr, b: Expr): Expr => ({ op: 'or', a, b });
export const above = (a: Expr, b: Expr): Expr => ({ op: '>', a, b });
export const below = (a: Expr, b: Expr): Expr => ({ op: '<', a, b });
export const pick = (when: Expr, so: Expr, other: Expr): Expr => ({ when, so, else: other });

export const macdLine = (fast: string, slow: string): Expr => minus(over('ema', CLOSE, fast), over('ema', CLOSE, slow));
export const macdSignal = (fast: string, slow: string, n: string): Expr => over('ema', macdLine(fast, slow), n);
export const macdBars = (fast: string, slow: string, n: string): Expr => minus(macdLine(fast, slow), macdSignal(fast, slow, n));

export const band = (way: '+' | '-', n: string, wide: string): Expr => ({
  op: way,
  a: over('sma', CLOSE, n),
  b: times(over('stdev', CLOSE, n), wide),
});
export const keltner = (way: '+' | '-', n: string, wide: string): Expr => ({
  op: way,
  a: over('ema', CLOSE, n),
  b: times({ fn: 'atr', args: [num(n)] }, wide),
});

/** Where a value stands between its lowest and its highest, from 0 to 100. */
const placeIn = (of: Expr, low: Expr, high: Expr): Expr => times(by(minus(of, low), minus(high, low)), 100);
export const stochastic = (n: string, smooth: string): Expr => {
  const raw = placeIn(CLOSE, over('lowest', price('low'), n), over('highest', price('high'), n));
  return smooth === '1' ? raw : over('sma', raw, smooth);
};
export const stochRsi = (n: string, smooth: string): Expr => {
  const rsi = over('rsi', CLOSE, n);
  return over('sma', placeIn(rsi, over('lowest', rsi, n), over('highest', rsi, n)), smooth);
};
export const williams = (n: string): Expr =>
  minus(placeIn(CLOSE, over('lowest', price('low'), n), over('highest', price('high'), n)), num(100));
export const zScore = (n: string): Expr => by(minus(CLOSE, over('sma', CLOSE, n)), over('stdev', CLOSE, n));
/** By how many percent the close differs from the one `n` candles before. */
export const rateOfChange = (n: number): Expr => times(by(minus(CLOSE, ago(CLOSE, n)), ago(CLOSE, n)), 100);
export const hull = (n: number): Expr =>
  over(
    'wma',
    minus(times(over('wma', CLOSE, String(Math.max(1, Math.floor(n / 2)))), 2), over('wma', CLOSE, String(n))),
    String(Math.max(1, Math.round(Math.sqrt(n)))),
  );

/** The typical price against its average, measured by how far those of `n` candles are from it. */
export const cci = (n: number): Expr => {
  const typical = price('hlc3');
  const middle = over('sma', typical, String(n));
  const away = Array.from({ length: n }, (_, i): Expr => ({ fn: 'abs', args: [minus(ago(typical, i), middle)] }));
  let sums = away;
  while (sums.length > 1)
    sums = Array.from({ length: Math.ceil(sums.length / 2) }, (_, i) => {
      const [a, b] = [sums[2 * i], sums[2 * i + 1]];
      return a === undefined ? num(0) : b === undefined ? a : plus(a, b);
    });
  const mean = by(sums[0] ?? num(0), num(n));
  return by(minus(typical, middle), times(mean, '0.015'));
};

/** On the first candle nothing has changed yet, and that is not the same as a change of nothing. */
const onceKnown = (e: Expr, change: Expr): Expr => plus(e, times(change, 0));
/** How far the high rose, or the low fell, where that was the larger of the two. */
const directed = (isUp: boolean): Expr => {
  const up = over('change', price('high'), '1');
  const down: Expr = { neg: over('change', price('low'), '1') };
  const [mine, other] = isUp ? [up, down] : [down, up];
  return onceKnown(pick(and(above(mine, other), above(mine, num(0))), mine, num(0)), mine);
};
export const directional = (isUp: boolean, n: string): Expr =>
  times(by(over('rma', directed(isUp), n), { fn: 'atr', args: [num(n)] }), 100);
export const adx = (n: string): Expr => {
  const [a, b] = [directional(true, n), directional(false, n)];
  return over('rma', times(by({ fn: 'abs', args: [minus(a, b)] }, plus(a, b)), 100), n);
};
/** The middle between the highest high and the lowest low of `n` candles. */
export const midOf = (n: string): Expr => by(plus(over('highest', price('high'), n), over('lowest', price('low'), n)), num(2));
export const cloud = (isTop: boolean, [fast, slow, far]: readonly [string, string, string]): Expr => {
  const [a, b] = [by(plus(midOf(fast), midOf(slow)), num(2)), midOf(far)];
  return ago({ fn: isTop ? 'max' : 'min', args: [a, b] }, Number(slow));
};
export const moneyFlow = (n: string): Expr => {
  const typical = price('hlc3');
  const flow: Expr = { op: '*', a: typical, b: price('volume') };
  const moved = over('change', typical, '1');
  const side = (is: Expr): Expr => over('sma', onceKnown(pick(is, flow, num(0)), moved), n);
  const [came, went] = [side(above(moved, num(0))), side(below(moved, num(0)))];
  return times(by(came, plus(came, went)), 100);
};

/** The parts of a candle. */
const [OPEN, HIGH, LOW] = [price('open'), price('high'), price('low')];
export const BODY: Expr = { fn: 'abs', args: [minus(CLOSE, OPEN)] };
export const UPPER_WICK = minus(HIGH, { fn: 'max', args: [OPEN, CLOSE] });
export const LOWER_WICK = minus({ fn: 'min', args: [OPEN, CLOSE] }, LOW);
const text = (e: Expr): string => JSON.stringify(e);
const PARTS: ReadonlyMap<string, string> = new Map([
  [text(BODY), 'the body of the candle'],
  [text(UPPER_WICK), 'the upper wick'],
  [text(LOWER_WICK), 'the lower wick'],
  [text(minus(HIGH, LOW)), 'the range of the candle'],
]);
/** The name of a line made of others, where these very sums are behind it. */
export function nameOf(e: Expr): string | null {
  const shape = PARTS.get(JSON.stringify(e));
  if (shape !== undefined) return shape;
  if (!('op' in e || 'of' in e || 'fn' in e)) return null;
  const said = text(e);
  if (said.length < 60) return null;
  const all = [...said.matchAll(/"num":"([^"]+)"/g)].flatMap(([, n]) => n ?? []);
  const lengths = [...new Set(all)].filter((n) => /^\d+$/.test(n) && n !== '0');
  const is = (other: Expr): boolean => text(other) === said;
  for (const n of lengths) {
    if (is(adx(n))) return `the ADX over ${n} candles`;
    if (is(directional(true, n))) return `the rising side of the ADX (DI+) over ${n} candles`;
    if (is(directional(false, n))) return `the falling side of the ADX (DI-) over ${n} candles`;
    if (is(williams(n))) return `the Williams %R over ${n} candles`;
    if (is(zScore(n))) return `the distance of the close from its average of ${n} candles, in standard deviations`;
    if (said.length > 600 && Number(n) <= 50 && is(cci(Number(n)))) return `the CCI over ${n} candles`;
    if (is(moneyFlow(n))) return `the money flow index over ${n} candles`;
    for (const smooth of [...lengths, '1']) {
      if (is(stochastic(n, smooth))) return `the stochastic %K over ${n} candles${smooth === '1' ? '' : `, smoothed over ${smooth}`}`;
      if (is(stochRsi(n, smooth))) return `the stochastic of the RSI over ${n} candles, smoothed over ${smooth}`;
    }
  }
  const agos = [...said.matchAll(/"ago":(\d+)/g)].map(([, n]) => Number(n));
  for (const n of agos) if (is(rateOfChange(n))) return `the change of the close over ${n} candles in percent`;
  if (lengths.length <= 4)
    for (const n of agos)
      for (const fast of lengths)
        for (const far of lengths)
          for (const isTop of [true, false])
            if (is(cloud(isTop, [fast, String(n), far])))
              return `the ${isTop ? 'upper' : 'lower'} edge of the Ichimoku cloud (${fast}, ${n}, ${far})`;
  for (const n of lengths) if (is(midOf(n))) return `the middle between the highest high and the lowest low of ${n} candles`;
  const [fast = '', slow = '', signal = ''] = all;
  if (is(macdSignal(fast, slow, signal))) return `the MACD's signal line (${fast}, ${slow}, ${signal})`;
  if (is(macdBars(fast, slow, all[2] === undefined ? '' : (all[4] ?? '')))) return `the MACD histogram (${fast}, ${slow}, ${all[4] ?? ''})`;
  if ('fn' in e && e.fn === 'wma') for (const n of all.map(Number)) if (n > 1 && is(hull(n))) return `the Hull average of ${n} candles`;
  return null;
}
