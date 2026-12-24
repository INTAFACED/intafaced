export const DECIMALS = 18;
export const SCALE = 10n ** BigInt(DECIMALS);
export const MAX_AMOUNT: Amount = 10n ** 38n - 1n;

export type AmountString = string;

export type Amount = bigint;

/** What the last digit of an amount counts, by how many decimal places it is written with. */
const ONE_AT: readonly bigint[] = Array.from({ length: DECIMALS + 1 }, (_, places) => 10n ** BigInt(DECIMALS - places));

/** Every price and every size passes here thousands of times a second, so it is read without a pattern. */
function isDigits(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 48 || code > 57) return false;
  }
  return text !== '';
}

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

function fitsColumn(value: Amount): void {
  if (value > MAX_AMOUNT || value < -MAX_AMOUNT) {
    throw new MoneyError(`Amount does not fit numeric(38,18)`);
  }
}

export function parseAmount(input: AmountString | Amount): Amount {
  const value = typeof input === 'bigint' ? input : parseScaled(input);
  fitsColumn(value);
  return value;
}

export function parseUnboundedAmount(input: AmountString): Amount {
  return parseScaled(input);
}

function parseScaled(input: AmountString): Amount {
  if (typeof input !== 'string') throw new MoneyError(`Amount must be a decimal string, got ${typeof input}`);

  const text = input.trim();
  const negative = text.startsWith('-');
  const start = negative ? 1 : 0;
  const dot = text.indexOf('.', start);
  const whole = dot < 0 ? text.slice(start) : text.slice(start, dot);
  const frac = dot < 0 ? '' : text.slice(dot + 1);
  if (!isDigits(whole) || (dot >= 0 && !isDigits(frac))) {
    throw new MoneyError(`Malformed amount "${input}" — expected an optionally signed decimal string`);
  }
  const one = ONE_AT[frac.length];
  if (one === undefined) {
    throw new MoneyError(`Amount "${input}" has ${frac.length} decimal places; the ledger carries ${DECIMALS}`);
  }

  const value = BigInt(whole + frac) * one;
  return negative ? -value : value;
}

export function formatAmount(value: Amount): AmountString {
  if (value === 0n) return '0';
  const sign = value < 0n ? '-' : '';
  const digits = (value < 0n ? -value : value).toString();
  // The last 18 digits stand after the point. An amount below one has fewer, and zeros stand in front of them.
  const point = Math.max(0, digits.length - DECIMALS);
  let end = digits.length;
  while (end > point && digits.charCodeAt(end - 1) === 48) end -= 1;
  const whole = sign + (point > 0 ? digits.slice(0, point) : '0');
  return end === point ? whole : `${whole}.${'0'.repeat(Math.max(0, DECIMALS - digits.length))}${digits.slice(point, end)}`;
}

export const ZERO: Amount = 0n;

export function add(a: Amount, b: Amount): Amount {
  return a + b;
}

export function sub(a: Amount, b: Amount): Amount {
  return a - b;
}

export function neg(a: Amount): Amount {
  return -a;
}

export function abs(a: Amount): Amount {
  return a < 0n ? -a : a;
}

export function isZero(a: Amount): boolean {
  return a === 0n;
}

export function isNegative(a: Amount): boolean {
  return a < 0n;
}

export function compare(a: Amount, b: Amount): -1 | 0 | 1 {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function min(a: Amount, b: Amount): Amount {
  return a < b ? a : b;
}

export function max(a: Amount, b: Amount): Amount {
  return a > b ? a : b;
}

export type Rounding = 'floor' | 'ceil' | 'half-up';

function divideScaled(numerator: bigint, denominator: bigint, rounding: Rounding): bigint {
  if (denominator === 0n) throw new MoneyError('Division by zero');

  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;

  let q = n / d;
  const r = n % d;

  if (r !== 0n) {
    switch (rounding) {
      case 'ceil':
        if (!negative) q += 1n;
        break;
      case 'floor':
        if (negative) q += 1n;
        break;
      case 'half-up':
        if (r * 2n >= d) q += 1n;
        break;
    }
  }

  return negative ? -q : q;
}

export function mul(a: Amount, b: Amount, rounding: Rounding = 'half-up'): Amount {
  return divideScaled(a * b, SCALE, rounding);
}

export function div(a: Amount, b: Amount, rounding: Rounding = 'half-up'): Amount {
  if (b === 0n) throw new MoneyError('Division by zero');
  return divideScaled(a * SCALE, b, rounding);
}

export function mulBps(amount: Amount, bps: number, rounding: Rounding = 'ceil'): Amount {
  if (!Number.isInteger(bps) || bps < 0) throw new MoneyError(`bps must be a non-negative integer, got ${bps}`);
  return divideScaled(amount * BigInt(bps), 10_000n, rounding);
}

export function sum(amounts: readonly Amount[]): Amount {
  let total = 0n;
  for (const a of amounts) total += a;
  return total;
}

export function proRata(total: Amount, weights: readonly Amount[]): Amount[] {
  for (const weight of weights) {
    if (weight < 0n) throw new MoneyError('proRata refuses a negative weight');
  }
  const totalWeight = sum(weights);
  if (totalWeight <= 0n) throw new MoneyError('proRata requires a positive total weight');

  const shares: Amount[] = [];
  const remainders: Array<{ index: number; remainder: bigint }> = [];

  for (let i = 0; i < weights.length; i++) {
    const w = weights[i] ?? 0n;
    const numerator = total * w;
    const share = numerator / totalWeight;
    shares.push(share);
    remainders.push({ index: i, remainder: numerator % totalWeight });
  }

  let dust = total - sum(shares);
  const magnitude = (r: bigint) => (r < 0n ? -r : r);
  remainders.sort((a, b) => {
    const [ma, mb] = [magnitude(a.remainder), magnitude(b.remainder)];
    return ma === mb ? a.index - b.index : mb > ma ? 1 : -1;
  });

  for (const { index } of remainders) {
    if (dust === 0n) break;
    const step = dust > 0n ? 1n : -1n;
    shares[index] = (shares[index] ?? 0n) + step;
    dust -= step;
  }

  return shares;
}

export const amount = parseAmount;
