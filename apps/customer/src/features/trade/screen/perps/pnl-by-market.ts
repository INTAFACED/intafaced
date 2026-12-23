import { coinName } from '@intafaced/contracts/coin-name';
import { add, formatAmount, neg, parseAmount, sub, ZERO, type Amount } from '@intafaced/money-math';
import type { VenueFill, VenueFundingPayment } from '../../venue-api';
import { venueFillResult } from '../../venue/venue-fill-result';
import { closedTradesOf } from '../futures/venue-history-logic';

export interface MarketPnl {
  readonly symbol: string;
  readonly trades: number;
  readonly won: number | null;
  readonly realised: string | null;
  readonly fees: string | null;
  readonly funding: string | null;
  readonly net: string | null;
}

export type MarketTotals = Omit<MarketPnl, 'symbol'>;

interface Sums {
  realised: Amount;
  afterFees: Amount | null;
  funding: Amount | null;
}

const text = (value: Amount | null) => (value === null ? null : formatAmount(value));

export function pnlByMarket(
  fills: readonly VenueFill[],
  payments: readonly VenueFundingPayment[] | null,
  asset: string,
  from: number,
): { rows: MarketPnl[]; total: MarketTotals } {
  const sums = new Map<string, Sums>();
  const of = (symbol: string): Sums => {
    const held = sums.get(symbol) ?? { realised: ZERO, afterFees: ZERO, funding: payments === null ? null : ZERO };
    sums.set(symbol, held);
    return held;
  };
  for (const f of fills) {
    if (Date.parse(f.filledAt) < from) continue;
    const held = of(f.symbol);
    const result = venueFillResult(f, asset);
    held.realised = add(held.realised, f.realisedPnl === null ? ZERO : parseAmount(f.realisedPnl));
    held.afterFees = held.afterFees === null || result === null ? null : add(held.afterFees, parseAmount(result));
  }
  for (const p of payments ?? []) {
    if (Date.parse(p.periodAt) < from) continue;
    const held = of(p.symbol);
    held.funding = held.funding === null || coinName(p.asset) !== asset ? null : add(held.funding, parseAmount(p.amount));
  }
  const closed = closedTradesOf(fills, () => asset).filter((t) => Date.parse(t.closedAt) >= from);
  const rows = [...sums].map(([symbol, s]): MarketPnl => {
    const trades = closed.filter((t) => t.symbol === symbol);
    return {
      symbol,
      trades: trades.length,
      won: wonOf(trades),
      realised: text(s.realised),
      fees: text(s.afterFees === null ? null : neg(sub(s.afterFees, s.realised))),
      funding: text(s.funding),
      net: text(s.afterFees === null || s.funding === null ? null : add(s.afterFees, s.funding)),
    };
  });
  return { rows, total: totalOf(rows) };
}

const wonOf = (trades: readonly { afterFees: string | null }[]): number | null =>
  trades.some((t) => t.afterFees === null) ? null : trades.filter((t) => parseAmount(t.afterFees!) > ZERO).length;

function totalOf(rows: readonly MarketPnl[]): MarketTotals {
  const total = (read: (r: MarketPnl) => string | null) => {
    let sum: Amount = ZERO;
    for (const r of rows) {
      const one = read(r);
      if (one === null) return null;
      sum = add(sum, parseAmount(one));
    }
    return formatAmount(sum);
  };
  return {
    trades: rows.reduce((n, r) => n + r.trades, 0),
    won: rows.some((r) => r.won === null) ? null : rows.reduce((n, r) => n + r.won!, 0),
    realised: total((r) => r.realised),
    fees: total((r) => r.fees),
    funding: total((r) => r.funding),
    net: total((r) => r.net),
  };
}
