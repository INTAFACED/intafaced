import { formatAmount, parseAmount } from '../../../../shared/money';
import type { ConvertQuote } from '../../venue-convert-api';
import { sizeOf } from './limit-review';
import { netOf, times, units as amountOf } from './math';
import type { Trade } from './use-trade';

export type FillInput = Pick<Trade, 'ready' | 'pair' | 'spend' | 'resting' | 'target' | 'partner' | 'from' | 'to' | 'side' | 'quote'>;
export type Fill = { units: string; change: string; paid: string | null };
export type Outlay = { asset: string; most: string; stays: string | null };

export function outlayOf(q: ConvertQuote): Outlay | null {
  if (q.cashLeg) return null;
  const typed = parseAmount(q.spend),
    most = parseAmount(q.maxCost);
  return { asset: q.from, most: q.maxCost, stays: typed > most ? formatAmount(typed - most) : null };
}

export function fillOf(trade: FillInput): Fill | null {
  const { pair, spend } = trade;
  if (!trade.ready || pair === null || spend === null) return null;
  if (trade.resting) {
    const price = amountOf(trade.target);
    if (price === null || price <= 0n || trade.partner) return null;
    const ask = { from: trade.from, to: trade.to, side: trade.side, amount: formatAmount(spend), price: formatAmount(price), pair };
    const size = sizeOf(ask);
    return size > 0n ? { units: formatAmount(size), change: formatAmount(times(size, price)), paid: null } : null;
  }
  const q = trade.quote;
  const known = q?.fill.known && q.venueFee.known && (q.builderFee.kind === 'none' || q.builderFee.amount.known);
  if (!q || !known || !q.fill.known) return null;
  const buy = trade.side === 'buy';
  const units = buy ? netOf(q) : q.fill.amount;
  const change = buy ? q.maxCost : netOf(q);
  return units === null || change === null ? null : { units, change, paid: trade.partner ? formatAmount(spend) : null };
}
