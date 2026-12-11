import { createHash } from 'node:crypto';
import { div, formatAmount, parseAmount, sub } from '@intafaced/ledger-client/money';
import { seeded } from '../backtest/montecarlo.js';

/**
 * Whether a result is distinguishable from chance (J-algo-dev-02 #8). Every figure here is a ratio of the run's own
 * equity points, never an amount of money, so plain floating point is exact enough; each is written out to four places.
 */

const EULER_GAMMA = 0.5772156649015329;

/** A ratio as text with four places; a value that rounds to zero reads 0.0000, never -0.0000. */
export function ratioText(ratio: number): string {
  const text = ratio.toFixed(4);
  return text === '-0.0000' ? '0.0000' : text;
}

/** A p-value as text, rounded up to four places so rounding never makes a result look less like chance than it is. */
export function pText(p: number): string {
  return Math.min(1, Math.ceil(p * 10_000 - 1e-9) / 10_000).toFixed(4);
}

/** The change of each equity point over the one before it, the first over the starting cash. Points at or under zero end it. */
export function barReturns(startCash: string, equity: readonly { readonly equity: string }[]): number[] {
  const ratios: number[] = [];
  let before = parseAmount(startCash);
  for (const point of equity) {
    if (before <= 0n) break;
    const now = parseAmount(point.equity);
    ratios.push(Number(formatAmount(div(sub(now, before), before, 'half-up'))));
    before = now;
  }
  return ratios;
}

export interface SharpeStats {
  /** Mean bar return over its standard deviation, per bar, against zero. */
  readonly sharpe: number;
  readonly skew: number;
  /** Plain (not excess) kurtosis: 3 for a normal distribution. */
  readonly kurtosis: number;
  readonly bars: number;
}

/** The per-bar Sharpe ratio and the shape of the returns, or null with fewer than two returns or no movement at all. */
export function sharpeStats(ratios: readonly number[]): SharpeStats | null {
  const n = ratios.length;
  if (n < 2) return null;
  const mean = ratios.reduce((a, b) => a + b, 0) / n;
  const moment = (k: number) => ratios.reduce((a, r) => a + (r - mean) ** k, 0) / n;
  const variance = moment(2);
  if (!(variance > 0)) return null;
  const sd = Math.sqrt(variance);
  return { sharpe: mean / sd, skew: moment(3) / sd ** 3, kurtosis: moment(4) / variance ** 2, bars: n };
}

/** The standard normal distribution function (Zelen and Severo 26.2.17, error under 7.5e-8). */
export function normalCdf(z: number): number {
  if (z === Infinity) return 1;
  if (z === -Infinity) return 0;
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const poly = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const tail = (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) * poly;
  return z >= 0 ? 1 - tail : tail;
}

/** The inverse of the standard normal distribution function (Acklam's rational approximation, error under 1.2e-9). */
export function normalInverse(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
    );
  }
  if (p > 1 - low) return -normalInverse(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return (
    ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) /
    (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1)
  );
}

/**
 * The Sharpe ratio the best of `trials` strategies with no skill at all would be expected to show over `bars` returns
 * (Bailey and López de Prado, "The Deflated Sharpe Ratio", 2014): the expected maximum of that many draws, each with the
 * spread a Sharpe ratio estimated from that many returns has when the true one is zero. One trial expects zero.
 */
export function expectedMaxSharpe(trials: number, bars: number): number {
  if (trials < 2 || bars < 2) return 0;
  const spread = Math.sqrt(1 / (bars - 1));
  return spread * ((1 - EULER_GAMMA) * normalInverse(1 - 1 / trials) + EULER_GAMMA * normalInverse(1 - 1 / (trials * Math.E)));
}

export interface Deflated {
  readonly rawSharpe: number;
  readonly expectedMaxSharpe: number;
  /** The raw Sharpe less what the best of the trials would show by luck alone. */
  readonly deflatedSharpe: number;
  /** The chance a strategy with no skill, the best of the trials, shows a Sharpe this high or higher. */
  readonly pValue: number;
}

/** The deflated Sharpe ratio test of one result against the number of trials that produced it. */
export function deflatedSharpe(stats: SharpeStats, trials: number): Deflated {
  const benchmark = expectedMaxSharpe(trials, stats.bars);
  const sr = stats.sharpe;
  const spread = 1 - stats.skew * sr + ((stats.kurtosis - 1) / 4) * sr * sr;
  const z = spread > 0 ? ((sr - benchmark) * Math.sqrt(stats.bars - 1)) / Math.sqrt(spread) : sr > benchmark ? Infinity : -Infinity;
  return { rawSharpe: sr, expectedMaxSharpe: benchmark, deflatedSharpe: sr - benchmark, pValue: 1 - normalCdf(z) };
}

/**
 * How often chance did at least as well: one more than the controls that matched or beat the figure, over one more
 * than the controls. A figure that is not defined counts as beaten by every control.
 */
export function controlPValue(figure: string | null, controls: readonly (string | null)[]): number {
  if (figure === null) return 1;
  const at = parseAmount(figure);
  const asGood = controls.filter((c) => c === null || parseAmount(c) >= at).length;
  return (1 + asGood) / (1 + controls.length);
}

/** Holm's step-down correction of p-values tested together, returned in the order given; none is over 1. */
export function holm(pValues: readonly number[]): number[] {
  const m = pValues.length;
  const order = pValues.map((p, i) => ({ p, i })).sort((x, y) => x.p - y.p || x.i - y.i);
  const adjusted = Array.from({ length: m }, () => 0);
  let running = 0;
  order.forEach(({ p, i }, rank) => {
    running = Math.max(running, Math.min(1, (m - rank) * p));
    adjusted[i] = running;
  });
  return adjusted;
}

/** The middle of the defined figures, or null when none is defined. */
export function median(figures: readonly (string | null)[]): string | null {
  const sorted = figures
    .filter((f): f is string => f !== null)
    .map(parseAmount)
    .sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return formatAmount(sorted.length % 2 ? sorted[mid]! : div(sorted[mid - 1]! + sorted[mid]!, parseAmount('2'), 'half-up'));
}

/** The seed a run's controls draw from, derived from what decides the run, so the same run always draws the same controls. */
export function controlSeed(decided: string): number {
  return createHash('sha256').update(`controls:${decided}`).digest().readUInt32BE(0);
}

/**
 * One random-signal control (J-algo-dev-02 #8): at each close, an entry from flat or an exit from a held position with
 * the chance `rate`, the share of the strategy's own closes on which it acted. One draw at every close, so the same seed
 * always draws the same signals.
 */
export function randomSignal(rate: number, draw: () => number): (i: number, holding: boolean) => 1 | -1 | 0 {
  return (_i, holding) => (draw() < rate ? (holding ? -1 : 1) : 0);
}

export { seeded };
