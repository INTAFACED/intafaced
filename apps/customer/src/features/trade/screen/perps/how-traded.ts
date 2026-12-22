import { abs, add, div, formatAmount, parseAmount, sum, ZERO } from '@intafaced/money-math';
import type { VenueFill } from '../../venue-api';
import { closedTradesOf, type ClosedTrade } from '../futures/venue-history-logic';
import { utcDay } from '../../../../shared/time';
import { lastPartDayOf } from './day-results';

export interface ClosedByDay {
  readonly lastPartDay: string | null;
  readonly days: ReadonlyMap<string, readonly ClosedTrade[]>;
}

export function closedByDay(fills: readonly VenueFill[], settledIn: (symbol: string) => string | null): ClosedByDay {
  const days = new Map<string, ClosedTrade[]>();
  for (const trade of closedTradesOf(fills, settledIn)) {
    const day = utcDay(trade.closedAt);
    const held = days.get(day);
    if (held) held.push(trade);
    else days.set(day, [trade]);
  }
  return { lastPartDay: lastPartDayOf(fills), days };
}

export const closedOn = ({ lastPartDay, days }: ClosedByDay, day: string): readonly ClosedTrade[] | null =>
  lastPartDay !== null && day <= lastPartDay ? null : (days.get(day) ?? []);

export interface HowTraded {
  readonly counted: number;
  readonly won: number;
  readonly winRate: string;
  readonly average: string;
  readonly profitFactor: string | null;
}

export function howTraded(trades: readonly ClosedTrade[]): { traded: HowTraded | null; leftOut: number } {
  const results = trades.flatMap((trade) => (trade.afterFees === null ? [] : [parseAmount(trade.afterFees)]));
  const leftOut = trades.length - results.length;
  if (results.length === 0) return { traded: null, leftOut };
  const made = results.filter((one) => one > ZERO);
  const lost = abs(sum(results.filter((one) => one < ZERO)));
  const count = parseAmount(String(results.length));
  return {
    leftOut,
    traded: {
      counted: results.length,
      won: made.length,
      winRate: formatAmount(div(parseAmount(String(made.length)), count)),
      average: formatAmount(div(sum(results), count)),
      profitFactor: lost === ZERO ? null : formatAmount(div(sum(made), lost)),
    },
  };
}

export const resultOfTrades = (trades: readonly ClosedTrade[]): string | null =>
  trades.reduce<string | null>(
    (total, { afterFees }) => (total === null || afterFees === null ? null : formatAmount(add(parseAmount(total), parseAmount(afterFees)))),
    '0',
  );
