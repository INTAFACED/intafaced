export const DECIMALS = 18;
export const SCALE = 10n ** BigInt(DECIMALS);
export const MAX_AMOUNT: Amount = 10n ** 38n - 1n;

export type AmountString = string;

export type Amount = bigint;

const AMOUNT_RE = /^(-)?(\d+)(?:\.(\d+))?$/;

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

  const trimmed = input.trim();
  const m = AMOUNT_RE.exec(trimmed);
  if (!m) throw new MoneyError(`Malformed amount "${input}" — expected an optionally signed decimal string`);

  const [, sign, whole, frac = ''] = m;
  if (frac.length > DECIMALS) {
    throw new MoneyError(`Amount "${input}" has ${frac.length} decimal places; the ledger carries ${DECIMALS}`);
  }

  const padded = frac.padEnd(DECIMALS, '0');
  const value = BigInt(whole ?? '0') * SCALE + BigInt(padded || '0');
  return sign === '-' ? -value : value;
}

export function formatAmount(value: Amount): AmountString {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / SCALE;
  const frac = abs % SCALE;

  if (frac === 0n) return `${negative ? '-' : ''}${whole}`;

  const fracStr = frac.toString().padStart(DECIMALS, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}.${fracStr}`;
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
