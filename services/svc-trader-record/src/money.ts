import { abs, formatAmount, mul, parseAmount, sum, ZERO, type Amount } from '@intafaced/money-math';

export { abs, formatAmount, mul, parseAmount, sum, ZERO, type Amount };
export const ONE: Amount = parseAmount('1');
export const CENT: Amount = parseAmount('0.01');

/** Amounts by coin. */
export class Balances {
  readonly by = new Map<string, Amount>();
  get(token: string): Amount {
    return this.by.get(token) ?? ZERO;
  }
  add(token: string, amount: Amount): void {
    this.by.set(token, this.get(token) + amount);
  }
  addAll(moves: readonly Move[]): void {
    for (const move of moves) this.add(move.token, move.amount);
  }
}
export interface Move {
  readonly token: string;
  readonly amount: Amount;
}

/**
 * The venue keeps some amounts as binary fractions and writes them with all their noise: 1356251.8899999999 for 1356251.89. More than
 * fifteen digits with more than eight behind the point is such a number, and is read as what was meant.
 */
export function parseVenue(text: string): Amount {
  const [, sign = '', whole = '', part = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text) ?? [];
  const digits = (whole + part).replace(/^0+/, '').length;
  if (part.length <= 8 || digits <= 15) return parseAmount(text);
  const keep = Math.max(0, part.length - (digits - 15));
  const unit = 10n ** BigInt(18 - Math.min(keep, 18));
  const value = parseAmount(`${whole}.${part.slice(0, 18)}`);
  const rounded = ((value + unit / 2n) / unit) * unit;
  return sign === '-' ? -rounded : rounded;
}

/** Whole cents, cut off. That is how the venue counts a trade towards its daily volume. */
export const floorCent = (value: Amount): Amount => (value / CENT) * CENT;
