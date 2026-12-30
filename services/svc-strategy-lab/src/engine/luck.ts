/**
 * How likely is it that the best of many tries is more than luck? The deflated Sharpe ratio of Bailey and López de Prado (2014).
 * These are statistics about returns, not money, so they use ordinary numbers.
 */

const mean = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;

/** The share of the standard normal curve below `x`, through the usual rational fit of erfc; good to about 1e-7. */
export function normalBelow(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * z);
  const tail =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? 1 - tail / 2 : tail / 2;
}

/** The value below which a share `p` of the normal curve lies. Found by halving: speed does not matter here. */
export function normalAt(p: number): number {
  let [low, high] = [-10, 10];
  for (let i = 0; i < 80; i += 1) {
    const middle = (low + high) / 2;
    if (normalBelow(middle) < p) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

export interface Shape {
  /** Average return per candle over its spread. */
  readonly sharpe: number;
  readonly skew: number;
  readonly kurtosis: number;
  readonly count: number;
}

export function shapeOf(returns: readonly number[]): Shape | null {
  const count = returns.length;
  if (count < 30) return null;
  const m = mean(returns);
  const moment = (k: number): number => mean(returns.map((r) => (r - m) ** k));
  const spread = Math.sqrt(moment(2));
  if (!(spread > 0)) return null;
  return { sharpe: m / spread, skew: moment(3) / spread ** 3, kurtosis: moment(4) / spread ** 4, count };
}

const EULER = 0.5772156649015329;

/** The Sharpe ratio the best of `tries` worthless strategies is expected to show. `spread`: how much the tries differ. */
export function luckyBest(tries: number, spread: number): number {
  if (tries <= 1) return 0;
  return spread * ((1 - EULER) * normalAt(1 - 1 / tries) + EULER * normalAt(1 - 1 / (tries * Math.E)));
}

/**
 * How many series that have nothing to do with each other would tell as much as these, by the usual correction with their average
 * correlation. null: fewer than two that move at all.
 */
export function likeSeparate(series: readonly (readonly number[])[]): number | null {
  const moving = series.flatMap((xs) => {
    const m = mean(xs);
    const size = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0));
    return size > 0 ? [xs.map((x) => (x - m) / size)] : [];
  });
  const n = moving.length;
  if (n < 2) return null;
  const pairs = moving.flatMap((a, i) => moving.slice(i + 1).map((b) => a.reduce((s, x, k) => s + x * (b[k] ?? 0), 0)));
  return n / (1 + (n - 1) * Math.max(0, mean(pairs)));
}

/** The largest spread among the first 5, the first 6, and so on. */
function largestSpread(xs: readonly number[]): number {
  let [average, squares, largest] = [0, 0, 0];
  xs.forEach((x, i) => {
    const away = x - average;
    average += away / (i + 1);
    squares += away * (x - average);
    if (i >= 4) largest = Math.max(largest, squares / (i + 1));
  });
  return Math.sqrt(largest);
}

/**
 * The chance, from 0 to 1, that the strategy's Sharpe ratio is really above what luck gives the best of `tries`.
 * `others`: the ratios of the tries made here, oldest first. Their spread counts when it is larger than what pure chance would give, and
 * the largest spread there ever was counts: otherwise copies of one try would shrink it, and more tries would lower the bar.
 */
export function notLuck(shape: Shape, tries: number, others: readonly number[]): number {
  const chance = 1 / Math.sqrt(shape.count - 1);
  const seen = largestSpread(others);
  const bar = luckyBest(tries, Math.max(chance, seen));
  const { sharpe, skew, kurtosis, count } = shape;
  const error = Math.sqrt(Math.max(1e-12, 1 - skew * sharpe + ((kurtosis - 1) / 4) * sharpe ** 2));
  return normalBelow(((sharpe - bar) * Math.sqrt(count - 1)) / error);
}
