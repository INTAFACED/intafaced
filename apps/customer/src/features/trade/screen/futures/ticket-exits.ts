import { formatAmount, parseAmount } from '../../../../shared/money';

const ONE = parseAmount('1');
const BPS = parseAmount('10000');
const HUNDRED = parseAmount('100');

export type ExitKind = 'take_profit' | 'stop_loss';

export interface ExitBasis {
  readonly side: 'buy' | 'sell';
  readonly entry: string | null;
  readonly size: string;
  readonly entryFeeBps: string | null;
  readonly exitFeeBps: string | null;
  readonly stepAt: (price: string) => string;
}

export interface ExitResult {
  readonly money: string | null;
  readonly afterFees: boolean;
  readonly movePercent: string;
}

function amountOrNull(value: string | null): bigint | null {
  if (value === null || value.trim() === '') return null;
  try {
    return parseAmount(value.trim());
  } catch {
    return null;
  }
}

const positive = (value: string | null): bigint | null => {
  const amount = amountOrNull(value);
  return amount !== null && amount > 0n ? amount : null;
};
const upDiv = (a: bigint, b: bigint) => (a >= 0n ? (a + b - 1n) / b : a / b);
const downDiv = (a: bigint, b: bigint) => (a >= 0n ? a / b : (a - b + 1n) / b);

function feesOf(basis: ExitBasis): { in: bigint; out: bigint } | null {
  const paidIn = amountOrNull(basis.entryFeeBps);
  const paidOut = amountOrNull(basis.exitFeeBps);
  return paidIn === null || paidOut === null ? null : { in: paidIn, out: paidOut };
}

export function exitResultAt(price: string, basis: ExitBasis): ExitResult | null {
  const at = positive(price);
  const from = positive(basis.entry);
  if (at === null || from === null) return null;
  const moved = basis.side === 'buy' ? at - from : from - at;
  const movePercent = formatAmount(downDiv(moved * HUNDRED, from));
  const size = positive(basis.size);
  if (size === null) return { money: null, afterFees: false, movePercent };
  const gross = downDiv(moved * size, ONE);
  const fees = feesOf(basis);
  const paid = fees === null ? 0n : upDiv(upDiv(from * size, ONE) * fees.in, BPS) + upDiv(upDiv(at * size, ONE) * fees.out, BPS);
  const net = gross - paid;
  return {
    money: formatAmount(net),
    afterFees: fees !== null,
    movePercent,
  };
}
