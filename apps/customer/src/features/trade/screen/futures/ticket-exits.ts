import { formatAmount, parseAmount } from '../../../../shared/money';

const ONE = parseAmount('1');
const BPS = parseAmount('10000');
const HUNDRED = parseAmount('100');

export type ExitKind = 'take_profit' | 'stop_loss';
export const EXIT_UNITS = ['price', 'percent', 'money'] as const;
export type ExitUnit = (typeof EXIT_UNITS)[number];

export interface ExitEntry {
  /** 'r' comes only from a typed line: a target as a multiple of what the stop loses, fees included. */
  readonly unit: ExitUnit | 'r';
  readonly text: string;
}

export interface ExitBasis {
  readonly side: 'buy' | 'sell';
  readonly entry: string | null;
  readonly size: string;
  readonly entryFeeBps: string | null;
  readonly exitFeeBps: string | null;
  /** Only a target in 'r' needs it. */
  readonly stop?: string | null;
  readonly stepAt: (price: string) => string;
}

export type ExitPrice =
  | { readonly ok: true; readonly price: string }
  | { readonly ok: false; readonly reason: 'blank' | 'no_entry' | 'no_size' | 'no_stop' | 'under_fees' | 'past_zero' };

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

function onStep(price: bigint, basis: ExitBasis): bigint {
  const step = parseAmount(basis.stepAt(formatAmount(price)));
  return basis.side === 'buy' ? upDiv(price, step) * step : downDiv(price, step) * step;
}

export function exitPriceOf(kind: ExitKind, entry: ExitEntry, basis: ExitBasis): ExitPrice {
  if (entry.unit === 'price')
    return amountOrNull(entry.text) === null ? { ok: false, reason: 'blank' } : { ok: true, price: entry.text.trim() };
  const typed = positive(entry.text);
  if (typed === null) return { ok: false, reason: 'blank' };
  const from = positive(basis.entry);
  if (from === null) return { ok: false, reason: 'no_entry' };
  const buy = basis.side === 'buy';
  const above = (kind === 'take_profit') === buy;
  let price: bigint;
  if (entry.unit === 'percent') {
    const moved = from * (above ? HUNDRED + typed : HUNDRED - typed);
    price = buy ? upDiv(moved, HUNDRED) : downDiv(moved, HUNDRED);
  } else {
    const fees = feesOf(basis) ?? { in: 0n, out: 0n };
    let perUnit: bigint;
    if (entry.unit === 'r') {
      const stop = positive(basis.stop ?? null);
      const lost = stop === null ? null : (buy ? from - stop : stop - from) + upDiv(from * fees.in, BPS) + upDiv(stop * fees.out, BPS);
      if (lost === null || lost <= 0n) return { ok: false, reason: 'no_stop' };
      perUnit = upDiv(typed * lost, ONE);
    } else {
      const size = positive(basis.size);
      if (size === null) return { ok: false, reason: 'no_size' };
      perUnit = kind === 'take_profit' ? upDiv(typed * ONE, size) : (typed * ONE) / size;
    }
    const paidIn = upDiv(from * fees.in, BPS);
    const gain = kind === 'take_profit' ? perUnit : -perUnit;
    price = buy ? upDiv((from + paidIn + gain) * BPS, BPS - fees.out) : downDiv((from - paidIn - gain) * BPS, BPS + fees.out);
    if (kind === 'stop_loss' && (buy ? price >= from : price <= from)) return { ok: false, reason: 'under_fees' };
  }
  if (price <= 0n) return { ok: false, reason: 'past_zero' };
  const rests = onStep(price, basis);
  return rests > 0n ? { ok: true, price: formatAmount(rests) } : { ok: false, reason: 'past_zero' };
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

export function exitShownIn(unit: ExitUnit, kind: ExitKind, entry: ExitEntry, basis: ExitBasis): string {
  if (entry.unit === unit || entry.text.trim() === '') return entry.text;
  const resolved = exitPriceOf(kind, entry, basis);
  if (!resolved.ok) return '';
  if (unit === 'price') return resolved.price;
  const result = exitResultAt(resolved.price, basis);
  const signed = result && amountOrNull(unit === 'percent' ? result.movePercent : result.money);
  if (signed === null) return '';
  const typedAs = kind === 'take_profit' ? signed : -signed;
  const cent = ONE / 100n;
  return typedAs > 0n ? formatAmount((typedAs / cent) * cent) : '';
}

export function percentOfMargin(money: string | null, margin: string | null): string | null {
  const put = positive(margin);
  return put === null || money === null ? null : formatAmount(downDiv(parseAmount(money) * HUNDRED, put));
}
