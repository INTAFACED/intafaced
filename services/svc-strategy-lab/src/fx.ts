import { SCALE, formatAmount, parseAmount, type Amount } from '@intafaced/money-math';

/** What has to be there. Where it is not, the lab has a mistake, and stops instead of going on with nothing. */
export function need<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('lab: a value that has to be there is missing');
  return value;
}

/** One closed candle. Prices are exact; `t` is when it opened. */
export interface Candle {
  readonly t: number;
  readonly o: Amount;
  readonly h: Amount;
  readonly l: Amount;
  readonly c: Amount;
  readonly v: Amount;
}

/** As stored and as sent: open time and the venue's own text. */
export type CandleRow = readonly [t: number, o: string, h: string, l: string, c: string, v: string];

export const candleOf = ([t, o, h, l, c, v]: CandleRow): Candle => ({
  t,
  o: parseAmount(o),
  h: parseAmount(h),
  l: parseAmount(l),
  c: parseAmount(c),
  v: parseAmount(v),
});
export const rowOf = (b: Candle): CandleRow => [
  b.t,
  formatAmount(b.o),
  formatAmount(b.h),
  formatAmount(b.l),
  formatAmount(b.c),
  formatAmount(b.v),
];

/** No price, volume or square of one comes near it. Without a bound a few lines that multiply themselves would keep this process busy for minutes. */
const LARGEST = 10n ** 30n * SCALE;
export class TooBig extends Error {
  constructor() {
    super('it gives a number above 10^30, and the lab does not calculate with numbers that large');
    this.name = 'TooBig';
  }
}
/** Every result a strategy can calculate with again goes through here. It is refused and not made unknown, which would look like an answer. */
export function bounded(x: bigint): bigint {
  if (x > LARGEST || x < -LARGEST) throw new TooBig();
  return x;
}

/** Fixed-point steps for indicators. They are not money, so rounding is towards zero; money goes through `@intafaced/money-math`. */
export const times = (a: bigint, b: bigint): bigint => (a * b) / SCALE;
export const over = (a: bigint, b: bigint): bigint | null => (b === 0n ? null : (a * SCALE) / b);
export const whole = (n: number): bigint => BigInt(n) * SCALE;

/** The largest whole number whose square is not above `n`. */
export function rootOf(n: bigint): bigint {
  if (n < 2n) return n < 0n ? 0n : n;
  let x = 1n << BigInt((n.toString(2).length + 1) >> 1);
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

/** Square root of a share between two whole numbers, as an amount. */
export const rootOfShare = (part: number, all: number): Amount => rootOf((BigInt(part) * SCALE * SCALE) / BigInt(all));

export function roundDown(size: Amount, decimals: number): Amount {
  const step = 10n ** BigInt(18 - decimals);
  return (size / step) * step;
}

/** Lets everybody else have a turn when work has gone on for this long. For loops that would otherwise hold up every request and every run. */
const TURN_MS = 10;
export function turns(): () => Promise<void> | undefined {
  let since = performance.now();
  return () => {
    if (performance.now() - since < TURN_MS) return undefined;
    return new Promise((resolve) =>
      setImmediate(() => {
        since = performance.now();
        resolve();
      }),
    );
  };
}

export const BPS = parseAmount('10000');
export const HUNDRED = parseAmount('100');
export const iso = (ms: number): string => new Date(ms).toISOString();

/** For statistics only, never for money. */
export const approx = (value: Amount): number => Number(formatAmount(value));

/** An amount with at most `places` digits, for sentences. */
export function short(value: Amount, places = 2): string {
  const step = 10n ** BigInt(18 - places);
  const half = value < 0n ? -step / 2n : step / 2n;
  const text = formatAmount(((value + half) / step) * step);
  if (places !== 2 || !text.includes('.')) return text;
  return /\.\d$/.test(text) ? `${text}0` : text;
}
