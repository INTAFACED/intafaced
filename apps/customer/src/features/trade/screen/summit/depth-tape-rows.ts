import { times } from '../../../../data/decimal';
import { parseAmount } from '../../../../shared/money';
import type { VenuePrint } from '../../venue-api';
import { steadyScale } from './depth-rows';

export interface TapeTrade {
  readonly id: string;
  readonly price: string;
  readonly amount: bigint;
  readonly value: bigint;
  readonly side: 'buy' | 'sell' | null;
  readonly at: string;
}

export const tradeOf = (print: VenuePrint): TapeTrade => ({
  id: print.tradeId,
  price: print.price,
  amount: parseAmount(print.amount),
  value: times(parseAmount(print.price), parseAmount(print.amount)),
  side: print.takerSide ?? null,
  at: print.tradedAt,
});

const USUAL_TIMES = 10n;
const ENOUGH_TRADES = 8;
export function largeFrom(trades: readonly TapeTrade[], chosen: string | null): bigint | null {
  if (chosen !== null) return parseAmount(chosen);
  if (trades.length < ENOUGH_TRADES) return null;
  const values = trades.map((trade) => trade.value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return steadyScale((values[Math.floor(values.length / 2)] ?? 0n) * USUAL_TIMES);
}

export const tradesFrom = (trades: readonly TapeTrade[], floor: string | null): readonly TapeTrade[] => {
  if (floor === null) return trades;
  const least = parseAmount(floor);
  return trades.filter((trade) => trade.value >= least);
};

export const takenBy = (trades: readonly TapeTrade[], side: 'buy' | 'sell', unit: 'base' | 'quote'): bigint =>
  trades.reduce((sum, trade) => (trade.side === side ? sum + (unit === 'quote' ? trade.value : trade.amount) : sum), 0n);
